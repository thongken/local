<?php
use local_microlearning\form\quick_lecture_form;
use local_microlearning\local\course_publisher;
use local_microlearning\local\narration_ai;
use local_microlearning\local\narration_service;
use local_microlearning\local\narration_workspace;
use local_microlearning\local\slide_deck;
use local_microlearning\local\speech_client;

require_once(__DIR__ . '/../../config.php');

$courseid = required_param('courseid', PARAM_INT);
$context = narration_workspace::authorise($courseid);
$trackedjobid = optional_param('jobid', 0, PARAM_INT);
$reqaction = optional_param('action', '', PARAM_ALPHA);

// Lightweight JSON status polling so the page never reloads or interrupts audio playback.
if ($reqaction === 'poll' && $trackedjobid > 0) {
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
    $hasdeck = $job->status === 'done' && slide_deck::load_deck($context, (int)$job->id, slide_deck::DECK_AREA) !== null;
    $previewurl = $hasdeck
        ? (new moodle_url('/local/microlearning/lecture.php', ['courseid' => $courseid, 'id' => $job->id]))->out(false)
        : '';
    $audiourl = $job->status === 'done'
        ? moodle_url::make_pluginfile_url($context->id, 'local_microlearning', narration_service::AUDIO_AREA,
            $job->id, '/', narration_service::AUDIO_FILENAME)->out(false)
        : '';
    $progress = narration_service::get_job_progress((int)$job->id);
    $progresslabel = $progress
        ? get_string('quicklectureslideprogress', 'local_microlearning', (object)$progress)
        : '';
    echo json_encode([
        'found' => true,
        'id' => (int)$job->id,
        'status' => $job->status,
        'statuslabel' => get_string('narrationstatus' . $job->status, 'local_microlearning'),
        'progresslabel' => $progresslabel,
        'error' => $job->errorcode !== '' ? get_string($job->errorcode, 'local_microlearning') : '',
        'audiourl' => $audiourl,
        'previewurl' => $previewurl,
        'publishedurl' => $publishedurl ? $publishedurl->out(false) : '',
    ]);
    exit;
}

