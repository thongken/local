<?php
namespace local_microlearning\local;

defined('MOODLE_INTERNAL') || die();

/** Client for the narration and document extraction service. */
class speech_client {
    public const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
    public const MAX_VOICE_UPLOAD_BYTES = 500 * 1024 * 1024;
    public const DOCUMENT_FORMATS = ['pptx', 'pdf', 'docx', 'txt'];
    public const VOICE_FORMATS = ['wav', 'mp3', 'm4a', 'ogg', 'aac', 'flac'];
    public const VOICE_UPLOAD_FORMATS = ['wav', 'mp3', 'm4a', 'ogg', 'aac', 'flac', 'zip'];
    public const MAX_SCRIPT = 80000;
    public const DEFAULT_URL = 'http://127.0.0.1:8010';
    public const DOCKER_DEFAULT_URL = 'http://speech:8010';

    private const MAX_WAV_BYTES = 256 * 1024 * 1024;
    private const SERVICE_ERRORS = [
        'speechauth', 'speechbusy', 'speechgenerationfailed', 'documentformat', 'documentempty', 'documentlimit',
        'voiceformat', 'voicenotfound', 'voiceuploadlimit', 'voicetooshort', 'voicequiet', 'voicepreparetimeout',
        'voicepreparefailed', 'scriptlimit', 'narrationwavlimit', 'narrationnotfound',
    ];

    /**
     * Resolve effective service URL and optional token from Moodle settings, environment variables, or local defaults.
     *
     * @return array{url: string, token: string}
     */
    public static function resolve_config(): array {
        $url = trim((string)get_config('local_microlearning', 'narrationserviceurl'));
        if ($url === '') {
            $envurl = trim((string)(getenv('SPEECH_URL') ?: getenv('MICROLEARNING_SPEECH_URL') ?: ''));
            if ($envurl !== '') {
                $url = $envurl;
            } else if (is_file('/.dockerenv') && gethostbyname('speech') !== 'speech') {
                $url = self::DOCKER_DEFAULT_URL;
            } else {
                $url = self::DEFAULT_URL;
            }
        }

        $token = trim((string)get_config('local_microlearning', 'narrationservicetoken'));
        if ($token === '') {
            $token = trim((string)(getenv('MICROLEARNING_SPEECH_TOKEN') ?: getenv('SPEECH_TOKEN') ?: ''));
        }

        return [
            'url' => rtrim($url, '/'),
            'token' => $token,
        ];
    }

    public static function health(): bool {
        try {
            $result = json_decode(self::request('/v1/health', null, 3), true);
            return ($result['status'] ?? '') === 'ok';
        } catch (\moodle_exception) {
            return false;
        }
    }

    public static function extract(string $kind, string $content, bool $renderimages = false): array {
        if (!in_array($kind, self::DOCUMENT_FORMATS, true) || $content === '') {
            throw new \moodle_exception('documentformat', 'local_microlearning');
        }
        if (strlen($content) > self::MAX_DOCUMENT_BYTES) {
            throw new \moodle_exception('documentlimit', 'local_microlearning');
        }
        $payload = [
            'kind' => $kind,
            'content' => base64_encode($content),
        ];
        if ($renderimages) {
            $payload['render_images'] = true;
        }
        $reply = json_decode(self::request('/v1/documents/extract', $payload, $renderimages ? 150 : 60), true);
        $slides = $reply['slides'] ?? null;
        if (!is_array($slides) || !array_is_list($slides) || !$slides || count($slides) > 120) {
            throw new \moodle_exception('speechunavailable', 'local_microlearning');
        }
        $length = 0;
        foreach ($slides as $slide) {
            if (!is_string($slide['title'] ?? null) || !is_string($slide['text'] ?? null)
                    || !is_string($slide['notes'] ?? null)) {
                throw new \moodle_exception('speechunavailable', 'local_microlearning');
            }
            $length += \core_text::strlen($slide['text']) + \core_text::strlen($slide['notes']);
        }
        if ($length > 60000) {
            throw new \moodle_exception('documentlimit', 'local_microlearning');
        }
        return $slides;
    }

    public static function prepare_voice(\stored_file $recording, ?int $start): string {
        $kind = strtolower(pathinfo($recording->get_filename(), PATHINFO_EXTENSION));
        if (!in_array($kind, self::VOICE_UPLOAD_FORMATS, true) || !$recording->get_filesize()) {
            throw new \moodle_exception('voiceformat', 'local_microlearning');
        }
        if ($recording->get_filesize() > self::MAX_VOICE_UPLOAD_BYTES) {
            throw new \moodle_exception('voiceuploadlimit', 'local_microlearning');
        }
        $filepath = get_file_storage()->get_file_system()->get_local_path_from_storedfile($recording, true);
        if (!$filepath) {
            throw new \moodle_exception('voicepreparefailed', 'local_microlearning');
        }
        return self::prepare_voice_path($filepath, $kind, $start);
    }

