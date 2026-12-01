<?php
use local_microlearning\form\quick_lecture_form;
use local_microlearning\local\course_publisher;
use local_microlearning\local\narration_ai;
use local_microlearning\local\narration_service;
use local_microlearning\local\narration_workspace;
use local_microlearning\local\speech_client;

require_once(__DIR__ . '/../../config.php');

$courseid = required_param('courseid', PARAM_INT);
$context = narration_workspace::authorise($courseid);
$trackedjobid = optional_param('jobid', 0, PARAM_INT);

// Lightweight JSON status polling so the page never reloads or interrupts audio playback.
if (optional_param('action', '', PARAM_ALPHA) === 'poll' && $trackedjobid > 0) {
    $job = narration_service::job($courseid, $USER->id, $trackedjobid);
    if ($job) {
        narration_service::sync_job((int)$job->id, 0);
        $job = narration_service::job($courseid, $USER->id, $trackedjobid);
    }
    header('Content-Type: application/json; charset=utf-8');
    if (!$job) {
        echo json_encode(['found' => false]);
        exit;
    }
    $publishedurl = course_publisher::get_published_url((int)$job->id);
    $audiourl = $job->status === 'done'
        ? moodle_url::make_pluginfile_url($context->id, 'local_microlearning', narration_service::AUDIO_AREA,
            $job->id, '/', narration_service::AUDIO_FILENAME)->out(false)
        : '';
    echo json_encode([
        'found' => true,
        'id' => (int)$job->id,
        'status' => $job->status,
        'statuslabel' => get_string('narrationstatus' . $job->status, 'local_microlearning'),
        'error' => $job->errorcode !== '' ? get_string($job->errorcode, 'local_microlearning') : '',
        'audiourl' => $audiourl,
        'publishedurl' => $publishedurl ? $publishedurl->out(false) : '',
    ]);
    exit;
}

$url = narration_workspace::setup('quick_lecture', $context);

// Synchronize active jobs and pending course publications immediately on page load.
narration_service::sync_active_jobs($courseid, $USER->id);

$error = '';
$action = data_submitted() ? optional_param('action', '', PARAM_ALPHA) : '';
if (in_array($action, ['confirm', 'discard', 'publish', 'retry', 'delete'], true)) {
    require_sesskey();
    try {
        if ($action === 'confirm') {
            $title = trim(required_param('title', PARAM_TEXT));
            $script = required_param('script', PARAM_RAW);
            $voicechoice = required_param('voice', PARAM_RAW_TRIMMED);
            $requestkey = required_param('requestkey', PARAM_ALPHANUM);
            $autopublish = optional_param('autopublish', 0, PARAM_BOOL);
            $sectionnum = optional_param('sectionnum', 0, PARAM_INT);

            $jobpayload = (object)[
                'title' => core_text::substr($title, 0, 200),
                'script' => $script,
                'voice' => $voicechoice,
                'requestkey' => $requestkey,
            ];
            $autopublishsection = $autopublish ? $sectionnum : null;
            $jobid = narration_service::enqueue($courseid, $USER->id, $jobpayload, $autopublishsection);
            narration_workspace::clear_draft($courseid);

            $notice = $autopublishsection !== null
                ? get_string('quicklecturestartedpublish', 'local_microlearning')
                : get_string('narrationstarted', 'local_microlearning');
            redirect(new moodle_url($url, ['jobid' => $jobid]), $notice);
        } else if ($action === 'discard') {
            narration_workspace::clear_draft($courseid);
            redirect($url, get_string('quicklecturediscarded', 'local_microlearning'));
        } else if ($action === 'publish') {
            $jobid = required_param('jobid', PARAM_INT);
            $sectionnum = optional_param('sectionnum', 0, PARAM_INT);
            narration_service::publish_job($context, $USER->id, $jobid, $sectionnum);
            redirect(new moodle_url($url, ['jobid' => $jobid]),
                get_string('narrationpublished', 'local_microlearning'));
        } else if ($action === 'retry') {
            $jobid = required_param('jobid', PARAM_INT);
            narration_service::retry($courseid, $USER->id, $jobid);
            redirect(new moodle_url($url, ['jobid' => $jobid]),
                get_string('narrationstarted', 'local_microlearning'));
        } else {
            $jobid = required_param('jobid', PARAM_INT);
            narration_service::delete($context, $USER->id, $jobid);
            redirect($url, get_string('narrationdeleted', 'local_microlearning'));
        }
    } catch (moodle_exception $e) {
        $error = $e->getMessage();
    }
}

