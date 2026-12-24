<?php
namespace local_microlearning\local;

defined('MOODLE_INTERNAL') || die();

/**
 * Manages per-slide images, scripts, segment WAVs, manifest storage, and HTML rendering
 * for interactive slide-by-slide lectures.
 */
class slide_deck {
    public const DRAFT_AREA = 'draft_slides';
    public const DECK_AREA = 'narration_deck';
    public const MANIFEST_FILENAME = 'deck.json';

    /**
     * Save rendered slide images from document extraction into temporary Moodle file storage
     * and return a lightweight metadata list safe to hold in the user session.
     *
     * @param \context_course $context
     * @param int $userid
     * @param string $draftkey 32-char hex draft identifier.
     * @param array<int, array<string, mixed>> $slides Extracted slide items (may contain base64 'image').
     * @param array<int, string> $scripts Aligned per-slide narration scripts.
     * @return array<int, array<string, mixed>>
     */
    public static function save_draft_slides(
        \context_course $context,
        int $userid,
        string $draftkey,
        array $slides,
        array $scripts,
    ): array {
        if (!preg_match('/\A[a-f0-9]{16,64}\z/D', $draftkey)) {
            throw new \moodle_exception('documentformat', 'local_microlearning');
        }
        $storage = get_file_storage();
        $storage->delete_area_files($context->id, 'local_microlearning', self::DRAFT_AREA, $userid);

        $filepath = '/' . $draftkey . '/';
        $deckslides = [];
        foreach (array_values($slides) as $idx => $slide) {
            $num = $idx + 1;
            $title = trim((string)($slide['title'] ?? ''));
            $text = trim((string)($slide['text'] ?? ''));
            $notes = trim((string)($slide['notes'] ?? ''));
            $script = trim((string)($scripts[$idx] ?? ''));
            $imagefilename = '';
            $imagemime = '';

            $rawb64 = is_string($slide['image'] ?? null) ? $slide['image'] : '';
            $mime = is_string($slide['image_mime'] ?? null) ? $slide['image_mime'] : '';
            if ($rawb64 !== '' && in_array($mime, ['image/png', 'image/jpeg'], true)) {
                $binary = base64_decode($rawb64, true);
                if ($binary !== false && strlen($binary) > 32 && strlen($binary) <= 4 * 1024 * 1024) {
                    $ext = $mime === 'image/jpeg' ? 'jpg' : 'png';
                    $filename = "slide_{$num}.{$ext}";
                    $storage->create_file_from_string([
                        'contextid' => $context->id,
                        'component' => 'local_microlearning',
                        'filearea' => self::DRAFT_AREA,
                        'itemid' => $userid,
                        'filepath' => $filepath,
                        'filename' => $filename,
                        'userid' => $userid,
                        'mimetype' => $mime,
                    ], $binary);
                    $imagefilename = $filename;
                    $imagemime = $mime;
                }
            }

            $cardpoints = [];
            if (is_array($slide['card_points'] ?? null)) {
                foreach ($slide['card_points'] as $pt) {
                    $pt = trim((string)$pt);
                    if ($pt !== '') {
                        $cardpoints[] = \core_text::substr($pt, 0, 220);
                    }
                }
            }

            $deckslides[] = [
                'index' => $idx,
                'number' => $num,
                'title' => \core_text::substr($title, 0, 200),
                'source_text' => \core_text::substr($text !== '' ? $text : $notes, 0, 3000),
                'notes' => \core_text::substr($notes, 0, 2000),
                'card_points' => array_slice($cardpoints, 0, 6),
                'script' => $script,
                'needs_review' => !empty($slide['needs_review']),
                'image_filename' => $imagefilename,
                'image_mime' => $imagemime,
                'audio_filename' => '',
                'has_audio' => false,
                'duration' => 0.0,
            ];
        }
        return $deckslides;
    }

    public static function clear_draft_slides(\context_course $context, int $userid): void {
        get_file_storage()->delete_area_files($context->id, 'local_microlearning', self::DRAFT_AREA, $userid);
    }

