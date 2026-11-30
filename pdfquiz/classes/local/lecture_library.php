<?php
namespace local_pdfquiz\local;

defined('MOODLE_INTERNAL') || die();

/** Published Page activities generated from PDF in the user's enrolled courses. */
class lecture_library {
    /** @return \core_course\cm_info[] Visible lecture activities, keyed by course module ID. */
    public static function for_user(int $cmid = 0): array {
        global $CFG, $DB;

        require_once($CFG->libdir . '/enrollib.php');
        if (!isset(\core\plugininfo\mod::get_enabled_plugins()['page'])) {
            return [];
        }
        $courses = enrol_get_my_courses('id, fullname, visible');
        if (!$courses) {
            return [];
        }

        [$incourses, $params] = $DB->get_in_or_equal(array_keys($courses), SQL_PARAMS_NAMED, 'lecturecourse');
        $params['module'] = 'page';
        $onlycm = '';
        if ($cmid) {
            $onlycm = 'AND cm.id = :cmid';
            $params['cmid'] = $cmid;
        }
        $records = $DB->get_records_sql(
            "SELECT DISTINCT cm.id, cm.course, cm.added
               FROM {" . quiz_request::TABLE . "} r
               JOIN {course_modules} cm ON cm.id = r.cmid AND cm.course = r.courseid
               JOIN {modules} m ON m.id = cm.module
              WHERE m.name = :module
                AND cm.visible = 1
                AND cm.deletioninprogress = 0
                AND cm.course $incourses
                $onlycm
           ORDER BY cm.added DESC, cm.id DESC",
            $params,
        );

        $visible = [];
        foreach ($records as $record) {
            $course = $courses[$record->course];
            $cm = get_fast_modinfo($course)->get_cms()[$record->id] ?? null;
            if ($cm && $cm->uservisible && $cm->is_visible_on_course_page() &&
                    has_capability('mod/page:view', \context_module::instance($cm->id))) {
                $visible[$cm->id] = $cm;
            }
        }
        return $visible;
    }
}
