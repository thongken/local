<?php
namespace local_pdfquiz\local;

defined('MOODLE_INTERNAL') || die();

/**
 * Shared CodeLit-adapted Cognitive Assessment Framework (09 Comprehension Skills x 06 Bloom Levels),
 * Learner Competency Profile calculator, and HTML badge/summary helpers.
 */
class assessment_framework {
    public const BLOOM_LEVELS = [
        'remember' => ['code' => 'B1', 'order' => 1, 'label_vi' => 'Nhớ', 'label_en' => 'Remember'],
        'understand' => ['code' => 'B2', 'order' => 2, 'label_vi' => 'Hiểu', 'label_en' => 'Understand'],
        'apply' => ['code' => 'B3', 'order' => 3, 'label_vi' => 'Vận dụng', 'label_en' => 'Apply'],
        'analyze' => ['code' => 'B4', 'order' => 4, 'label_vi' => 'Phân tích', 'label_en' => 'Analyze'],
        'evaluate' => ['code' => 'B5', 'order' => 5, 'label_vi' => 'Đánh giá', 'label_en' => 'Evaluate'],
        'create' => ['code' => 'B6', 'order' => 6, 'label_vi' => 'Sáng tạo', 'label_en' => 'Create'],
    ];

    public const SKILLS = [
        'S1' => ['bloom' => 'remember', 'label_vi' => 'Định danh thuật ngữ & khái niệm', 'label_en' => 'Concept & Term Identification'],
        'S2' => ['bloom' => 'remember', 'label_vi' => 'Truy xuất chi tiết tường minh', 'label_en' => 'Explicit Detail Retrieval'],
        'S3' => ['bloom' => 'understand', 'label_vi' => 'Tóm tắt & diễn giải ý chính', 'label_en' => 'Main Idea & Paraphrasing'],
        'S4' => ['bloom' => 'understand', 'label_vi' => 'Phân loại & so sánh khái niệm', 'label_en' => 'Classification & Comparison'],
        'S5' => ['bloom' => 'apply', 'label_vi' => 'Vận dụng vào tình huống cụ thể', 'label_en' => 'Scenario Application'],
        'S6' => ['bloom' => 'analyze', 'label_vi' => 'Phân tích quan hệ nhân quả & cấu trúc', 'label_en' => 'Cause-Effect & Structural Analysis'],
        'S7' => ['bloom' => 'analyze', 'label_vi' => 'Suy luận hàm ý & phát hiện sai lệch', 'label_en' => 'Inference & Misconception Detection'],
        'S8' => ['bloom' => 'evaluate', 'label_vi' => 'Đánh giá phương án & đánh đổi (Trade-off)', 'label_en' => 'Critical Evaluation & Trade-offs'],
        'S9' => ['bloom' => 'create', 'label_vi' => 'Tổng hợp & đề xuất cải tiến / thiết kế', 'label_en' => 'Synthesis & Solution Design'],
    ];

    public const PRESETS = ['balanced', 'foundational', 'higher_order', 'custom', 'adaptive'];

    public static function normalize_bloom($value): string {
        if (!is_string($value)) {
            return '';
        }
        $clean = mb_strtolower(trim($value), 'UTF-8');
        if (isset(self::BLOOM_LEVELS[$clean])) {
            return $clean;
        }
        $upper = mb_strtoupper(trim($value), 'UTF-8');
        foreach (self::BLOOM_LEVELS as $id => $meta) {
            if ($meta['code'] === $upper) {
                return $id;
            }
        }
        $aliases = [
            'remembering' => 'remember', 'nhớ' => 'remember',
            'understanding' => 'understand', 'hiểu' => 'understand',
            'applying' => 'apply', 'vận dụng' => 'apply', 'áp dụng' => 'apply',
            'analyzing' => 'analyze', 'analysing' => 'analyze', 'analyse' => 'analyze', 'phân tích' => 'analyze',
            'evaluating' => 'evaluate', 'đánh giá' => 'evaluate',
            'creating' => 'create', 'sáng tạo' => 'create',
        ];
        return $aliases[$clean] ?? '';
    }

    public static function normalize_skill($value): string {
        if (!is_string($value)) {
            return '';
        }
        $upper = strtoupper(trim($value));
        if (isset(self::SKILLS[$upper])) {
            return $upper;
        }
        if (preg_match('/\bS([1-9])\b/', $upper, $m)) {
            return 'S' . $m[1];
        }
        return '';
    }

    public static function normalize_preset($value): string {
        $clean = is_string($value) ? strtolower(trim($value)) : 'balanced';
        return in_array($clean, self::PRESETS, true) ? $clean : 'balanced';
    }

    public static function bloom_badge_text(string $bloom): string {
        $id = self::normalize_bloom($bloom);
        if ($id === '') {
            return '';
        }
        $meta = self::BLOOM_LEVELS[$id];
        return $meta['code'] . ' · ' . $meta['label_vi'];
    }

    public static function skill_badge_text(string $skill): string {
        $id = self::normalize_skill($skill);
        if ($id === '') {
            return '';
        }
        return $id . ' · ' . self::SKILLS[$id]['label_vi'];
    }

    /** Moodle Question Bank tags attached to generated multichoice questions. */
    public static function question_tags(array $question): array {
        $tags = [];
        $bloom = self::normalize_bloom($question['bloom_level'] ?? '');
        $skill = self::normalize_skill($question['skill_id'] ?? '');
        if ($bloom !== '') {
            $tags[] = 'bloom:' . $bloom;
            $tags[] = 'bloom:' . self::BLOOM_LEVELS[$bloom]['code'];
        }
        if ($skill !== '') {
            $tags[] = 'skill:' . $skill;
        }
        if ($tags) {
            $tags[] = 'codelit-ai';
        }
        return array_values(array_unique($tags));
    }

