<?php
define('AJAX_SCRIPT', true);
require_once(__DIR__ . '/../../config.php');

use local_pdfquiz\local\assessment_framework;
use local_pdfquiz\local\pdf_client;
use local_pdfquiz\local\practice_progress;
use local_pdfquiz\local\practice_questions;

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    throw new invalid_parameter_exception('POST required.');
}
require_login();
require_sesskey();

$source = required_param('source', PARAM_ALPHA);
$itemid = required_param('itemid', PARAM_INT);
$numquestions = max(1, min(15, optional_param('questioncount', 5, PARAM_INT)));
$rawweakskills = trim(optional_param('weak_skills', '', PARAM_TEXT));
$rawweakblooms = trim(optional_param('weak_blooms', '', PARAM_TEXT));
$apikey = trim(optional_param('apikey', '', PARAM_RAW));
$model = trim(optional_param('model', '', PARAM_TEXT));
$qualitycheck = (bool)optional_param('enable_quality_check', 1, PARAM_INT);

$sourcetext = '';
$questions = [];

if ($source === 'course') {
    $cm = get_coursemodule_from_id('page', $itemid, 0, false, MUST_EXIST);
    require_login(get_course($cm->course), false, $cm);
    $context = context_module::instance($cm->id);
    require_capability('mod/page:view', $context);
    if (!practice_progress::can_answer_course($context)) {
        throw new moodle_exception('noaccess', 'local_pdfquiz');
    }
    $html = (string)$DB->get_field('page', 'content', ['id' => $cm->instance], MUST_EXIST);
    $questions = practice_questions::from_html($html);
    // Extract the published lecture without review questions or legacy assessment summaries.
    $dom = new \DOMDocument();
    $dom->loadHTML('<?xml encoding="UTF-8">' . $html, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING);
    $xpath = new \DOMXPath($dom);
    $extras = $xpath->query('//ol[li/ul and li/details] | //*[contains(concat(" ", normalize-space(@class), " "), " pq-assessment-summary ")]');
    foreach ($extras as $extra) {
        if ($extra->parentNode) {
            $extra->parentNode->removeChild($extra);
        }
    }
    $sourcetext = trim(preg_replace('/\s+/u', ' ', strip_tags($dom->saveHTML() ?: $html)) ?? '');
} else if (in_array($source, ['pdf', 'pdfquiz', 'audio', 'audioquiz'], true)) {
    $isquiz = in_array($source, ['pdfquiz', 'audioquiz'], true);
    $ispdf = in_array($source, ['pdf', 'pdfquiz'], true);
    $table = $ispdf ? 'local_pdfquiz_items' : 'local_microlearning_items';
    if (!$DB->get_manager()->table_exists($table)) {
        throw new invalid_parameter_exception('Source table unavailable.');
    }
    $context = context_system::instance();
    require_capability($ispdf ? 'local/pdfquiz:use' : 'local/microlearning:use', $context);
    $item = $DB->get_record($table, [
        'id' => $itemid,
        'userid' => $USER->id,
        'outputtype' => $isquiz ? 'quiz' : 'lecture',
    ], '*', MUST_EXIST);
    $decoded = json_decode((string)$item->content, true);
    $decoded = is_array($decoded) ? $decoded : [];
    $questions = practice_questions::from_content($decoded);

    $rawtext = $ispdf ? trim((string)($item->extractedtext ?? '')) : trim((string)($item->transcript ?? ''));
    if ($rawtext !== '' && $rawtext !== 'lecture') {
        $sourcetext = $rawtext;
    } else {
        // Fallback for personal lectures saved without full raw text: concatenate teaching text + takeaways + summary.
        $parts = [];
        if (!empty($decoded['summary']['short_summary'])) {
            $parts[] = (string)$decoded['summary']['short_summary'];
        }
        foreach ((array)($decoded['segments'] ?? []) as $seg) {
            if (!empty($seg['lesson']['title'])) {
                $parts[] = (string)$seg['lesson']['title'];
            }
            if (!empty($seg['lesson']['teaching_text'])) {
                $parts[] = (string)$seg['lesson']['teaching_text'];
            } else if (!empty($seg['segment_summary'])) {
                $parts[] = (string)$seg['segment_summary'];
            }
            foreach ((array)($seg['lesson']['key_takeaways'] ?? []) as $tk) {
                $parts[] = '- ' . (string)$tk;
            }
        }
        $sourcetext = trim(implode("\n\n", $parts));
    }
} else {
    throw new invalid_parameter_exception('Unknown adaptive quiz source.');
}

if (mb_strlen($sourcetext) < 20) {
    throw new moodle_exception('serviceerror', 'local_pdfquiz', '', 'Không đủ nội dung học liệu nguồn để sinh đề cá nhân hóa.');
}

// Compute actual weaknesses from persisted learner progress first.
$stored = $DB->get_field(practice_progress::TABLE, 'answers', [
    'source' => $source,
    'itemid' => $itemid,
    'userid' => $USER->id,
]);
$answers = practice_progress::answers($stored, $questions);
$profile = assessment_framework::compute_profile($questions, $answers);

$weakskills = [];
if ($rawweakskills !== '') {
    foreach (explode(',', $rawweakskills) as $token) {
        $s = assessment_framework::normalize_skill($token);
        if ($s !== '') {
            $weakskills[] = $s;
        }
    }
}
if (!$weakskills) {
    $weakskills = $profile['weak_skills'];
}

$weakblooms = [];
if ($rawweakblooms !== '') {
    foreach (explode(',', $rawweakblooms) as $token) {
        $b = assessment_framework::normalize_bloom($token);
        if ($b !== '') {
            $weakblooms[] = $b;
        }
    }
}
if (!$weakblooms) {
    $weakblooms = $profile['weak_blooms'];
}
if (!$weakskills && !$weakblooms) {
    $weakskills = ['S5', 'S6', 'S7', 'S8'];
    $weakblooms = ['apply', 'analyze', 'evaluate'];
}

$previousprompts = array_values(array_filter(array_map(
    static fn($q) => trim((string)($q['prompt'] ?? '')),
    $questions
)));

// Release Moodle session lock before the long AI HTTP call so other tabs stay responsive.
\core\session\manager::write_close();

$result = pdf_client::adaptive_quiz(
    $sourcetext,
    array_values(array_unique($weakskills)),
    array_values(array_unique($weakblooms)),
    $numquestions,
    $previousprompts,
    [
        'api_key' => $apikey,
        'model' => $model,
        'enable_quality_check' => $qualitycheck,
    ]
);
$result['profile'] = $profile;

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
