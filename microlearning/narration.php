<?php
use local_microlearning\local\course_publisher;
use local_microlearning\local\narration_service;
use local_microlearning\local\narration_workspace;
use local_microlearning\local\slide_deck;
use local_microlearning\local\speech_client;

require_once(__DIR__ . '/../../config.php');

$courseid = required_param('courseid', PARAM_INT);
$context = narration_workspace::authorise($courseid);
$url = narration_workspace::setup('narration', $context);
$page = max(0, min(1000000, optional_param('page', 0, PARAM_INT)));

// Sync running/queued jobs and pending course publications on page load.
narration_service::sync_active_jobs($courseid, $USER->id);

$error = '';
$action = data_submitted() ? optional_param('action', '', PARAM_ALPHA) : '';
if (in_array($action, ['retry', 'delete', 'publish'], true)) {
    require_sesskey();
    $id = required_param('jobid', PARAM_INT);
    try {
        if ($action === 'publish') {
            $sectionnum = optional_param('sectionnum', 0, PARAM_INT);
            narration_service::publish_job($context, $USER->id, $id, $sectionnum);
            redirect(new moodle_url($url, ['page' => $page]), get_string('narrationpublished', 'local_microlearning'));
        }
        if ($action === 'retry') {
            narration_service::retry($courseid, $USER->id, $id);
            redirect(new moodle_url($url, ['page' => $page]), get_string('narrationstarted', 'local_microlearning'));
        }
        narration_service::delete($context, $USER->id, $id);
        redirect(new moodle_url($url, ['page' => $page]), get_string('narrationdeleted', 'local_microlearning'));
    } catch (moodle_exception $e) {
        $error = $e->getMessage();
    }
}

$sections = course_publisher::get_course_sections($courseid);
$canpublish = has_capability('moodle/course:manageactivities', $context);

echo $OUTPUT->header();
echo narration_workspace::tabs('narration', $courseid);

echo html_writer::start_div('d-flex flex-wrap justify-content-between align-items-center gap-2 mt-4 mb-2');
echo $OUTPUT->heading(get_string('narrationjobs', 'local_microlearning'), 2, 'mb-0');
echo html_writer::start_div('d-flex flex-wrap gap-2');
echo html_writer::link(narration_workspace::url('quick_lecture', $courseid),
    get_string('narrationquick', 'local_microlearning'), ['class' => 'btn btn-primary']);
echo html_writer::link(new moodle_url($url, ['page' => $page]),
    get_string('narrationrefresh', 'local_microlearning'), ['class' => 'btn btn-outline-secondary']);
echo html_writer::end_div();
echo html_writer::end_div();
echo html_writer::tag('p', get_string('narrationjobshelp', 'local_microlearning'), ['class' => 'text-muted']);

if (!speech_client::health()) {
    echo $OUTPUT->notification(get_string('speechunavailable', 'local_microlearning'),
        \core\output\notification::NOTIFY_WARNING);
}
if ($error !== '') {
    echo $OUTPUT->notification(s($error), \core\output\notification::NOTIFY_ERROR);
}

$jobs = narration_service::jobs($courseid, $USER->id, $page);
$statuses = ['queued' => 'secondary', 'running' => 'info', 'done' => 'success', 'failed' => 'danger'];
foreach ($jobs as $job) {
    $publishedurl = course_publisher::get_published_url((int)$job->id);
    $hasdeck = $job->status === 'done' && slide_deck::load_deck($context, (int)$job->id, slide_deck::DECK_AREA) !== null;
    $previewurl = $hasdeck
        ? new moodle_url('/local/microlearning/lecture.php', ['courseid' => $courseid, 'id' => $job->id])
        : null;
    $progress = in_array($job->status, ['queued', 'running'], true)
        ? narration_service::get_job_progress((int)$job->id)
        : null;

    echo html_writer::start_tag('article', ['class' => 'card mb-3']);
    echo html_writer::start_div('card-body');
    echo html_writer::start_div('d-flex flex-wrap justify-content-between align-items-center gap-2');
    echo $OUTPUT->heading(s($job->title), 3, 'h5 mb-0');
    echo html_writer::start_div('d-flex align-items-center gap-2');
    if ($progress) {
        echo html_writer::tag('span',
            get_string('quicklectureslideprogress', 'local_microlearning', (object)$progress),
            ['class' => 'small text-muted']
        );
    }
    echo html_writer::tag('span', get_string('narrationstatus' . $job->status, 'local_microlearning'), [
        'class' => 'badge text-bg-' . $statuses[$job->status],
    ]);
    echo html_writer::end_div();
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
            'preload' => 'none',
            'controls' => true,
            'class' => 'w-100 mb-2',
        ]);
    }

    echo html_writer::start_div('d-flex flex-wrap align-items-center gap-2 mt-2');
    if ($job->status === 'done') {
        if ($publishedurl) {
            echo html_writer::link($publishedurl, get_string('narrationopenpublished', 'local_microlearning'),
                ['class' => 'btn btn-sm btn-primary']);
        } else if ($canpublish) {
            echo html_writer::start_tag('form', [
                'method' => 'post',
                'action' => (new moodle_url($url, ['page' => $page]))->out(false),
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
        if ($previewurl) {
            echo html_writer::link($previewurl, get_string('slideplayerpreview', 'local_microlearning'),
                ['class' => 'btn btn-sm btn-outline-primary']);
        }
        echo html_writer::link($audio, get_string('narrationdownload', 'local_microlearning'),
            ['download' => narration_service::AUDIO_FILENAME, 'class' => 'btn btn-sm btn-outline-secondary']);
    } else if ($job->status === 'failed') {
        $retry = new moodle_url($url, ['action' => 'retry', 'jobid' => $job->id, 'sesskey' => sesskey()]);
        echo $OUTPUT->single_button($retry, get_string('narrationretry', 'local_microlearning'), 'post');
    }

    $delete = new moodle_url($url, ['action' => 'delete', 'jobid' => $job->id, 'sesskey' => sesskey()]);
    $button = new \core\output\single_button($delete, get_string('delete'), 'post');
    $button->add_confirm_action(get_string('narrationdeleteconfirm', 'local_microlearning'));
    echo $OUTPUT->render($button);
    echo html_writer::end_div();
    echo html_writer::end_div();
    echo html_writer::end_tag('article');
}

if (!$jobs && $page === 0) {
    echo html_writer::start_div('alert alert-light border text-center py-4 my-3');
    echo html_writer::tag('p', get_string('narrationemptylist', 'local_microlearning'), ['class' => 'mb-3']);
    echo html_writer::link(narration_workspace::url('quick_lecture', $courseid),
        get_string('narrationquick', 'local_microlearning'), ['class' => 'btn btn-primary']);
    echo html_writer::end_div();
}

echo $OUTPUT->paging_bar(narration_service::count_jobs($courseid, $USER->id), $page, 15, $url);
echo $OUTPUT->footer();
