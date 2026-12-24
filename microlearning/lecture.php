<?php
use local_microlearning\local\course_publisher;
use local_microlearning\local\narration_service;
use local_microlearning\local\narration_workspace;
use local_microlearning\local\slide_deck;

require_once(__DIR__ . '/../../config.php');

$courseid = required_param('courseid', PARAM_INT);
$jobid = required_param('id', PARAM_INT);

if ($courseid === (int)SITEID) {
    throw new moodle_exception('invalidcourseid');
}
$course = get_course($courseid);
require_login($course, false);
$context = context_course::instance($courseid);

$job = $DB->get_record(narration_service::JOBS, ['id' => $jobid, 'courseid' => $courseid, 'status' => 'done']);
if (!$job) {
    throw new moodle_exception('narrationnotfound', 'local_microlearning');
}

$isowner = ((int)$job->userid === (int)$USER->id) && has_capability(narration_workspace::CAPABILITY, $context);
$publishedcmid = course_publisher::get_published_cmid($jobid);
$canviewpublished = false;
if ($publishedcmid > 0 && (is_enrolled($context, $USER->id, '', true) || has_capability('moodle/course:view', $context))) {
    $modinfo = get_fast_modinfo($course);
    $canviewpublished = isset($modinfo->cms[$publishedcmid]) && $modinfo->cms[$publishedcmid]->uservisible;
}

if (!$isowner && !$canviewpublished) {
    throw new moodle_exception('noaccess', 'local_microlearning');
}

$area = $canviewpublished && !$isowner ? course_publisher::PUBLISHED_AREA : slide_deck::DECK_AREA;
$deck = slide_deck::load_deck($context, $jobid, $area);
if (!$deck && $canviewpublished) {
    $area = course_publisher::PUBLISHED_AREA;
    $deck = slide_deck::load_deck($context, $jobid, $area);
}
if (!$deck) {
    throw new moodle_exception('narrationnotfound', 'local_microlearning');
}

$url = new moodle_url('/local/microlearning/lecture.php', ['courseid' => $courseid, 'id' => $jobid]);
$PAGE->set_context($context);
$PAGE->set_url($url);
$PAGE->set_pagelayout('incourse');
$PAGE->set_title($job->title);
$PAGE->set_heading($course->fullname);

$cssrev = filemtime(__DIR__ . '/slide_player.css');
$jsrev = filemtime(__DIR__ . '/slide_player.js');
$PAGE->requires->css(new moodle_url('/local/microlearning/slide_player.css', ['v' => $cssrev]));

$downloadurl = null;
if ($isowner) {
    $downloadarea = $area === course_publisher::PUBLISHED_AREA ? course_publisher::PUBLISHED_AREA : narration_service::AUDIO_AREA;
    $downloadfile = $area === course_publisher::PUBLISHED_AREA ? course_publisher::PUBLISHED_FILENAME : narration_service::AUDIO_FILENAME;
    $downloadurl = moodle_url::make_pluginfile_url(
        $context->id,
        'local_microlearning',
        $downloadarea,
        $jobid,
        '/',
        $downloadfile,
        true
    )->out(false);
}

echo $OUTPUT->header();
echo html_writer::start_div('d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3');
echo $OUTPUT->heading(s($job->title), 2, 'mb-0');
if ($isowner) {
    echo html_writer::link(
        narration_workspace::url('quick_lecture', $courseid),
        get_string('back', 'local_microlearning'),
        ['class' => 'btn btn-sm btn-outline-secondary']
    );
}
echo html_writer::end_div();

echo slide_deck::render_interactive_deck($context, $jobid, $deck, $area, $downloadurl);
echo html_writer::tag('script', '', [
    'src' => (new moodle_url('/local/microlearning/slide_player.js', ['v' => $jsrev]))->out(false),
    'defer' => 'defer',
]);
echo $OUTPUT->footer();
