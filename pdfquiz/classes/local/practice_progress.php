<?php
namespace local_pdfquiz\local;

defined('MOODLE_INTERNAL') || die();

/** Store the latest answer of each learner without changing Moodle activity grades. */
class practice_progress {
    public const TABLE = 'local_pdfquiz_practice';
    public const ANSWER_CAPABILITY = 'local/pdfquiz:answerlecturepractice';
    public const REPORT_CAPABILITY = 'local/pdfquiz:viewlectureprogress';
    public const PERSONAL_TABLES = [
        'pdf' => 'local_pdfquiz_items',
        'audio' => 'local_microlearning_items',
    ];
    public const PERSONAL_QUIZ_TABLES = [
        'pdfquiz' => 'local_pdfquiz_items',
        'audioquiz' => 'local_microlearning_items',
    ];

    public static function can_answer_course(\context_module $context): bool {
        return isloggedin() && !isguestuser() && is_enrolled($context, null, self::ANSWER_CAPABILITY, true);
    }

    public static function adaptive_options(string $source, int $itemid): array {
        return [
            'url' => (new \moodle_url('/local/pdfquiz/adaptive_quiz.php'))->out(false),
            'sesskey' => sesskey(),
            'source' => $source,
            'itemid' => $itemid,
            'allowUserKey' => pdf_client::allow_user_key(),
            'hasSystemKey' => pdf_client::has_system_key(),
        ];
    }

    public static function configuration(string $source, int $itemid, array $questions): array {
        global $DB, $USER;
        $stored = $DB->get_field(self::TABLE, 'answers', ['source' => $source, 'itemid' => $itemid, 'userid' => $USER->id]);
        $answers = self::answers($stored, $questions);
        $slots = [];
        foreach ($questions as $key => $question) {
            $slots[] = ['slot' => $question['slot'], 'key' => $key, 'choice' => $answers[$key] ?? -1];
        }
        return ['source' => $source, 'itemid' => $itemid, 'questions' => $slots];
    }

    public static function answers($stored, array $questions): array {
        $decoded = is_string($stored) ? json_decode($stored, true) : null;
        $answers = [];
        foreach (is_array($decoded) ? $decoded : [] as $key => $choice) {
            if (isset($questions[$key]) && is_int($choice) && $choice >= 0 && $choice < $questions[$key]['choices']) {
                $answers[$key] = $choice;
            }
        }
        return $answers;
    }

    /** Active learners in the teacher's visible groups, including learners with no submission. */
    public static function report(\stdClass $course, \context_module $context, array $questions, int $page, int $perpage): array {
        global $DB, $USER;
        require_capability(self::REPORT_CAPABILITY, $context);
        $groupids = 0;
        if ((int)groups_get_course_groupmode($course) === SEPARATEGROUPS && !has_capability('moodle/site:accessallgroups', $context)) {
            $groupids = array_keys(groups_get_all_groups($course->id, $USER->id, 0, 'g.id', false, true));
        }
        if (!$questions || $groupids === []) {
            return ['students' => [], 'total' => 0, 'page' => 0, 'analytics' => assessment_framework::compute_class_analytics($questions, [])];
        }
        [$enrolled, $params] = get_enrolled_sql($context, self::ANSWER_CAPABILITY, $groupids, true);
        $users = "FROM {user} u JOIN ($enrolled) e ON e.id = u.id";
        $total = $DB->count_records_sql("SELECT COUNT(1) $users", $params);
        $page = max(0, min($page, (int)ceil($total / $perpage) - 1));
        $namefields = implode(', ', array_map(static fn($field) => "u.$field", \core_user\fields::get_name_fields()));
        $practicejoin = "JOIN {" . self::TABLE . "} p ON p.userid = u.id AND p.source = :practicesource AND p.itemid = :lecturecmid";
        $params += ['practicesource' => 'course', 'lecturecmid' => $context->instanceid];
        $students = $DB->get_records_sql(
            "SELECT u.id, $namefields, p.answers, p.timemodified
               $users
          LEFT $practicejoin
           ORDER BY u.lastname ASC, u.firstname ASC, u.id ASC",
            $params,
            $page * $perpage,
            $perpage,
        );
        foreach ($students as $student) {
            $answers = self::answers($student->answers, $questions);
            $student->answered = count($answers);
            $profile = assessment_framework::compute_profile($questions, $answers);
            $student->correct = $profile['correct'];
            $student->accuracy = $profile['accuracy'];
            $student->weak_skills = $profile['weak_skills'];
            $student->eligible_answered = $profile['eligible_answered'];
        }
        $attempts = $DB->get_recordset_sql("SELECT p.answers $users $practicejoin", $params);
        try {
            $analytics = assessment_framework::compute_class_analytics($questions, $attempts);
        } finally {
            $attempts->close();
        }
        return compact('students', 'total', 'page', 'analytics');
    }

