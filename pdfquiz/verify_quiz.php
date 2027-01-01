<?php
/**
 * On-demand cross-check of a generated quiz by a second AI model.
 * Used by the PDF flow and by the audio/recording flow of local_microlearning.
 */
define('AJAX_SCRIPT', true);
require_once(__DIR__ . '/../../config.php');

use local_pdfquiz\local\content_validator;
use local_pdfquiz\local\pdf_client;

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    throw new invalid_parameter_exception('POST required.');
}
require_login();
require_sesskey();

$courseid = optional_param('courseid', 0, PARAM_INT);
if ($courseid > 0 && $courseid != SITEID) {
    $course = get_course($courseid);
    require_login($course);
    require_capability('moodle/course:manageactivities', context_course::instance($courseid));
} else {
    require_capability('local/pdfquiz:use', context_system::instance());
}

$content = content_validator::decode(required_param('content', PARAM_RAW));
if (!is_array($content) || !is_array($content['segments'] ?? null) || count($content['segments']) > content_validator::MAX_SEGMENTS) {
    throw new invalid_parameter_exception('Invalid content JSON.');
}
$sources = [];
$sourcesjson = optional_param('sources', '', PARAM_RAW);
if ($sourcesjson !== '') {
    $sources = json_decode($sourcesjson, true);
    if (!is_array($sources) || !array_is_list($sources) || count($sources) > content_validator::MAX_SEGMENTS) {
        throw new invalid_parameter_exception('Invalid sources JSON.');
    }
    foreach ($sources as $source) {
        if (!is_string($source) || strlen($source) > content_validator::MAX_TEXT) {
            throw new invalid_parameter_exception('Invalid source text.');
        }
    }
}
$extractedtext = optional_param('extractedtext', '', PARAM_RAW);
if (strlen($extractedtext) > content_validator::MAX_TEXT) {
    throw new invalid_parameter_exception('Source text is too large.');
}
if (!$sources && trim($extractedtext) === '') {
    throw new invalid_parameter_exception('A source text is required.');
}

// Do not hold the user's Moodle session while the verifier waits for the AI service.
\core\session\manager::write_close();
$result = pdf_client::verify_content($content, $sources, $extractedtext, [
    'api_key' => trim(optional_param('apikey', '', PARAM_RAW)),
    'model' => trim(optional_param('model', '', PARAM_TEXT)),
]);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
echo json_encode([
    'content' => $result['content'] ?? null,
    'processing_time_seconds' => (float)($result['processing_time_seconds'] ?? 0),
], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
