<?php
namespace local_pdfquiz\local;

defined('MOODLE_INTERNAL') || die();

/** Identify and grade the questions of the current version of a lecture. */
class practice_questions {
    /** Recognise the original lecture layout and the card layout. */
    public static function is_lecture(string $html): bool {
        return (bool)preg_match('/\blocal-pdfquiz-lecture(?:-cards)?\b/', $html);
    }

    /** Extract questions from the HTML already stored in a published Moodle Page. */
    public static function from_html(string $html): array {
        if (!self::is_lecture($html)) {
            return [];
        }
        $dom = new \DOMDocument();
        $dom->loadHTML('<?xml encoding="UTF-8">' . $html, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING);
        $xpath = new \DOMXPath($dom);
        $classes = 'concat(" ", normalize-space(@class), " ")';
        $roots = '//*[contains(' . $classes . ', " local-pdfquiz-lecture-cards ") or ' .
            'contains(' . $classes . ', " local-pdfquiz-lecture ")]';
        $questions = [];
        $occurrences = [];
        $slot = 0;
        foreach ($xpath->query($roots . '//ol/li[p and ul/li[2] and details/p]') as $node) {
            $options = [];
            foreach ($xpath->query('ul/li', $node) as $option) {
                $options[] = self::text($option->textContent);
            }
            $paragraphs = $xpath->query('details/p', $node);
            $answer = self::text($paragraphs->item(0)->textContent);
            if ($paragraphs->length === 1 && !in_array($answer, $options, true)) {
                // In older Pages the correct answer and its explanation share one paragraph.
                $length = 0;
                $combined = $answer;
                foreach ($options as $option) {
                    if (strlen($option) > $length && str_starts_with($combined, $option . ' — ')) {
                        $answer = $option;
                        $length = strlen($option);
                    }
                }
            }
            $question = $xpath->query('p', $node)->item(0)->textContent;
            $bloom = $node instanceof \DOMElement ? $node->getAttribute('data-bloom') : '';
            $skill = $node instanceof \DOMElement ? $node->getAttribute('data-skill') : '';
            $qtier = $node instanceof \DOMElement ? $node->getAttribute('data-quality-tier') : '';
            $qpassedraw = $node instanceof \DOMElement ? $node->getAttribute('data-quality-passed') : '';
            $qpassed = $qpassedraw === '' ? null : ($qpassedraw === '1');
            self::add($questions, $occurrences, (string)$slot++, $question, $options, $answer, $bloom, $skill, $qtier, $qpassed);
        }
        return $questions;
    }

    /** Read saved personal lessons or quizzes, which retain the original structured JSON. */
    public static function from_content(?array $content): array {
        $questions = [];
        $occurrences = [];
        foreach ((array)($content['segments'] ?? []) as $segmentindex => $segment) {
            foreach ((array)($segment['quiz'] ?? []) as $questionindex => $question) {
                $slot = "$segmentindex-$questionindex";
                $qual = is_array($question['quality'] ?? null) ? $question['quality'] : null;
                $qtier = $qual !== null ? (string)($qual['tier'] ?? '') : '';
                $qpassed = ($qual !== null && array_key_exists('passed', $qual)) ? (bool)$qual['passed'] : null;
                self::add($questions, $occurrences, $slot, $question['question'] ?? null,
                    (array)($question['options'] ?? []), $question['correct_answer'] ?? null,
                    $question['bloom_level'] ?? '', $question['skill_id'] ?? '', $qtier, $qpassed);
            }
        }
        return $questions;
    }

    /** Match the normalisation used for the choices displayed by the practice renderer. */
    private static function add(
        array &$questions,
        array &$occurrences,
        string $slot,
        $prompt,
        array $options,
        $answer,
        $bloom = '',
        $skill = '',
        string $qualitytier = '',
        ?bool $qualitypassed = null
    ): void {
        $prompt = self::text($prompt);
        $options = array_values(array_map([self::class, 'text'], $options));
        $answer = self::text($answer);
        $correct = array_search($answer, $options, true);
        if ($correct === false && preg_match('/^[A-D]$/i', $answer)) {
            $correct = ord(strtoupper($answer)) - ord('A');
        }
        if ($prompt === '' || count($options) < 2 || in_array('', $options, true) ||
                count(array_unique($options)) !== count($options) || $correct === false || !isset($options[$correct])) {
            return;
        }
        $normskill = assessment_framework::normalize_skill($skill);
        $normbloom = assessment_framework::normalize_bloom($bloom);
        if ($normbloom === '' && $normskill !== '') {
            $normbloom = assessment_framework::SKILLS[$normskill]['bloom'];
        }
        // An answer must refer to both the graded question and the skill that it measured.
        // Keep legacy keys for questions that have never been classified.
        $identity = [$prompt, $options, $correct];
        if ($normbloom !== '' || $normskill !== '') {
            $identity[] = $normbloom;
            $identity[] = $normskill;
        }
        $fingerprint = hash('sha256', json_encode($identity, JSON_THROW_ON_ERROR));
        $occurrences[$fingerprint] = ($occurrences[$fingerprint] ?? 0) + 1;
        $key = hash('sha256', $fingerprint . '-' . $occurrences[$fingerprint]);
        $questions[$key] = [
            'slot' => $slot,
            'correct' => $correct,
            'choices' => count($options),
            'prompt' => $prompt,
            'bloom_level' => $normbloom,
            'skill_id' => $normskill,
            'quality_tier' => trim($qualitytier),
            'quality_passed' => $qualitypassed,
        ];
    }

    private static function text($value): string {
        return is_string($value) ? trim(preg_replace('/[\s\x{FEFF}]+/u', ' ', $value) ?? '') : '';
    }
}