    public static function draft_image_url(\context_course $context, int $userid, string $draftkey, string $filename): string {
        if ($filename === '' || !preg_match('/\A[a-f0-9]{16,64}\z/D', $draftkey)) {
            return '';
        }
        return \moodle_url::make_pluginfile_url(
            $context->id,
            'local_microlearning',
            self::DRAFT_AREA,
            $userid,
            '/' . $draftkey . '/',
            $filename
        )->out(false);
    }

    /**
     * Persist slide images (copied from draft) and deck.json manifest for a newly queued narration job.
     *
     * @param \context_course $context
     * @param int $userid
     * @param int $jobid
     * @param string $draftkey
     * @param array<int, array<string, mixed>> $slides
     */
    public static function save_job_deck(
        \context_course $context,
        int $userid,
        int $jobid,
        string $draftkey,
        array $slides,
    ): void {
        $storage = get_file_storage();
        $storage->delete_area_files($context->id, 'local_microlearning', self::DECK_AREA, $jobid);

        $draftpath = preg_match('/\A[a-f0-9]{16,64}\z/D', $draftkey) ? '/' . $draftkey . '/' : '';
        $normalized = [];
        foreach (array_values($slides) as $idx => $slide) {
            $num = $idx + 1;
            $imagefilename = trim((string)($slide['image_filename'] ?? ''));
            $imagemime = trim((string)($slide['image_mime'] ?? ''));
            $keptimage = '';
            $keptmime = '';

            if ($draftpath !== '' && $imagefilename !== '' && self::is_safe_slide_image($imagefilename)) {
                $src = $storage->get_file($context->id, 'local_microlearning', self::DRAFT_AREA, $userid, $draftpath, $imagefilename);
                if ($src && !$src->is_directory()) {
                    $storage->create_file_from_storedfile([
                        'contextid' => $context->id,
                        'component' => 'local_microlearning',
                        'filearea' => self::DECK_AREA,
                        'itemid' => $jobid,
                        'filepath' => '/',
                        'filename' => $imagefilename,
                        'userid' => $userid,
                        'mimetype' => $imagemime !== '' ? $imagemime : $src->get_mimetype(),
                    ], $src);
                    $keptimage = $imagefilename;
                    $keptmime = $imagemime !== '' ? $imagemime : $src->get_mimetype();
                }
            }

            $cardpoints = [];
            if (is_array($slide['card_points'] ?? null)) {
                foreach ($slide['card_points'] as $pt) {
                    $pt = trim((string)$pt);
                    if ($pt !== '') {
                        $cardpoints[] = \core_text::substr($pt, 0, 220);
                    }
                }
            }

            $normalized[] = [
                'index' => $idx,
                'number' => $num,
                'title' => \core_text::substr(trim((string)($slide['title'] ?? '')), 0, 200),
                'source_text' => \core_text::substr(trim((string)($slide['source_text'] ?? '')), 0, 3000),
                'card_points' => array_slice($cardpoints, 0, 6),
                'script' => trim((string)($slide['script'] ?? '')),
                'image_filename' => $keptimage,
                'image_mime' => $keptmime,
                'audio_filename' => '',
                'has_audio' => false,
                'duration' => 0.0,
            ];
        }

        self::write_manifest($context->id, $userid, self::DECK_AREA, $jobid, ['version' => 1, 'slides' => $normalized]);
        if ($draftpath !== '') {
            self::clear_draft_slides($context, $userid);
        }
    }

    /** Load deck.json manifest for a job from either private DECK_AREA or PUBLISHED_AREA. */
    public static function load_deck(\context_course $context, int $jobid, string $area = self::DECK_AREA): ?array {
        $file = get_file_storage()->get_file(
            $context->id,
            'local_microlearning',
            $area,
            $jobid,
            '/',
            self::MANIFEST_FILENAME
        );
        if (!$file || $file->is_directory()) {
            return null;
        }
        $decoded = json_decode($file->get_content(), true);
        if (!is_array($decoded) || !is_array($decoded['slides'] ?? null) || !$decoded['slides']) {
            return null;
        }
        return $decoded;
    }

