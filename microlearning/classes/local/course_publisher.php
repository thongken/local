<?php
namespace local_microlearning\local;

defined('MOODLE_INTERNAL') || die();

/** Publish synthesized lecture audio and script directly into a Moodle course section as a Page activity. */
class course_publisher {
    public const PUBLISHED_AREA = 'published_narration';
    public const PUBLISHED_FILENAME = 'lecture.wav';

    private const AUTO_PUBLISH_PREFIX = 'auto_publish_sec_';
    private const PUBLISHED_CM_PREFIX = 'published_cm_';

    /** @return array<int, string> Map of section number to display name. */
    public static function get_course_sections(int $courseid): array {
        $course = get_course($courseid);
        $modinfo = get_fast_modinfo($course);
        $sections = [];
        foreach ($modinfo->get_section_info_all() as $section) {
            $num = (int)$section->section;
            $name = trim((string)get_section_name($course, $section));
            $sections[$num] = $name !== '' ? $name : get_string('section') . ' ' . $num;
        }
        if (!$sections) {
            $sections[0] = get_string('general');
        }
        return $sections;
    }

    public static function set_auto_publish_section(int $jobid, ?int $sectionnum): void {
        $key = self::AUTO_PUBLISH_PREFIX . $jobid;
        if ($sectionnum === null) {
            unset_config($key, 'local_microlearning');
        } else {
            set_config($key, (string)max(0, $sectionnum), 'local_microlearning');
        }
    }

    public static function get_auto_publish_section(int $jobid): ?int {
        $raw = get_config('local_microlearning', self::AUTO_PUBLISH_PREFIX . $jobid);
        if ($raw === false || $raw === null || $raw === '' || !ctype_digit((string)$raw)) {
            return null;
        }
        return (int)$raw;
    }

    public static function get_published_cmid(int $jobid): int {
        global $DB;
        $raw = get_config('local_microlearning', self::PUBLISHED_CM_PREFIX . $jobid);
        if ($raw === false || $raw === null || !ctype_digit((string)$raw) || (int)$raw <= 0) {
            return 0;
        }
        $cmid = (int)$raw;
        $exists = $DB->record_exists('course_modules', ['id' => $cmid, 'deletioninprogress' => 0]);
        if (!$exists) {
            unset_config(self::PUBLISHED_CM_PREFIX . $jobid, 'local_microlearning');
            return 0;
        }
        return $cmid;
    }

    public static function get_published_url(int $jobid): ?\moodle_url {
        $cmid = self::get_published_cmid($jobid);
        if ($cmid <= 0) {
            return null;
        }
        return new \moodle_url('/mod/page/view.php', ['id' => $cmid]);
    }

    public static function clear_job_publish_meta(int $jobid): void {
        unset_config(self::AUTO_PUBLISH_PREFIX . $jobid, 'local_microlearning');
        unset_config(self::PUBLISHED_CM_PREFIX . $jobid, 'local_microlearning');
    }

