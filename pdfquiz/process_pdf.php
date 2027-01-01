<?php
define('AJAX_SCRIPT', true);
require_once(__DIR__ . '/../../config.php');

use local_pdfquiz\local\lecture_cards;
use local_pdfquiz\local\pdf_client;
use local_pdfquiz\local\pdf_source;

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    throw new invalid_parameter_exception('POST required.');
}
require_login();
require_sesskey();
$context = context_system::instance();
require_capability('local/pdfquiz:use', $context);

$count = optional_param('questioncount', 5, PARAM_INT);
if ($count < 1 || $count > 30) {
    throw new invalid_parameter_exception('Question count must be between 1 and 30.');
}
$fileid = optional_param('sourcefileid', 0, PARAM_INT);
$pagefrom = optional_param('pagefrom', 0, PARAM_INT);
$pageto = optional_param('pageto', 0, PARAM_INT);
$model = trim(optional_param('model', '', PARAM_TEXT));
$apikey = trim(optional_param('apikey', '', PARAM_RAW));
$outputtype = optional_param('outputtype', 'quiz', PARAM_ALPHA);
if (!in_array($outputtype, ['quiz', 'lecture'], true)) {
    throw new invalid_parameter_exception('Invalid output type.');
}
$assessmentpreset = trim(optional_param('assessment_preset', 'balanced', PARAM_ALPHANUMEXT));
$bloomlevels = trim(optional_param('bloom_levels', '', PARAM_TEXT));
$skillids = trim(optional_param('skill_ids', '', PARAM_TEXT));
$qualitycheck = optional_param('enable_quality_check', 1, PARAM_INT);

$maxbytes = min(pdf_source::max_bytes(), get_max_upload_file_size($CFG->maxbytes));
$stored = $fileid > 0 ? pdf_source::user_accessible_file($fileid) : null;
$files = pdf_source::prepare_files($_FILES['source'] ?? null, $stored, $maxbytes, optional_param('filecount', 0, PARAM_INT));
$filenames = array_column($files, 'filename');

// Release Moodle session lock before the long AI HTTP call so other tabs stay responsive.
\core\session\manager::write_close();

$ai = pdf_client::process_pdfs($files, $count, [
    'api_key' => $apikey,
    'model' => $model,
    'page_from' => $pagefrom,
    'page_to' => $pageto,
    'output_type' => $outputtype,
    'assessment_preset' => $assessmentpreset,
    'bloom_levels' => $bloomlevels,
    'skill_ids' => $skillids,
    'enable_quality_check' => (bool)$qualitycheck,
]);

$result = [
    'filename' => $filenames[0],
    'source_names' => $filenames,
    'pagecount' => max(1, (int)($ai['page_count'] ?? 1)),
    'content' => $ai['content'] ?? null,
];
if ($outputtype === 'lecture') {
    $PAGE->set_context($context);
    $content = $result['content'];
    $cards = is_array($content) && ($content['output_type'] ?? null) === 'lecture' ? lecture_cards::context($content) : [];
    if (!$cards) {
        throw new moodle_exception('lecturecardsunavailable', 'local_pdfquiz');
    }
    // Older clients still expect server-rendered HTML. New clients render the same template on restore.
    if (optional_param('cardcontext', false, PARAM_BOOL)) {
        $result['lecturecontext'] = $cards;
    } else {
        $result['lecturehtml'] = $OUTPUT->render_from_template('local_pdfquiz/lecture_cards', $cards);
    }
    $result['extractedtext'] = (string)($ai['extracted_text'] ?? '');
} else {
    $result += [
        'extractedtext' => (string)($ai['extracted_text'] ?? ''),
        'routing_summary' => $ai['routing_summary'] ?? null,
        'ocr_pages_count' => (int)($ai['ocr_pages_count'] ?? 0),
        'processing_time_seconds' => (float)($ai['processing_time_seconds'] ?? 0),
    ];
}
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);