$coreai = narration_ai::core_ai_available();
$canconfigureai = has_capability('moodle/site:config', context_system::instance());
$sections = course_publisher::get_course_sections($courseid);
$maxvoicebytes = get_max_upload_file_size($CFG->maxbytes, $PAGE->course->maxbytes, speech_client::MAX_VOICE_UPLOAD_BYTES);

$form = new quick_lecture_form($url, [
    'voices' => narration_service::choices($courseid, $USER->id),
    'sections' => $sections,
    'coreai' => $coreai,
    'maxvoicebytes' => $maxvoicebytes,
]);

if ($data = $form->get_data()) {
    try {
        $useai = $coreai && !empty($data->useai);

        $voicechoice = (string)$data->voice;
        if ($voicechoice === quick_lecture_form::UPLOAD_VOICE_OPTION) {
            $recording = $form->get_voice_recording();
            if ($recording === null) {
                throw new moodle_exception('quicklecturevoicerequired', 'local_microlearning');
            }
            if ($recording->get_filesize() > $maxvoicebytes) {
                throw new moodle_exception('voiceuploadlimit', 'local_microlearning');
            }
            $voicename = trim((string)($data->voicename ?? ''));
            if ($voicename === '') {
                $voicename = clean_param(pathinfo($recording->get_filename(), PATHINFO_FILENAME), PARAM_TEXT);
            }
            $voicename = core_text::substr($voicename ?: get_string('voicesample', 'local_microlearning'), 0, 100);
            $startraw = trim((string)($data->voicestart ?? ''));
            $voiceid = narration_service::add_voice(
                $context,
                $USER->id,
                $voicename,
                $recording,
                $startraw === '' ? null : (int)$startraw
            );
            $recording->delete();
            $voicechoice = 'custom:' . $voiceid;
        }

        $filename = (string)$form->get_new_filename('document');
        $kind = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
        $slides = speech_client::extract($kind, (string)$form->get_file_content('document'));

        $title = trim((string)($data->title ?? ''));
        if ($title === '') {
            $title = clean_param(pathinfo($filename, PATHINFO_FILENAME), PARAM_TEXT);
        }
        $title = core_text::substr($title ?: get_string('narrationuntitled', 'local_microlearning'), 0, 200);

        if ($useai) {
            $script = narration_ai::generate_lecture_script($USER->id, $title, $slides, $context->id);
        } else {
            $parts = [];
            foreach ($slides as $slide) {
                $notes = trim((string)($slide['notes'] ?? ''));
                $text = trim((string)($slide['text'] ?? ''));
                $stitle = trim((string)($slide['title'] ?? ''));
                $body = $notes !== '' ? $notes : $text;
                if ($stitle !== '' && $body !== '' && !str_starts_with($body, $stitle)) {
                    $body = $stitle . "\n" . $body;
                } else if ($body === '' && $stitle !== '') {
                    $body = $stitle;
                }
                if ($body !== '') {
                    $parts[] = $body;
                }
            }
            if (!$parts) {
                throw new moodle_exception('documentempty', 'local_microlearning');
            }
            $script = implode("\n\n", $parts);
        }

        narration_workspace::save_draft($courseid, [
            'title' => $title,
            'script' => $script,
            'voice' => $voicechoice,
            'autopublish' => !empty($data->autopublish) ? 1 : 0,
            'sectionnum' => (int)($data->sectionnum ?? array_key_first($sections)),
            'sourceparts' => count($slides),
            'aigenerated' => $useai,
            'requestkey' => bin2hex(random_bytes(16)),
            'quickreview' => true,
        ]);

        $notice = $useai
            ? get_string('quicklecturereviewreadyai', 'local_microlearning')
            : get_string('quicklecturereviewready', 'local_microlearning');
        redirect($url, $notice);
    } catch (moodle_exception $e) {
        $error = $e->getMessage();
    }
}