    /**
     * Save downloaded per-slide WAV files into DECK_AREA and update deck.json with timings/filenames.
     *
     * @param \context_course $context
     * @param int $userid
     * @param int $jobid
     * @param array<int, array<string, mixed>> $timings Timings returned by the speech service.
     * @param array<int, string> $wavpaths Map of 0-based slide index => local temp WAV path.
     */
    public static function save_job_segment_audios(
        \context_course $context,
        int $userid,
        int $jobid,
        array $timings,
        array $wavpaths,
    ): void {
        $deck = self::load_deck($context, $jobid, self::DECK_AREA);
        if (!$deck) {
            return;
        }
        $storage = get_file_storage();
        $timingbyidx = [];
        foreach ($timings as $item) {
            if (is_array($item) && isset($item['index'])) {
                $timingbyidx[(int)$item['index']] = $item;
            }
        }

        foreach ($deck['slides'] as $idx => &$slide) {
            $num = $idx + 1;
            $audioname = "slide_{$num}.wav";
            $existing = $storage->get_file($context->id, 'local_microlearning', self::DECK_AREA, $jobid, '/', $audioname);
            if ($existing) {
                $existing->delete();
            }

            $localpath = $wavpaths[$idx] ?? '';
            if ($localpath !== '' && is_file($localpath)) {
                $storage->create_file_from_pathname([
                    'contextid' => $context->id,
                    'component' => 'local_microlearning',
                    'filearea' => self::DECK_AREA,
                    'itemid' => $jobid,
                    'filepath' => '/',
                    'filename' => $audioname,
                    'userid' => $userid,
                    'mimetype' => 'audio/wav',
                ], $localpath);
                $timing = $timingbyidx[$idx] ?? [];
                $slide['audio_filename'] = $audioname;
                $slide['has_audio'] = true;
                $slide['duration'] = round((float)($timing['duration'] ?? 0.0), 3);
            } else {
                $slide['audio_filename'] = '';
                $slide['has_audio'] = false;
                $slide['duration'] = 0.0;
            }
        }
        unset($slide);

        self::write_manifest($context->id, $userid, self::DECK_AREA, $jobid, $deck);
    }

    /** Copy deck manifest, slide images, and per-slide WAVs into course-visible PUBLISHED_AREA. */
    public static function copy_deck_to_published(\context_course $context, int $userid, int $jobid): ?array {
        $deck = self::load_deck($context, $jobid, self::DECK_AREA);
        if (!$deck) {
            return null;
        }
        $storage = get_file_storage();
        foreach ($deck['slides'] as $slide) {
            foreach (['image_filename', 'audio_filename'] as $field) {
                $filename = trim((string)($slide[$field] ?? ''));
                if ($filename === '' || !self::is_safe_deck_asset($filename)) {
                    continue;
                }
                $src = $storage->get_file($context->id, 'local_microlearning', self::DECK_AREA, $jobid, '/', $filename);
                if ($src && !$src->is_directory()) {
                    $storage->create_file_from_storedfile([
                        'contextid' => $context->id,
                        'component' => 'local_microlearning',
                        'filearea' => course_publisher::PUBLISHED_AREA,
                        'itemid' => $jobid,
                        'filepath' => '/',
                        'filename' => $filename,
                        'userid' => $userid,
                        'mimetype' => $src->get_mimetype(),
                    ], $src);
                }
            }
        }
        self::write_manifest($context->id, $userid, course_publisher::PUBLISHED_AREA, $jobid, $deck);
        return $deck;
    }

    public static function delete_job_deck(int $contextid, int $jobid): void {
        get_file_storage()->delete_area_files($contextid, 'local_microlearning', self::DECK_AREA, $jobid);
    }

    public static function is_safe_slide_image(string $filename): bool {
        return preg_match('/\Aslide_[1-9][0-9]{0,2}\.(png|jpg)\z/D', $filename) === 1;
    }

    public static function is_safe_slide_audio(string $filename): bool {
        return preg_match('/\Aslide_[1-9][0-9]{0,2}\.wav\z/D', $filename) === 1;
    }

