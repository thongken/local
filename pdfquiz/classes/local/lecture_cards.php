<?php
namespace local_pdfquiz\local;

defined('MOODLE_INTERNAL') || die();

/** Render a lecture as a set of reading and practice cards. */
class lecture_cards {
    public static function render(array $content, bool $audio = false): string {
        global $OUTPUT;

        $sections = [];
        $segments = $content['segments'] ?? [];
        foreach (is_array($segments) ? $segments : [] as $segment) {
            if (!is_array($segment)) {
                continue;
            }
            $lesson = is_array($segment['lesson'] ?? null) ? $segment['lesson'] : [];
            $text = self::text($lesson['teaching_text'] ?? '') ?: self::text($segment['segment_summary'] ?? '');
            $takeaways = self::lines($lesson['key_takeaways'] ?? []);
            $examples = self::entries($lesson['examples'] ?? [], ['title', 'explanation']);
            $exercises = self::entries($segment['exercises'] ?? [], ['instruction', 'expected_answer', 'solution']);
            $quiz = self::entries($segment['quiz'] ?? [], ['question', 'correct_answer', 'explanation'], true);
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
            return '';
        }
        $summary = is_array($content['summary'] ?? null) ? $content['summary'] : [];
        $summarytext = self::text($summary['short_summary'] ?? '');
        $summarypoints = self::lines($summary['main_points'] ?? []);

        return $OUTPUT->render_from_template('local_pdfquiz/lecture_cards', [
            'sections' => $sections,
            'summarytext' => $summarytext,
            'summarypoints' => $summarypoints,
            'hassummary' => $summarytext !== '' || $summarypoints,
            'hassummarypoints' => (bool)$summarypoints,
        ]);
    }

    private static function text($value): string {
        return is_string($value) ? trim($value) : '';
    }

    private static function lines($values): array {
        return is_array($values) ? array_values(array_filter(array_map([self::class, 'text'], $values), 'strlen')) : [];
    }

    /** Keep only the expected text fields before passing content to the escaping template. */
    private static function entries($values, array $fields, bool $withoptions = false): array {
        $entries = [];
        foreach (is_array($values) ? $values : [] as $value) {
            if (!is_array($value)) {
                continue;
            }
            $entry = [];
            foreach ($fields as $field) {
                $entry[$field] = self::text($value[$field] ?? '');
            }
            if ($withoptions) {
                $entry['options'] = [];
                $options = $value['options'] ?? [];
                $reasons = $value['option_explanations'] ?? [];
                foreach (is_array($options) ? $options : [] as $index => $option) {
                    $label = self::text($option);
                    if ($label !== '') {
                        $entry['options'][] = [
                            'label' => $label,
                            'feedback' => is_array($reasons) ? self::text($reasons[$index] ?? '') : '',
                        ];
                    }
                }
            }
            if (array_key_exists('solution', $entry)) {
                $entry['hasanswer'] = $entry['solution'] !== '' || $entry['expected_answer'] !== '';
            }
            $entries[] = $entry;
        }
        return $entries;
    }

    /** Enable interactive practice and the card layout for older lectures. */
    public static function require_assets(string $html): void {
        global $PAGE;
        if (preg_match('/\blocal-pdfquiz-lecture(?:-cards)?\b/', $html)) {
            $PAGE->requires->js_call_amd('local_pdfquiz/lecture_legacy', 'init', [[
                'readmore' => get_string('lecturelegacyreadmore', 'local_pdfquiz'),
            ]]);
        }
    }

    /** Handle students opening a published lecture directly from the course index. */
    public static function native_page(\core\hook\output\before_standard_head_html_generation $hook): void {
        global $PAGE;
        if ($PAGE->cm?->modname === 'page' &&
                $PAGE->url->compare(new \moodle_url('/mod/page/view.php'), URL_MATCH_BASE)) {
            self::require_assets($PAGE->activityrecord->content ?? '');
        }
    }
}