$reviewdraft = narration_workspace::draft($courseid);
if ($reviewdraft && empty($reviewdraft->quickreview)) {
    $reviewdraft = null;
}
$voicechoices = narration_service::choices($courseid, $USER->id);
$trackedjob = $trackedjobid > 0 ? narration_service::job($courseid, $USER->id, $trackedjobid) : null;
$recentjobs = narration_service::jobs($courseid, $USER->id, 0, 5);
$statuses = ['queued' => 'secondary', 'running' => 'info', 'done' => 'success', 'failed' => 'danger'];
$canpublish = has_capability('moodle/course:manageactivities', $context);

echo $OUTPUT->header();
echo narration_workspace::tabs('quick_lecture', $courseid);
echo $OUTPUT->heading(get_string('narrationquick', 'local_microlearning'), 2, 'mt-4');
echo html_writer::tag('p', get_string('narrationquickhelp', 'local_microlearning'));

if (!speech_client::health()) {
    echo $OUTPUT->notification(get_string('speechunavailable', 'local_microlearning'),
        \core\output\notification::NOTIFY_WARNING);
}
if (!$coreai && $canconfigureai) {
    $link = html_writer::link(new moodle_url('/ai/configure.php'),
        get_string('narrationconfigurecoreai', 'local_microlearning'));
    echo $OUTPUT->notification(
        get_string('quicklecturecoreaiunavailable', 'local_microlearning') . ' ' . $link,
        \core\output\notification::NOTIFY_INFO
    );
}
if ($error !== '') {
    echo $OUTPUT->notification(s($error), \core\output\notification::NOTIFY_ERROR);
}

if ($trackedjob) {
    $publishedurl = course_publisher::get_published_url((int)$trackedjob->id);
    $pendingsec = course_publisher::get_auto_publish_section((int)$trackedjob->id);
    $alertclass = match ($trackedjob->status) {
        'done' => 'alert-success',
        'failed' => 'alert-danger',
        default => 'alert-info',
    };
    echo html_writer::start_div('alert ' . $alertclass . ' my-3', [
        'id' => 'ml-tracked-status-box',
        'data-jobid' => (int)$trackedjob->id,
    ]);
    echo html_writer::tag('div',
        html_writer::tag('strong', s($trackedjob->title)) . ' — ' .
        html_writer::span(get_string('narrationstatus' . $trackedjob->status, 'local_microlearning'), '', [
            'id' => 'ml-tracked-status-label',
        ])
    );
    echo html_writer::start_div('', ['id' => 'ml-tracked-status-body']);
    if ($trackedjob->status === 'queued' || $trackedjob->status === 'running') {
        $statusmsg = $pendingsec !== null
            ? get_string('quicklectureprocessingautopublish', 'local_microlearning', $sections[$pendingsec] ?? '')
            : get_string('quicklectureprocessing', 'local_microlearning');
        echo html_writer::tag('p', $statusmsg, ['class' => 'mb-2 mt-1']);
        echo html_writer::link(new moodle_url($url, ['jobid' => $trackedjob->id]),
            get_string('narrationrefresh', 'local_microlearning'),
            ['class' => 'btn btn-sm btn-outline-primary']);
    } else if ($trackedjob->status === 'done') {
        if ($publishedurl) {
            echo html_writer::tag('p', get_string('narrationpublishedready', 'local_microlearning'), ['class' => 'mb-2 mt-1']);
            echo html_writer::link($publishedurl, get_string('narrationopenpublished', 'local_microlearning'),
                ['class' => 'btn btn-sm btn-primary']);
        }
    } else if ($trackedjob->errorcode !== '') {
        echo html_writer::tag('p', get_string($trackedjob->errorcode, 'local_microlearning'), ['class' => 'mb-0 mt-1']);
    }
    echo html_writer::end_div();
    echo html_writer::end_div();
}

