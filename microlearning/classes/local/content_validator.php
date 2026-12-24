<?php
namespace local_microlearning\local;

defined('MOODLE_INTERNAL') || die();

/**
 * Kiem tra du lieu server-side. Phai khop frontend/src/validator.js va config.js.
 */
class content_validator {
    public const MAX_SEGMENTS = 30;
    public const MAX_QUESTIONS = 30;
    public const MAX_TRANSCRIPT = 300000;
    public const MAX_CONTENT = 500000;
    public const MAX_DURATION = 1830; // 30'30"
    public const KINDS = ['audio', 'record'];

    private static function s($v): bool {
        return is_string($v) && trim($v) !== '';
    }

    /** @return string[] danh sach loi, rong = hop le */
    public static function validate_meta(string $kind, string $title, string $transcript, int $duration, bool $requiretext = true): array {
        $e = [];
        if (!in_array($kind, self::KINDS, true)) { $e[] = 'kind'; }
        if (!self::s($title) || mb_strlen($title) > 255) { $e[] = 'title'; }
        if (($requiretext && !self::s($transcript)) || strlen($transcript) > self::MAX_TRANSCRIPT) { $e[] = 'transcript'; }
        if ($duration < 1 || $duration > self::MAX_DURATION) { $e[] = 'duration'; }
        return $e;
    }

    /** @return string[] */
    public static function validate_content(?array $c): array {
        $e = [];
        if (!is_array($c)) { return ['content']; }
        $sum = $c['summary'] ?? null;
        if (!is_array($sum)) {
            $e[] = 'summary';
        } else {
            $mp = $sum['main_points'] ?? null;
            if (!is_array($mp)) { $e[] = 'summary.main_points'; }
            else { foreach ($mp as $p) { if (!self::s($p)) { $e[] = 'summary.main_points'; break; } } }
            if (!self::s($sum['short_summary'] ?? null)) { $e[] = 'summary.short_summary'; }
        }
        $segs = $c['segments'] ?? null;
        if (!is_array($segs) || !$segs || count($segs) > self::MAX_SEGMENTS) { $e[] = 'segments'; return $e; }
        foreach ($segs as $i => $g) {
            if (!is_array($g) || !self::s($g['segment_summary'] ?? null)) { $e[] = "segments[$i].segment_summary"; continue; }
            $quiz = $g['quiz'] ?? null;
            if (!is_array($quiz) || !$quiz || count($quiz) > self::MAX_QUESTIONS) { $e[] = "segments[$i].quiz"; continue; }
            foreach ($quiz as $j => $q) {
                $p = "segments[$i].quiz[$j]";
                if (!is_array($q) || !self::s($q['question'] ?? null)) { $e[] = "$p.question"; continue; }
                $opts = $q['options'] ?? null;
                if (!is_array($opts) || count($opts) !== 4) { $e[] = "$p.options"; continue; }
                $ok = true; $seen = [];
                foreach ($opts as $o) {
                    if (!self::s($o)) { $ok = false; break; }
                    $seen[trim($o)] = true;
                }
                if (!$ok || count($seen) !== 4) { $e[] = "$p.options"; continue; }
                $ca = $q['correct_answer'] ?? null;
                if (!self::s($ca) || !isset($seen[trim($ca)])) { $e[] = "$p.correct_answer"; }
                if (!self::s($q['explanation'] ?? null)) { $e[] = "$p.explanation"; }
                if (isset($q['bloom_level']) && trim((string)$q['bloom_level']) !== '') {
                    $validbloom = ['remember', 'understand', 'apply', 'analyze', 'evaluate', 'create'];
                    if (!in_array(strtolower(trim((string)$q['bloom_level'])), $validbloom, true)) {
                        $e[] = "$p.bloom_level";
                    }
                }
                if (isset($q['skill_id']) && trim((string)$q['skill_id']) !== '') {
                    if (!preg_match('/^S[1-9]$/i', trim((string)$q['skill_id']))) {
                        $e[] = "$p.skill_id";
                    }
                }
            }
        }
        return $e;
    }

    /** Validate the lecture schema rendered into a Moodle Page. */
    public static function validate_lecture(?array $c): array {
        $e = [];
        if (!is_array($c) || ($c['output_type'] ?? '') !== 'lecture') return ['content'];
        $sum = $c['summary'] ?? null;
        if (!is_array($sum) || !self::s($sum['short_summary'] ?? null)) $e[] = 'summary.short_summary';
        if (!self::text_list($sum['main_points'] ?? null)) $e[] = 'summary.main_points';
        $segments = $c['segments'] ?? null;
        if (!is_array($segments) || !array_is_list($segments) || !$segments || count($segments) > self::MAX_SEGMENTS) {
            return array_merge($e, ['segments']);
        }
        foreach ($segments as $i => $segment) {
            $prefix = "segments[$i]";
            $lesson = is_array($segment['lesson'] ?? null) ? $segment['lesson'] : [];
            if (!self::s($segment['segment_summary'] ?? null)) $e[] = "$prefix.segment_summary";
            if (!self::s($lesson['title'] ?? null) || !self::s($lesson['teaching_text'] ?? null)) $e[] = "$prefix.lesson";
            if (!self::text_list($lesson['key_takeaways'] ?? null)) $e[] = "$prefix.lesson.key_takeaways";
            $exercises = $segment['exercises'] ?? null;
            if (!is_array($exercises) || !array_is_list($exercises) || !$exercises) {
                $e[] = "$prefix.exercises";
                continue;
            }
            foreach ($exercises as $j => $exercise) {
                if (!is_array($exercise) || !self::s($exercise['instruction'] ?? null) ||
                        !self::s($exercise['expected_answer'] ?? null) || !self::s($exercise['solution'] ?? null)) {
                    $e[] = "$prefix.exercises[$j]";
                }
            }
        }
        return $e;
    }

    private static function text_list($values): bool {
        return is_array($values) && array_is_list($values) && $values &&
            count(array_filter($values, [self::class, 's'])) === count($values);
    }

    /** Giai ma JSON an toan; tra ve null neu loi hoac qua lon. */
    public static function decode(string $json): ?array {
        if (strlen($json) > self::MAX_CONTENT) { return null; }
        $d = json_decode($json, true);
        return is_array($d) ? $d : null;
    }
}