    public const MIN_EVIDENCE_STRONG = 2;
    public const MIN_CLASS_DIFFICULTY_N = 3;

    private const LAZY_OPTION_REGEX = '/^\s*(?:tất cả\s+(?:(?:các\s+)?(?:đáp án|phương án|lựa chọn|ý|câu)(?:\s+trên)?\s+)?đều\s+(?:đúng|sai)|cả\s+[a-d](?:\s*(?:,|và)\s*[a-d])+\s+đều\s+(?:đúng|sai)|không có (?:đáp án|phương án|lựa chọn) nào đúng|all of the above|none of the above|both [a-d] and [a-d])\s*[.!]?\s*$/iu';

    /** Deterministic Tier-1 structural quality check synchronized with Python and JS. */
    public static function evaluate_rule_quality(array $question, string $tier = 'rule_checked'): array {
        $issues = [];
        $qtext = trim((string)($question['question'] ?? ''));
        $rawopts = is_array($question['options'] ?? null) ? $question['options'] : [];
        $opts = array_values(array_filter(array_map(static fn($o) => trim((string)$o), $rawopts), 'strlen'));
        $correct = trim((string)($question['correct_answer'] ?? ''));
        $explanation = trim((string)($question['explanation'] ?? ''));
        $bloom = self::normalize_bloom($question['bloom_level'] ?? '');
        $skill = self::normalize_skill($question['skill_id'] ?? '');

        $clarity = mb_strlen($qtext, 'UTF-8') >= 12 && mb_strlen($explanation, 'UTF-8') >= 10;
        if (mb_strlen($qtext, 'UTF-8') < 12) {
            $issues[] = 'Câu hỏi quá ngắn hoặc thiếu ngữ cảnh.';
        }
        if (mb_strlen($explanation, 'UTF-8') < 10) {
            $issues[] = 'Giải thích quá ngắn.';
        }

        $singlecorrect = count($opts) === 4 && count(array_unique($opts)) === 4 && in_array($correct, $opts, true);
        if (!$singlecorrect) {
            $issues[] = 'Cần đúng 4 phương án khác nhau và 1 đáp án đúng khớp nguyên văn.';
        }

        $distractorquality = true;
        if ($singlecorrect) {
            foreach ($opts as $o) {
                if (preg_match(self::LAZY_OPTION_REGEX, $o)) {
                    $distractorquality = false;
                    $issues[] = 'Tránh phương án kiểu "Tất cả đều đúng / Không có đáp án nào đúng".';
                    break;
                }
            }
            $distractors = array_values(array_filter($opts, static fn($o) => $o !== $correct));
            $avglen = $distractors ? array_sum(array_map(static fn($d) => mb_strlen($d, 'UTF-8'), $distractors)) / count($distractors) : 0;
            $clen = mb_strlen($correct, 'UTF-8');
            if ($avglen >= 8 && $clen > $avglen * 2.4 && ($clen - $avglen) > 35) {
                $distractorquality = false;
                $issues[] = 'Đáp án đúng dài hơn nhiều so với phương án nhiễu (dễ bị lộ đáp án).';
            }
        }

        $bloomalign = $bloom !== '' && $bloom !== 'create';
        $skillalign = $skill !== '' && ($bloom === '' || self::SKILLS[$skill]['bloom'] === $bloom);
        if ($bloom === '') {
            $issues[] = 'Thiếu hoặc sai nhãn bậc nhận thức Bloom.';
        }
        if ($bloom === 'create') {
            $issues[] = 'Cần giảng viên duyệt bằng chứng sáng tạo của câu hỏi trắc nghiệm.';
        }
        if ($skill === '') {
            $issues[] = 'Thiếu hoặc sai nhãn kỹ năng (S1–S9).';
        } else if (!$skillalign) {
            $issues[] = 'Nhãn kỹ năng và bậc Bloom không khớp nhau.';
        }

        $checks = [
            'grounding' => true,
            'single_correct' => $singlecorrect,
            'distractor_quality' => $distractorquality,
            'clarity' => $clarity,
            'bloom_alignment' => $bloomalign,
            'skill_alignment' => $skillalign,
        ];
        $passedcnt = count(array_filter($checks));
        $score = (int)round(($passedcnt / 6) * 100);
        $passed = $singlecorrect && $clarity && $bloomalign && $skillalign && $score >= 75;

        return [
            'score' => $score,
            'passed' => $passed,
            'tier' => $tier,
            'checks' => $checks,
            'issues' => $issues,
            'repaired' => false,
        ];
    }