if ($reviewdraft) {
    $drafttitle = (string)($reviewdraft->title ?? '');
    $draftscript = (string)($reviewdraft->script ?? '');
    $draftvoice = (string)($reviewdraft->voice ?? 'default');
    if (!array_key_exists($draftvoice, $voicechoices)) {
        $draftvoice = 'default';
    }
    $draftautopublish = !empty($reviewdraft->autopublish);
    $draftsection = (int)($reviewdraft->sectionnum ?? array_key_first($sections));
    if (!array_key_exists($draftsection, $sections)) {
        $draftsection = (int)array_key_first($sections);
    }
    $draftreqkey = (string)($reviewdraft->requestkey ?? bin2hex(random_bytes(16)));

    echo html_writer::start_div('card border-primary my-4');
    echo html_writer::start_div('card-header bg-primary text-white');
    echo html_writer::tag('strong', get_string('quicklecturereviewheading', 'local_microlearning'));
    echo html_writer::end_div();
    echo html_writer::start_div('card-body');
    echo html_writer::tag('p', get_string('quicklecturereviewhelp', 'local_microlearning'), ['class' => 'text-muted']);

    echo html_writer::start_tag('form', ['method' => 'post', 'action' => $url->out(false)]);
    echo html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'sesskey', 'value' => sesskey()]);
    echo html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'action', 'value' => 'confirm']);
    echo html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'requestkey', 'value' => $draftreqkey]);

    echo html_writer::start_div('mb-3');
    echo html_writer::tag('label', get_string('narrationtitle', 'local_microlearning'),
        ['for' => 'ml-review-title', 'class' => 'form-label fw-semibold']);
    echo html_writer::empty_tag('input', [
        'type' => 'text',
        'id' => 'ml-review-title',
        'name' => 'title',
        'value' => $drafttitle,
        'maxlength' => 200,
        'required' => true,
        'class' => 'form-control',
    ]);
    echo html_writer::end_div();

    echo html_writer::start_div('mb-3');
    echo html_writer::tag('label', get_string('narrationscript', 'local_microlearning'),
        ['for' => 'ml-review-script', 'class' => 'form-label fw-semibold']);
    echo html_writer::tag('textarea', s($draftscript), [
        'id' => 'ml-review-script',
        'name' => 'script',
        'rows' => 14,
        'required' => true,
        'class' => 'form-control',
    ]);
    echo html_writer::tag('div',
        get_string('quicklecturecharcount', 'local_microlearning', core_text::strlen($draftscript)),
        ['id' => 'ml-review-charcount', 'class' => 'form-text']
    );
    echo html_writer::end_div();

    echo html_writer::start_div('row g-3 mb-3');
    echo html_writer::start_div('col-md-6');
    echo html_writer::tag('label', get_string('narrationvoice', 'local_microlearning'),
        ['for' => 'ml-review-voice', 'class' => 'form-label fw-semibold']);
    echo html_writer::select($voicechoices, 'voice', $draftvoice, false, [
        'id' => 'ml-review-voice',
        'class' => 'form-select',
    ]);
    echo html_writer::end_div();

    echo html_writer::start_div('col-md-6');
    echo html_writer::tag('label', get_string('quicklecturesection', 'local_microlearning'),
        ['for' => 'ml-review-section', 'class' => 'form-label fw-semibold']);
    echo html_writer::select($sections, 'sectionnum', $draftsection, false, [
        'id' => 'ml-review-section',
        'class' => 'form-select',
    ]);
    echo html_writer::end_div();
    echo html_writer::end_div();

    echo html_writer::start_div('form-check mb-3');
    echo html_writer::empty_tag('input', [
        'type' => 'checkbox',
        'id' => 'ml-review-autopublish',
        'name' => 'autopublish',
        'value' => '1',
        'class' => 'form-check-input',
        'checked' => $draftautopublish ? 'checked' : null,
    ]);
    echo html_writer::tag('label', get_string('quicklectureautopublish_desc', 'local_microlearning'),
        ['for' => 'ml-review-autopublish', 'class' => 'form-check-label']);
    echo html_writer::end_div();

    echo html_writer::start_div('d-flex flex-wrap gap-2');
    echo html_writer::tag('button', get_string('quicklectureconfirmgenerate', 'local_microlearning'), [
        'type' => 'submit',
        'class' => 'btn btn-primary',
    ]);
    echo html_writer::tag('button', get_string('quicklecturediscard', 'local_microlearning'), [
        'type' => 'submit',
        'form' => 'ml-review-discard-form',
        'formnovalidate' => 'formnovalidate',
        'class' => 'btn btn-outline-secondary',
    ]);
    echo html_writer::end_div();
    echo html_writer::end_tag('form');

    echo html_writer::start_tag('form', [
        'id' => 'ml-review-discard-form',
        'method' => 'post',
        'action' => $url->out(false),
    ]);
    echo html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'sesskey', 'value' => sesskey()]);
    echo html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'action', 'value' => 'discard']);
    echo html_writer::end_tag('form');
    echo html_writer::end_div();
    echo html_writer::end_div();
} else {
    $form->display();
}