    public static function prepare_voice_path(string $filepath, string $kind, ?int $start = null): string {
        $kind = strtolower(trim($kind));
        $filesize = is_file($filepath) ? (int)filesize($filepath) : 0;
        if (!in_array($kind, self::VOICE_UPLOAD_FORMATS, true) || $filesize <= 0) {
            throw new \moodle_exception('voiceformat', 'local_microlearning');
        }
        if ($filesize > self::MAX_VOICE_UPLOAD_BYTES) {
            throw new \moodle_exception('voiceuploadlimit', 'local_microlearning');
        }
        $path = '/v1/voices/prepare/' . $kind;
        if ($start !== null) {
            $path .= '?start=' . $start;
        }
        $wav = self::request($path, null, 300, $filepath);
        if (strlen($wav) <= 44 || strlen($wav) > 4 * 1024 * 1024 ||
                !str_starts_with($wav, 'RIFF') || substr($wav, 8, 4) !== 'WAVE') {
            throw new \moodle_exception('voicepreparefailed', 'local_microlearning');
        }
        return $wav;
    }

    public static function create_job(string $script, string $preset, ?string $sample, ?array $segments = null): string {
        $payload = ['text' => $script, 'voice' => $preset];
        if ($segments !== null && count($segments) > 0) {
            $payload['segments'] = array_values($segments);
        }
        if ($sample !== null) {
            $payload['reference'] = base64_encode($sample);
        }
        $reply = json_decode(self::request('/v1/jobs', $payload, 30), true);
        $jobid = $reply['job_id'] ?? '';
        if (!is_string($jobid) || !preg_match('/\A[a-f0-9]{16,64}\z/D', $jobid)) {
            throw new \moodle_exception('speechunavailable', 'local_microlearning');
        }
        return $jobid;
    }

    /**
     * @return array{
     *   status: string,
     *   error: string,
     *   segment_count: int,
     *   progress: ?array{done: int, total: int},
     *   timings: array
     * }
     */
    public static function job_status(string $remotejobid): array {
        if (!preg_match('/\A[a-f0-9]{16,64}\z/D', $remotejobid)) {
            throw new \moodle_exception('narrationnotfound', 'local_microlearning');
        }
        $reply = json_decode(self::request('/v1/jobs/' . $remotejobid, null, 15), true);
        $status = $reply['status'] ?? '';
        if (!in_array($status, ['queued', 'running', 'done', 'failed'], true)) {
            throw new \moodle_exception('speechunavailable', 'local_microlearning');
        }
        $error = is_string($reply['error'] ?? null) ? $reply['error'] : '';
        if ($error !== '' && !in_array($error, self::SERVICE_ERRORS, true)) {
            $error = 'speechgenerationfailed';
        }
        $progress = null;
        if (is_array($reply['progress'] ?? null)) {
            $progress = [
                'done' => max(0, (int)($reply['progress']['done'] ?? 0)),
                'total' => max(0, (int)($reply['progress']['total'] ?? 0)),
            ];
        }
        $timings = is_array($reply['timings'] ?? null) ? $reply['timings'] : [];
        return [
            'status' => $status,
            'error' => $error,
            'segment_count' => max(0, (int)($reply['segment_count'] ?? 0)),
            'progress' => $progress,
            'timings' => $timings,
        ];
    }

    public static function download_job_audio(string $remotejobid, string $destination): void {
        if (!preg_match('/\A[a-f0-9]{16,64}\z/D', $remotejobid)) {
            throw new \moodle_exception('narrationnotfound', 'local_microlearning');
        }
        $file = fopen($destination, 'w+b');
        if ($file === false) {
            throw new \moodle_exception('speechgenerationfailed', 'local_microlearning');
        }
        try {
            self::request('/v1/jobs/' . $remotejobid . '/audio', null, 300, null, $file);
            self::validate_wav_file($file);
        } finally {
            fclose($file);
        }
    }

    public static function download_job_segment(string $remotejobid, int $index, string $destination): void {
        if (!preg_match('/\A[a-f0-9]{16,64}\z/D', $remotejobid) || $index < 0 || $index >= 120) {
            throw new \moodle_exception('narrationnotfound', 'local_microlearning');
        }
        $file = fopen($destination, 'w+b');
        if ($file === false) {
            throw new \moodle_exception('speechgenerationfailed', 'local_microlearning');
        }
        try {
            self::request('/v1/jobs/' . $remotejobid . '/segments/' . $index, null, 180, null, $file);
            self::validate_wav_file($file);
        } finally {
            fclose($file);
        }
    }

    public static function delete_job(string $remotejobid): void {
        if (!preg_match('/\A[a-f0-9]{16,64}\z/D', $remotejobid)) {
            return;
        }
        try {
            self::request('/v1/jobs/' . $remotejobid, null, 10, null, null, 'DELETE');
        } catch (\moodle_exception) {
            // Cleanup is best-effort; the speech service also expires finished jobs automatically.
        }
    }

