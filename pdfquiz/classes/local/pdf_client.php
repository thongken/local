<?php
namespace local_pdfquiz\local;

defined('MOODLE_INTERNAL') || die();

/**
 * HTTP client communicating with the Process-PDF Python FastAPI service.
 */
class pdf_client {
    public const MAX_LECTURE_FEEDBACK = 6000;

    public static function base_url(): string {
        $url = trim((string)get_config('local_pdfquiz', 'serviceurl'));
        if ($url === '') {
            $url = 'http://127.0.0.1:8002';
        }
        return rtrim($url, '/');
    }

    public static function timeout(): int {
        $timeout = (int)get_config('local_pdfquiz', 'timeout');
        return $timeout >= 15 ? $timeout : 300;
    }

    public static function default_model(): string {
        $model = trim((string)get_config('local_pdfquiz', 'model'));
        return $model !== '' ? $model : 'gemini/gemini-3.5-flash-lite';
    }

    public static function verify_enabled(): bool {
        // Automatic verification is opt-in: it costs extra tokens. Teachers normally use the on-demand button.
        return (bool)get_config('local_pdfquiz', 'enableverify');
    }

    public static function verify_model(): string {
        $model = trim((string)get_config('local_pdfquiz', 'verifymodel'));
        return $model !== '' ? $model : 'gemini/gemini-3.8-flash';
    }

    /** Fields telling the Python service to re-check every question with a second model. */
    public static function verify_fields(): array {
        if (!self::verify_enabled()) {
            return ['verify' => '0'];
        }
        return [
            'verify' => '1',
            'verify_model' => self::verify_model(),
            'verify_api_key' => trim((string)get_config('local_pdfquiz', 'verifyapikey')),
        ];
    }

    public static function max_pages(): int {
        $max = (int)get_config('local_pdfquiz', 'maxpages');
        return $max >= 1 ? $max : 100;
    }

    public static function has_system_key(): bool {
        return trim((string)get_config('local_pdfquiz', 'apikey')) !== '';
    }

    public static function allow_user_key(): bool {
        $val = get_config('local_pdfquiz', 'allowuserapikey');
        return $val === false ? true : (bool)$val;
    }

    /** Resolve the effective Gemini API key (user override if allowed, otherwise admin system key). */
    public static function resolve_api_key(string $userkey = ''): string {
        $userkey = trim($userkey);
        $syskey = trim((string)get_config('local_pdfquiz', 'apikey'));
        if ($userkey !== '' && self::allow_user_key()) {
            // Guard against browser password managers autofilling a Moodle password (short or containing '@')
            // into the password input when a valid system Gemini key is already configured.
            if ($syskey !== '' && (strlen($userkey) < 30 || str_contains($userkey, '@'))) {
                return $syskey;
            }
            return $userkey;
        }
        if ($syskey !== '') {
            return $syskey;
        }
        return '';
    }