if ($recentjobs) {
    echo html_writer::start_div('d-flex flex-wrap justify-content-between align-items-center gap-2 mt-5 mb-3');
    echo $OUTPUT->heading(get_string('quicklecturerecent', 'local_microlearning'), 3, 'h4 mb-0');
    echo html_writer::start_div('d-flex gap-2');
    echo html_writer::link(new moodle_url($url, $trackedjobid ? ['jobid' => $trackedjobid] : []),
        get_string('narrationrefresh', 'local_microlearning'), ['class' => 'btn btn-sm btn-outline-secondary']);
    echo html_writer::link(narration_workspace::url('narration', $courseid),
        get_string('quicklectureviewall', 'local_microlearning'), ['class' => 'btn btn-sm btn-outline-secondary']);
    echo html_writer::end_div();
    echo html_writer::end_div();

    foreach ($recentjobs as $job) {
        $publishedurl = course_publisher::get_published_url((int)$job->id);
        echo html_writer::start_tag('article', ['class' => 'card mb-3']);
        echo html_writer::start_div('card-body');
        echo html_writer::start_div('d-flex flex-wrap justify-content-between align-items-center gap-2');
        echo $OUTPUT->heading(s($job->title), 4, 'h6 mb-0');
        echo html_writer::tag('span', get_string('narrationstatus' . $job->status, 'local_microlearning'), [
            'class' => 'badge text-bg-' . $statuses[$job->status],
            'data-job-badge' => (int)$job->id,
        ]);
        echo html_writer::end_div();
        echo html_writer::tag('p', userdate($job->timemodified), ['class' => 'text-muted small mt-1 mb-2']);

        if ($job->errorcode !== '') {
            echo html_writer::tag('p', get_string($job->errorcode, 'local_microlearning'), ['class' => 'text-danger small']);
        }
        if ($job->status === 'done') {
            $audio = moodle_url::make_pluginfile_url($context->id, 'local_microlearning', narration_service::AUDIO_AREA,
                $job->id, '/', narration_service::AUDIO_FILENAME);
            echo html_writer::tag('audio', '', [
                'src' => $audio->out(false),
                'preload' => 'metadata',
                'controls' => true,
                'class' => 'w-100 mb-2',
            ]);
        }

        echo html_writer::start_div('d-flex flex-wrap align-items-center gap-2');
        if ($job->status === 'done') {
            if ($publishedurl) {
                echo html_writer::link($publishedurl, get_string('narrationopenpublished', 'local_microlearning'),
                    ['class' => 'btn btn-sm btn-primary']);
            } else if ($canpublish) {
                echo html_writer::start_tag('form', [
                    'method' => 'post',
                    'action' => $url->out(false),
                    'class' => 'd-inline-flex flex-wrap align-items-center gap-2',
                ]);
                echo html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'sesskey', 'value' => sesskey()]);
                echo html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'action', 'value' => 'publish']);
                echo html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'jobid', 'value' => $job->id]);
                echo html_writer::select($sections, 'sectionnum', array_key_first($sections), false, [
                    'class' => 'form-select form-select-sm w-auto',
                    'aria-label' => get_string('quicklecturesection', 'local_microlearning'),
                ]);
                echo html_writer::tag('button', get_string('narrationpublish', 'local_microlearning'), [
                    'type' => 'submit',
                    'class' => 'btn btn-sm btn-primary',
                ]);
                echo html_writer::end_tag('form');
            }
            echo html_writer::link($audio, get_string('narrationdownload', 'local_microlearning'),
                ['download' => narration_service::AUDIO_FILENAME, 'class' => 'btn btn-sm btn-outline-secondary']);
        } else if ($job->status === 'failed') {
            $retry = new moodle_url($url, ['action' => 'retry', 'jobid' => $job->id, 'sesskey' => sesskey()]);
            echo $OUTPUT->single_button($retry, get_string('narrationretry', 'local_microlearning'), 'post');
        }
        echo html_writer::end_div();
        echo html_writer::end_div();
        echo html_writer::end_tag('article');
    }
}

