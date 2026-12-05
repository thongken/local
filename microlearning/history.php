<?php
require_once(__DIR__ . '/../../config.php');

use local_microlearning\local\study_assistant;

require_login();
$context = context_system::instance();
require_capability('local/microlearning:use', $context);

$islecture = optional_param('output', 'quiz', PARAM_ALPHA) === 'lecture';
$urlparams = $islecture ? ['output' => 'lecture'] : [];
$conditions = ['userid' => $USER->id, 'outputtype' => $islecture ? 'lecture' : 'quiz'];
$perpage = $islecture ? 30 : 200;
$page = $islecture ? max(0, optional_param('page', 0, PARAM_INT)) : 0;
$title = get_string($islecture ? 'lecturehistory' : 'history', 'local_microlearning');
$PAGE->set_context($context);
$PAGE->set_url('/local/microlearning/history.php', $urlparams);
$PAGE->set_title($title);
$PAGE->set_heading($title);

$delete = optional_param('delete', 0, PARAM_INT);
if ($delete && $_SERVER['REQUEST_METHOD'] === 'POST') {
    require_sesskey();
    if (class_exists(\local_pdfquiz\local\practice_progress::class)) {
        \local_pdfquiz\local\practice_progress::delete_personal($islecture ? 'audio' : 'audioquiz', $delete, $USER->id);
    } else {
        $DB->delete_records('local_microlearning_items', ['id' => $delete] + $conditions);
    }
    redirect($PAGE->url, get_string('deleted', 'local_microlearning'), null,
        \core\output\notification::NOTIFY_SUCCESS);
}

$total = $islecture ? $DB->count_records('local_microlearning_items', $conditions) : 0;
$page = min($page, max(0, (int)ceil($total / $perpage) - 1));
$items = $DB->get_records('local_microlearning_items', $conditions, 'timecreated DESC, id DESC',
    'id, kind, title, visibility, durationsec, timecreated', $page * $perpage, $perpage);

echo $OUTPUT->header();
if (!$items) {
    echo $OUTPUT->notification(get_string($islecture ? 'nolectureitems' : 'noitems', 'local_microlearning'), 'info');
} else {
    $table = new html_table();
    $table->attributes['class'] = 'generaltable';
    $table->head = [
        get_string('titlefield', 'local_microlearning'),
        get_string('kind', 'local_microlearning'),
        get_string('visibility', 'local_microlearning'),
        get_string('duration', 'local_microlearning'),
        get_string('created', 'local_microlearning'),
        get_string('actions', 'local_microlearning'),
    ];
    $confirm = addslashes_js(get_string('confirmdelete', 'local_microlearning'));
    foreach ($items as $it) {
        $view = new moodle_url('/local/microlearning/view.php', ['id' => $it->id] + $urlparams);
        $form = html_writer::start_tag('form', ['method' => 'post', 'class' => 'd-inline',
            'action' => $PAGE->url->out(false), 'onsubmit' => "return confirm('$confirm');"])
            . html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'sesskey', 'value' => sesskey()])
            . html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'delete', 'value' => $it->id])
            . html_writer::tag('button', get_string('delete', 'local_microlearning'),
                ['type' => 'submit', 'class' => 'btn btn-sm btn-outline-danger'])
            . html_writer::end_tag('form');
        $actions = $form;
        if (!$islecture) {
            $edit = new moodle_url('/local/microlearning/edit.php', ['id' => $it->id]);
            $actions = html_writer::link($edit, get_string('edit', 'local_microlearning'), ['class' => 'btn btn-sm btn-outline-primary'])
                . ' ' . $form;
        }
        $table->data[] = [
            html_writer::link($view, s($it->title)),
            get_string('kind_' . $it->kind, 'local_microlearning'),
            get_string('vis_' . $it->visibility, 'local_microlearning'),
            format_time($it->durationsec),
            userdate($it->timecreated, get_string('strftimedatetimeshort', 'langconfig')),
            $actions,
        ];
    }
    echo html_writer::table($table);
}
if ($total > $perpage) {
    echo $OUTPUT->paging_bar($total, $page, $perpage, $PAGE->url);
}
echo html_writer::link(study_assistant::url($islecture),
    get_string($islecture ? 'lectureback' : 'back', 'local_microlearning'), ['class' => 'btn btn-secondary']);
echo $OUTPUT->footer();
