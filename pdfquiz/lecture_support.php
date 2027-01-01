<?php
require_once(__DIR__ . '/../../config.php');

use local_microlearning\local\study_assistant;
use local_pdfquiz\local\lecture_cards;
use local_pdfquiz\local\lecture_library;
use local_pdfquiz\local\pdf_client;
use local_pdfquiz\local\pdf_source;
use local_pdfquiz\local\student_navigation;

require_login();
$cmid = optional_param('id', 0, PARAM_INT);
$source = optional_param('source', '', PARAM_ALPHA);
$hassharedhome = student_navigation::has_shared_lecture_home();
$backurl = $hassharedhome ? study_assistant::url(true) : new moodle_url(student_navigation::LECTURE_PATH);
if ($hassharedhome && !$cmid && $source === '') {
    redirect($backurl);
}

$systemcontext = context_system::instance();
require_capability('local/pdfquiz:use', $systemcontext);

$title = get_string('lecturestudentnav', 'local_pdfquiz');

if ($cmid) {
    $cm = lecture_library::for_user($cmid)[$cmid] ?? null;
    if (!$cm) {
        throw new moodle_exception('lectureunavailable', 'local_pdfquiz');
    }

    require_once($CFG->dirroot . '/mod/page/lib.php');
    require_once($CFG->libdir . '/completionlib.php');
    require_once($CFG->libdir . '/filelib.php');
    $course = get_course($cm->course);
    require_login($course, false, $cm);
    $context = context_module::instance($cm->id);
    $page = $DB->get_record('page', ['id' => $cm->instance], '*', MUST_EXIST);
    page_view($page, $course, $cm, $context);

    $PAGE->set_url(student_navigation::LECTURE_PATH, ['id' => $cm->id]);
    $PAGE->set_title($cm->get_formatted_name());
    $PAGE->set_heading($course->fullname);
    $PAGE->set_pagelayout('incourse');
    $PAGE->navbar->add($title, $backurl);
    $PAGE->activityheader->set_description('');
    $content = file_rewrite_pluginfile_urls($page->content, 'pluginfile.php', $context->id, 'mod_page', 'content', $page->revision);
    // The native Page viewer uses the same formatting options for author-provided HTML.
    $content = format_text($content, $page->contentformat, ['context' => $context, 'noclean' => true, 'overflowdiv' => true]);
    lecture_cards::require_assets($content, ['selector' => '#pdfquiz-course-lecture']
        + lecture_cards::course_options($cm->id, $page->content));

    echo $OUTPUT->header();
    echo html_writer::link($backurl, get_string('lecturebacktolibrary', 'local_pdfquiz'), ['class' => 'btn btn-link px-0 mb-2']);
    if (!$PAGE->activityheader->is_title_allowed()) {
        echo $OUTPUT->heading($cm->get_formatted_name(), 2);
    }
    echo html_writer::div($content, '', ['id' => 'pdfquiz-course-lecture']);
    echo $OUTPUT->footer();
    return;
}

$PAGE->set_context($systemcontext);
$PAGE->set_url(student_navigation::LECTURE_PATH, ['source' => 'pdf']);
$title = get_string('lectureselfstudy', 'local_pdfquiz');
$PAGE->set_title($title);
$PAGE->set_heading($title);

$PAGE->requires->js_call_amd('local_pdfquiz/personalpdf', 'init', [[
    'userid' => (int)$USER->id,
    'outputType' => 'lecture',
    'processUrl' => (new moodle_url('/local/pdfquiz/process_pdf.php'))->out(false),
    'viewBaseUrl' => (new moodle_url('/local/pdfquiz/view.php'))->out(false),
    'sesskey' => sesskey(),
    'maxFileBytes' => min(pdf_source::max_bytes(), get_max_upload_file_size($CFG->maxbytes)),
    'maxFiles' => pdf_source::max_upload_files(),
    'maxPages' => pdf_client::max_pages(),
    'defaultModel' => pdf_client::default_model(),
    'hasSystemKey' => pdf_client::has_system_key(),
    'allowUserKey' => pdf_client::allow_user_key(),
    'sources' => pdf_source::user_choices(),
]]);

echo $OUTPUT->header();
if ($hassharedhome) {
    echo html_writer::link($backurl, get_string('lecturebacktolibrary', 'local_pdfquiz'), ['class' => 'btn btn-link px-0 mb-2']);
} else {
    echo html_writer::link(new moodle_url('/local/pdfquiz/history.php', ['output' => 'lecture']),
        get_string('lecturehistory', 'local_pdfquiz'), ['class' => 'btn btn-secondary mb-3']);
}
echo html_writer::div('', 'pdfquiz-app', ['id' => 'pdfquiz-personal-app']);
echo html_writer::tag('noscript', get_string('nojs', 'local_pdfquiz'));
echo $OUTPUT->footer();