// AJAX batched AI drafting & selective/global slide re-prompting with live progress support.
if (data_submitted() && in_array($reqaction, ['aibatch', 'aicancel'], true)) {
    header('Content-Type: application/json; charset=utf-8');
    try {
        require_sesskey();
        $draft = narration_workspace::draft($courseid);
        if (!$draft || empty($draft->slides) || !is_array($draft->slides)) {
            throw new moodle_exception('documentempty', 'local_microlearning');
        }
        $draftdata = (array)$draft;
        unset($draftdata['courseid'], $draftdata['expires']);

        if ($reqaction === 'aicancel') {
            $draftdata['ai_pending'] = 0;
            narration_workspace::save_draft($courseid, $draftdata);
            echo json_encode(['ok' => true]);
            exit;
        }

        $rawindices = optional_param('indices', '', PARAM_RAW_TRIMMED);
        $indices = [];
        foreach (explode(',', $rawindices) as $part) {
            $part = trim($part);
            if ($part !== '' && ctype_digit($part)) {
                $indices[] = (int)$part;
            }
        }
        $customprompt = trim(optional_param('prompt', '', PARAM_RAW));
        $finish = optional_param('finish', 0, PARAM_BOOL);
        $scriptsjson = optional_param('scriptsjson', '', PARAM_RAW);
        $editedmap = $scriptsjson !== '' ? json_decode($scriptsjson, true) : null;

        $slides = array_values($draftdata['slides']);
        if (is_array($editedmap)) {
            foreach ($editedmap as $k => $v) {
                $idx = (int)$k;
                if (isset($slides[$idx]) && is_string($v)) {
                    $slides[$idx]['script'] = trim($v);
                }
            }
        }

        // Generate visual slide card summaries (title + 3-5 bullets) for text-based documents (DOCX/TXT).
        $sourcekind = strtolower((string)($draftdata['sourcekind'] ?? ''));
        $generatecards = in_array($sourcekind, ['docx', 'txt'], true);
        if (!$generatecards && $indices) {
            $hasanyimage = false;
            foreach ($indices as $i) {
                if (!empty($slides[$i]['image_filename'])) {
                    $hasanyimage = true;
                    break;
                }
            }
            $generatecards = !$hasanyimage;
        }

        $batchresults = narration_ai::generate_slide_batch(
            $USER->id,
            (string)($draftdata['title'] ?? ''),
            $slides,
            $indices,
            $context->id,
            $customprompt,
            $generatecards
        );

        $updated = [];
        foreach ($batchresults as $idx => $entry) {
            if (!isset($slides[$idx])) {
                continue;
            }
            $slides[$idx]['script'] = $entry['script'];
            $slides[$idx]['needs_review'] = !empty($entry['needs_review']);
            if ($generatecards) {
                if (!empty($entry['card_title'])) {
                    $slides[$idx]['title'] = $entry['card_title'];
                }
                if (!empty($entry['card_points'])) {
                    $slides[$idx]['card_points'] = $entry['card_points'];
                }
            }
            $updated[(string)$idx] = [
                'script' => $slides[$idx]['script'],
                'title' => (string)($slides[$idx]['title'] ?? ''),
                'card_points' => is_array($slides[$idx]['card_points'] ?? null) ? $slides[$idx]['card_points'] : [],
                'needs_review' => !empty($slides[$idx]['needs_review']),
                'chars' => core_text::strlen($slides[$idx]['script']),
            ];
        }

        $combinedparts = [];
        $totalchars = 0;
        foreach ($slides as $sitem) {
            $sc = trim((string)($sitem['script'] ?? ''));
            $totalchars += core_text::strlen($sc);
            if ($sc !== '') {
                $combinedparts[] = $sc;
            }
        }
        $draftdata['slides'] = $slides;
        $draftdata['script'] = implode("\n\n", $combinedparts);
        $draftdata['aigenerated'] = 1;
        if ($finish) {
            $draftdata['ai_pending'] = 0;
        }
        narration_workspace::save_draft($courseid, $draftdata);

        echo json_encode([
            'ok' => true,
            'updated' => $updated,
            'total_chars' => $totalchars,
        ], JSON_UNESCAPED_UNICODE);
        exit;
    } catch (Throwable $e) {
        http_response_code(400);
        echo json_encode([
            'ok' => false,
            'error' => $e->getMessage(),
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }
}

$url = narration_workspace::setup('quick_lecture', $context);

// Synchronize active jobs and pending course publications immediately on page load.
narration_service::sync_active_jobs($courseid, $USER->id);

$error = '';
$action = data_submitted() ? $reqaction : '';
if (in_array($action, ['confirm', 'discard', 'publish', 'retry', 'delete'], true)) {
    require_sesskey();
    try {
        if ($action === 'confirm') {
            $title = trim(required_param('title', PARAM_TEXT));
            $voicechoice = required_param('voice', PARAM_RAW_TRIMMED);
            $requestkey = required_param('requestkey', PARAM_ALPHANUM);
            $autopublish = optional_param('autopublish', 0, PARAM_BOOL);
            $sectionnum = optional_param('sectionnum', 0, PARAM_INT);

            $reviewdraft = narration_workspace::draft($courseid);
            $draftslides = ($reviewdraft && !empty($reviewdraft->slides) && is_array($reviewdraft->slides))
                ? array_values($reviewdraft->slides)
                : null;
            $draftkey = (string)($reviewdraft->draftkey ?? '');
            $slidescripts = optional_param_array('slidescript', [], PARAM_RAW);
            $slidetitles = optional_param_array('slidetitle', [], PARAM_TEXT);
            $slidepoints = optional_param_array('slidepoints', [], PARAM_RAW);

            $deckslides = null;
            if ($draftslides !== null && count($draftslides) > 0) {
                $deckslides = [];
                $combinedparts = [];
                foreach ($draftslides as $idx => $slide) {
                    $edited = trim((string)($slidescripts[$idx] ?? ($slide['script'] ?? '')));
                    $slide['script'] = $edited;
                    if (array_key_exists($idx, $slidetitles)) {
                        $editedtitle = trim((string)$slidetitles[$idx]);
                        if ($editedtitle !== '') {
                            $slide['title'] = core_text::substr($editedtitle, 0, 200);
                        }
                    }
                    if (array_key_exists($idx, $slidepoints)) {
                        $rawpts = str_replace(["\r\n", "\r"], "\n", (string)$slidepoints[$idx]);
                        $pts = [];
                        foreach (explode("\n", $rawpts) as $line) {
                            $line = trim(preg_replace('/^\s*[-*•–—]\s*/u', '', trim($line)) ?? '');
                            if ($line !== '') {
                                $pts[] = core_text::substr($line, 0, 220);
                            }
                        }
                        $slide['card_points'] = array_slice($pts, 0, 6);
                    }
                    $deckslides[] = $slide;
                    if ($edited !== '') {
                        $combinedparts[] = $edited;
                    }
                }
                $script = implode("\n\n", $combinedparts);
            } else {
                $script = required_param('script', PARAM_RAW);
            }

            $jobpayload = (object)[
                'title' => core_text::substr($title, 0, 200),
                'script' => $script,
                'voice' => $voicechoice,
                'requestkey' => $requestkey,
            ];
            $autopublishsection = $autopublish ? $sectionnum : null;
            $jobid = narration_service::enqueue($courseid, $USER->id, $jobpayload, $autopublishsection, $deckslides, $draftkey);
            narration_workspace::clear_draft($courseid);

            $notice = $autopublishsection !== null
                ? get_string('quicklecturestartedpublish', 'local_microlearning')
                : get_string('narrationstarted', 'local_microlearning');
            redirect(new moodle_url($url, ['jobid' => $jobid]), $notice);
        } else if ($action === 'discard') {
            slide_deck::clear_draft_slides($context, $USER->id);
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
        if (!in_array($kind, ['pptx', 'pdf'], true)) {
            throw new moodle_exception('documentformat', 'local_microlearning');
        }
        // Request rendered PNG/JPEG slide images for PDF and PPTX alongside extracted text.
        $slides = speech_client::extract($kind, (string)$form->get_file_content('document'), true);

        $title = trim((string)($data->title ?? ''));
        if ($title === '') {
            $title = clean_param(pathinfo($filename, PATHINFO_FILENAME), PARAM_TEXT);
        }
        $title = core_text::substr($title ?: get_string('narrationuntitled', 'local_microlearning'), 0, 200);

        $rawscripts = [];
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
            $rawscripts[] = trim($body);
        }
        if (!array_filter($rawscripts, static fn($part) => $part !== '')) {
            throw new moodle_exception('documentempty', 'local_microlearning');
        }

        $draftkey = bin2hex(random_bytes(16));
        $deckslides = slide_deck::save_draft_slides($context, $USER->id, $draftkey, $slides, $rawscripts);
        $combinedscript = implode("\n\n", array_filter($rawscripts, static fn($part) => $part !== ''));

        // Save draft immediately; if AI drafting is enabled, run batched AJAX progress on the next screen.
        narration_workspace::save_draft($courseid, [
            'title' => $title,
            'script' => $combinedscript,
            'slides' => $deckslides,
            'draftkey' => $draftkey,
            'sourcekind' => $kind,
            'voice' => $voicechoice,
            'autopublish' => !empty($data->autopublish) ? 1 : 0,
            'sectionnum' => (int)($data->sectionnum ?? array_key_first($sections)),
            'sourceparts' => count($deckslides),
            'aigenerated' => $useai ? 1 : 0,
            'ai_pending' => $useai ? 1 : 0,
            'requestkey' => bin2hex(random_bytes(16)),
            'quickreview' => true,
        ]);

        if ($useai) {
            redirect($url);
        }
        redirect($url, get_string('quicklecturereviewready', 'local_microlearning'));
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
    $hasdeck = $trackedjob->status === 'done' && slide_deck::load_deck($context, (int)$trackedjob->id, slide_deck::DECK_AREA) !== null;
    $previewurl = $hasdeck
        ? new moodle_url('/local/microlearning/lecture.php', ['courseid' => $courseid, 'id' => $trackedjob->id])
        : null;
    $pendingsec = course_publisher::get_auto_publish_section((int)$trackedjob->id);
    $progress = narration_service::get_job_progress((int)$trackedjob->id);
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
        ]) .
        ($progress ? ' ' . html_writer::span(
            '(' . get_string('quicklectureslideprogress', 'local_microlearning', (object)$progress) . ')',
            'small text-muted',
            ['id' => 'ml-tracked-progress-label']
        ) : html_writer::span('', 'small text-muted', ['id' => 'ml-tracked-progress-label']))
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
        echo html_writer::start_div('d-flex flex-wrap gap-2 mt-2');
        if ($publishedurl) {
            echo html_writer::tag('p', get_string('narrationpublishedready', 'local_microlearning'), ['class' => 'mb-1 w-100']);
            echo html_writer::link($publishedurl, get_string('narrationopenpublished', 'local_microlearning'),
                ['class' => 'btn btn-sm btn-primary']);
        }
        if ($previewurl) {
            echo html_writer::link($previewurl, get_string('slideplayerpreview', 'local_microlearning'),
                ['class' => 'btn btn-sm ' . ($publishedurl ? 'btn-outline-primary' : 'btn-primary')]);
        }
        echo html_writer::link(narration_workspace::url('narration', $courseid),
            get_string('narrationjobs', 'local_microlearning'),
            ['class' => 'btn btn-sm btn-outline-secondary']);
        echo html_writer::end_div();
    } else if ($trackedjob->errorcode !== '') {
        echo html_writer::tag('p', get_string($trackedjob->errorcode, 'local_microlearning'), ['class' => 'mb-0 mt-1']);
    }
    echo html_writer::end_div();
    echo html_writer::end_div();
}

