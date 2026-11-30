<?php
require_once(__DIR__ . '/../../config.php');

use local_pdfquiz\local\lecture_cards;
use local_pdfquiz\local\lecture_library;
use local_pdfquiz\local\pdf_client;
use local_pdfquiz\local\pdf_source;
use local_pdfquiz\local\student_navigation;

require_login();
$systemcontext = context_system::instance();
require_capability('local/pdfquiz:use', $systemcontext);

$cmid = optional_param('id', 0, PARAM_INT);
$title = get_string('lecturestudentnav', 'local_pdfquiz');
$libraryurl = new moodle_url(student_navigation::LECTURE_PATH);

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

    $PAGE->set_url(new moodle_url($libraryurl, ['id' => $cm->id]));
    $PAGE->set_title($cm->get_formatted_name());
    $PAGE->set_heading($course->fullname);
    $PAGE->set_pagelayout('incourse');
    $PAGE->navbar->add($title, $libraryurl);
    $PAGE->activityheader->set_description('');
    $content = file_rewrite_pluginfile_urls($page->content, 'pluginfile.php', $context->id, 'mod_page', 'content', $page->revision);
    // The native Page viewer uses the same formatting options for author-provided HTML.
    $content = format_text($content, $page->contentformat, ['context' => $context, 'noclean' => true, 'overflowdiv' => true]);
    lecture_cards::require_legacy_assets($content);

    echo $OUTPUT->header();
    echo html_writer::link($libraryurl, get_string('lecturebacktolibrary', 'local_pdfquiz'), ['class' => 'btn btn-link px-0 mb-2']);
    if (!$PAGE->activityheader->is_title_allowed()) {
        echo $OUTPUT->heading($cm->get_formatted_name(), 2);
    }
    echo $content;
    echo $OUTPUT->footer();
    return;
}

$PAGE->set_context($systemcontext);
$PAGE->set_url($libraryurl);
$PAGE->set_title($title);
$PAGE->set_heading($title);

$PAGE->requires->js_call_amd('local_pdfquiz/personalpdf', 'init', [[
    'outputType' => 'lecture',
    'processUrl' => (new moodle_url('/local/pdfquiz/process_pdf.php'))->out(false),
    'sesskey' => sesskey(),
    'maxFileBytes' => min(pdf_source::max_bytes(), get_max_upload_file_size($CFG->maxbytes)),
    'maxPages' => pdf_client::max_pages(),
    'defaultModel' => pdf_client::default_model(),
    'hasSystemKey' => pdf_client::has_system_key(),
    'allowUserKey' => pdf_client::allow_user_key(),
    'sources' => pdf_source::user_choices(),
]]);

echo $OUTPUT->header();
echo html_writer::start_div('row g-4');
echo html_writer::start_div('col-xl-7');
echo $OUTPUT->heading(get_string('lectureselfstudy', 'local_pdfquiz'), 2, 'h4 mb-3');
echo html_writer::div('', 'pdfquiz-app', ['id' => 'pdfquiz-personal-app']);
echo html_writer::tag('noscript', get_string('nojs', 'local_pdfquiz'));
echo html_writer::end_div();
echo html_writer::start_div('col-xl-5');
echo $OUTPUT->heading(get_string('lecturecoursepublished', 'local_pdfquiz'), 2, 'h4 mb-3');
$lectures = lecture_library::for_user();
if (!$lectures) {
    echo html_writer::div(get_string('lecturenocoursepublished', 'local_pdfquiz'), 'text-muted');
}
foreach ($lectures as $cm) {
    $url = new moodle_url($libraryurl, ['id' => $cm->id]);
    echo html_writer::start_tag('article', ['class' => 'card mb-3']);
    echo html_writer::start_div('card-body');
    echo html_writer::tag('p', format_string($cm->get_course()->fullname), ['class' => 'small text-muted mb-1']);
    echo html_writer::tag('h3', html_writer::link($url, $cm->get_formatted_name(), ['class' => 'stretched-link']), [
        'class' => 'h5 mb-0',
    ]);
    echo html_writer::end_div();
    echo html_writer::end_tag('article');
}
echo html_writer::end_div();
echo html_writer::end_div();
echo $OUTPUT->footer();
