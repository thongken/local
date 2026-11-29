<?php
namespace local_pdfquiz\local;

defined('MOODLE_INTERNAL') || die();

/** Creates one Moodle Page containing the generated lecture sections. */
class lecture_creator {
    public static function create(int $requestid, string $json, int $pagecount = 1): array {
        global $CFG, $DB;
        $request = quiz_request::owned($requestid);
        $lock = \core\lock\lock_config::get_lock_factory('local_pdfquiz')->get_lock('lecture_' . $requestid, 30);
        if (!$lock) {
            throw new \moodle_exception('quizbusy', 'local_pdfquiz');
        }
        $transaction = null;
        try {
            $request = quiz_request::owned($requestid);
            if ($request->cmid) {
                return self::result($request);
            }
            $content = content_validator::decode($json);
            $errors = content_validator::validate_meta($request->title, 'lecture', max(1, $pagecount));
            if ($errors || !is_array($content) || empty($content['segments'])) {
                throw new \invalid_parameter_exception('Invalid generated lecture content.');
            }
            require_once($CFG->dirroot . '/course/modlib.php');
            $course = quiz_access::lecture_course($request->courseid);
            quiz_access::destination($course, $request->sectionnum, $request->beforemod);
            $transaction = $DB->start_delegated_transaction();
            [, , , , $data] = prepare_new_moduleinfo_data($course, 'page', $request->sectionnum);
            $data->name = $request->title;
            $data->intro = self::html($content);
            $data->introformat = FORMAT_HTML;
            $data->content = self::html($content);
            $data->contentformat = FORMAT_HTML;
            $data->display = 5;
            $data->displayoptions = serialize(['printheading' => 1, 'printintro' => 0, 'printlastmodified' => 1]);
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

    private static function html(array $content): string {
        $html = '<div class="local-pdfquiz-lecture">';
        $summary = $content['summary'] ?? [];
        if (!empty($summary['short_summary']) || !empty($summary['main_points'])) {
        $html .= '<h3>' . s('Tóm tắt bài giảng') . '</h3><p>' . format_text((string)($summary['short_summary'] ?? ''), FORMAT_PLAIN) . '</p><ul>';
        foreach (($summary['main_points'] ?? []) as $point) {
            $html .= '<li>' . format_text((string)$point, FORMAT_PLAIN) . '</li>';
        }
        $html .= '</ul>';
        }
        foreach (($content['segments'] ?? []) as $i => $segment) {
            $lesson = is_array($segment['lesson'] ?? null) ? $segment['lesson'] : [];
            if ($lesson) {
                $html .= '<h4>' . format_text((string)($lesson['title'] ?? 'Bài giảng chi tiết'), FORMAT_PLAIN) . '</h4>';
                $html .= '<div>' . format_text((string)($lesson['teaching_text'] ?? ''), FORMAT_PLAIN) . '</div>';
                foreach (($lesson['examples'] ?? []) as $example) {
                    $html .= '<h5>' . format_text((string)($example['title'] ?? 'Ví dụ'), FORMAT_PLAIN) . '</h5>';
                    $html .= '<p>' . format_text((string)($example['explanation'] ?? ''), FORMAT_PLAIN) . '</p>';
                }
                if (!empty($lesson['key_takeaways'])) {
                    $html .= '<h5>' . s('Điểm cần nhớ') . '</h5><ul>';
                    foreach ($lesson['key_takeaways'] as $takeaway) {
                        $html .= '<li>' . format_text((string)$takeaway, FORMAT_PLAIN) . '</li>';
                    }
                    $html .= '</ul>';
                }
            }
            $html .= '<hr><h3>' . s('Phần ' . ($i + 1)) . '</h3><p>' . format_text((string)($segment['segment_summary'] ?? ''), FORMAT_PLAIN) . '</p>';
            $html .= '<h4>' . s('Bài tập') . '</h4><ol>';
            foreach (($segment['exercises'] ?? []) as $exercise) {
                $html .= '<li><p>' . format_text((string)($exercise['instruction'] ?? ''), FORMAT_PLAIN) . '</p>';
                $html .= '<p><strong>' . s('Expected answer') . ':</strong> ' . format_text((string)($exercise['expected_answer'] ?? ''), FORMAT_PLAIN) . '</p>';
                $html .= '<details><summary>' . s('Gợi ý và đáp án tham khảo') . '</summary><p>' . format_text((string)($exercise['solution'] ?? ''), FORMAT_PLAIN) . '</p></details></li>';
            }
            $html .= '</ol><h4>' . s('Trắc nghiệm') . '</h4><ol>';
            foreach (($segment['quiz'] ?? []) as $question) {
                $html .= '<li><p>' . format_text((string)($question['question'] ?? ''), FORMAT_PLAIN) . '</p><ul>';
                foreach (($question['options'] ?? []) as $option) {
                    $html .= '<li>' . format_text((string)$option, FORMAT_PLAIN) . '</li>';
                }
                $html .= '</ul><details><summary>' . s('Xem đáp án') . '</summary><p>' . format_text((string)($question['correct_answer'] ?? ''), FORMAT_PLAIN) . ' — ' . format_text((string)($question['explanation'] ?? ''), FORMAT_PLAIN) . '</p></details></li>';
            }
            $html .= '</ol>';
        }
        return $html . '</div>';
    }

    private static function result(\stdClass $request): array {
        global $CFG;
        $cm = get_coursemodule_from_id('page', $request->cmid, $request->courseid, false, MUST_EXIST);
        return [
            'cmid' => (int)$request->cmid,
            'viewurl' => (new \moodle_url('/mod/page/view.php', ['id' => $request->cmid]))->out(false),
            'courseurl' => (new \moodle_url('/course/view.php', ['id' => $request->courseid]))->out(false),
        ];
    }
}