if ($trackedjob && in_array($trackedjob->status, ['queued', 'running'], true)) {
    // Poll status in the background via fetch() without reloading the page or interrupting audio playback.
    $pollurl = (new moodle_url('/local/microlearning/quick_lecture.php', [
        'courseid' => $courseid,
        'action' => 'poll',
        'jobid' => $trackedjob->id,
    ]))->out(false);
    $refreshurl = (new moodle_url($url, ['jobid' => $trackedjob->id]))->out(false);
    $strings = json_encode([
        'publishedready' => get_string('narrationpublishedready', 'local_microlearning'),
        'openpublished' => get_string('narrationopenpublished', 'local_microlearning'),
        'download' => get_string('narrationdownload', 'local_microlearning'),
        'refresh' => get_string('narrationrefresh', 'local_microlearning'),
    ], JSON_UNESCAPED_UNICODE);
    echo html_writer::script(
        '(function(){' .
        'var pollUrl=' . json_encode($pollurl) . ';' .
        'var refreshUrl=' . json_encode($refreshurl) . ';' .
        'var jobId=' . (int)$trackedjob->id . ';' .
        'var str=' . $strings . ';' .
        'var timer=null;' .
        'function stop(){if(timer){window.clearInterval(timer);timer=null;}}' .
        'function updateUi(data){' .
        '  var box=document.getElementById("ml-tracked-status-box");' .
        '  var label=document.getElementById("ml-tracked-status-label");' .
        '  var body=document.getElementById("ml-tracked-status-body");' .
        '  var badge=document.querySelector("[data-job-badge=\""+jobId+"\"]");' .
        '  if(label&&data.statuslabel){label.textContent=data.statuslabel;}' .
        '  if(badge&&data.statuslabel){' .
        '    badge.textContent=data.statuslabel;' .
        '    var map={queued:"secondary",running:"info",done:"success",failed:"danger"};' .
        '    badge.className="badge text-bg-"+(map[data.status]||"secondary");' .
        '  }' .
        '  if(data.status==="done"){' .
        '    stop();' .
        '    if(box){box.className="alert alert-success my-3";}' .
        '    if(body){' .
        '      body.textContent="";' .
        '      if(data.audiourl){' .
        '        var audio=document.createElement("audio");' .
        '        audio.src=data.audiourl;audio.controls=true;audio.preload="metadata";audio.className="w-100 my-2";' .
        '        body.appendChild(audio);' .
        '      }' .
        '      var actions=document.createElement("div");actions.className="d-flex flex-wrap gap-2 mt-2";' .
        '      if(data.publishedurl){' .
        '        var p=document.createElement("p");p.className="mb-1 w-100";p.textContent=str.publishedready;body.appendChild(p);' .
        '        var open=document.createElement("a");open.href=data.publishedurl;open.className="btn btn-sm btn-primary";open.textContent=str.openpublished;actions.appendChild(open);' .
        '      }' .
        '      if(data.audiourl){' .
        '        var dl=document.createElement("a");dl.href=data.audiourl;dl.download="narration.wav";dl.className="btn btn-sm btn-outline-secondary";dl.textContent=str.download;actions.appendChild(dl);' .
        '      }' .
        '      var ref=document.createElement("a");ref.href=refreshUrl;ref.className="btn btn-sm btn-outline-secondary";ref.textContent=str.refresh;actions.appendChild(ref);' .
        '      body.appendChild(actions);' .
        '    }' .
        '  }else if(data.status==="failed"){' .
        '    stop();' .
        '    if(box){box.className="alert alert-danger my-3";}' .
        '    if(body){body.textContent="";var err=document.createElement("p");err.className="mb-0 mt-1";err.textContent=data.error||"";body.appendChild(err);}' .
        '  }' .
        '}' .
        'function tick(){' .
        '  if(document.hidden){return;}' .
        '  window.fetch(pollUrl,{credentials:"same-origin",headers:{"Accept":"application/json"}})' .
        '    .then(function(r){return r.ok?r.json():null;})' .
        '    .then(function(d){if(d&&d.found){updateUi(d);}})' .
        '    .catch(function(){});' .
        '}' .
        'timer=window.setInterval(tick,8000);' .
        '})();'
    );
}

echo $OUTPUT->footer();