    public static function save(
        string $source,
        int $itemid,
        \context $context,
        array $questions,
        string $key,
        int $choice,
    ): void {
        global $DB, $USER;
        if (!isset($questions[$key]) || $choice < 0 || $choice >= $questions[$key]['choices']) {
            throw new \moodle_exception('practiceinvalidanswer', 'local_pdfquiz');
        }
        $conditions = ['source' => $source, 'itemid' => $itemid, 'userid' => $USER->id];
        $lock = self::lock($source, $itemid, $USER->id);
        try {
            if (isset(self::PERSONAL_TABLES[$source]) && !$DB->record_exists(self::PERSONAL_TABLES[$source],
                    ['id' => $itemid, 'userid' => $USER->id, 'outputtype' => 'lecture'])) {
                throw new \moodle_exception('lectureunavailable', 'local_pdfquiz');
            }
            if (isset(self::PERSONAL_QUIZ_TABLES[$source]) && !$DB->record_exists(self::PERSONAL_QUIZ_TABLES[$source],
                    ['id' => $itemid, 'userid' => $USER->id, 'outputtype' => 'quiz'])) {
                throw new \moodle_exception('noaccess', 'local_pdfquiz');
            }
            $record = $DB->get_record(self::TABLE, $conditions);
            $answers = self::answers($record->answers ?? null, $questions);
            if (($answers[$key] ?? -1) === $choice) {
                return;
            }
            $answers[$key] = $choice;
            $data = (object)($conditions + [
                'contextid' => $context->id,
                'answers' => json_encode($answers, JSON_THROW_ON_ERROR),
                'timemodified' => time(),
            ]);
            if ($record) {
                $data->id = $record->id;
                $DB->update_record(self::TABLE, $data);
            } else {
                $DB->insert_record(self::TABLE, $data);
            }
        } finally {
            $lock->release();
        }
    }

    public static function delete_personal(string $source, int $itemid, int $userid): void {
        global $DB;
        $isquiz = isset(self::PERSONAL_QUIZ_TABLES[$source]);
        $table = $isquiz ? self::PERSONAL_QUIZ_TABLES[$source] : self::PERSONAL_TABLES[$source];
        $lock = self::lock($source, $itemid, $userid);
        $transaction = null;
        try {
            $transaction = $DB->start_delegated_transaction();
            $DB->delete_records($table, ['id' => $itemid, 'userid' => $userid, 'outputtype' => $isquiz ? 'quiz' : 'lecture']);
            $DB->delete_records(self::TABLE, ['source' => $source, 'itemid' => $itemid, 'userid' => $userid]);
            $transaction->allow_commit();
        } catch (\Throwable $exception) {
            if ($transaction) {
                $transaction->rollback($exception);
            }
            throw $exception;
        } finally {
            $lock->release();
        }
    }

    public static function course_module_deleted(\core\event\course_module_deleted $event): void {
        global $DB;
        if ($event->other['modulename'] === 'page') {
            $DB->delete_records(self::TABLE, ['source' => 'course', 'itemid' => $event->objectid]);
        }
    }

    private static function lock(string $source, int $itemid, int $userid): \core\lock\lock {
        $lock = \core\lock\lock_config::get_lock_factory('local_pdfquiz')->get_lock("practice_{$source}_{$itemid}_{$userid}", 10);
        if (!$lock) {
            throw new \moodle_exception('practicebusy', 'local_pdfquiz');
        }
        return $lock;
    }
}
