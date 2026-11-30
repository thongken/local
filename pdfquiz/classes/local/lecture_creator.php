<?php
namespace local_pdfquiz\local;

defined('MOODLE_INTERNAL') || die();

/** Creates one Moodle Page containing the generated lecture sections. */
class lecture_creator {
    public static function create(int $requestid, string $json, int $pagecount = 1): array {
        global $CFG, $DB;
        $request = quiz_request::owned($requestid, lecture: true);
        $lock = \core\lock\lock_config::get_lock_factory('local_pdfquiz')->get_lock('lecture_' . $requestid, 30);
        if (!$lock) {
            throw new \moodle_exception('quizbusy', 'local_pdfquiz');
        }
        $transaction = null;
        try {
            $request = quiz_request::owned($requestid, lecture: true);
            if ($request->cmid) {
                return self::result($request);
            }
            $content = content_validator::decode($json);
            $errors = content_validator::validate_meta($request->title, 'lecture', max(1, $pagecount));
            if ($errors || !is_array($content) || empty($content['segments'])) {
                throw new \invalid_parameter_exception('Invalid generated lecture content.');
            }
            require_once($CFG->dirroot . '/course/modlib.php');
            require_once($CFG->libdir . '/resourcelib.php');
            $course = quiz_access::lecture_course($request->courseid);
            quiz_access::destination($course, $request->sectionnum, $request->beforemod);
            $html = lecture_cards::render($content);
            if ($html === '') {
                throw new \invalid_parameter_exception('Invalid generated lecture content.');
            }
            $transaction = $DB->start_delegated_transaction();
            [, , , , $data] = prepare_new_moduleinfo_data($course, 'page', $request->sectionnum);
            $data->name = $request->title;
            $data->intro = $html;
            $data->introformat = FORMAT_HTML;
            $data->content = $html;
            $data->contentformat = FORMAT_HTML;
            $data->display = RESOURCELIB_DISPLAY_OPEN;
            $data->printintro = 0;
            $data->printlastmodified = 1;
            $data->visible = 1;
            $data->showdescription = 0;
            $data->beforemod = $request->beforemod ?: null;
            unset($data->introeditor, $data->contentformat_editor);
            $module = add_moduleinfo($data, $course);
            $request->cmid = $module->coursemodule;
            $request->pagecount = max(1, $pagecount);
            $request->timemodified = time();
            $DB->update_record(quiz_request::TABLE, $request);
            $transaction->allow_commit();
            $transaction = null;
            return self::result($request);
        } catch (\Throwable $error) {
            if ($transaction !== null) {
                $transaction->rollback($error);
            }
            throw $error;
        } finally {
            $lock->release();
        }
    }

    private static function result(\stdClass $request): array {
        get_coursemodule_from_id('page', $request->cmid, $request->courseid, false, MUST_EXIST);
        return [
            'cmid' => (int)$request->cmid,
            'viewurl' => (new \moodle_url('/mod/page/view.php', ['id' => $request->cmid]))->out(false),
            'courseurl' => (new \moodle_url('/course/view.php', ['id' => $request->courseid]))->out(false),
        ];
    }
}