if ($reviewdraft && !empty($reviewdraft->ai_pending)) {
    // Stage 1.5: Live batched AI drafting progress bar with Cancel button.
    $totaldraftslides = is_array($reviewdraft->slides ?? null) ? count($reviewdraft->slides) : 0;
    echo html_writer::start_div('card border-primary my-4', [
        'id' => 'ml-ai-draft-progress',
        'data-endpoint' => $url->out(false),
        'data-sesskey' => sesskey(),
        'data-total' => $totaldraftslides,
        'data-batch-size' => 5,
        'data-redirect' => $url->out(false),
        'data-tpl-range' => get_string('quicklectureaidraftingrange', 'local_microlearning'),
        'data-tpl-done' => get_string('quicklectureaidraftingdone', 'local_microlearning'),
        'data-tpl-cancelled' => get_string('quicklectureaidraftingcancelled', 'local_microlearning'),
    ]);
    echo html_writer::start_div('card-header bg-primary text-white d-flex align-items-center gap-2');
    echo html_writer::tag('span', '', ['class' => 'spinner-border spinner-border-sm', 'role' => 'status', 'aria-hidden' => 'true']);
    echo html_writer::tag('strong', get_string('quicklectureaidraftingheading', 'local_microlearning'));
    echo html_writer::end_div();
    echo html_writer::start_div('card-body');
    echo html_writer::tag('p', s((string)($reviewdraft->title ?? '')), ['class' => 'fw-semibold mb-2']);
    echo html_writer::tag('p', get_string('quicklectureaidraftingrange', 'local_microlearning'), [
        'id' => 'ml-ai-draft-status',
        'class' => 'text-muted small mb-2',
    ]);
    echo html_writer::start_div('progress mb-3', ['style' => 'height: 22px;']);
    echo html_writer::tag('div', '5%', [
        'id' => 'ml-ai-draft-bar',
        'class' => 'progress-bar progress-bar-striped progress-bar-animated',
        'role' => 'progressbar',
        'style' => 'width: 5%;',
        'aria-valuenow' => '5',
        'aria-valuemin' => '0',
        'aria-valuemax' => '100',
    ]);
    echo html_writer::end_div();
    echo html_writer::tag('div', '', ['id' => 'ml-ai-draft-error', 'class' => 'alert alert-danger d-none py-2 small']);
    echo html_writer::start_div('d-flex flex-wrap gap-2');
    echo html_writer::tag('button', get_string('quicklectureaidraftingcancel', 'local_microlearning'), [
        'type' => 'button',
        'id' => 'ml-ai-draft-cancel',
        'class' => 'btn btn-sm btn-outline-secondary',
    ]);
    echo html_writer::tag('button', get_string('quicklectureaidraftingopen', 'local_microlearning'), [
        'type' => 'button',
        'id' => 'ml-ai-draft-open',
        'class' => 'btn btn-sm btn-primary d-none',
        'onclick' => 'document.getElementById("ml-ai-draft-cancel").click();',
    ]);
    echo html_writer::start_tag('form', ['method' => 'post', 'action' => $url->out(false), 'class' => 'd-inline']);
    echo html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'sesskey', 'value' => sesskey()]);
    echo html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'action', 'value' => 'discard']);
    echo html_writer::tag('button', get_string('quicklecturediscard', 'local_microlearning'), [
        'type' => 'submit',
        'class' => 'btn btn-sm btn-outline-danger',
    ]);
    echo html_writer::end_tag('form');
    echo html_writer::end_div();
    echo html_writer::end_div();
    echo html_writer::end_div();
} else if ($reviewdraft) {
    $drafttitle = (string)($reviewdraft->title ?? '');
    $draftscript = (string)($reviewdraft->script ?? '');
    $draftslides = (!empty($reviewdraft->slides) && is_array($reviewdraft->slides)) ? array_values($reviewdraft->slides) : [];
    $draftkey = (string)($reviewdraft->draftkey ?? '');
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

    // AI Re-prompt toolbar (all slides or selected slides) with quick preset chips and inline progress bar.
    if ($coreai && $draftslides) {
        echo html_writer::start_div('card bg-light border mb-4', [
            'id' => 'ml-reprompt-toolbar',
            'data-endpoint' => $url->out(false),
            'data-sesskey' => sesskey(),
            'data-batch-size' => 5,
            'data-tpl-range' => get_string('quicklecturerepromptrange', 'local_microlearning'),
            'data-tpl-done' => get_string('quicklecturerepromptdone', 'local_microlearning'),
            'data-tpl-noselection' => get_string('quicklecturerepromptnoselection', 'local_microlearning'),
            'data-tpl-noprompt' => get_string('quicklecturerepromptnoprompt', 'local_microlearning'),
        ]);
        echo html_writer::start_div('card-body py-3');
        echo html_writer::tag('label', get_string('quicklecturerepromptheading', 'local_microlearning'), [
            'for' => 'ml-reprompt-input',
            'class' => 'form-label fw-semibold small mb-1',
        ]);
        echo html_writer::empty_tag('input', [
            'type' => 'text',
            'id' => 'ml-reprompt-input',
            'class' => 'form-control form-control-sm mb-2',
            'maxlength' => 1000,
            'placeholder' => get_string('quicklecturerepromptplaceholder', 'local_microlearning'),
        ]);

        // Quick preset chips.
        $chips = [
            ['quicklecturechipshorterlabel', 'quicklecturechipshorter'],
            ['quicklecturechipexamplelabel', 'quicklecturechipexample'],
            ['quicklecturechipvietnameselabel', 'quicklecturechipvietnamese'],
            ['quicklecturechipfriendlylabel', 'quicklecturechipfriendly'],
        ];
        echo html_writer::start_div('d-flex flex-wrap gap-1 mb-2');
        foreach ($chips as [$labelkey, $promptkey]) {
            echo html_writer::tag('button', get_string($labelkey, 'local_microlearning'), [
                'type' => 'button',
                'class' => 'btn btn-sm btn-outline-secondary py-0 px-2 ml-prompt-chip',
                'data-prompt' => get_string($promptkey, 'local_microlearning'),
            ]);
        }
        echo html_writer::end_div();

        echo html_writer::start_div('d-flex flex-wrap align-items-center justify-content-between gap-2');
        echo html_writer::start_div('d-flex flex-wrap gap-2');
        echo html_writer::tag('button',
            get_string('quicklecturerepromptselected', 'local_microlearning') .
            ' (' . html_writer::span('0', '', ['id' => 'ml-selected-count']) . ')',
            [
                'type' => 'button',
                'id' => 'ml-reprompt-selected-btn',
                'class' => 'btn btn-sm btn-primary',
                'disabled' => 'disabled',
            ]
        );
        echo html_writer::tag('button', get_string('quicklecturerepromptall', 'local_microlearning'), [
            'type' => 'button',
            'id' => 'ml-reprompt-all-btn',
            'class' => 'btn btn-sm btn-outline-primary',
        ]);
        echo html_writer::end_div();

        echo html_writer::start_div('d-flex gap-2');
        echo html_writer::tag('button', get_string('quicklecturerepromptselectall', 'local_microlearning'), [
            'type' => 'button',
            'id' => 'ml-select-all-slides',
            'class' => 'btn btn-sm btn-link p-0 text-decoration-none',
        ]);
        echo html_writer::tag('button', get_string('quicklecturerepromptclearall', 'local_microlearning'), [
            'type' => 'button',
            'id' => 'ml-clear-all-slides',
            'class' => 'btn btn-sm btn-link p-0 text-decoration-none text-muted',
        ]);
        echo html_writer::end_div();
        echo html_writer::end_div();

        echo html_writer::start_div('d-none mt-3', ['id' => 'ml-reprompt-progress-wrap']);
        echo html_writer::start_div('d-flex justify-content-between align-items-center mb-1');
        echo html_writer::tag('span', '', ['id' => 'ml-reprompt-status', 'class' => 'small text-muted']);
        echo html_writer::tag('button', get_string('quicklecturerepromptcancel', 'local_microlearning'), [
            'type' => 'button',
            'id' => 'ml-reprompt-cancel',
            'class' => 'btn btn-sm btn-outline-danger py-0 px-2',
        ]);
        echo html_writer::end_div();
        echo html_writer::start_div('progress', ['style' => 'height: 18px;']);
        echo html_writer::tag('div', '0%', [
            'id' => 'ml-reprompt-bar',
            'class' => 'progress-bar progress-bar-striped progress-bar-animated',
            'role' => 'progressbar',
            'style' => 'width: 0%;',
        ]);
        echo html_writer::end_div();
        echo html_writer::end_div();

        echo html_writer::tag('div', '', ['id' => 'ml-reprompt-alert', 'class' => 'alert d-none mt-2 mb-0 py-2 small']);
        echo html_writer::end_div();
        echo html_writer::end_div();
    }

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

    if ($draftslides) {
        $totalchars = 0;
        foreach ($draftslides as $sitem) {
            $totalchars += core_text::strlen((string)($sitem['script'] ?? ''));
        }
        $totaltpl = get_string('quicklectureslidescount', 'local_microlearning', (object)[
            'slides' => '{slides}',
            'chars' => '{chars}',
        ]);
        echo html_writer::tag('p', get_string('quicklectureslidescount', 'local_microlearning', (object)[
            'slides' => count($draftslides),
            'chars' => $totalchars,
        ]), [
            'id' => 'ml-review-total-summary',
            'data-tpl' => $totaltpl,
            'class' => 'small fw-semibold text-primary mb-3',
        ]);

        $charcounttpl = get_string('quicklecturecharcount', 'local_microlearning', '{chars}');
        foreach ($draftslides as $idx => $sitem) {
            $num = $idx + 1;
            $stitle = trim((string)($sitem['title'] ?? ''));
            $sourcetext = trim((string)($sitem['source_text'] ?? ''));
            $sscript = (string)($sitem['script'] ?? '');
            $cardpoints = is_array($sitem['card_points'] ?? null) ? $sitem['card_points'] : [];
            $needsreview = !empty($sitem['needs_review']) || ($sscript !== '' && narration_ai::is_likely_english_only($sscript));
            $imgfile = trim((string)($sitem['image_filename'] ?? ''));
            $imgurl = $imgfile !== '' ? slide_deck::draft_image_url($context, $USER->id, $draftkey, $imgfile) : '';

            $cardclasses = 'card mb-3 border ml-review-slide-card' . ($needsreview ? ' border-warning' : '');
            echo html_writer::start_div($cardclasses, ['data-slide-index' => $idx]);
            echo html_writer::start_div('card-header bg-light py-2 d-flex flex-wrap justify-content-between align-items-center gap-2');

            $heading = $stitle !== ''
                ? get_string('slideplayerheadingwithname', 'local_microlearning', (object)['num' => $num, 'title' => $stitle])
                : get_string('slideplayerheading', 'local_microlearning', $num);

            echo html_writer::start_div('d-flex align-items-center gap-2');
            if ($coreai) {
                $cbid = 'ml-select-slide-' . $idx;
                echo html_writer::empty_tag('input', [
                    'type' => 'checkbox',
                    'id' => $cbid,
                    'value' => (string)$idx,
                    'class' => 'form-check-input mt-0 ml-slide-select-cb',
                    'checked' => $needsreview ? 'checked' : null,
                ]);
                echo html_writer::tag('label', s($heading), ['for' => $cbid, 'class' => 'fw-semibold small mb-0']);
            } else {
                echo html_writer::tag('strong', s($heading), ['class' => 'small']);
            }
            echo html_writer::tag('span', get_string('quicklectureslideneedsreview', 'local_microlearning'), [
                'class' => 'badge text-bg-warning ml-slide-review-badge' . ($needsreview ? '' : ' d-none'),
            ]);
            echo html_writer::end_div();

            echo html_writer::tag('span',
                get_string('quicklecturecharcount', 'local_microlearning', core_text::strlen($sscript)),
                ['class' => 'small text-muted ml-slide-charcount', 'data-tpl' => $charcounttpl]
            );
            echo html_writer::end_div();

            echo html_writer::start_div('card-body');
            echo html_writer::start_div('row g-3 align-items-start');

            // Left column: rendered PNG/JPEG for PDF/PPTX, or editable Slide Card (title + 3-5 key points) for DOCX/TXT.
            echo html_writer::start_div('col-md-5');
            if ($imgurl !== '') {
                echo html_writer::empty_tag('img', [
                    'src' => $imgurl,
                    'alt' => $heading,
                    'class' => 'img-fluid rounded border shadow-sm w-100',
                    'style' => 'max-height:240px;object-fit:contain;background:#18202c;',
                    'loading' => $idx < 3 ? 'eager' : 'lazy',
                ]);
            } else {
                $titleinputid = 'ml-review-slidetitle-' . $idx;
                $pointsinputid = 'ml-review-slidepoints-' . $idx;
                $pointstext = $cardpoints
                    ? implode("\n", $cardpoints)
                    : core_text::substr($sourcetext, 0, 500);

                echo html_writer::start_div('p-2 rounded border bg-light');
                echo html_writer::tag('label', get_string('quicklectureslidecardtitle', 'local_microlearning'), [
                    'for' => $titleinputid,
                    'class' => 'form-label small fw-semibold mb-1',
                ]);
                echo html_writer::empty_tag('input', [
                    'type' => 'text',
                    'id' => $titleinputid,
                    'name' => 'slidetitle[' . $idx . ']',
                    'value' => $stitle,
                    'maxlength' => 200,
                    'class' => 'form-control form-control-sm mb-2 ml-slide-title-input',
                ]);
                echo html_writer::tag('label', get_string('quicklectureslidecardpoints', 'local_microlearning'), [
                    'for' => $pointsinputid,
                    'class' => 'form-label small fw-semibold mb-1',
                ]);
                echo html_writer::tag('textarea', s($pointstext), [
                    'id' => $pointsinputid,
                    'name' => 'slidepoints[' . $idx . ']',
                    'rows' => 4,
                    'class' => 'form-control form-control-sm ml-slide-points-input',
                    'placeholder' => get_string('quicklectureslidecardpointsph', 'local_microlearning'),
                ]);
                echo html_writer::end_div();
            }
            echo html_writer::end_div();

            // Right column: editable narration script for this slide.
            echo html_writer::start_div('col-md-7');
            $textareaid = 'ml-review-slide-' . $idx;
            echo html_writer::tag('label', get_string('quicklectureslidelabel', 'local_microlearning', $num), [
                'for' => $textareaid,
                'class' => 'form-label small fw-semibold mb-1',
            ]);
            echo html_writer::tag('textarea', s($sscript), [
                'id' => $textareaid,
                'name' => 'slidescript[' . $idx . ']',
                'rows' => 5,
                'class' => 'form-control ml-slide-script-input',
                'placeholder' => get_string('quicklectureslideplaceholder', 'local_microlearning'),
            ]);
            echo html_writer::end_div();

            echo html_writer::end_div();
            echo html_writer::end_div();
            echo html_writer::end_div();
        }
    } else {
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
    }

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
    echo html_writer::div('', 'd-none', [
        'id' => 'ml-upload-progress-config',
        'data-step-text' => get_string('quicklectureextractingstep', 'local_microlearning'),
        'data-wait-hint' => get_string('quicklectureextractinghint', 'local_microlearning'),
    ]);
    $form->display();
}