    /** Check health of the Python Process-PDF service. */
    public static function health(): array {
        if (!function_exists('curl_init')) {
            throw new \moodle_exception('serviceerror', 'local_pdfquiz', '', 'PHP cURL extension is not enabled.');
        }
        $ch = curl_init(self::base_url() . '/health');
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT => 10,
            CURLOPT_HTTPHEADER => ['Accept: application/json'],
        ]);
        $body = curl_exec($ch);
        $err = curl_error($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($body === false) {
            throw new \moodle_exception('serviceerror', 'local_pdfquiz', '', $err);
        }
        $decoded = json_decode((string)$body, true);
        if ($status < 200 || $status >= 300 || !is_array($decoded)) {
            throw new \moodle_exception('serviceerror', 'local_pdfquiz', '', 'HTTP ' . $status);
        }
        return $decoded;
    }

    /**
     * Send a PDF file (local path) to Process-PDF service and return extracted summary + quiz JSON.
     *
     * @param string $filepath Absolute path to PDF file on disk
     * @param string $filename Original filename (e.g. lecture.pdf)
     * @param int $numquestions Desired total number of questions (1-30)
     * @param array $options Optional keys: api_key, model, page_from, page_to
     * @return array Decoded JSON response from service
     */
    public static function process_pdf(string $filepath, string $filename, int $numquestions, array $options = []): array {
        return self::process_pdfs([['path' => $filepath, 'filename' => $filename]], $numquestions, $options);
    }

    /** Submit one request for all files in their original order. */
    public static function process_pdfs(array $files, int $numquestions, array $options = []): array {
        if (!function_exists('curl_init')) {
            throw new \moodle_exception('serviceerror', 'local_pdfquiz', '', 'PHP cURL extension is not enabled.');
        }
        if (!$files) {
            throw new \moodle_exception('invalidsource', 'local_pdfquiz');
        }

        $apikey = self::resolve_api_key((string)($options['api_key'] ?? ''));
        $model = trim((string)($options['model'] ?? ''));
        if ($model === '') {
            $model = self::default_model();
        }
        $pagefrom = max(0, (int)($options['page_from'] ?? 0));
        $pageto = max(0, (int)($options['page_to'] ?? 0));
        $enablevision = get_config('local_pdfquiz', 'enablevision');
        $enableocr = get_config('local_pdfquiz', 'enableocr');

        $postfields = [
            'file_count' => (string)count($files),
            'max_bytes' => (string)pdf_source::max_bytes(),
            'num_questions' => (string)$numquestions,
            'model' => $model,
            'max_pages' => (string)self::max_pages(),
            'enable_vision' => ($enablevision === false || $enablevision) ? '1' : '0',
            'enable_ocr' => ($enableocr === false || $enableocr) ? '1' : '0',
            'output_type' => (string)($options['output_type'] ?? 'quiz'),
            'user_message' => (string)($options['user_message'] ?? ''),
            'assessment_preset' => assessment_framework::normalize_preset($options['assessment_preset'] ?? 'balanced'),
            'bloom_levels' => trim((string)($options['bloom_levels'] ?? '')),
            'skill_ids' => trim((string)($options['skill_ids'] ?? '')),
            'enable_quality_check' => !empty($options['enable_quality_check']) ? '1' : '0',
        ] + self::verify_fields();
        foreach (array_values($files) as $index => $file) {
            if (!is_readable($file['path'])) {
                throw new \moodle_exception('invalidsource', 'local_pdfquiz');
            }
            $field = $index === 0 ? 'file' : 'file_' . $index;
            $postfields[$field] = new \CURLFile($file['path'], 'application/pdf', $file['filename']);
        }
        if ($apikey !== '') {
            $postfields['api_key'] = $apikey;
        }
        if ($pagefrom > 0) {
            $postfields['page_from'] = (string)$pagefrom;
        }
        if ($pageto > 0) {
            $postfields['page_to'] = (string)$pageto;
        }

        $ch = curl_init(self::base_url() . '/api/v1/process-pdf');
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT => self::timeout(),
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $postfields,
            CURLOPT_HTTPHEADER => ['Accept: application/json'],
        ]);
        $body = curl_exec($ch);
        $err = curl_error($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($body === false) {
            throw new \moodle_exception('serviceerror', 'local_pdfquiz', '',
                'Cannot connect to ' . self::base_url() . ' (' . $err . ')');
        }
        $decoded = json_decode((string)$body, true);
        if ($status < 200 || $status >= 300 || !is_array($decoded)) {
            $detail = is_array($decoded) ? ($decoded['detail'] ?? 'Invalid response') : 'Invalid response';
            if (!is_string($detail)) {
                $detail = json_encode($detail, JSON_UNESCAPED_UNICODE);
            }
            throw new \moodle_exception('serviceerror', 'local_pdfquiz', '',
                'HTTP ' . $status . ': ' . \core_text::substr($detail, 0, 350));
        }
        if ((int)($decoded['source_count'] ?? 1) !== count($files)) {
            throw new \moodle_exception('pdfbatchunavailable', 'local_pdfquiz');
        }
        return $decoded;
    }

    /**
     * On-demand cross-check of a generated quiz by the verifier model. Nothing is regenerated.
     *
     * @param array $content Content with segments[].quiz[]
     * @param string[] $sources Source text per segment (e.g. transcript of each audio part); may be empty
     * @param string $extractedtext Whole-document fallback source
     * @return array Content with verification added to every question
     */
    public static function verify_content(array $content, array $sources, string $extractedtext, array $options = []): array {
        if (!function_exists('curl_init')) {
            throw new \moodle_exception('serviceerror', 'local_pdfquiz', '', 'PHP cURL extension is not enabled.');
        }
        $payload = [
            'content' => $content,
            'sources' => array_values(array_map('strval', $sources)),
            'timeout_seconds' => self::timeout(),
            'extracted_text' => $extractedtext,
            'model' => trim((string)($options['model'] ?? '')) ?: self::default_model(),
            'api_key' => self::resolve_api_key((string)($options['api_key'] ?? '')),
            'verify_model' => self::verify_model(),
            'verify_api_key' => trim((string)get_config('local_pdfquiz', 'verifyapikey')),
        ];
        $ch = curl_init(self::base_url() . '/api/v1/verify-quiz');
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT => self::timeout(),
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
            CURLOPT_HTTPHEADER => ['Accept: application/json', 'Content-Type: application/json'],
        ]);
        $body = curl_exec($ch);
        $err = curl_error($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        if ($body === false) {
            throw new \moodle_exception('serviceerror', 'local_pdfquiz', '',
                'Cannot connect to ' . self::base_url() . ' (' . $err . ')');
        }
        $decoded = json_decode((string)$body, true);
        if ($status < 200 || $status >= 300 || !is_array($decoded)) {
            $detail = is_array($decoded) ? ($decoded['detail'] ?? 'Invalid response') : 'Invalid response';
            if (!is_string($detail)) {
                $detail = json_encode($detail, JSON_UNESCAPED_UNICODE);
            }
            throw new \moodle_exception('serviceerror', 'local_pdfquiz', '',
                'HTTP ' . $status . ': ' . \core_text::substr($detail, 0, 350));
        }
        return $decoded;
    }

    /**
     * Revise a generated PDF lecture or quiz using natural-language feedback.
     */
    public static function refine_pdf(
        string $extractedtext,
        array $content,
        string $feedback,
        int $numquestions,
        array $options = []
    ): array {
        if (!function_exists('curl_init')) {
            throw new \moodle_exception('serviceerror', 'local_pdfquiz', '', 'PHP cURL extension is not enabled.');
        }
        $apikey = self::resolve_api_key((string)($options['api_key'] ?? ''));
        $model = trim((string)($options['model'] ?? ''));
        if ($model === '') {
            $model = self::default_model();
        }
        $islecture = ($options['output_type'] ?? 'quiz') === 'lecture';
        $payload = [
            'extracted_text' => $extractedtext,
            'content' => $content,
            'feedback' => trim($feedback),
            'num_questions' => max(1, min(30, $numquestions)),
            'model' => $model,
            'api_key' => $apikey,
            'output_type' => $islecture ? 'lecture' : 'quiz',
        ] + self::verify_fields();
        if ($islecture) {
            $payload['timeout_seconds'] = self::timeout();
        }
        $ch = curl_init(self::base_url() . '/api/v1/refine-pdf');
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT => self::timeout(),
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
            CURLOPT_HTTPHEADER => [
                'Accept: application/json',
                'Content-Type: application/json',
            ],
        ]);
        $body = curl_exec($ch);
        $err = curl_error($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($body === false) {
            throw new \moodle_exception('serviceerror', 'local_pdfquiz', '',
                'Cannot connect to ' . self::base_url() . ' (' . $err . ')');
        }
        $decoded = json_decode((string)$body, true);
        if ($status < 200 || $status >= 300 || !is_array($decoded)) {
            $detail = is_array($decoded) ? ($decoded['detail'] ?? 'Invalid response') : 'Invalid response';
            if (!is_string($detail)) {
                $detail = json_encode($detail, JSON_UNESCAPED_UNICODE);
            }
            throw new \moodle_exception('serviceerror', 'local_pdfquiz', '',
                'HTTP ' . $status . ': ' . \core_text::substr($detail, 0, 350));
        }
        return $decoded;
    }

    /**
     * Generate a personalized adaptive quiz targeting the learner's weakest Bloom levels & Skills.
     * Calls Process-PDF Python service (/api/v1/adaptive-quiz) first, with direct Gemini REST fallback
     * so Audio/Record learners can still run adaptive remediation even if port 8002 is stopped.
     */
    public static function adaptive_quiz(
        string $sourcetext,
        array $weakskills,
        array $weakblooms,
        int $numquestions = 5,
        array $previousquestions = [],
        array $options = []
    ): array {
        if (!function_exists('curl_init')) {
            throw new \moodle_exception('serviceerror', 'local_pdfquiz', '', 'PHP cURL extension is not enabled.');
        }
        $apikey = self::resolve_api_key((string)($options['api_key'] ?? ''));
        $model = trim((string)($options['model'] ?? ''));
        if ($model === '') {
            $model = self::default_model();
        }
        $numquestions = max(1, min(15, $numquestions));
        $payload = [
            'source_text' => \core_text::substr(trim($sourcetext), 0, 20000),
            'weak_skills' => array_values($weakskills),
            'weak_blooms' => array_values($weakblooms),
            'previous_questions' => array_values(array_slice($previousquestions, 0, 15)),
            'num_questions' => $numquestions,
            'enable_quality_check' => array_key_exists('enable_quality_check', $options) ? (bool)$options['enable_quality_check'] : true,
            'model' => $model,
            'api_key' => $apikey,
        ];

        $ch = curl_init(self::base_url() . '/api/v1/adaptive-quiz');
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT => self::timeout(),
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
            CURLOPT_HTTPHEADER => ['Accept: application/json', 'Content-Type: application/json'],
        ]);
        $body = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($body !== false) {
            $decoded = json_decode((string)$body, true);
            if ($status >= 200 && $status < 300 && is_array($decoded) && !empty($decoded['questions'])) {
                return $decoded;
            }
            // If service responded with a real 4xx/5xx error (not 404/connection error), report unless fallback is possible.
            if ($status !== 404 && $apikey === '') {
                $detail = is_array($decoded) ? ($decoded['detail'] ?? 'Invalid response') : 'Invalid response';
                throw new \moodle_exception('serviceerror', 'local_pdfquiz', '', 'HTTP ' . $status . ': ' . (is_string($detail) ? $detail : ''));
            }
        }

        // Direct Gemini REST fallback when Python service is offline (e.g., Audio/Record-only setup).
        if ($apikey === '') {
            throw new \moodle_exception('missingapikey', 'local_pdfquiz');
        }
        $enableqcheck = array_key_exists('enable_quality_check', $options) ? (bool)$options['enable_quality_check'] : true;
        return self::adaptive_quiz_direct_gemini($sourcetext, $weakskills, $weakblooms, $numquestions, $previousquestions, $model, $apikey, $enableqcheck);
    }

    private static function adaptive_quiz_direct_gemini(
        string $sourcetext,
        array $weakskills,
        array $weakblooms,
        int $numquestions,
        array $previousquestions,
        string $model,
        string $apikey,
        bool $enablequalitycheck = true
    ): array {
        $started = microtime(true);
        $geminimodel = preg_replace('/^gemini\//i', '', trim($model)) ?: 'gemini-3.5-flash-lite';
        $targetskills = $weakskills ?: ['S5', 'S6', 'S7', 'S8'];
        $targetblooms = $weakblooms ?: ['apply', 'analyze', 'evaluate'];
        $slots = [];
        for ($i = 0; $i < $numquestions; $i++) {
            $sid = $targetskills[$i % count($targetskills)];
            $bid = assessment_framework::SKILLS[$sid]['bloom'] ?? ($targetblooms[$i % count($targetblooms)] ?? 'analyze');
            $bmeta = assessment_framework::BLOOM_LEVELS[$bid];
            $smeta = assessment_framework::SKILLS[$sid];
            $slots[] = [
                'slot' => $i + 1,
                'bloom_level' => $bid,
                'skill_id' => $sid,
                'line' => '- Câu ' . ($i + 1) . ": bloom_level=\"{$bid}\" ({$bmeta['code']} {$bmeta['label_vi']}), skill_id=\"{$sid}\" ({$smeta['label_vi']})",
            ];
        }
        $prev = $previousquestions ? implode("\n- ", array_slice($previousquestions, 0, 12)) : '(Không có)';
        $prompt = "Bạn là gia sư AI tạo bộ đề ôn tập cá nhân hóa theo khung CodeLit (09 kỹ năng × 06 bậc Bloom).\n"
            . "Hãy tạo ĐÚNG {$numquestions} câu hỏi trắc nghiệm MỚI (không lặp lại câu cũ) bám sát 100% học liệu nguồn.\n\n"
            . "PHÂN BỔ BẬC BLOOM & KỸ NĂNG CẦN CỦNG CỐ:\n" . implode("\n", array_column($slots, 'line')) . "\n\n"
            . "QUY TẮC CHẤT LƯỢNG (CMU ACE 2024):\n"
            . "- Mỗi câu có đúng 4 phương án khác nhau (options là mảng 4 chuỗi), đúng 1 đáp án đúng (correct_answer khớp nguyên văn 1 phương án).\n"
            . "- 3 đáp án nhiễu phản ánh các lỗi hiểu nhầm khác nhau; TUYỆT ĐỐI KHÔNG dùng 'Tất cả đều đúng' hay 'Không có đáp án nào đúng'.\n"
            . "- Có giải thích chung (explanation) và mảng 4 giải thích từng phương án (option_explanations).\n"
            . "- Giữ đúng ngôn ngữ của học liệu nguồn (ưu tiên tiếng Việt). Chỉ trả về JSON hợp lệ.\n\n"
            . "CÂU CŨ CẦN TRÁNH LẶP:\n- {$prev}\n\n"
            . "HỌC LIỆU NGUỒN:\n" . \core_text::substr($sourcetext, 0, 14000) . "\n\n"
            . 'ĐỊNH DẠNG JSON: {"study_tip":"...","questions":[{"question":"...","options":["A","B","C","D"],"correct_answer":"A","explanation":"...","option_explanations":["...","...","...","..."],"bloom_level":"analyze","skill_id":"S6","cognitive_rationale":"..."}]}';

        $url = 'https://generativelanguage.googleapis.com/v1beta/models/' . rawurlencode($geminimodel) . ':generateContent';
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT => 90,
            CURLOPT_POST => true,
            CURLOPT_HTTPHEADER => [
                'Content-Type: application/json',
                'x-goog-api-key: ' . $apikey,
            ],
            CURLOPT_POSTFIELDS => json_encode([
                'contents' => [['role' => 'user', 'parts' => [['text' => $prompt]]]],
                'generationConfig' => ['responseMimeType' => 'application/json', 'temperature' => 0.35],
            ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
        ]);
        $body = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($body === false || $status < 200 || $status >= 300) {
            $errorcode = match ($status) {
                400, 401, 403 => 'practicegeminirejected',
                429 => 'practicegeminilimit',
                default => 'practicegeminiunavailable',
            };
            throw new \moodle_exception($errorcode, 'local_pdfquiz');
        }
        $resp = json_decode((string)$body, true);
        $rawtext = $resp['candidates'][0]['content']['parts'][0]['text'] ?? '';
        $rawtext = preg_replace('/^```(?:json)?\s*|\s*```$/i', '', trim((string)$rawtext));
        $parsed = json_decode((string)$rawtext, true);
        if (!is_array($parsed) || empty($parsed['questions']) || !is_array($parsed['questions'])) {
            throw new \moodle_exception('serviceerror', 'local_pdfquiz', '', 'Gemini returned invalid adaptive quiz JSON.');
        }

        $questions = [];
        foreach ($parsed['questions'] as $idx => $q) {
            if (!is_array($q)) {
                continue;
            }
            $opts = is_array($q['options'] ?? null) ? array_values(array_map('trim', array_map('strval', $q['options']))) : [];
            $opts = array_values(array_unique(array_filter($opts, 'strlen')));
            $correct = trim((string)($q['correct_answer'] ?? ''));
            if (preg_match('/^[A-D]$/i', $correct) && isset($opts[ord(strtoupper($correct)) - 65])) {
                $correct = $opts[ord(strtoupper($correct)) - 65];
            }
            $qtext = trim((string)($q['question'] ?? ''));
            $exp = trim((string)($q['explanation'] ?? ''));
            if ($qtext === '' || count($opts) !== 4 || !in_array($correct, $opts, true)) {
                continue;
            }
            $slot = $slots[$idx] ?? ['bloom_level' => 'analyze', 'skill_id' => 'S6'];
            $bloom = assessment_framework::normalize_bloom($q['bloom_level'] ?? '') ?: $slot['bloom_level'];
            $skill = assessment_framework::normalize_skill($q['skill_id'] ?? '') ?: $slot['skill_id'];
            $optexp = is_array($q['option_explanations'] ?? null) && count($q['option_explanations']) === 4
                ? array_values(array_map(static fn($x) => trim((string)$x), $q['option_explanations']))
                : [];
            $item = [
                'question' => $qtext,
                'options' => $opts,
                'correct_answer' => $correct,
                'explanation' => $exp ?: 'Xem lại nội dung học liệu tương ứng.',
                'option_explanations' => $optexp,
                'bloom_level' => $bloom,
                'skill_id' => $skill,
                'requested_bloom_level' => $slot['bloom_level'],
                'requested_skill_id' => $slot['skill_id'],
                'requested_slot' => $slot['slot'],
                'cognitive_rationale' => trim((string)($q['cognitive_rationale'] ?? '')),
            ];
            $item['quality'] = assessment_framework::evaluate_rule_quality($item);
            $questions[] = $item;
        }
        if (!$questions) {
            throw new \moodle_exception('serviceerror', 'local_pdfquiz', '', 'No valid 4-option adaptive questions generated.');
        }

        // Apply consistent Tier-2 AI review when requested, using the exact same strict 6-criteria pass rule.
        $qualitygate = 'rule_checked';
        $gatereason = '';
        if ($enablequalitycheck) {
            [$questions, $qualitygate, $gatereason] = self::verify_adaptive_questions_direct_gemini(
                $sourcetext, $questions, $geminimodel, $apikey
            );
        }

        $bloomcounts = array_fill_keys(array_keys(assessment_framework::BLOOM_LEVELS), 0);
        $skillcounts = array_fill_keys(array_keys(assessment_framework::SKILLS), 0);
        $rubrickeys = ['grounding', 'single_correct', 'distractor_quality', 'clarity', 'bloom_alignment', 'skill_alignment'];
        $rubricpasses = array_fill_keys($rubrickeys, 0);
        $passedcnt = 0;
        $repairedcnt = 0;
        $scoresum = 0.0;
        foreach ($questions as $q) {
            $bloomcounts[$q['bloom_level']]++;
            $skillcounts[$q['skill_id']]++;
            $qual = is_array($q['quality'] ?? null) ? $q['quality'] : assessment_framework::evaluate_rule_quality($q);
            if (!empty($qual['passed'])) {
                $passedcnt++;
            }
            if (!empty($qual['repaired'])) {
                $repairedcnt++;
            }
            $scoresum += (float)($qual['score'] ?? 0);
            foreach ($rubrickeys as $rk) {
                if (($qual['checks'][$rk] ?? true) !== false) {
                    $rubricpasses[$rk]++;
                }
            }
        }
        $qtotal = count($questions);
        $plan = array_map(static fn($slot) => array_intersect_key($slot, array_flip(['slot', 'bloom_level', 'skill_id'])), $slots);
        $meta = [
            'framework' => 'codelit_bloom_v1',
            'preset' => 'adaptive',
            'quality_check_enabled' => $enablequalitycheck,
            'quality_gate' => $qualitygate,
            'bloom_counts' => $bloomcounts,
            'skill_counts' => $skillcounts,
            'quality_summary' => [
                'total' => $qtotal,
                'passed' => $passedcnt,
                'repaired' => $repairedcnt,
                'avg_score' => $qtotal ? round($scoresum / $qtotal, 1) : 0.0,
                'rubric_pass_rates' => array_combine(
                    $rubrickeys,
                    array_map(static fn($k) => $qtotal ? round(($rubricpasses[$k] / $qtotal) * 100, 1) : 0.0, $rubrickeys)
                ),
            ],
        ] + assessment_framework::blueprint_summary($questions, $plan);
        if ($gatereason !== '') {
            $meta['quality_gate_reason'] = $gatereason;
        }
        return [
            'processing_time_seconds' => round(microtime(true) - $started, 2),
            'study_tip' => trim((string)($parsed['study_tip'] ?? '')),
            'weak_skills' => array_values($targetskills),
            'weak_blooms' => array_values($targetblooms),
            'questions' => $questions,
            'assessment_meta' => $meta,
        ];
    }

    /** Direct Gemini REST Tier-2 audit matching Python/JS strict 6-criteria pass rules. */
    private static function verify_adaptive_questions_direct_gemini(
        string $sourcetext,
        array $questions,
        string $geminimodel,
        string $apikey
    ): array {
        $rubric = ['grounding', 'single_correct', 'distractor_quality', 'clarity', 'bloom_alignment', 'skill_alignment'];
        if (trim($sourcetext) === '') {
            foreach ($questions as &$q) {
                $rule = assessment_framework::evaluate_rule_quality($q);
                $rule['checks']['grounding'] = false;
                $ratio = (int)round((count(array_filter($rule['checks'])) / count($rubric)) * 100);
                $rule['score'] = min($rule['score'], $ratio);
                $rule['passed'] = false;
                $rule['tier'] = 'ai_verified';
                $rule['source_truncated'] = true;
                $rule['insufficient_source_context'] = true;
                $rule['issues'] = array_values(array_unique(array_merge(
                    $rule['issues'],
                    ['Thiếu học liệu nguồn bắt buộc để rà soát ngữ nghĩa.']
                )));
                $q['quality'] = $rule;
            }
            unset($q);
            return [$questions, 'ai_verified', ''];
        }
        $audititems = [];
        foreach ($questions as $idx => $q) {
            $audititems[] = [
                'index' => $idx,
                'question' => $q['question'],
                'options' => $q['options'],
                'correct_answer' => $q['correct_answer'],
                'explanation' => $q['explanation'],
                'bloom_level' => $q['bloom_level'],
                'skill_id' => $q['skill_id'],
            ];
        }
        $vprompt = "Rà soát từng câu hỏi trắc nghiệm trên 6 tiêu chí boolean (grounding, single_correct, distractor_quality, clarity, bloom_alignment, skill_alignment).\n"
            . "CHỈ đặt passed=true khi grounding, single_correct, bloom_alignment, skill_alignment ĐỀU true VÀ score >= 75.\n"
            . "HỌC LIỆU NGUỒN:\n" . \core_text::substr($sourcetext, 0, 20000) . "\n\n"
            . "CÂU HỎI (index 0.." . (count($audititems) - 1) . "):\n" . json_encode($audititems, JSON_UNESCAPED_UNICODE) . "\n\n"
            . 'Chỉ trả về JSON: {"reviews":[{"index":0,"score":95,"passed":true,"checks":{"grounding":true,"single_correct":true,"distractor_quality":true,"clarity":true,"bloom_alignment":true,"skill_alignment":true},"issues":[]}]}';

        $url = 'https://generativelanguage.googleapis.com/v1beta/models/' . rawurlencode($geminimodel) . ':generateContent';
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT => 45,
            CURLOPT_POST => true,
            CURLOPT_HTTPHEADER => [
                'Content-Type: application/json',
                'x-goog-api-key: ' . $apikey,
            ],
            CURLOPT_POSTFIELDS => json_encode([
                'contents' => [['role' => 'user', 'parts' => [['text' => $vprompt]]]],
                'generationConfig' => ['responseMimeType' => 'application/json', 'temperature' => 0.2],
            ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
        ]);
        $body = curl_exec($ch);
        $cerr = curl_error($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($body === false || $status < 200 || $status >= 300) {
            foreach ($questions as &$q) {
                $q['quality'] = assessment_framework::evaluate_rule_quality($q, 'ai_unavailable');
            }
            unset($q);
            return [$questions, 'ai_unavailable', 'Direct Gemini audit HTTP ' . $status . ($cerr ? ' ' . $cerr : '')];
        }
        $resp = json_decode((string)$body, true);
        $rawtext = $resp['candidates'][0]['content']['parts'][0]['text'] ?? '';
        $rawtext = preg_replace('/^```(?:json)?\s*|\s*```$/i', '', trim((string)$rawtext));
        $parsed = json_decode((string)$rawtext, true);
        $reviews = is_array($parsed['reviews'] ?? null) ? $parsed['reviews'] : (is_array($parsed) && array_is_list($parsed) ? $parsed : null);
        if (!$reviews) {
            foreach ($questions as &$q) {
                $q['quality'] = assessment_framework::evaluate_rule_quality($q, 'ai_unavailable');
            }
            unset($q);
            return [$questions, 'ai_unavailable', 'Invalid direct Gemini audit response'];
        }
        $byidx = [];
        foreach ($reviews as $rev) {
            if (is_array($rev) && isset($rev['index']) && is_numeric($rev['index'])) {
                $byidx[(int)$rev['index']] = $rev;
            }
        }
        $verified = 0;
        foreach ($questions as $idx => &$q) {
            $rev = $byidx[$idx] ?? ($reviews[$idx] ?? null);
            $rule = assessment_framework::evaluate_rule_quality($q);
            if (!is_array($rev)) {
                $q['quality'] = $rule;
                continue;
            }
            $verified++;
            $rawchecks = is_array($rev['checks'] ?? null) ? $rev['checks'] : [];
            $checks = [];
            foreach ($rubric as $crit) {
                $val = array_key_exists($crit, $rawchecks) ? (bool)$rawchecks[$crit] : $rule['checks'][$crit];
                if ($crit !== 'grounding') {
                    $val = $val && $rule['checks'][$crit];
                }
                $checks[$crit] = $val;
            }
            $ratio = (int)round((count(array_filter($checks)) / 6) * 100);
            $score = isset($rev['score']) && is_numeric($rev['score']) ? max(0, min(100, min((int)round((float)$rev['score']), $ratio))) : $ratio;
            $coreok = $checks['grounding'] && $checks['single_correct'] && $checks['bloom_alignment'] && $checks['skill_alignment'];
            $passed = (isset($rev['passed']) ? (bool)$rev['passed'] : ($score >= 75)) && $coreok && $score >= 75;
            $aiissues = is_array($rev['issues'] ?? null) ? array_values(array_filter(array_map('trim', array_map('strval', $rev['issues'])), 'strlen')) : [];
            $q['quality'] = [
                'score' => $score,
                'passed' => $passed,
                'tier' => 'ai_verified',
                'checks' => $checks,
                'issues' => array_values(array_unique(array_merge($rule['issues'], $aiissues))),
                'repaired' => false,
            ];
        }
        unset($q);
        return [$questions, $verified > 0 ? 'ai_verified' : 'ai_unavailable', $verified > 0 ? '' : 'No matched reviews'];
    }
}

