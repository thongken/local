<?php
namespace local_microlearning\external;

defined('MOODLE_INTERNAL') || die();

use core_external\external_api;
use core_external\external_function_parameters;
use core_external\external_single_structure;
use core_external\external_value;
use local_microlearning\local\lecture_creator;
use local_microlearning\local\quiz_request;

class create_lecture extends external_api {
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'requestid' => new external_value(PARAM_INT, 'Prepared lecture request'),
            'content' => new external_value(PARAM_RAW, 'Generated lecture JSON'),
            'pagecount' => new external_value(PARAM_INT, 'Number of lecture sections', VALUE_DEFAULT, 1),
        ]);
    }

    public static function execute(int $requestid, string $content, int $pagecount = 1): array {
        $params = self::validate_parameters(self::execute_parameters(), compact('requestid', 'content', 'pagecount'));
        $request = quiz_request::owned($params['requestid']);
        self::validate_context(\context_course::instance($request->courseid));
        return lecture_creator::create($params['requestid'], $params['content'], $params['pagecount']);
    }

    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'cmid' => new external_value(PARAM_INT, 'New Page course module ID'),
            'viewurl' => new external_value(PARAM_URL, 'Page URL'),
            'courseurl' => new external_value(PARAM_URL, 'Course URL'),
        ]);
    }
}
