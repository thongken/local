<?php
namespace local_pdfquiz\external;

defined('MOODLE_INTERNAL') || die();

use core_external\external_api;
use core_external\external_function_parameters;
use core_external\external_single_structure;
use core_external\external_value;
use local_pdfquiz\local\content_validator;

class save_item extends external_api {
    private const TABLE = 'local_pdfquiz_items';

    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'title' => new external_value(PARAM_TEXT, 'Item title'),
            'extractedtext' => new external_value(PARAM_RAW, 'Extracted PDF text'),
            'content' => new external_value(PARAM_RAW, 'Structured quiz or lecture JSON'),
            'pagecount' => new external_value(PARAM_INT, 'Processed page count'),
            'outputtype' => new external_value(PARAM_ALPHA, 'quiz | lecture', VALUE_DEFAULT, 'quiz'),
        ]);
    }

    public static function execute(string $title, string $extractedtext, string $content, int $pagecount, string $outputtype = 'quiz'): array {
        global $DB, $USER;
        $p = self::validate_parameters(
            self::execute_parameters(),
            compact('title', 'extractedtext', 'content', 'pagecount', 'outputtype')
        );
        $context = \context_system::instance();
        self::validate_context($context);
        require_capability('local/pdfquiz:use', $context);

        if (!in_array($p['outputtype'], ['quiz', 'lecture'], true)) {
            throw new \invalid_parameter_exception('Invalid study output type.');
        }
        $islecture = $p['outputtype'] === 'lecture';
        $title = trim($p['title']);
        $extractedtext = $islecture ? '' : $p['extractedtext'];
        $errors = content_validator::validate_meta($title, $extractedtext, $p['pagecount'], requiretext: !$islecture);
        $decoded = content_validator::decode($p['content']);
        $errors = array_merge($errors, $islecture ? content_validator::validate_lecture($decoded) : content_validator::validate_content($decoded));
        if ($errors) {
            throw new \invalid_parameter_exception('Invalid data: ' . implode(', ', array_slice($errors, 0, 5)));
        }

        $now = time();
        $item = (object)[
            'userid' => $USER->id,
            'outputtype' => $p['outputtype'],
            'title' => $title,
            'extractedtext' => $extractedtext,
            'content' => json_encode($decoded, JSON_UNESCAPED_UNICODE),
            'pagecount' => $p['pagecount'],
            'visibility' => 'private',
            'courseid' => 0,
            'groupid' => 0,
            'revision' => 1,
            'timecreated' => $now,
            'timemodified' => $now,
        ];
        if (!$islecture) {
            return ['id' => (int)$DB->insert_record(self::TABLE, $item)];
        }

        // A retry of the same lecture should resolve to the original history entry.
        $item->lecturehash = hash('sha256', json_encode([$item->title, $item->pagecount, $item->content], JSON_THROW_ON_ERROR));
        $lock = \core\lock\lock_config::get_lock_factory('local_pdfquiz')->get_lock(
            'lecture_history_' . $item->userid . '_' . $item->lecturehash, 10);
        if (!$lock) {
            throw new \moodle_exception('lecturesavebusy', 'local_pdfquiz');
        }
        try {
            $id = $DB->get_field(self::TABLE, 'id', [
                'userid' => $item->userid, 'outputtype' => 'lecture', 'lecturehash' => $item->lecturehash,
            ]);
            return ['id' => (int)($id ?: $DB->insert_record(self::TABLE, $item))];
        } finally {
            $lock->release();
        }
    }

    public static function execute_returns(): external_single_structure {
        return new external_single_structure(['id' => new external_value(PARAM_INT, 'Saved item ID')]);
    }
}