    /**
     * Invalidate stale AI review certification whenever question content is edited manually,
     * while preserving traceability metadata (bloom_level, skill_id, requested targets, source_ref).
     */
    public static function invalidate_quality_on_edit(array $existing, array $updated): array {
        $oldopts = array_values(array_map(static fn($o) => trim((string)$o), is_array($existing['options'] ?? null) ? $existing['options'] : []));
        $newopts = array_values(array_map(static fn($o) => trim((string)$o), is_array($updated['options'] ?? null) ? $updated['options'] : []));
        $changed = trim((string)($existing['question'] ?? '')) !== trim((string)($updated['question'] ?? ''))
            || trim((string)($existing['correct_answer'] ?? '')) !== trim((string)($updated['correct_answer'] ?? ''))
            || trim((string)($existing['explanation'] ?? '')) !== trim((string)($updated['explanation'] ?? ''))
            || self::normalize_bloom($existing['bloom_level'] ?? '') !== self::normalize_bloom($updated['bloom_level'] ?? '')
            || self::normalize_skill($existing['skill_id'] ?? '') !== self::normalize_skill($updated['skill_id'] ?? '')
            || (array)($existing['option_explanations'] ?? []) !== (array)($updated['option_explanations'] ?? [])
            || $oldopts !== $newopts;

        if (!$changed) {
            return $updated;
        }
        $prevtier = is_array($existing['quality'] ?? null) ? (string)($existing['quality']['tier'] ?? '') : '';
        $quality = self::evaluate_rule_quality($updated, 'edited_unverified');
        $quality['passed'] = false;
        if ($prevtier !== '') {
            $quality['previous_tier'] = $prevtier;
        }
        $quality['edited_at'] = time();
        $updated['quality'] = $quality;
        return $updated;
    }

    /** Retain the server's assessment metadata when an existing personal item is edited over AJAX. */
    public static function apply_content_edit(array $original, array $updated): array {
        unset($updated['assessment_meta']);
        if (isset($original['assessment_meta']) && is_array($original['assessment_meta'])) {
            $updated['assessment_meta'] = $original['assessment_meta'];
        }
        $originalbyslot = [];
        foreach (($original['segments'] ?? []) as $segment) {
            foreach (($segment['quiz'] ?? []) as $question) {
                if (!empty($question['requested_slot'])) {
                    $originalbyslot[(int)$question['requested_slot']] = $question;
                }
            }
        }
        foreach ($updated['segments'] as $index => &$segment) {
            foreach ($segment['quiz'] as $offset => &$question) {
                $slot = (int)($question['requested_slot'] ?? 0);
                $old = $slot ? ($originalbyslot[$slot] ?? []) : ($original['segments'][$index]['quiz'][$offset] ?? []);
                if (isset($old['requested_slot'])) {
                    $oldslot = (int)$old['requested_slot'];
                    $old = $originalbyslot[$oldslot] ?? [];
                    unset($originalbyslot[$oldslot]);
                }
                foreach (['quality', 'requested_slot', 'requested_bloom_level', 'requested_skill_id', 'source_ref'] as $field) {
                    unset($question[$field]);
                    if (isset($old[$field])) {
                        $question[$field] = $old[$field];
                    }
                }
                if (isset($updated['assessment_meta']) || isset($old['quality'])) {
                    $question = self::invalidate_quality_on_edit($old, $question);
                }
            }
            unset($question);
        }
        unset($segment);
        self::refresh_summary_after_edit($updated);
        return $updated;
    }

    /** Count the targets in the original plan, including targets that no question occupies. */
    public static function blueprint_summary(array $questions, array $blueprint = [], int $previouscount = 0): array {
        $planned = array_column($blueprint, null, 'slot');
        $byslot = [];
        foreach ($questions as $index => $question) {
            $bloom = self::normalize_bloom($question['requested_bloom_level'] ?? '');
            $skill = self::normalize_skill($question['requested_skill_id'] ?? '');
            if ($bloom === '' && $skill === '' && empty($question['requested_slot'])) {
                continue;
            }
            $slot = (int)($question['requested_slot'] ?? 0) ?: $index + 1;
            if (!$blueprint) {
                $planned[$slot] ??= ['slot' => $slot, 'bloom_level' => $bloom, 'skill_id' => $skill];
            }
            $byslot[$slot] ??= $question;
        }
        if (!$blueprint && $previouscount > count($planned)) {
            for ($slot = 1; count($planned) < min(30, $previouscount); $slot++) {
                $planned[$slot] ??= ['slot' => $slot, 'bloom_level' => '', 'skill_id' => ''];
            }
        }
        ksort($planned);
        $matched = 0;
        $mismatched = 0;
        $unmet = [];
        foreach ($planned as $slot => $target) {
            $question = $byslot[$slot] ?? null;
            $bloom = self::normalize_bloom($question['bloom_level'] ?? '');
            $skill = self::normalize_skill($question['skill_id'] ?? '');
            $wantedbloom = (string)($target['bloom_level'] ?? '');
            $wantedskill = (string)($target['skill_id'] ?? '');
            if (!$question) {
                $reason = 'missing_question';
            } else if (($wantedbloom !== '' && $bloom !== $wantedbloom) || ($wantedskill !== '' && $skill !== $wantedskill)) {
                $mismatched++;
                $reason = 'label_mismatch';
            } else if (($question['quality']['tier'] ?? '') !== 'ai_verified') {
                $reason = 'unverified';
            } else if (empty($question['quality']['passed'])) {
                $reason = 'not_passed';
            } else {
                $matched++;
                continue;
            }
            $unmet[] = ['slot' => $slot, 'requested_bloom' => $wantedbloom, 'requested_skill' => $wantedskill,
                'actual_bloom' => $bloom, 'actual_skill' => $skill, 'reason' => $reason];
        }
        return ['blueprint_slots' => array_values($planned), 'blueprint_coverage' => [
            'requested_total' => count($planned), 'matched_target' => $matched, 'mismatched_target' => $mismatched,
            'unmet_count' => count($unmet), 'unmet_targets' => array_slice($unmet, 0, 10),
        ]];
    }

