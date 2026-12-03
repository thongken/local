<?php
require_once(__DIR__ . '/../../config.php');

use local_pdfquiz\local\practice_progress;
use local_pdfquiz\local\practice_questions;

$id = required_param('id', PARAM_INT);
$page = max(0, optional_param('page', 0, PARAM_INT));
$perpage = 50;
$cm = get_coursemodule_from_id('page', $id, 0, false, MUST_EXIST);
$course = get_course($cm->course);
require_login($course, false, $cm);
$context = context_module::instance($id);
require_capability('mod/page:view', $context);
require_capability(practice_progress::REPORT_CAPABILITY, $context);

$lecture = $DB->get_record('page', ['id' => $cm->instance], 'id, name, content', MUST_EXIST);
if (!practice_questions::is_lecture($lecture->content)) {
    throw new moodle_exception('lectureunavailable', 'local_pdfquiz');
}
$questions = practice_questions::from_html($lecture->content);
$questioncount = count($questions);
$lectureurl = new moodle_url('/mod/page/view.php', ['id' => $id]);
$title = get_string('practiceprogress', 'local_pdfquiz');
$PAGE->set_url('/local/pdfquiz/lecture_progress.php', ['id' => $id]);
$PAGE->set_context($context);
$PAGE->set_pagelayout('incourse');
$PAGE->set_title($title);
$PAGE->set_heading(format_string($course->fullname));
$PAGE->navbar->add(format_string($lecture->name), $lectureurl);
$PAGE->navbar->add($title);

$report = practice_progress::report($course, $context, $questions, $page, $perpage);

echo $OUTPUT->header();
echo $OUTPUT->heading($title);
echo html_writer::tag('p', html_writer::link($lectureurl, format_string($lecture->name)));
if (!$questioncount) {
    echo $OUTPUT->notification(get_string('practicenoquestions', 'local_pdfquiz'), 'info', false);
} else if (!$report['students']) {
    echo $OUTPUT->notification(get_string('practicenostudents', 'local_pdfquiz'), 'info', false);
} else {
    $table = new html_table();
    $table->head = [
        get_string('practicestudent', 'local_pdfquiz'),
        get_string('practiceanswered', 'local_pdfquiz'),
        get_string('practicecorrectcount', 'local_pdfquiz'),
        get_string('practicestatus', 'local_pdfquiz'),
        get_string('practicelastchange', 'local_pdfquiz'),
    ];
    foreach ($report['students'] as $student) {
        $answered = $student->answered;
        $status = match (true) {
            $answered === 0 => 'practicenotstarted',
            $answered === $questioncount => 'practicecomplete',
            default => 'practiceinprogress',
        };
        $profile = new moodle_url('/user/view.php', ['id' => $student->id, 'course' => $course->id]);
        $table->data[] = [
            html_writer::link($profile, s(fullname($student))),
            get_string('practicefraction', 'local_pdfquiz', (object)['done' => $answered, 'total' => $questioncount]),
            (string)$student->correct,
            get_string($status, 'local_pdfquiz'),
            $answered ? userdate($student->timemodified) : '—',
        ];
    }
    echo html_writer::div(html_writer::table($table), 'table-responsive');
    echo $OUTPUT->paging_bar($report['total'], $report['page'], $perpage, $PAGE->url);
}
echo $OUTPUT->footer();
