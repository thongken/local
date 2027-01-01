<?php
use local_microlearning\local\course_publisher;
use local_microlearning\local\narration_service;
use local_microlearning\local\narration_workspace;
use local_microlearning\local\study_assistant;
use local_microlearning\local\slide_deck;

defined('MOODLE_INTERNAL') || die();

/**
 * Hien trang cong cu (audio hoac record). Phan xu ly nang chay o trinh duyet,
 * module AMD "loader" se nap bo JS trong thu muc dist/.
 */
function local_microlearning_render_tool(string $kind): void {
    global $PAGE, $OUTPUT, $USER;
    if (!in_array($kind, ['audio', 'record'], true)) {
        throw new coding_exception('Invalid kind');
    }
    require_login();
    $context = context_system::instance();
    require_capability('local/microlearning:use', $context);

    $islecture = optional_param('output', 'quiz', PARAM_ALPHA) === 'lecture';
    $title = get_string($kind . ($islecture ? '_lecture_title' : '_title'), 'local_microlearning');
    $PAGE->set_context($context);
    $PAGE->set_url('/local/microlearning/' . $kind . '.php', $islecture ? ['output' => 'lecture'] : []);
    $PAGE->set_title($title);
    $PAGE->set_heading($title);
    $PAGE->requires->css('/local/microlearning/dist/style.css');
    $appfile = __DIR__ . '/dist/app.js';
    $rev = file_exists($appfile) ? filemtime($appfile) : time();
    $haspractice = $islecture && class_exists(\local_pdfquiz\local\practice_progress::class);
    $PAGE->requires->js_call_amd('local_microlearning/loader', 'init', [[
        'userid' => (int)$USER->id,
        'kind' => $kind,
        'outputType' => $islecture ? 'lecture' : 'quiz',
        'practiceEnabled' => $haspractice,
        'practiceDraftHelp' => $haspractice ? get_string('practicedrafthelp', 'local_pdfquiz') : '',
        'distUrl' => (new moodle_url('/local/microlearning/dist/'))->out(false),
        'maxSeconds' => 1800,
        'rev' => $rev,
    ]]);

    echo $OUTPUT->header();
    if ($islecture) {
        echo html_writer::link(study_assistant::url(true), get_string('lectureback', 'local_microlearning'),
            ['class' => 'btn btn-link px-0 mb-2']);
    }
    echo html_writer::div('', '', ['id' => 'ml-app', 'data-kind' => $kind]);
    echo html_writer::tag('noscript', get_string('nojs', 'local_microlearning'));
    echo $OUTPUT->footer();
}

/**
 * Serve narration files:
 * - published_narration: accessible to enrolled students and course staff in the course.
 * - narration / voice: private draft audio and voice references accessible only to their owner.
 */
function local_microlearning_pluginfile($course, $cm, $context, $filearea, $args, $forcedownload, array $options = []) {
    global $DB, $USER;

    if (!$context instanceof context_course || (int)$course->id !== (int)$context->instanceid ||
            $course->id == SITEID || empty($args) || !ctype_digit((string)$args[0])) {
        return false;
    }

    // Draft slide preview images: /<contextid>/local_microlearning/draft_slides/<userid>/<draftkey>/slide_N.png
    if ($filearea === slide_deck::DRAFT_AREA) {
        if (count($args) !== 3) {
            return false;
        }
        [$ownerid, $draftkey, $filename] = $args;
        require_login($course, false);
        if ((int)$ownerid !== (int)$USER->id || !has_capability(narration_workspace::CAPABILITY, $context) ||
                !preg_match('/\A[a-f0-9]{16,64}\z/D', (string)$draftkey) ||
                !slide_deck::is_safe_slide_image((string)$filename)) {
            return false;
        }
        $file = get_file_storage()->get_file(
            $context->id,
            'local_microlearning',
            $filearea,
            (int)$ownerid,
            '/' . $draftkey . '/',
            (string)$filename
        );
        if (!$file || $file->is_directory()) {
            return false;
        }
        send_stored_file($file, 0, 0, false, $options);
        return true;
    }

    if (count($args) !== 2) {
        return false;
    }

    [$id, $filename] = $args;
    $itemid = (int)$id;

    if ($filearea === course_publisher::PUBLISHED_AREA) {
        require_login($course, false);
        if (!is_enrolled($context, $USER->id, '', true) && !has_capability('moodle/course:view', $context)) {
            return false;
        }
        if ($filename !== course_publisher::PUBLISHED_FILENAME && !slide_deck::is_safe_deck_asset((string)$filename)) {
            return false;
        }
        $cmid = course_publisher::get_published_cmid($itemid);
        if ($cmid <= 0 || !$DB->record_exists(narration_service::JOBS, [
            'id' => $itemid,
            'courseid' => $course->id,
            'status' => 'done',
        ])) {
            return false;
        }
        $modinfo = get_fast_modinfo($course);
        if (!isset($modinfo->cms[$cmid]) || !$modinfo->cms[$cmid]->uservisible) {
            return false;
        }
        $file = get_file_storage()->get_file($context->id, 'local_microlearning', $filearea, $itemid, '/', $filename);
        if (!$file || $file->is_directory()) {
            return false;
        }
        send_stored_file($file, 86400, 0, $forcedownload, $options);
        return true;
    }

    if ($filearea === slide_deck::DECK_AREA) {
        require_login($course, false);
        if (!has_capability(narration_workspace::CAPABILITY, $context) ||
                !slide_deck::is_safe_deck_asset((string)$filename)) {
            return false;
        }
        if (!$DB->record_exists(narration_service::JOBS, [
            'id' => $itemid,
            'courseid' => $course->id,
            'userid' => $USER->id,
        ])) {
            return false;
        }
        $file = get_file_storage()->get_file($context->id, 'local_microlearning', $filearea, $itemid, '/', $filename);
        if (!$file || $file->is_directory()) {
            return false;
        }
        send_stored_file($file, 3600, 0, $forcedownload, $options);
        return true;
    }

    if (!in_array($filearea, [narration_service::AUDIO_AREA, narration_service::SAMPLE_AREA], true)) {
        return false;
    }
    require_login($course, false);
    if (!has_capability(narration_workspace::CAPABILITY, $context)) {
        return false;
    }
    $conditions = ['id' => $itemid, 'courseid' => $course->id, 'userid' => $USER->id];
    if ($filearea === narration_service::AUDIO_AREA) {
        $table = narration_service::JOBS;
        $expected = narration_service::AUDIO_FILENAME;
        $conditions['status'] = 'done';
    } else {
        $table = narration_service::VOICES;
        $expected = narration_service::SAMPLE_FILENAME;
    }
    if ($filename !== $expected || !$DB->record_exists($table, $conditions)) {
        return false;
    }
    $file = get_file_storage()->get_file($context->id, 'local_microlearning', $filearea, $itemid, '/', $filename);
    if (!$file || $file->is_directory()) {
        return false;
    }
    send_stored_file($file, 3600, 0, $forcedownload, $options);
    return true;
}