    /** Refresh top-level assessment_meta summary after manual edit so stale AI badges do not mislead. */
    public static function refresh_summary_after_edit(array &$content): void {
        if (!isset($content['assessment_meta']) || !is_array($content['assessment_meta'])) {
            return;
        }
        $total = 0;
        $passed = 0;
        $repaired = 0;
        $edited = 0;
        $aiverified = 0;
        $scoresum = 0.0;
        $questions = [];
        $meta = &$content['assessment_meta'];
        $meta['quality_check_enabled'] ??= in_array($meta['quality_gate'] ?? '', ['ai_verified', 'ai_unavailable', 'edited_unverified'], true);
        foreach ((array)($content['segments'] ?? []) as $seg) {
            foreach ((array)($seg['quiz'] ?? []) as $q) {
                if (!is_array($q)) {
                    continue;
                }
                $total++;
                $questions[] = $q;
                $qual = is_array($q['quality'] ?? null) ? $q['quality'] : self::evaluate_rule_quality($q);
                $tier = (string)($qual['tier'] ?? 'rule_checked');
                if ($tier === 'edited_unverified') {
                    $edited++;
                } else if ($tier === 'ai_verified') {
                    $aiverified++;
                }
                if (!empty($qual['passed'])) {
                    $passed++;
                }
                if (!empty($qual['repaired'])) {
                    $repaired++;
                }
                $scoresum += (float)($qual['score'] ?? 0);
            }
        }
        $meta = array_replace($meta, self::blueprint_summary($questions, (array)($meta['blueprint_slots'] ?? []),
            (int)($meta['blueprint_coverage']['requested_total'] ?? 0)));
        if ($edited > 0) {
            $content['assessment_meta']['manually_edited'] = true;
            $content['assessment_meta']['edited_questions'] = $edited;
            if ($aiverified === 0 && ($content['assessment_meta']['quality_gate'] ?? '') === 'ai_verified') {
                $content['assessment_meta']['quality_gate'] = 'edited_unverified';
            }
        }
        if (isset($content['assessment_meta']['quality_summary']) && is_array($content['assessment_meta']['quality_summary'])) {
            $content['assessment_meta']['quality_summary']['total'] = $total;
            $content['assessment_meta']['quality_summary']['passed'] = $passed;
            $content['assessment_meta']['quality_summary']['repaired'] = $repaired;
            $content['assessment_meta']['quality_summary']['avg_score'] = $total ? round($scoresum / $total, 1) : 0.0;
        }
    }

    /** Attach Moodle tags safely without breaking quiz creation if tagging is disabled. */
    public static function tag_question(int $questionid, \context $context, array $question): void {
        global $CFG;
        $tags = self::question_tags($question);
        if (!$tags || empty($CFG->usetags) || !class_exists(\core_tag_tag::class)) {
            return;
        }
        try {
            \core_tag_tag::set_item_tags('core_question', 'question', $questionid, $context, $tags);
        } catch (\Throwable $ignored) {
            // Never abort native Moodle Quiz creation if tagging subsystem is unavailable.
        }
    }

    /**
     * Policy for whether a question is eligible to count toward skill/Bloom statistics & adaptive weak-skill diagnosis.
     * - Failed (`quality_passed === false`), manually edited unverified (`edited_unverified`), and failed-service (`ai_unavailable`)
     *   questions are ALWAYS excluded — even if ALL questions in the item failed service review (`ai_unavailable` never becomes provisional).
     * - When an item contains AI-reviewed passing questions, unreviewed `rule_checked` questions are excluded to prevent mixing.
     * - Only items where the user intentionally opted out of AI check (`rule_checked`) or legacy untagged items provide provisional stats.
     */
    public static function is_stats_eligible(array $q, bool $hasverifiedinitem = false): bool {
        $tier = trim((string)($q['quality_tier'] ?? ($q['quality']['tier'] ?? '')));
        $passed = array_key_exists('quality_passed', $q)
            ? $q['quality_passed']
            : (is_array($q['quality'] ?? null) && array_key_exists('passed', $q['quality']) ? (bool)$q['quality']['passed'] : null);

        if ($tier === 'edited_unverified' || $tier === 'ai_unavailable') {
            return false;
        }
        if ($passed === false) {
            return false;
        }
        if ($hasverifiedinitem && $tier !== '' && $tier !== 'ai_verified') {
            return false;
        }
        return true;
    }

