<?php

use local_microlearning\local\study_assistant;

require_once(__DIR__ . '/../../config.php');

require_login();
$context = context_system::instance();
$canusemicrolearning = has_capability('local/microlearning:use', $context);
$canusepdfquiz = study_assistant::can_use_pdfquiz();
if (!$canusemicrolearning && !$canusepdfquiz) {
    require_capability('local/microlearning:use', $context);
}

$islecture = optional_param('output', 'quiz', PARAM_ALPHA) === 'lecture';
$title = get_string($islecture ? 'lecturestudentnav' : 'studentnav', 'local_microlearning');
$PAGE->set_context($context);
$PAGE->set_url(study_assistant::url($islecture));
$PAGE->set_title($title);
$PAGE->set_heading($title);

$tools = [];
if ($canusemicrolearning) {
    foreach (['audio', 'record'] as $kind) {
        $toolurl = new moodle_url('/local/microlearning/' . $kind . '.php', $islecture ? ['output' => 'lecture'] : []);
        $tools[] = [$toolurl, $kind . ($islecture ? '_lecture' : ''), 'local_microlearning'];
    }
}
if ($canusepdfquiz) {
    $tools[] = $islecture
        ? [new moodle_url('/local/pdfquiz/lecture_support.php', ['source' => 'pdf']), 'pdf_lecture', 'local_pdfquiz']
        : [new moodle_url('/local/pdfquiz/pdf.php'), 'pdf', 'local_pdfquiz'];
}

echo $OUTPUT->header();
echo html_writer::start_div('row row-cols-1 row-cols-md-2 row-cols-xl-3 g-3 mb-3');
foreach ($tools as [$page, $key, $component]) {
    echo html_writer::start_div('col');
    echo html_writer::start_div('card h-100');
    echo html_writer::start_div('card-body d-flex flex-column align-items-start');
    echo html_writer::tag('h2', get_string($key . '_title', $component), ['class' => 'card-title h4']);
    echo html_writer::tag('p', get_string($key . '_desc', $component), ['class' => 'card-text']);
    echo html_writer::link($page,
        get_string('open', $component), ['class' => 'btn btn-primary stretched-link mt-auto']);
    echo html_writer::end_div() . html_writer::end_div() . html_writer::end_div();
}
echo html_writer::end_div();
$historyparams = $islecture ? ['output' => 'lecture'] : [];
echo html_writer::start_div('d-flex flex-wrap gap-2');
if ($canusemicrolearning) {
    echo html_writer::link(new moodle_url('/local/microlearning/history.php', $historyparams),
        get_string('studyhistoryaudio', 'local_microlearning'), ['class' => 'btn btn-secondary']);
}
if ($canusepdfquiz) {
    echo html_writer::link(new moodle_url('/local/pdfquiz/history.php', $historyparams),
        get_string('studyhistorypdf', 'local_microlearning'), ['class' => 'btn btn-secondary']);
}
echo html_writer::end_div();
echo $OUTPUT->footer();
