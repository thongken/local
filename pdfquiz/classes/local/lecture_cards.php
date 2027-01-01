<?php
namespace local_pdfquiz\local;

defined('MOODLE_INTERNAL') || die();

/** Render a lecture as a set of reading and practice cards. */
class lecture_cards {
    public static function render(array $content, bool $audio = false): string {
        global $OUTPUT;
        $context = self::context($content, $audio);
        return $context ? $OUTPUT->render_from_template('local_pdfquiz/lecture_cards', $context) : '';
    }

    /** Shared, escaped-by-Mustache view data for published pages and restored browser drafts. */
    public static function context(array $content, bool $audio = false): array {

        $sections = [];
        $segments = $content['segments'] ?? [];
        foreach (is_array($segments) ? $segments : [] as $segmentindex => $segment) {
            if (!is_array($segment)) {
                continue;
            }
            $lesson = is_array($segment['lesson'] ?? null) ? $segment['lesson'] : [];
            $text = self::text($lesson['teaching_text'] ?? '') ?: self::text($segment['segment_summary'] ?? '');
            $takeaways = self::lines($lesson['key_takeaways'] ?? []);
            $examples = self::entries($lesson['examples'] ?? [], ['title', 'explanation']);
            $exercises = self::entries($segment['exercises'] ?? [], ['instruction', 'expected_answer', 'solution']);
            $quiz = self::entries($segment['quiz'] ?? [], ['question', 'correct_answer', 'explanation'], (string)$segmentindex);
            if ($text === '' && !$takeaways && !$examples && !$exercises && !$quiz) {
                continue;
            }
            $sectionsummary = '';
            if ($audio) {
                $start = self::text($segment['start_time'] ?? '');
                $end = self::text($segment['end_time'] ?? '');
                $source = $start !== '' && $end !== '' ? "$start – $end" : '';
                $sectionsummary = self::text($segment['segment_summary'] ?? '');
            } else {
                $first = max(1, (int)($segment['page_start'] ?? 1));
                $last = max($first, (int)($segment['page_end'] ?? $first));
                $source = $first === $last
                    ? get_string('lecturecardpage', 'local_pdfquiz', $first)
                    : get_string('lecturecardpages', 'local_pdfquiz', (object)['first' => $first, 'last' => $last]);
            }
            $sections[] = [
                'title' => self::text($lesson['title'] ?? '') ?:
                    get_string('segment', 'local_pdfquiz') . ' ' . (count($sections) + 1),
                'source' => $source,
                'sectionsummary' => $sectionsummary !== $text ? $sectionsummary : '',
                'takeaways' => array_slice($takeaways, 0, 3),
                'hastakeaways' => (bool)$takeaways,
                'excerpt' => !$takeaways && $text !== ''
                    ? \core_text::substr($text, 0, 210) . (\core_text::strlen($text) > 210 ? '…' : '')
                    : '',
                'text' => $text,
                'moretakeaways' => array_slice($takeaways, 3),
                'hasmoretakeaways' => count($takeaways) > 3,
                'examples' => $examples,
                'hasdetails' => $text !== '' || $examples || count($takeaways) > 3,
                'exercises' => $exercises,
                'hasexercises' => (bool)$exercises,
                'quiz' => $quiz,
                'hasquiz' => (bool)$quiz,
            ];
        }
        if (!$sections) {
            return [];
        }
        $summary = is_array($content['summary'] ?? null) ? $content['summary'] : [];
        $summarytext = self::text($summary['short_summary'] ?? '');
        $summarypoints = self::lines($summary['main_points'] ?? []);

        return [
            'sections' => $sections,
            'summarytext' => $summarytext,
            'summarypoints' => $summarypoints,
            'hassummary' => $summarytext !== '' || $summarypoints,
            'hassummarypoints' => (bool)$summarypoints,
        ];
    }

    private static function text($value): string {
        return is_string($value) ? trim($value) : '';
    }

    private static function lines($values): array {
        return is_array($values) ? array_values(array_filter(array_map([self::class, 'text'], $values), 'strlen')) : [];
    }

