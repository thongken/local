<?php
namespace local_pdfquiz\local;

defined('MOODLE_INTERNAL') || die();

/** Add the PDF study shortcuts to the student's primary navigation. */
class student_navigation {
    public const KEY = 'local_pdfquiz_study';
    public const CAPABILITY = 'local/pdfquiz:viewstudentnavigation';
    public const LECTURE_KEY = 'local_pdfquiz_lectures';
    public const LECTURE_PATH = '/local/pdfquiz/lecture_support.php';

    /** Whether Microlearning provides the shared study assistant on this site. */
    public static function has_shared_home(): bool {
        return get_config('local_microlearning', 'version')
            && class_exists(\local_microlearning\local\study_assistant::class);
    }

    public static function extend(\core\hook\navigation\primary_extend $hook): void {
        global $PAGE;

        if (!isloggedin() || isguestuser() || !has_capability('local/pdfquiz:use', \context_system::instance())) {
            return;
        }
        // Check student capability in at least one course (without relying on role name/ID or site-admin bypass).
        if (!get_user_capability_course(self::CAPABILITY, null, false, '', '', 1)) {
            return;
        }

        $primary = $hook->get_primaryview();
        $lectureurl = new \moodle_url(self::LECTURE_PATH);
        $lectureactive = $PAGE->url->compare($lectureurl, URL_MATCH_BASE);
        if (!self::has_shared_home()) {
            $url = new \moodle_url('/local/pdfquiz/');
            self::add_after($primary, 'myhome', self::KEY, 'studentnav', $url);
            if (!$lectureactive && str_starts_with($PAGE->url->get_path(), $url->get_path())) {
                $primary->get(self::KEY)->make_active();
                $PAGE->set_primary_active_tab(self::KEY);
            }
        }

        $sharedkey = \local_microlearning\local\student_navigation::class;
        $studykey = class_exists($sharedkey) ? $sharedkey::KEY : self::KEY;
        $afterkey = $primary->get($studykey) ? $studykey : ($primary->get(self::KEY) ? self::KEY : 'myhome');
        self::add_after($primary, $afterkey, self::LECTURE_KEY, 'lecturestudentnav', $lectureurl);
        if ($lectureactive) {
            $primary->get(self::LECTURE_KEY)->make_active();
            $PAGE->set_primary_active_tab(self::LECTURE_KEY);
        }
    }

    private static function add_after(
        \navigation_node $primary,
        string $afterkey,
        string $key,
        string $label,
        \moodle_url $url,
    ): void {
        if ($primary->get($key)) {
            return;
        }
        $keys = $primary->get_children_key_list();
        $index = array_search($afterkey, $keys, true);
        $beforekey = $index === false ? null : ($keys[$index + 1] ?? null);
        $node = \navigation_node::create(
            get_string($label, 'local_pdfquiz'),
            $url,
            \navigation_node::TYPE_CUSTOM,
            null,
            $key,
        );
        $primary->add_node($node, $beforekey);
    }
}