    /**
     * Compute a learner's observed skill/Bloom summary from question metadata & answers.
     * Excludes failed (`passed=false`) and manually edited unverified (`edited_unverified`) questions from skill diagnostics.
     *
     * @param array $questions Map of key => ['correct' => int, 'bloom_level' => string, 'skill_id' => string, ...]
     * @param array $answers Map of key => int chosen option index
     */
    public static function compute_profile(array $questions, array $answers): array {
        $blooms = [];
        foreach (self::BLOOM_LEVELS as $id => $meta) {
            $blooms[$id] = [
                'id' => $id,
                'code' => $meta['code'],
                'label_vi' => $meta['label_vi'],
                'total' => 0,
                'answered' => 0,
                'correct' => 0,
                'accuracy' => null,
                'insufficient_evidence' => true,
            ];
        }
        $skills = [];
        foreach (self::SKILLS as $id => $meta) {
            $skills[$id] = [
                'id' => $id,
                'bloom' => $meta['bloom'],
                'label_vi' => $meta['label_vi'],
                'total' => 0,
                'answered' => 0,
                'correct' => 0,
                'accuracy' => null,
                'insufficient_evidence' => true,
            ];
        }

        $hasverified = false;
        $hasoptout = false;
        foreach ($questions as $q) {
            $qtier = trim((string)($q['quality_tier'] ?? ($q['quality']['tier'] ?? '')));
            $qpassed = array_key_exists('quality_passed', $q)
                ? $q['quality_passed']
                : (is_array($q['quality'] ?? null) && array_key_exists('passed', $q['quality']) ? (bool)$q['quality']['passed'] : null);
            if ($qtier === 'ai_verified' && $qpassed !== false) {
                $hasverified = true;
            } else if (($qtier === 'rule_checked' || $qtier === '') && $qpassed !== false) {
                $hasoptout = true;
            }
        }

        $totalquestions = 0;
        $totalanswered = 0;
        $totalcorrect = 0;
        $eligibleanswered = 0;
        $eligiblecorrect = 0;
        $taggedcount = 0;
        $excludedcount = 0;

        foreach ($questions as $key => $q) {
            $totalquestions++;
            $eligible = self::is_stats_eligible($q, $hasverified);
            if (!$eligible) {
                $excludedcount++;
            }
            $bloom = self::normalize_bloom($q['bloom_level'] ?? '');
            $skill = self::normalize_skill($q['skill_id'] ?? '');
            if ($bloom === '' && $skill !== '') {
                $bloom = self::SKILLS[$skill]['bloom'];
            }
            if ($bloom !== '' || $skill !== '') {
                $taggedcount++;
            }
            if ($eligible) {
                if ($bloom !== '') {
                    $blooms[$bloom]['total']++;
                }
                if ($skill !== '') {
                    $skills[$skill]['total']++;
                }
            }
            if (array_key_exists($key, $answers) && is_int($answers[$key]) && $answers[$key] >= 0) {
                $totalanswered++;
                $iscorrect = $answers[$key] === (int)($q['correct'] ?? -1);
                if ($iscorrect) {
                    $totalcorrect++;
                }
                if ($eligible) {
                    $eligibleanswered++;
                    if ($iscorrect) {
                        $eligiblecorrect++;
                    }
                    if ($bloom !== '') {
                        $blooms[$bloom]['answered']++;
                        if ($iscorrect) {
                            $blooms[$bloom]['correct']++;
                        }
                    }
                    if ($skill !== '') {
                        $skills[$skill]['answered']++;
                        if ($iscorrect) {
                            $skills[$skill]['correct']++;
                        }
                    }
                }
            }
        }

        $weakblooms = [];
        $strongblooms = [];
        foreach ($blooms as $id => &$b) {
            $b['insufficient_evidence'] = $b['answered'] < self::MIN_EVIDENCE_STRONG;
            if ($b['answered'] > 0) {
                $b['accuracy'] = round(($b['correct'] / $b['answered']) * 100, 1);
                if ($b['accuracy'] < 70.0) {
                    $weakblooms[] = $id;
                } else if ($b['accuracy'] >= 80.0 && $b['answered'] >= self::MIN_EVIDENCE_STRONG) {
                    $strongblooms[] = $id;
                }
            }
        }
        unset($b);

        $weakskills = [];
        $strongskills = [];
        foreach ($skills as $id => &$s) {
            $s['insufficient_evidence'] = $s['answered'] < self::MIN_EVIDENCE_STRONG;
            if ($s['answered'] > 0) {
                $s['accuracy'] = round(($s['correct'] / $s['answered']) * 100, 1);
                if ($s['accuracy'] < 70.0) {
                    $weakskills[] = $id;
                } else if ($s['accuracy'] >= 80.0 && $s['answered'] >= self::MIN_EVIDENCE_STRONG) {
                    $strongskills[] = $id;
                }
            }
        }
        unset($s);

        // Sort weakest skills by lowest accuracy first.
        usort($weakskills, static fn($a, $b) => ($skills[$a]['accuracy'] ?? 100) <=> ($skills[$b]['accuracy'] ?? 100));
        usort($weakblooms, static fn($a, $b) => ($blooms[$a]['accuracy'] ?? 100) <=> ($blooms[$b]['accuracy'] ?? 100));

        // If user answered questions and scored >= 70% everywhere, still suggest next higher-order skill to stretch.
        if (!$weakskills && $totalanswered > 0) {
            $answeredskills = array_values(array_filter(array_keys($skills), static fn($sid) => $skills[$sid]['answered'] > 0));
            usort($answeredskills, static fn($a, $b) => ($skills[$a]['accuracy'] ?? 100) <=> ($skills[$b]['accuracy'] ?? 100));
            if ($answeredskills && ($skills[$answeredskills[0]]['accuracy'] ?? 100) < 100.0) {
                $weakskills = [$answeredskills[0]];
                $weakblooms = [$skills[$answeredskills[0]]['bloom']];
            }
        }

        $overallaccuracy = $eligibleanswered > 0
            ? round(($eligiblecorrect / $eligibleanswered) * 100, 1)
            : ($totalanswered > 0 && $excludedcount === 0 ? round(($totalcorrect / $totalanswered) * 100, 1) : null);
        $feedback = self::build_feedback($eligibleanswered, $eligiblecorrect, $overallaccuracy, $weakblooms, $weakskills, $strongskills);

        return [
            'total_questions' => $totalquestions,
            'tagged_questions' => $taggedcount,
            'untagged_questions' => max(0, $totalquestions - $taggedcount),
            'excluded_questions' => $excludedcount,
            'stats_provisional' => !$hasverified && $hasoptout,
            'answered' => $totalanswered,
            'correct' => $totalcorrect,
            'eligible_answered' => $eligibleanswered,
            'eligible_correct' => $eligiblecorrect,
            'accuracy' => $overallaccuracy,
            'blooms' => array_values($blooms),
            'skills' => array_values($skills),
            'weak_blooms' => $weakblooms,
            'weak_skills' => $weakskills,
            'strong_blooms' => $strongblooms,
            'strong_skills' => $strongskills,
            'feedback' => $feedback,
        ];
    }

