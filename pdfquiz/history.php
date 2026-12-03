<?php
require_once(__DIR__ . '/../../config.php');

use local_microlearning\local\study_assistant;
use local_pdfquiz\local\practice_progress;
use local_pdfquiz\local\student_navigation;

require_login();
$context = context_system::instance();
require_capability('local/pdfquiz:use', $context);

$islecture = optional_param('output', 'quiz', PARAM_ALPHA) === 'lecture';
$urlparams = $islecture ? ['output' => 'lecture'] : [];
$conditions = ['userid' => $USER->id, 'outputtype' => $islecture ? 'lecture' : 'quiz'];
$perpage = $islecture ? 30 : 200;
$page = $islecture ? max(0, optional_param('page', 0, PARAM_INT)) : 0;
$title = get_string($islecture ? 'lecturehistory' : 'history', 'local_pdfquiz');
$PAGE->set_context($context);
$PAGE->set_url('/local/pdfquiz/history.php', $urlparams);
$PAGE->set_title($title);
$PAGE->set_heading($title);

$delete = optional_param('delete', 0, PARAM_INT);
if ($delete && $_SERVER['REQUEST_METHOD'] === 'POST') {
    require_sesskey();
    if ($islecture) {
        practice_progress::delete_personal('pdf', $delete, $USER->id);
    } else {
        $DB->delete_records('local_pdfquiz_items', ['id' => $delete] + $conditions);
    }
    redirect($PAGE->url, get_string('deleted', 'local_pdfquiz'), null,
        \core\output\notification::NOTIFY_SUCCESS);
}

$total = $islecture ? $DB->count_records('local_pdfquiz_items', $conditions) : 0;
$page = min($page, max(0, (int)ceil($total / $perpage) - 1));
$items = $DB->get_records(
    'local_pdfquiz_items',
    $conditions,
    'timecreated DESC, id DESC',
    'id, title, visibility, pagecount, timecreated',
    $page * $perpage,
    $perpage,
);

echo $OUTPUT->header();
if (!$items) {
    echo $OUTPUT->notification(get_string($islecture ? 'nolectureitems' : 'noitems', 'local_pdfquiz'), 'info');
} else {
    $table = new html_table();
    $table->attributes['class'] = 'generaltable';
    $table->head = [
        get_string('titlefield', 'local_pdfquiz'),
        get_string('visibility', 'local_pdfquiz'),
        get_string('pages', 'local_pdfquiz'),
        get_string('created', 'local_pdfquiz'),
        get_string('actions', 'local_pdfquiz'),
    ];
    $confirm = addslashes_js(get_string('confirmdelete', 'local_pdfquiz'));
    foreach ($items as $it) {
        $view = new moodle_url('/local/pdfquiz/view.php', ['id' => $it->id] + $urlparams);
        $form = html_writer::start_tag('form', [
                'method' => 'post',
                'class' => 'd-inline',
                'action' => $PAGE->url->out(false),
                'onsubmit' => "return confirm('$confirm');",
            ])
            . html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'sesskey', 'value' => sesskey()])
            . html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'delete', 'value' => $it->id])
            . html_writer::tag('button', get_string('delete', 'local_pdfquiz'),
                ['type' => 'submit', 'class' => 'btn btn-sm btn-outline-danger'])
            . html_writer::end_tag('form');
        $actions = $form;
        if (!$islecture) {
            $edit = new moodle_url('/local/pdfquiz/edit.php', ['id' => $it->id]);
            $actions = html_writer::link($edit, get_string('edit', 'local_pdfquiz'), ['class' => 'btn btn-sm btn-outline-primary'])
                . ' ' . $form;
        }
        $table->data[] = [
            html_writer::link($view, s($it->title)),
            get_string('vis_' . $it->visibility, 'local_pdfquiz'),
            get_string('pagescount', 'local_pdfquiz', (int)$it->pagecount),
            userdate($it->timecreated, get_string('strftimedatetimeshort', 'langconfig')),
            $actions,
        ];
    }
    echo html_writer::table($table);
}
if ($total > $perpage) {
    echo $OUTPUT->paging_bar($total, $page, $perpage, $PAGE->url);
}
$backurl = new moodle_url($islecture ? student_navigation::LECTURE_PATH : '/local/pdfquiz/index.php');
if ($islecture && student_navigation::has_shared_lecture_home()) {
    $backurl = study_assistant::url(true);
}
echo html_writer::link($backurl, get_string($islecture ? 'lecturebacktolibrary' : 'back', 'local_pdfquiz'),
    ['class' => 'btn btn-secondary']);
echo $OUTPUT->footer();