    public static function is_safe_deck_asset(string $filename): bool {
        return self::is_safe_slide_image($filename) || self::is_safe_slide_audio($filename);
    }

    public static function format_duration(float $seconds): string {
        $total = max(0, (int)round($seconds));
        $mins = intdiv($total, 60);
        $secs = $total % 60;
        return sprintf('%d:%02d', $mins, $secs);
    }

    /**
     * Render semantic HTML for an interactive slide-by-slide lecture.
     * Enhanced into a single-slide interactive viewer by slide_player.js, with clean no-JS fallback.
     */
    public static function render_interactive_deck(
        \context_course $context,
        int $jobid,
        array $deck,
        string $area,
        ?string $fulldownloadurl = null,
    ): string {
        $slides = array_values($deck['slides'] ?? []);
        if (!$slides) {
            return '';
        }
        $total = count($slides);
        $playlabel = get_string('slideplayerplay', 'local_microlearning');
        $pauselabel = get_string('slideplayerpause', 'local_microlearning');
        $prevlabel = get_string('slideplayerprev', 'local_microlearning');
        $nextlabel = get_string('slideplayernext', 'local_microlearning');
        $autoadvancelabel = get_string('slideplayerautoadvance', 'local_microlearning');
        $transcriptlabel = get_string('slideplayertranscript', 'local_microlearning');
        $noaudiolabel = get_string('slideplayernoaudiolabel', 'local_microlearning');
        $finishedhint = get_string('slideplayerfinishedhint', 'local_microlearning');
        $slidelabel = get_string('slideplayerslideof', 'local_microlearning');
        $speedlabel = get_string('slideplayerspeed', 'local_microlearning');
        $downloadalllabel = get_string('publishedlecturedownload', 'local_microlearning');

        $html = '<div class="local-microlearning-slide-deck"'
            . ' data-total="' . $total . '"'
            . ' data-label-play="' . s($playlabel) . '"'
            . ' data-label-pause="' . s($pauselabel) . '"'
            . ' data-label-prev="' . s($prevlabel) . '"'
            . ' data-label-next="' . s($nextlabel) . '"'
            . ' data-label-autoadvance="' . s($autoadvancelabel) . '"'
            . ' data-label-finished="' . s($finishedhint) . '"'
            . ' data-label-slideof="' . s($slidelabel) . '"'
            . ' data-label-speed="' . s($speedlabel) . '"'
            . '>';

        foreach ($slides as $idx => $slide) {
            $num = $idx + 1;
            $stitle = trim((string)($slide['title'] ?? ''));
            $sourcetext = trim((string)($slide['source_text'] ?? ''));
            $script = trim((string)($slide['script'] ?? ''));
            $imagefile = trim((string)($slide['image_filename'] ?? ''));
            $audiofile = trim((string)($slide['audio_filename'] ?? ''));
            $duration = (float)($slide['duration'] ?? 0.0);

            $imageurl = $imagefile !== '' && self::is_safe_slide_image($imagefile)
                ? \moodle_url::make_pluginfile_url($context->id, 'local_microlearning', $area, $jobid, '/', $imagefile)->out(false)
                : '';
            $audiourl = $audiofile !== '' && self::is_safe_slide_audio($audiofile)
                ? \moodle_url::make_pluginfile_url($context->id, 'local_microlearning', $area, $jobid, '/', $audiofile)->out(false)
                : '';

            $heading = $stitle !== ''
                ? get_string('slideplayerheadingwithname', 'local_microlearning', (object)['num' => $num, 'title' => $stitle])
                : get_string('slideplayerheading', 'local_microlearning', $num);

            $html .= '<article class="ml-slide-item" data-slide-index="' . $idx . '" data-slide-number="' . $num . '"'
                . ' data-slide-title="' . s($stitle !== '' ? $stitle : ('Slide ' . $num)) . '"'
                . ' data-has-audio="' . ($audiourl !== '' ? '1' : '0') . '"'
                . ' data-audio-src="' . s($audiourl) . '"'
                . ' data-duration="' . s($duration > 0 ? self::format_duration($duration) : '') . '">';

            $html .= '<div class="ml-slide-header"><h4 class="ml-slide-title">' . s($heading) . '</h4></div>';

            // Visual slide area: rendered PNG/JPEG for PDF/PPTX, or formatted slide card for DOCX/TXT.
            $html .= '<div class="ml-slide-visual">';
            if ($imageurl !== '') {
                $html .= '<img class="ml-slide-image" src="' . s($imageurl) . '" alt="' . s($heading) . '" loading="' . ($idx === 0 ? 'eager' : 'lazy') . '">';
            } else {
                $html .= '<div class="ml-slide-card">';
                if ($stitle !== '') {
                    $html .= '<h3 class="ml-slide-card-title">' . s($stitle) . '</h3>';
                }
                $cardpoints = is_array($slide['card_points'] ?? null)
                    ? array_values(array_filter(array_map('trim', $slide['card_points'])))
                    : [];
                if ($cardpoints) {
                    $html .= '<ul class="ml-slide-card-list">';
                    foreach (array_slice($cardpoints, 0, 6) as $pt) {
                        $html .= '<li>' . s($pt) . '</li>';
                    }
                    $html .= '</ul>';
                } else {
                    $displaytext = $sourcetext !== '' ? $sourcetext : $script;
                    $lines = array_values(array_filter(array_map('trim', preg_split('/\R+/', $displaytext) ?: [])));
                    if (count($lines) > 1) {
                        $html .= '<ul class="ml-slide-card-list">';
                        foreach (array_slice($lines, 0, 12) as $line) {
                            $html .= '<li>' . s($line) . '</li>';
                        }
                        $html .= '</ul>';
                    } else if ($displaytext !== '') {
                        $html .= '<p class="ml-slide-card-body">' . nl2br(s($displaytext), false) . '</p>';
                    }
                }
                $html .= '</div>';
            }
            $html .= '</div>';

            // Per-slide audio control area (preload=none avoids Safari saturating Range requests across many slides).
            $html .= '<div class="ml-slide-audio-box">';
            if ($audiourl !== '') {
                $html .= '<audio class="nomediaplugin ml-slide-audio" controls preload="none" playsinline>'
                    . '<source src="' . s($audiourl) . '" type="audio/wav">'
                    . '</audio>';
            } else {
                $html .= '<p class="ml-slide-no-audio">' . s($noaudiolabel) . '</p>';
            }
            $html .= '</div>';

            // Per-slide transcript.
            if ($script !== '') {
                $html .= '<details class="ml-slide-transcript">';
                $html .= '<summary>' . s($transcriptlabel) . '</summary>';
                $paragraphs = preg_split('/\n{2,}/', str_replace(["\r\n", "\r"], "\n", $script)) ?: [$script];
                $html .= '<div class="ml-slide-transcript-body">';
                foreach ($paragraphs as $paragraph) {
                    $paragraph = trim($paragraph);
                    if ($paragraph !== '') {
                        $html .= '<p>' . nl2br(s($paragraph), false) . '</p>';
                    }
                }
                $html .= '</div></details>';
            }

            $html .= '</article>';
        }

        if ($fulldownloadurl !== null && $fulldownloadurl !== '') {
            $html .= '<p class="ml-deck-download small mt-3">'
                . '<a class="nomediaplugin" href="' . s($fulldownloadurl) . '" download="' . course_publisher::PUBLISHED_FILENAME . '">'
                . s($downloadalllabel) . '</a></p>';
        }

        $html .= '</div>';
        return $html;
    }

    private static function write_manifest(int $contextid, int $userid, string $area, int $itemid, array $data): void {
        $storage = get_file_storage();
        $existing = $storage->get_file($contextid, 'local_microlearning', $area, $itemid, '/', self::MANIFEST_FILENAME);
        if ($existing) {
            $existing->delete();
        }
        $storage->create_file_from_string([
            'contextid' => $contextid,
            'component' => 'local_microlearning',
            'filearea' => $area,
            'itemid' => $itemid,
            'filepath' => '/',
            'filename' => self::MANIFEST_FILENAME,
            'userid' => $userid,
            'mimetype' => 'application/json',
        ], json_encode($data, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
    }
}