    /** Aggregate class-wide Bloom x Skill mastery and per-question item difficulty p = B / N. */
    public static function compute_class_analytics(array $questions, iterable $students): array {
        $bloomagg = [];
        foreach (self::BLOOM_LEVELS as $id => $meta) {
            $bloomagg[$id] = [
                'id' => $id, 'code' => $meta['code'], 'label_vi' => $meta['label_vi'],
                'question_count' => 0, 'attempts' => 0, 'correct' => 0, 'accuracy' => null,
            ];
        }
        $skillagg = [];
        foreach (self::SKILLS as $id => $meta) {
            $skillagg[$id] = [
                'id' => $id, 'bloom' => $meta['bloom'], 'label_vi' => $meta['label_vi'],
                'question_count' => 0, 'attempts' => 0, 'correct' => 0, 'accuracy' => null,
            ];
        }
        $hasverified = false;
        foreach ($questions as $q) {
            $qtier = trim((string)($q['quality_tier'] ?? ($q['quality']['tier'] ?? '')));
            $qpassed = array_key_exists('quality_passed', $q)
                ? $q['quality_passed']
                : (is_array($q['quality'] ?? null) && array_key_exists('passed', $q['quality']) ? (bool)$q['quality']['passed'] : null);
            if ($qtier === 'ai_verified' && $qpassed !== false) {
                $hasverified = true;
                break;
            }
        }
        $itemstats = [];
        $eligiblemap = [];
        foreach ($questions as $key => $q) {
            $eligible = self::is_stats_eligible($q, $hasverified);
            $eligiblemap[$key] = $eligible;
            $bloom = self::normalize_bloom($q['bloom_level'] ?? '');
            $skill = self::normalize_skill($q['skill_id'] ?? '');
            if ($bloom === '' && $skill !== '') {
                $bloom = self::SKILLS[$skill]['bloom'];
            }
            if ($eligible) {
                if ($bloom !== '') {
                    $bloomagg[$bloom]['question_count']++;
                }
                if ($skill !== '') {
                    $skillagg[$skill]['question_count']++;
                }
            }
            $itemstats[$key] = [
                'slot' => $q['slot'] ?? '',
                'prompt' => $q['prompt'] ?? '',
                'bloom_level' => $bloom,
                'skill_id' => $skill,
                'stats_eligible' => $eligible,
                'attempts' => 0,
                'correct' => 0,
                'difficulty_p' => null,
                'difficulty_label' => '—',
            ];
        }

        foreach ($students as $student) {
            $ans = practice_progress::answers($student->answers ?? null, $questions);
            foreach ($ans as $key => $choice) {
                if (!isset($questions[$key])) {
                    continue;
                }
                $iscorrect = $choice === (int)$questions[$key]['correct'];
                $itemstats[$key]['attempts']++;
                if ($iscorrect) {
                    $itemstats[$key]['correct']++;
                }
                if (empty($eligiblemap[$key])) {
                    continue;
                }
                $b = $itemstats[$key]['bloom_level'];
                $s = $itemstats[$key]['skill_id'];
                if ($b !== '') {
                    $bloomagg[$b]['attempts']++;
                    if ($iscorrect) {
                        $bloomagg[$b]['correct']++;
                    }
                }
                if ($s !== '') {
                    $skillagg[$s]['attempts']++;
                    if ($iscorrect) {
                        $skillagg[$s]['correct']++;
                    }
                }
            }
        }

        foreach ($bloomagg as &$b) {
            if ($b['attempts'] > 0) {
                $b['accuracy'] = round(($b['correct'] / $b['attempts']) * 100, 1);
            }
        }
        unset($b);
        foreach ($skillagg as &$s) {
            if ($s['attempts'] > 0) {
                $s['accuracy'] = round(($s['correct'] / $s['attempts']) * 100, 1);
            }
        }
        unset($s);
        foreach ($itemstats as &$item) {
            $item['insufficient_data'] = $item['attempts'] < self::MIN_CLASS_DIFFICULTY_N;
            if ($item['attempts'] > 0) {
                $p = round($item['correct'] / $item['attempts'], 2);
                $pct = round(($item['correct'] / $item['attempts']) * 100, 1);
                $item['difficulty_p'] = $p;
                $item['current_correct_rate'] = $pct;
                $suffix = $item['attempts'] < self::MIN_CLASS_DIFFICULTY_N ? ' · ít dữ liệu' : '';
                $item['difficulty_label'] = "{$item['correct']}/{$item['attempts']} ({$pct}%{$suffix})";
            }
        }
        unset($item);

        return [
            'blooms' => array_values($bloomagg),
            'skills' => array_values($skillagg),
            'items' => array_values($itemstats),
        ];
    }