    /**
     * Copy completed narration audio to the course-visible published_narration area and create a mod_page activity.
     * Returns the created (or existing) course module ID.
     */
    public static function publish_narration(\context_course $context, \stdClass $job, int $sectionnum): int {
        global $CFG, $DB;
        require_once($CFG->dirroot . '/course/lib.php');
        require_once($CFG->dirroot . '/course/modlib.php');
        require_once($CFG->libdir . '/resourcelib.php');

        if ((int)$job->courseid !== (int)$context->instanceid || $job->status !== 'done') {
            throw new \moodle_exception('narrationnotfound', 'local_microlearning');
        }
        if (!has_capability(narration_workspace::CAPABILITY, $context, (int)$job->userid) ||
                !has_capability('moodle/course:manageactivities', $context, (int)$job->userid)) {
            throw new \moodle_exception('narrationpublishpermission', 'local_microlearning');
        }

        $existing = self::get_published_cmid((int)$job->id);
        if ($existing > 0) {
            self::set_auto_publish_section((int)$job->id, null);
            return $existing;
        }

        $storage = get_file_storage();
        $source = $storage->get_file(
            $context->id,
            'local_microlearning',
            narration_service::AUDIO_AREA,
            (int)$job->id,
            '/',
            narration_service::AUDIO_FILENAME
        );
        if (!$source) {
            throw new \moodle_exception('narrationnotfound', 'local_microlearning');
        }

        $sections = self::get_course_sections($context->instanceid);
        if (!array_key_exists($sectionnum, $sections)) {
            $sectionnum = (int)array_key_first($sections);
        }

        $storage->delete_area_files($context->id, 'local_microlearning', self::PUBLISHED_AREA, (int)$job->id);
        $storage->create_file_from_storedfile([
            'contextid' => $context->id,
            'component' => 'local_microlearning',
            'filearea' => self::PUBLISHED_AREA,
            'itemid' => (int)$job->id,
            'filepath' => '/',
            'filename' => self::PUBLISHED_FILENAME,
            'userid' => (int)$job->userid,
            'mimetype' => 'audio/wav',
        ], $source);

        $audiourl = \moodle_url::make_pluginfile_url(
            $context->id,
            'local_microlearning',
            self::PUBLISHED_AREA,
            (int)$job->id,
            '/',
            self::PUBLISHED_FILENAME
        )->out(false);
        $deck = slide_deck::copy_deck_to_published($context, (int)$job->userid, (int)$job->id);
        if ($deck && !empty($deck['slides'])) {
            // Do not expose raw teacher voice WAV downloads on student-facing course pages.
            $contenthtml = slide_deck::render_interactive_deck(
                $context,
                (int)$job->id,
                $deck,
                self::PUBLISHED_AREA,
                null
            );
        } else {
            $contenthtml = self::render_page_html($audiourl, (string)$job->script);
        }
        $course = get_course($context->instanceid);
        [, , , , $moduleinfo] = prepare_new_moduleinfo_data($course, 'page', $sectionnum);

        $pagetitle = \core_text::substr(
            get_string('publishedlecturetitle', 'local_microlearning', trim((string)$job->title)),
            0,
            255
        );
        $moduleinfo->name = $pagetitle;
        $moduleinfo->intro = get_string('publishedlectureintro', 'local_microlearning');
        $moduleinfo->introformat = FORMAT_HTML;
        $moduleinfo->content = $contenthtml;
        $moduleinfo->contentformat = FORMAT_HTML;
        $moduleinfo->display = RESOURCELIB_DISPLAY_OPEN;
        $moduleinfo->printintro = 0;
        $moduleinfo->printlastmodified = 1;
        $moduleinfo->legacyfiles = 0;
        $moduleinfo->revision = 1;
        $moduleinfo->visible = 1;
        $moduleinfo->visibleoncoursepage = 1;
        $moduleinfo->showdescription = 0;
        $moduleinfo->completion = 0;
        $moduleinfo->completionunlocked = 1;
        unset($moduleinfo->introeditor, $moduleinfo->page);

        $created = add_moduleinfo($moduleinfo, $course);
        $cmid = (int)$created->coursemodule;
        set_config(self::PUBLISHED_CM_PREFIX . (int)$job->id, (string)$cmid, 'local_microlearning');
        self::set_auto_publish_section((int)$job->id, null);
        rebuild_course_cache($course->id, true);

        return $cmid;
    }

    private static function render_page_html(string $audiourl, string $script): string {
        $scriptheading = get_string('publishedlecturescriptheading', 'local_microlearning');
        $audiolabel = get_string('publishedlectureaudioheading', 'local_microlearning');

        $html = '<div class="local-microlearning-published-lecture">';
        $html .= '<h4>' . s($audiolabel) . '</h4>';
        $html .= '<p><audio controls controlsList="nodownload" preload="metadata" playsinline style="width:100%;max-width:720px;">'
            . '<source src="' . s($audiourl) . '" type="audio/wav">'
            . '</audio></p>';

        $normalized = str_replace(["\r\n", "\r"], "\n", trim($script));
        if ($normalized !== '') {
            $html .= '<hr><h4>' . s($scriptheading) . '</h4>';
            $paragraphs = preg_split('/\n{2,}/', $normalized) ?: [$normalized];
            foreach ($paragraphs as $paragraph) {
                $paragraph = trim($paragraph);
                if ($paragraph === '') {
                    continue;
                }
                $html .= '<p>' . nl2br(s($paragraph), false) . '</p>';
            }
        }
        $html .= '</div>';
        return $html;
    }

    /**
     * Inject the interactive slide-player stylesheet and script on mod_page view screens
     * so published slide-by-slide lectures run natively inside Moodle without inline script tags.
     */
    public static function inject_slide_player(\core\hook\output\before_footer_html_generation $hook): void {
        global $CFG, $PAGE;
        if (($PAGE->pagetype ?? '') !== 'mod-page-view') {
            return;
        }
        $csspath = $CFG->dirroot . '/local/microlearning/slide_player.css';
        $jspath = $CFG->dirroot . '/local/microlearning/slide_player.js';
        $cssrev = is_file($csspath) ? filemtime($csspath) : 1;
        $jsrev = is_file($jspath) ? filemtime($jspath) : 1;
        $cssurl = (new \moodle_url('/local/microlearning/slide_player.css', ['v' => $cssrev]))->out(false);
        $jsurl = (new \moodle_url('/local/microlearning/slide_player.js', ['v' => $jsrev]))->out(false);
        $hook->add_html(
            '<link rel="stylesheet" href="' . s($cssurl) . '">' .
            '<script src="' . s($jsurl) . '" defer></script>'
        );
    }
}
