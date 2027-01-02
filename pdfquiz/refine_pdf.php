<?php
define('AJAX_SCRIPT', true);
require_once(__DIR__ . '/../../config.php');

use local_pdfquiz\local\content_validator;
use local_pdfquiz\local\pdf_client;
use local_pdfquiz\local\quiz_access;

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    throw new invalid_parameter_exception('POST required.');
}
require_login();
require_sesskey();

$outputtype = optional_param('outputtype', 'quiz', PARAM_ALPHA);
if (!in_array($outputtype, ['quiz', 'lecture'], true)) {
    throw new invalid_parameter_exception('Invalid output type.');
}

$courseid = optional_param('courseid', 0, PARAM_INT);
if ($courseid > 0) {
    if ($outputtype === 'lecture') {
        quiz_access::lecture_course($courseid);
    } else {
        quiz_access::course($courseid);
    }
} else {
    require_capability('local/pdfquiz:use', context_system::instance());
}

$islecture = $outputtype === 'lecture';
$feedback = trim(required_param('feedback', $islecture ? PARAM_RAW : PARAM_TEXT));
$maxfeedback = $islecture ? pdf_client::MAX_LECTURE_FEEDBACK : 1000;
if ($feedback === '' || \core_text::strlen($feedback) > $maxfeedback) {
    throw new invalid_parameter_exception("Feedback must be between 1 and $maxfeedback characters.");
}
$extractedtext = required_param('extractedtext', PARAM_RAW);
$contentjson = required_param('content', PARAM_RAW);
$count = optional_param('questioncount', 5, PARAM_INT);
if ($count < 1 || $count > 30) {
    $count = 5;
}
$model = trim(optional_param('model', '', PARAM_TEXT));
$apikey = trim(optional_param('apikey', '', PARAM_RAW));

$currentcontent = content_validator::decode($contentjson);
if (!is_array($currentcontent)) {
    throw new invalid_parameter_exception('Invalid current content JSON.');
}

// Release Moodle session lock before the long AI HTTP call so other tabs stay responsive.
\core\session\manager::write_close();

$refined = pdf_client::refine_pdf($extractedtext, $currentcontent, $feedback, $count, [
    'api_key' => $apikey,
    'model' => $model,
    'output_type' => $outputtype,
]);

$newcontent = $refined['content'] ?? null;
$errors = $outputtype === 'lecture'
    ? content_validator::validate_lecture(is_array($newcontent) ? $newcontent : null)
    : content_validator::validate_content(is_array($newcontent) ? $newcontent : null);
if ($errors) {
    throw new moodle_exception('serviceerror', 'local_pdfquiz', '',
        'Refined ' . ($outputtype === 'lecture' ? 'lecture' : 'quiz') . ' failed validation: ' . implode(', ', array_slice($errors, 0, 5)));
}

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
echo json_encode([
    'content' => $newcontent,
    'processing_time_seconds' => (float)($refined['processing_time_seconds'] ?? 0),
], JSON_UNESCAPED_UNICODE);

