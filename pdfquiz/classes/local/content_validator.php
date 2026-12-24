<?php
namespace local_pdfquiz\local;

defined('MOODLE_INTERNAL') || die();

/**
 * Server-side validation of PDF study content and metadata.
 */
class content_validator {
    public const MAX_SEGMENTS = 30;
    public const MAX_QUESTIONS = 30;
    public const MAX_TEXT = 500000;
    public const MAX_CONTENT = 500000;
    public const MAX_PAGES = 500;

    private static function s($v): bool {
        return is_string($v) && trim($v) !== '';
    }

    /** @return string[] list of errors; empty = valid */
    public static function validate_meta(string $title, string $extractedtext, int $pagecount, bool $requiretext = true): array {
        $e = [];
        if (!self::s($title) || mb_strlen($title) > 255) {
            $e[] = 'title';
        }
        if (($requiretext && !self::s($extractedtext)) || strlen($extractedtext) > self::MAX_TEXT) {
            $e[] = 'extractedtext';
        }
        if ($pagecount < 1 || $pagecount > self::MAX_PAGES) {
            $e[] = 'pagecount';
        }
        return $e;
    }

    /** @return string[] */
    public static function validate_content(?array $c): array {
        $e = [];
        if (!is_array($c)) {
            return ['content'];
        }
        $sum = $c['summary'] ?? null;
        if (!is_array($sum)) {
            $e[] = 'summary';
        } else {
            $mp = $sum['main_points'] ?? null;
            if (!is_array($mp)) {
                $e[] = 'summary.main_points';
            } else {
                foreach ($mp as $p) {
                    if (!self::s($p)) {
                        $e[] = 'summary.main_points';
                        break;
                    }
                }
            }
            if (!self::s($sum['short_summary'] ?? null)) {
                $e[] = 'summary.short_summary';
            }
        }
        $segs = $c['segments'] ?? null;
        if (!is_array($segs) || !$segs || count($segs) > self::MAX_SEGMENTS) {
            $e[] = 'segments';
            return $e;
        }
        foreach ($segs as $i => $g) {
            if (!is_array($g) || !self::s($g['segment_summary'] ?? null)) {
                $e[] = "segments[$i].segment_summary";
                continue;
            }
            $quiz = $g['quiz'] ?? null;
            if (!is_array($quiz) || !$quiz || count($quiz) > self::MAX_QUESTIONS) {
                $e[] = "segments[$i].quiz";
                continue;
            }
            foreach ($quiz as $j => $q) {
                $p = "segments[$i].quiz[$j]";
                if (!is_array($q) || !self::s($q['question'] ?? null)) {
                    $e[] = "$p.question";
                    continue;
                }
                $opts = $q['options'] ?? null;
                if (!is_array($opts) || count($opts) !== 4) {
                    $e[] = "$p.options";
                    continue;
                }
                $ok = true;
                $seen = [];
                foreach ($opts as $o) {
                    if (!self::s($o)) {
                        $ok = false;
                        break;
                    }
                    $seen[trim($o)] = true;
                }
                if (!$ok || count($seen) !== 4) {
                    $e[] = "$p.options";
                    continue;
                }
                $ca = $q['correct_answer'] ?? null;
                if (!self::s($ca) || !isset($seen[trim($ca)])) {
                    $e[] = "$p.correct_answer";
                }
                if (!self::s($q['explanation'] ?? null)) {
                    $e[] = "$p.explanation";
                }
                if (isset($q['bloom_level']) && trim((string)$q['bloom_level']) !== '' &&
                        assessment_framework::normalize_bloom($q['bloom_level']) === '') {
                    $e[] = "$p.bloom_level";
                }
                if (isset($q['skill_id']) && trim((string)$q['skill_id']) !== '' &&
                        assessment_framework::normalize_skill($q['skill_id']) === '') {
                    $e[] = "$p.skill_id";
                }
            }
        }
        return $e;
    }

    /** Validate the structured lessons returned by the PDF service. */
    public static function validate_lecture(?array $content): array {
        if (($content['output_type'] ?? null) !== 'lecture') {
            return ['content'];
        }
        $segments = $content['segments'] ?? null;
        if (!is_array($segments) || !array_is_list($segments) || !$segments || count($segments) > self::MAX_SEGMENTS) {
            return ['segments'];
        }
        $errors = [];
        foreach ($segments as $index => $segment) {
            if (!self::s($segment['lesson']['teaching_text'] ?? null) && !self::s($segment['segment_summary'] ?? null)) {
                $errors[] = "segments[$index].lesson";
            }
        }
        return $errors;
    }

    /** Safely decode JSON content; returns null if malformed or too large. */
    public static function decode(string $json): ?array {
        if (strlen($json) > self::MAX_CONTENT) {
            return null;
        }
        $d = json_decode($json, true);
        return is_array($d) ? $d : null;
    }
}

