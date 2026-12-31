<?php
namespace local_microlearning\local;

defined('MOODLE_INTERNAL') || die();

/** Validate audio sources. Uploaded audio is inspected in PHP's temporary area and is not retained. */
class audio_source {
    public const MAX_BYTES = 350 * 1024 * 1024;
    public const TYPES = [
        'mp3' => ['audio/mpeg', 'audio/mp3', 'audio/x-mp3'],
        'wav' => ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'],
        'm4a' => ['audio/mp4', 'audio/x-m4a', 'audio/m4a', 'video/mp4', 'application/mp4'],
        'ogg' => ['audio/ogg', 'application/ogg', 'audio/vorbis'],
    ];

    /** Maximum number accepted by PHP in one multipart request. */
    public static function max_upload_files(): int {
        return max(1, (int)ini_get('max_file_uploads'));
    }

    /** Validate the complete upload and identify its bytes in selection order. */
    public static function upload_hash(?array $upload, string $kind, int $maxbytes, int $expectedcount): string {
        $names = (array)($upload['name'] ?? []);
        $paths = (array)($upload['tmp_name'] ?? []);
        $errors = (array)($upload['error'] ?? []);
        $count = count($names);
        if (!$count || ($expectedcount && $count !== $expectedcount)) {
            throw new \moodle_exception('audiouploadfailed', 'local_microlearning');
        }
        $limit = $kind === 'record' ? 1 : self::max_upload_files();
        if ($count > $limit) {
            throw new \moodle_exception('audiobatchcount', 'local_microlearning', '', $limit);
        }

        $mimeinfo = new \finfo(FILEINFO_MIME_TYPE);
        $totalbytes = 0;
        $hashes = [];
        foreach ($names as $index => $name) {
            $path = $paths[$index] ?? '';
            if (($errors[$index] ?? null) !== UPLOAD_ERR_OK || !is_string($name) ||
                    !is_string($path) || !is_uploaded_file($path)) {
                throw new \moodle_exception('audiouploadfailed', 'local_microlearning');
            }
            $size = (int)filesize($path);
            self::validate($name, self::detect_upload_mimetype($mimeinfo, $name, $path), $size);
            if ($kind === 'record' && strtolower(pathinfo($name, PATHINFO_EXTENSION)) !== 'wav') {
                throw new \invalid_parameter_exception('Recordings must use WAV audio.');
            }
            $totalbytes += $size;
            if ($totalbytes > $maxbytes) {
                throw new \moodle_exception('audiobatchsize', 'local_microlearning', '', (int)floor($maxbytes / 1048576));
            }
            $hash = sha1_file($path);
            if ($hash === false) {
                throw new \moodle_exception('audiouploadfailed', 'local_microlearning');
            }
            $hashes[] = $hash;
        }
        return $count === 1 ? $hashes[0] : sha1(implode('', $hashes));
    }

    /** Detect MP3 streams with a recorder metadata prefix that Fileinfo does not recognise. */
    private static function detect_upload_mimetype(\finfo $mimeinfo, string $filename, string $path): string {
        $mimetype = $mimeinfo->file($path) ?: '';
        if ($mimetype !== 'application/octet-stream' || strtolower(pathinfo($filename, PATHINFO_EXTENSION)) !== 'mp3') {
            return $mimetype;
        }

        $prefix = 'oppoMark//oppoMark';
        $header = file_get_contents($path, false, null, 0, 128 * 1024);
        if ($header === false || !str_starts_with($header, $prefix)) {
            return $mimetype;
        }

        // The recorder places a JSON amplitude table before the MP3 data.
        $metadatastart = strpos($header, '{', strlen($prefix));
        if ($metadatastart === false || $metadatastart > strlen($prefix) + 4) {
            return $mimetype;
        }
        $metadataend = strpos($header, '}', $metadatastart);
        if ($metadataend === false) {
            return $mimetype;
        }
        $metadata = json_decode(substr($header, $metadatastart, $metadataend - $metadatastart + 1), true, 8);
        if (!is_array($metadata['full_amp'] ?? null) || !$metadata['full_amp']) {
            return $mimetype;
        }

        // Look for MPEG Layer III frame headers and let Fileinfo check the candidate stream.
        $offset = $metadataend + 1;
        for ($attempt = 0; $attempt < 32; $attempt++) {
            if (!preg_match('/\xff[\xe2\xe3\xf2\xf3\xfa\xfb][\x10-\xef]/', $header, $frame, PREG_OFFSET_CAPTURE, $offset)) {
                break;
            }
            $framestart = $frame[0][1];
            $detected = $mimeinfo->buffer(substr($header, $framestart, 8192));
            if (in_array($detected, self::TYPES['mp3'], true)) {
                return $detected;
            }
            $offset = $framestart + 1;
        }
        return $mimetype;
    }

    public static function validate(string $filename, string $mimetype, int $size): void {
        $extension = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
        $mimetype = strtolower(trim(explode(';', $mimetype)[0]));
        if (!isset(self::TYPES[$extension]) || !in_array($mimetype, self::TYPES[$extension], true)) {
            throw new \moodle_exception('unsupportedsource', 'local_microlearning');
        }
        if ($size < 1 || $size > self::MAX_BYTES) {
            throw new \moodle_exception('audiosize', 'local_microlearning');
        }
    }

    public static function course_file(int $courseid, int $fileid): \stored_file {
        $file = get_file_storage()->get_file_by_id($fileid);
        if (!$file || $file->is_directory() || $file->get_component() !== 'mod_resource' ||
                $file->get_filearea() !== 'content' || $file->is_external_file()) {
            throw new \moodle_exception('invalidsource', 'local_microlearning');
        }
        $context = \context::instance_by_id($file->get_contextid(), MUST_EXIST);
        if ($context->contextlevel !== CONTEXT_MODULE) {
            throw new \moodle_exception('invalidsource', 'local_microlearning');
        }
        $cm = get_coursemodule_from_id('resource', $context->instanceid, $courseid, false, MUST_EXIST);
        require_capability('mod/resource:view', $context);
        self::validate($file->get_filename(), $file->get_mimetype(), $file->get_filesize());
        return $file;
    }

    /** Include every supported attachment, not just the resource's main file. */
    public static function choices(\stdClass $course): array {
        $result = [];
        $modules = get_fast_modinfo($course)->get_instances_of('resource');
        foreach ($modules as $cm) {
            $context = \context_module::instance($cm->id);
            if (!has_capability('mod/resource:view', $context)) {
                continue;
            }
            $files = get_file_storage()->get_area_files($context->id, 'mod_resource', 'content', 0, 'filename', false);
            foreach ($files as $file) {
                try {
                    self::course_file($course->id, $file->get_id());
                    $result[] = ['id' => (int)$file->get_id(), 'filename' => $file->get_filename(),
                        'mimetype' => $file->get_mimetype(),
                        'label' => format_string($cm->name, true, ['context' => $context]) . ' / ' . $file->get_filename()];
                } catch (\moodle_exception $e) {
                    // PDF, video, external aliases and inaccessible files are not audio choices.
                }
            }
        }
        return $result;
    }
}