$qljsrev = filemtime(__DIR__ . '/quick_lecture.js');
echo html_writer::tag('script', '', [
    'src' => (new moodle_url('/local/microlearning/quick_lecture.js', ['v' => $qljsrev]))->out(false),
    'defer' => 'defer',
]);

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
        'preview' => get_string('slideplayerpreview', 'local_microlearning'),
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
        '  var prog=document.getElementById("ml-tracked-progress-label");' .
        '  var body=document.getElementById("ml-tracked-status-body");' .
        '  var badge=document.querySelector("[data-job-badge=\""+jobId+"\"]");' .
        '  if(label&&data.statuslabel){label.textContent=data.statuslabel;}' .
        '  if(prog){prog.textContent=data.progresslabel?(" ("+data.progresslabel+")"):"";}' .
        '  if(badge&&data.statuslabel){' .
        '    badge.textContent=data.statuslabel;' .
        '    var map={queued:"secondary",running:"info",done:"success",failed:"danger"};' .
        '    badge.className="badge text-bg-"+(map[data.status]||"secondary");' .
        '  }' .
        '  if(data.status==="done"){' .
        '    stop();' .
        '    if(prog){prog.textContent="";}' .
        '    if(box){box.className="alert alert-success my-3";}' .
        '    if(body){' .
        '      body.textContent="";' .
        '      if(data.audiourl){' .
        '        var audio=document.createElement("audio");' .
        '        audio.src=data.audiourl;audio.controls=true;audio.preload="none";audio.className="w-100 my-2";' .
        '        body.appendChild(audio);' .
        '      }' .
        '      var actions=document.createElement("div");actions.className="d-flex flex-wrap gap-2 mt-2";' .
        '      if(data.publishedurl){' .
        '        var p=document.createElement("p");p.className="mb-1 w-100";p.textContent=str.publishedready;body.appendChild(p);' .
        '        var open=document.createElement("a");open.href=data.publishedurl;open.className="btn btn-sm btn-primary";open.textContent=str.openpublished;actions.appendChild(open);' .
        '      }' .
        '      if(data.previewurl){' .
        '        var prev=document.createElement("a");prev.href=data.previewurl;prev.className="btn btn-sm "+(data.publishedurl?"btn-outline-primary":"btn-primary");prev.textContent=str.preview;actions.appendChild(prev);' .
        '      }' .
        '      if(data.audiourl){' .
        '        var dl=document.createElement("a");dl.href=data.audiourl;dl.download="narration.wav";dl.className="btn btn-sm btn-outline-secondary";dl.textContent=str.download;actions.appendChild(dl);' .
        '      }' .
        '      var ref=document.createElement("a");ref.href=refreshUrl;ref.className="btn btn-sm btn-outline-secondary";ref.textContent=str.refresh;actions.appendChild(ref);' .
        '      body.appendChild(actions);' .
        '    }' .
        '  }else if(data.status==="failed"){' .
        '    stop();' .
        '    if(prog){prog.textContent="";}' .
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
        'timer=window.setInterval(tick,5000);' .
        '})();'
    );
}

echo $OUTPUT->footer();
