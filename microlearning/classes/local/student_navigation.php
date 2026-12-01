<?php
namespace local_microlearning\local;

defined('MOODLE_INTERNAL') || die();

/** Add the shortcuts to the student's quiz and lecture tools. */
class student_navigation {
    public const KEY = 'local_microlearning_study';
    public const LECTURE_KEY = 'local_microlearning_lectures';
    public const CAPABILITY = 'local/microlearning:viewstudentnavigation';

    public static function extend(\core\hook\navigation\primary_extend $hook): void {
        global $PAGE;

        if (!isloggedin() || isguestuser()) {
            return;
        }
        // A dashboard has no course context. Look for the student's permission in any course,
        // rather than relying on a role name, a fixed role ID or the site-admin bypass.
        $canseelink = (has_capability('local/microlearning:use', \context_system::instance())
                && get_user_capability_course(self::CAPABILITY, null, false, '', '', 1))
            || (study_assistant::can_use_pdfquiz()
                && get_user_capability_course('local/pdfquiz:viewstudentnavigation', null, false, '', '', 1));
        if (!$canseelink) {
            return;
        }

        $primary = $hook->get_primaryview();
        if ($primary->get(self::KEY)) {
            return;
        }
        $keys = $primary->get_children_key_list();
        $dashboardindex = array_search('myhome', $keys, true);
        $beforekey = $dashboardindex === false ? null : ($keys[$dashboardindex + 1] ?? null);
        $quizurl = study_assistant::url();
        $quiznode = \navigation_node::create(get_string('studentnav', 'local_microlearning'), $quizurl,
            \navigation_node::TYPE_CUSTOM, null, self::KEY);
        $primary->add_node($quiznode, $beforekey);

        $lecturenode = \navigation_node::create(get_string('lecturestudentnav', 'local_microlearning'), study_assistant::url(true),
            \navigation_node::TYPE_CUSTOM, null, self::LECTURE_KEY);
        $primary->add_node($lecturenode, $beforekey);

        $pagepath = $PAGE->url->get_path();
        $pdfpath = (new \moodle_url('/local/pdfquiz/'))->get_path();
        $isstudytool = str_starts_with($pagepath, $quizurl->get_path()) || str_starts_with($pagepath, $pdfpath);
        if ($pagepath === $pdfpath . 'lecture_support.php' ||
                ($isstudytool && $PAGE->url->get_param('output') === 'lecture')) {
            $lecturenode->make_active();
            $PAGE->set_primary_active_tab(self::LECTURE_KEY);
        } else if ($isstudytool) {
            $quiznode->make_active();
            $PAGE->set_primary_active_tab(self::KEY);
        }
    }
}