    public static function synthesize(string $script, string $preset, ?string $sample, string $destination): void {
        $payload = ['text' => $script, 'voice' => $preset];
        if ($sample !== null) {
            $payload['reference'] = base64_encode($sample);
        }
        $file = fopen($destination, 'w+b');
        if ($file === false) {
            throw new \moodle_exception('speechgenerationfailed', 'local_microlearning');
        }
        try {
            self::request('/v1/synthesize', $payload, 1800, null, $file);
            self::validate_wav_file($file);
        } finally {
            fclose($file);
        }
    }

    private static function validate_wav_file($file): void {
        $size = fstat($file)['size'] ?? 0;
        rewind($file);
        $header = fread($file, 12);
        if ($size <= 44 || $size > self::MAX_WAV_BYTES || !$header ||
                !str_starts_with($header, 'RIFF') || substr($header, 8, 4) !== 'WAVE') {
            throw new \moodle_exception('speechgenerationfailed', 'local_microlearning');
        }
    }

    private static function is_internal_host(string $host): bool {
        if (in_array($host, ['127.0.0.1', '[::1]', 'localhost', 'host.docker.internal'], true)) {
            return true;
        }
        if (preg_match('/\A[a-z0-9][a-z0-9-]{0,62}\z/i', $host) === 1) {
            return true;
        }
        if (filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false) {
            return filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false;
        }
        return false;
    }

    private static function request(
        string $path,
        ?array $payload,
        int $timeout,
        ?string $uploadpath = null,
        $download = null,
        ?string $method = null,
    ): string {
        global $CFG;
        require_once($CFG->libdir . '/filelib.php');

        $config = self::resolve_config();
        $base = $config['url'];
        $parts = parse_url($base);
        $host = $parts['host'] ?? '';
        $scheme = $parts['scheme'] ?? '';
        $internal = self::is_internal_host($host);
        if ($host === '' || ($scheme !== 'https' && !($scheme === 'http' && $internal)) ||
                isset($parts['user']) || isset($parts['pass']) || isset($parts['query']) || isset($parts['fragment'])) {
            throw new \moodle_exception('speechurlinvalid', 'local_microlearning');
        }

        $token = $config['token'];
        if ($token !== '' && !preg_match('/\A[\x21-\x7e]{32,256}\z/D', $token)) {
            throw new \moodle_exception('speechauth', 'local_microlearning');
        }

        // Internal/local service addresses are called directly without an outbound HTTP proxy.
        $curl = new \curl($internal ? ['ignoresecurity' => true, 'proxy' => false] : []);
        $headers = ['Content-Type: ' . ($uploadpath === null ? 'application/json' : 'application/octet-stream')];
        if ($token !== '') {
            $headers[] = 'Authorization: Bearer ' . $token;
        }
        $curl->setHeader($headers);
        $options = ['CURLOPT_CONNECTTIMEOUT' => min($timeout, 5), 'CURLOPT_TIMEOUT' => $timeout,
            'CURLOPT_FOLLOWLOCATION' => false];
        if ($internal) {
            $options['CURLOPT_PROXY'] = '';
        }
        if ($download !== null) {
            $options['CURLOPT_RETURNTRANSFER'] = false;
            $options['CURLOPT_FILE'] = $download;
            $options['CURLOPT_MAXFILESIZE'] = self::MAX_WAV_BYTES;
        }
        $url = $base . $path;
        if ($uploadpath !== null) {
            if (!is_file($uploadpath)) {
                throw new \moodle_exception('voicepreparefailed', 'local_microlearning');
            }
            $options['CURLOPT_USERPWD'] = false;
            $options['CURLOPT_SSL_VERIFYPEER'] = true;
            $data = $curl->put($url, ['file' => $uploadpath], $options);
        } else if ($method === 'DELETE') {
            $data = $curl->delete($url, [], $options);
        } else {
            $data = $payload === null
                ? $curl->get($url, [], $options)
                : $curl->post($url, json_encode($payload, JSON_THROW_ON_ERROR), $options);
        }
        if ($curl->get_errno() || ($download === null ? !is_string($data) : $data !== true)) {
            throw new \moodle_exception('speechunavailable', 'local_microlearning');
        }
        $status = (int)($curl->get_info()['http_code'] ?? 0);
        if ($status !== 200) {
            if ($download !== null) {
                rewind($download);
                $data = stream_get_contents($download, 8192);
            }
            $reply = json_decode((string)$data, true);
            $detail = $reply['detail'] ?? '';
            $error = in_array($detail, self::SERVICE_ERRORS, true) ? $detail : 'speechunavailable';
            throw new \moodle_exception($error, 'local_microlearning');
        }
        return $download === null ? $data : '';
    }
}