    private static function build_feedback(
        int $answered,
        int $correct,
        ?float $accuracy,
        array $weakblooms,
        array $weakskills,
        array $strongskills
    ): string {
        if ($answered === 0) {
            return 'Hãy trả lời các câu hỏi ôn tập để hệ thống tổng hợp kết quả theo 09 nhóm kỹ năng / 06 bậc Bloom và gợi ý đề ôn cá nhân hóa.';
        }
        $parts = ["Kết quả quan sát được: đã trả lời {$answered} câu, đúng {$correct} câu ({$accuracy}%)."];
        if ($strongskills) {
            $labels = array_map(static fn($s) => $s . ' (' . self::SKILLS[$s]['label_vi'] . ')', array_slice($strongskills, 0, 2));
            $parts[] = 'Làm tốt (≥2 câu): ' . implode(', ', $labels) . '.';
        }
        if ($weakskills) {
            $labels = array_map(static fn($s) => $s . ' (' . self::SKILLS[$s]['label_vi'] . ')', array_slice($weakskills, 0, 3));
            $parts[] = 'Gợi ý ôn tập: ' . implode(', ', $labels) . '. Bấm "Tạo đề ôn cá nhân hóa theo điểm yếu" để luyện thêm.';
        } else if ($weakblooms) {
            $labels = array_map(static fn($b) => self::BLOOM_LEVELS[$b]['code'] . ' (' . self::BLOOM_LEVELS[$b]['label_vi'] . ')', array_slice($weakblooms, 0, 2));
            $parts[] = 'Gợi ý ôn tập bậc nhận thức: ' . implode(', ', $labels) . '.';
        } else {
            $parts[] = 'Tỷ lệ đúng hiện tại khá tốt (lưu ý: kết quả trên ít câu chỉ mang tính tham khảo). Bạn có thể tạo thêm đề nâng cao (B4–B6).';
        }
        return implode(' ', $parts);
    }

    /** Render compact Bootstrap badges for a single question (Bloom, Skill, Quality Gate). */
    public static function render_question_badges(array $question): string {
        $bloom = self::normalize_bloom($question['bloom_level'] ?? '');
        $skill = self::normalize_skill($question['skill_id'] ?? '');
        $quality = is_array($question['quality'] ?? null) ? $question['quality'] : null;
        if ($bloom === '' && $skill === '' && !$quality) {
            return '';
        }
        $out = '<div class="pq-cognitive-badges d-flex flex-wrap gap-1 mb-2">';
        if ($bloom !== '') {
            $meta = self::BLOOM_LEVELS[$bloom];
            $out .= '<span class="badge pq-badge-bloom pq-bloom-' . s($bloom) . '">'
                . s($meta['code'] . ' · ' . $meta['label_vi']) . '</span>';
        }
        if ($skill !== '') {
            $out .= '<span class="badge pq-badge-skill" title="' . s(self::SKILLS[$skill]['label_vi']) . '">'
                . s($skill . ' · ' . self::SKILLS[$skill]['label_vi']) . '</span>';
        }
        if ($quality !== null) {
            $tier = (string)($quality['tier'] ?? 'rule_checked');
            $isai = $tier === 'ai_verified';
            $isedited = $tier === 'edited_unverified';
            $score = (int)($quality['score'] ?? 0);
            $passed = !empty($quality['passed']);
            $repaired = !empty($quality['repaired']);
            $issues = is_array($quality['issues'] ?? null) ? implode('; ', $quality['issues']) : '';
            if ($isai) {
                $checks = is_array($quality['checks'] ?? null) ? $quality['checks'] : [];
                $hasminorwarn = $passed && (in_array(false, $checks, true) || $issues !== '' || (!$checks && $score < 90));
                $cls = !$passed
                    ? 'bg-warning-subtle text-warning-emphasis border border-warning-subtle'
                    : ($hasminorwarn
                        ? 'bg-info-subtle text-info-emphasis border border-info-subtle'
                        : 'bg-success-subtle text-success border border-success-subtle');
                $base = !$passed
                    ? (!empty($quality['insufficient_source_context']) ? "⚠ Thiếu nguồn {$score}%" : "⚠ Cần duyệt {$score}%")
                    : ($hasminorwarn ? "✓ Đạt cốt lõi {$score}% · còn cảnh báo" : "✓ AI rà soát {$score}%");
                $label = $base . ($repaired ? ' · Đã tự sửa' : '');
                $out .= '<span class="badge ' . $cls . '" title="' . s($issues) . '">' . s($label) . '</span>';
            } else if ($isedited) {
                $tip = $issues !== '' ? $issues : 'Câu hỏi đã được chỉnh sửa thủ công sau khi sinh — cần rà soát lại.';
                $out .= '<span class="badge bg-info-subtle text-info-emphasis border border-info-subtle" title="' . s($tip) . '">✎ Đã sửa thủ công</span>';
            } else {
                $cls = $passed ? 'bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle' : 'bg-warning-subtle text-warning-emphasis border border-warning-subtle';
                $label = $passed ? 'Kiểm tra cấu trúc' : '⚠ Lỗi cấu trúc';
                $tip = $issues !== '' ? $issues : 'Chưa bật rà soát ngữ nghĩa AI (chỉ kiểm tra cấu trúc cơ bản).';
                $out .= '<span class="badge ' . $cls . '" title="' . s($tip) . '">' . s($label) . '</span>';
            }
        }
        $out .= '</div>';
        return $out;
    }

