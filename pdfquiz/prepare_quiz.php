<?php
define('AJAX_SCRIPT', true);
require_once(__DIR__ . '/../../config.php');

use local_pdfquiz\local\pdf_client;
use local_pdfquiz\local\pdf_source;
use local_pdfquiz\local\quiz_access;
use local_pdfquiz\local\quiz_request;

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    throw new invalid_parameter_exception('POST required.');
}
require_sesskey();

$courseid = required_param('courseid', PARAM_INT);
$section = required_param('section', PARAM_INT);
$beforemod = optional_param('beforemod', 0, PARAM_INT);
$title = trim(required_param('title', PARAM_TEXT));
$count = required_param('questioncount', PARAM_INT);
$key = required_param('requestkey', PARAM_ALPHANUM);
$fileid = optional_param('sourcefileid', 0, PARAM_INT);
$pagefrom = optional_param('pagefrom', 0, PARAM_INT);
$pageto = optional_param('pageto', 0, PARAM_INT);
$model = trim(optional_param('model', '', PARAM_TEXT));
$apikey = trim(optional_param('apikey', '', PARAM_RAW));
$outputtype = optional_param('outputtype', 'quiz', PARAM_ALPHA);
$usermessage = trim(optional_param('message', '', PARAM_TEXT));
$assessmentpreset = trim(optional_param('assessment_preset', 'balanced', PARAM_ALPHANUMEXT));
$bloomlevels = trim(optional_param('bloom_levels', '', PARAM_TEXT));
$skillids = trim(optional_param('skill_ids', '', PARAM_TEXT));
$qualitycheck = optional_param('enable_quality_check', 1, PARAM_INT);
if (!in_array($outputtype, ['quiz', 'lecture'], true)) {
    throw new invalid_parameter_exception('Invalid output type.');
}

$course = $outputtype === 'lecture' ? quiz_access::lecture_course($courseid) : quiz_access::course($courseid);
quiz_access::destination($course, $section, $beforemod);
quiz_request::validate_settings($title, $count, $key);

$maxbytes = min(pdf_source::max_bytes(), get_max_upload_file_size($CFG->maxbytes, $course->maxbytes));
$stored = $fileid > 0 ? pdf_source::course_file($courseid, $fileid) : null;
$files = pdf_source::prepare_files($_FILES['source'] ?? null, $stored, $maxbytes, optional_param('filecount', 0, PARAM_INT));
$hash = $stored ? $stored->get_contenthash() : pdf_source::upload_hash($files);

$lock = \core\lock\lock_config::get_lock_factory('local_pdfquiz')->get_lock('prepare_' . $key, 30);
if (!$lock) {
    throw new moodle_exception('quizbusy', 'local_pdfquiz');
}

try {
    $existing = $DB->get_record(quiz_request::TABLE, ['requestkey' => $key]);
    if ($existing) {
        if ((int)$existing->userid !== (int)$USER->id || (int)$existing->courseid !== $courseid ||
                (int)$existing->sectionnum !== $section || (int)$existing->beforemod !== $beforemod ||
                $existing->title !== $title || (int)$existing->questioncount !== $count ||
                (int)$existing->sourcefileid !== $fileid || $existing->sourcehash !== $hash) {
            throw new invalid_parameter_exception('This request belongs to another source or destination.');
        }
        if ($existing->cmid) {
            $result = [
                'requestid' => (int)$existing->id,
                'quiz' => quiz_request::result($existing),
            ];
            header('Content-Type: application/json; charset=utf-8');
            header('Cache-Control: no-store');
            echo json_encode($result, JSON_UNESCAPED_UNICODE);
            exit;
        }
    }

    if (!$existing) {
        $request = (object)[
            'requestkey' => $key,
            'userid' => $USER->id,
            'courseid' => $courseid,
            'sectionnum' => $section,
            'beforemod' => $beforemod,
            'title' => $title,
            'questioncount' => $count,
            'pagecount' => 0,
            'sourcefileid' => $fileid,
            'sourcehash' => $hash,
            'cmid' => 0,
            'timecreated' => time(),
            'timemodified' => time(),
        ];
        $request->id = $DB->insert_record(quiz_request::TABLE, $request);
    } else {
        $request = $existing;
    }

    // Release prepare lock and PHP session lock before the potentially long AI HTTP call
    // so other Moodle tabs of the same logged-in user remain responsive.
    $lock->release();
    $lock = null;
    \core\session\manager::write_close();

    // Call Process-PDF Python service.
    $ai = pdf_client::process_pdfs($files, $count, [
        'api_key' => $apikey,
        'model' => $model,
        'page_from' => $pagefrom,
        'page_to' => $pageto,
        'output_type' => $outputtype,
        'user_message' => $usermessage,
        'assessment_preset' => $assessmentpreset,
        'bloom_levels' => $bloomlevels,
        'skill_ids' => $skillids,
        'enable_quality_check' => (bool)$qualitycheck,
    ]);

    $pagecount = max(1, (int)($ai['page_count'] ?? 1));
    $DB->set_field(quiz_request::TABLE, 'pagecount', $pagecount, ['id' => $request->id]);

    $result = [
        'requestid' => (int)$request->id,
        'pagecount' => $pagecount,
        'extractedtext' => (string)($ai['extracted_text'] ?? ''),
        'content' => $ai['content'] ?? null,
        'routing_summary' => $ai['routing_summary'] ?? null,
        'ocr_pages_count' => (int)($ai['ocr_pages_count'] ?? 0),
        'processing_time_seconds' => (float)($ai['processing_time_seconds'] ?? 0),
        'output_type' => $outputtype,
    ];
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($result, JSON_UNESCAPED_UNICODE);
} finally {
    if ($lock) {
        $lock->release();
    }
}