    /** Keep only the expected text fields before passing content to the escaping template. */
    private static function entries($values, array $fields, ?string $segment = null): array {
        $entries = [];
        foreach (is_array($values) ? $values : [] as $index => $value) {
            if (!is_array($value)) {
                continue;
            }
            $entry = [];
            foreach ($fields as $field) {
                $entry[$field] = self::text($value[$field] ?? '');
            }
            if ($segment !== null) {
                $entry['slot'] = "$segment-$index";
                $bloom = assessment_framework::normalize_bloom($value['bloom_level'] ?? '');
                $skill = assessment_framework::normalize_skill($value['skill_id'] ?? '');
                $quality = is_array($value['quality'] ?? null) ? $value['quality'] : null;
                $entry['bloom_level'] = $bloom;
                $entry['skill_id'] = $skill;
                $entry['bloom_label'] = assessment_framework::bloom_badge_text($bloom);
                $entry['skill_label'] = assessment_framework::skill_badge_text($skill);
                $entry['quality_score'] = $quality !== null ? (string)(int)($quality['score'] ?? 0) : '';
                $entry['quality_passed'] = $quality !== null ? (!empty($quality['passed']) ? '1' : '0') : '';
                $entry['quality_tier'] = $quality !== null ? (string)($quality['tier'] ?? 'rule_checked') : '';
                $entry['quality_label'] = '';
                $entry['quality_class'] = '';
                if ($quality !== null) {
                    $qscore = (int)($quality['score'] ?? 0);
                    $qpassed = !empty($quality['passed']);
                    $qtier = (string)($quality['tier'] ?? 'rule_checked');
                    if ($qtier === 'ai_verified') {
                        $checks = is_array($quality['checks'] ?? null) ? $quality['checks'] : [];
                        $hasissues = is_array($quality['issues'] ?? null) && !empty($quality['issues']);
                        $hasminorwarn = $qpassed && (in_array(false, $checks, true) || $hasissues || (!$checks && $qscore < 90));
                        $base = !$qpassed
                            ? (!empty($quality['insufficient_source_context']) ? "⚠ Thiếu nguồn {$qscore}%" : "⚠ Cần duyệt {$qscore}%")
                            : ($hasminorwarn ? "✓ Đạt cốt lõi {$qscore}% · còn cảnh báo" : "✓ AI rà soát {$qscore}%");
                        $entry['quality_label'] = $base . (!empty($quality['repaired']) ? ' · Đã tự sửa' : '');
                        $entry['quality_class'] = !$qpassed
                            ? 'bg-warning-subtle text-warning-emphasis border border-warning-subtle'
                            : ($hasminorwarn
                                ? 'bg-info-subtle text-info-emphasis border border-info-subtle'
                                : 'bg-success-subtle text-success border border-success-subtle');
                    } else if ($qtier === 'edited_unverified') {
                        $entry['quality_label'] = '✎ Đã sửa thủ công';
                        $entry['quality_class'] = 'bg-info-subtle text-info-emphasis border border-info-subtle';
                    } else {
                        $entry['quality_label'] = $qpassed ? 'Kiểm tra cấu trúc' : '⚠ Lỗi cấu trúc';
                        $entry['quality_class'] = $qpassed
                            ? 'bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle'
                            : 'bg-warning-subtle text-warning-emphasis border border-warning-subtle';
                    }
                }
                $entry['hasbadges'] = $entry['bloom_label'] !== '' || $entry['skill_label'] !== '' || $entry['quality_label'] !== '';
                $entry['options'] = [];
                $options = $value['options'] ?? [];
                $reasons = $value['option_explanations'] ?? [];
                foreach (is_array($options) ? $options : [] as $optionindex => $option) {
                    $entry['options'][] = [
                        'label' => self::text($option),
                        'feedback' => is_array($reasons) ? self::text($reasons[$optionindex] ?? '') : '',
                    ];
                }
            }
            if (array_key_exists('solution', $entry)) {
                $entry['hasanswer'] = $entry['solution'] !== '' || $entry['expected_answer'] !== '';
            }
            $entries[] = $entry;
        }
        return $entries;
    }

    /** Enable practice and upgrade older Page layouts on display. */
    public static function require_assets(string $html, array $options = []): void {
        global $PAGE;
        if (practice_questions::is_lecture($html)) {
            $PAGE->requires->js_call_amd('local_pdfquiz/lecture_legacy', 'init', [$options + [
                'readmore' => get_string('lecturelegacyreadmore', 'local_pdfquiz'),
            ]]);
        }
    }

    public static function course_options(int $cmid, string $html): array {
        $context = \context_module::instance($cmid);
        $questions = practice_questions::from_html($html);
        $options = [];
        if ($questions && practice_progress::can_answer_course($context)) {
            $options['progress'] = practice_progress::configuration('course', $cmid, $questions);
            $options['adaptive'] = practice_progress::adaptive_options('course', $cmid);
        }
        if ($questions && has_capability(practice_progress::REPORT_CAPABILITY, $context)) {
            $options['report'] = (new \moodle_url('/local/pdfquiz/lecture_progress.php', ['id' => $cmid]))->out(false);
        }
        return $options;
    }

    /** Handle students opening a published lecture directly from the course index. */
    public static function native_page(\core\hook\output\before_standard_head_html_generation $hook): void {
        global $PAGE;
        if ($PAGE->cm?->modname === 'page' &&
                $PAGE->url->compare(new \moodle_url('/mod/page/view.php'), URL_MATCH_BASE)) {
            $html = $PAGE->activityrecord->content ?? '';
            if (practice_questions::is_lecture($html)) {
                self::require_assets($html, ['selector' => '.generalbox.center.clearfix'] + self::course_options($PAGE->cm->id, $html));
            }
        }
    }
}