    /** Render summary bar of Bloom x Skill coverage + Quality Gate score for a content JSON. */
    public static function render_assessment_summary(array $content): string {
        $meta = is_array($content['assessment_meta'] ?? null) ? $content['assessment_meta'] : null;
        if (!$meta) {
            return '';
        }
        $blooms = is_array($meta['bloom_counts'] ?? null) ? $meta['bloom_counts'] : [];
        $skills = is_array($meta['skill_counts'] ?? null) ? $meta['skill_counts'] : [];
        $qsum = is_array($meta['quality_summary'] ?? null) ? $meta['quality_summary'] : [];
        $bloompills = [];
        foreach (self::BLOOM_LEVELS as $id => $info) {
            $cnt = (int)($blooms[$id] ?? 0);
            if ($cnt > 0) {
                $bloompills[] = '<span class="badge pq-badge-bloom pq-bloom-' . s($id) . '">'
                    . s($info['code'] . ' ' . $info['label_vi'] . ': ' . $cnt) . '</span>';
            }
        }
        $skillpills = [];
        foreach (self::SKILLS as $id => $info) {
            $cnt = (int)($skills[$id] ?? 0);
            if ($cnt > 0) {
                $skillpills[] = '<span class="badge pq-badge-skill" title="' . s($info['label_vi']) . '">'
                    . s($id . ': ' . $cnt) . '</span>';
            }
        }
        if (!$bloompills && !$skillpills) {
            return '';
        }
        $gate = (string)($meta['quality_gate'] ?? 'rule_checked');
        $isaigate = $gate === 'ai_verified';
        $isaiunavailable = $gate === 'ai_unavailable';
        $iseditedgate = $gate === 'edited_unverified';
        $manuallyedited = !empty($meta['manually_edited']);
        $total = (int)($qsum['total'] ?? 0);
        $passed = (int)($qsum['passed'] ?? 0);
        $repaired = (int)($qsum['repaired'] ?? 0);
        $avg = (float)($qsum['avg_score'] ?? 0);

        $bordercls = $isaigate ? 'border-info' : ($isaiunavailable ? 'border-warning' : 'border-secondary-subtle');
        $html = '<div class="card mb-3 ' . $bordercls . ' pq-assessment-summary"><div class="card-body py-2 px-3">';
        $html .= '<div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">';
        $html .= '<strong class="small">Phân bố khung đánh giá (09 nhóm kỹ năng theo 06 bậc Bloom)</strong>';
        if ($isaigate && $total > 0) {
            $cls = ($passed === $total && !$manuallyedited)
                ? 'bg-success-subtle text-success border border-success-subtle'
                : 'bg-warning-subtle text-warning-emphasis border border-warning-subtle';
            $prefix = ($passed === $total && !$manuallyedited) ? '✓' : '⚠';
            $editnote = $manuallyedited ? ' · Có câu sửa thủ công' : '';
            $html .= '<span class="badge ' . $cls . '">'
                . s("{$prefix} AI rà soát (Rubric 6 tiêu chí): {$passed}/{$total} đạt · TB {$avg}%" . ($repaired ? " · Tự sửa {$repaired}" : '') . $editnote)
                . '</span>';
        } else if ($iseditedgate) {
            $html .= '<span class="badge bg-info-subtle text-info-emphasis border border-info-subtle">'
                . '✎ Đã chỉnh sửa thủ công (cần rà soát AI lại)'
                . '</span>';
        } else if ($isaiunavailable) {
            $reason = trim((string)($meta['quality_gate_reason'] ?? ''));
            $tip = $reason !== '' ? $reason : 'Gemini tạm quá tải khi rà soát; hệ thống vẫn đã kiểm tra cấu trúc câu hỏi.';
            $html .= '<span class="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle" title="' . s($tip) . '">'
                . '⚠ Rà soát AI tạm gián đoạn — đang dùng kiểm tra cấu trúc'
                . '</span>';
        } else {
            $html .= '<span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">'
                . 'Chỉ kiểm tra cấu trúc (chưa bật rà soát AI)'
                . '</span>';
        }
        $html .= '</div>';
        if ($bloompills) {
            $html .= '<div class="d-flex flex-wrap gap-1 mb-1"><span class="small text-muted me-1">Bloom:</span>' . implode('', $bloompills) . '</div>';
        }
        if ($skillpills) {
            $html .= '<div class="d-flex flex-wrap gap-1"><span class="small text-muted me-1">Kỹ năng:</span>' . implode('', $skillpills) . '</div>';
        }
        $bpcov = is_array($meta['blueprint_coverage'] ?? null) ? $meta['blueprint_coverage'] : null;
        if ($bpcov && (int)($bpcov['unmet_count'] ?? ($bpcov['mismatched_target'] ?? 0)) > 0) {
            $unmet = (int)($bpcov['unmet_count'] ?? ($bpcov['mismatched_target'] ?? 0));
            $mis = (int)($bpcov['mismatched_target'] ?? 0);
            $reqtot = (int)($bpcov['requested_total'] ?? $total);
            $detail = $mis > 0 ? " (trong đó {$mis} câu lệch nhãn mục tiêu)" : '';
            $html .= '<div class="small text-warning-emphasis mt-1">'
                . s("⚠ Có {$unmet}/{$reqtot} mục tiêu Blueprint chưa được đáp ứng đầy đủ{$detail}; độ bao phủ chỉ tính các câu đạt chuẩn và khớp nhãn.")
                . '</div>';
        }
        if (!empty($meta['source_truncated'])) {
            $html .= '<div class="small text-warning-emphasis mt-1">'
                . '⚠ Học liệu nguồn vượt giới hạn ngữ cảnh ở một số phân đoạn — các câu thiếu căn cứ đã được đánh dấu chờ giảng viên duyệt thủ công.'
                . '</div>';
        }
        $html .= '</div></div>';
        return $html;
    }
}
