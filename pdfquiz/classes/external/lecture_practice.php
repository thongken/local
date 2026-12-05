<?php
namespace local_pdfquiz\external;

defined('MOODLE_INTERNAL') || die();

use core_external\external_api;
use core_external\external_function_parameters;
use core_external\external_multiple_structure;
use core_external\external_single_structure;
use core_external\external_value;
use local_pdfquiz\local\practice_progress;
use local_pdfquiz\local\practice_questions;

/** Read or save a choice for the authenticated user. */
class lecture_practice extends external_api {
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'source' => new external_value(PARAM_ALPHA, 'course, pdf or audio'),
            'itemid' => new external_value(PARAM_INT, 'Course module or personal lecture ID'),
            'key' => new external_value(PARAM_ALPHANUM, 'Question key when saving a choice', VALUE_DEFAULT, ''),
            'choice' => new external_value(PARAM_INT, 'Index of the selected option', VALUE_DEFAULT, -1),
        ]);
    }

    public static function execute(string $source, int $itemid, string $key = '', int $choice = -1): array {
        global $DB, $USER;
        ['source' => $source, 'itemid' => $itemid, 'key' => $key, 'choice' => $choice] =
            self::validate_parameters(self::execute_parameters(), compact('source', 'itemid', 'key', 'choice'));

        if ($source === 'course') {
            $cm = get_coursemodule_from_id('page', $itemid, 0, false, MUST_EXIST);
            $context = \context_module::instance($cm->id);
            self::validate_context($context);
            require_capability('mod/page:view', $context);
            if (!practice_progress::can_answer_course($context)) {
                throw new \moodle_exception('noaccess', 'local_pdfquiz');
            }
            $html = $DB->get_field('page', 'content', ['id' => $cm->instance], MUST_EXIST);
            $questions = practice_questions::from_html($html);
        } else {
            $isquiz = isset(practice_progress::PERSONAL_QUIZ_TABLES[$source]);
            $table = $isquiz
                ? practice_progress::PERSONAL_QUIZ_TABLES[$source]
                : (practice_progress::PERSONAL_TABLES[$source] ?? null);
            if (!$table || !$DB->get_manager()->table_exists($table)) {
                throw new \invalid_parameter_exception('Unknown lecture source');
            }
            $context = \context_system::instance();
            self::validate_context($context);
            $ispdf = in_array($source, ['pdf', 'pdfquiz'], true);
            require_capability($ispdf ? 'local/pdfquiz:use' : 'local/microlearning:use', $context);
            $content = $DB->get_field($table, 'content', [
                'id' => $itemid,
                'userid' => $USER->id,
                'outputtype' => $isquiz ? 'quiz' : 'lecture',
            ]);
            if ($content === false) {
                throw new \moodle_exception('noaccess', 'local_pdfquiz');
            }
            $decoded = json_decode($content, true);
            $questions = practice_questions::from_content(is_array($decoded) ? $decoded : null);
        }

        if ($key !== '') {
            practice_progress::save($source, $itemid, $context, $questions, $key, $choice);
        }
        return practice_progress::configuration($source, $itemid, $questions);
    }

    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'source' => new external_value(PARAM_ALPHA, 'Lecture source'),
            'itemid' => new external_value(PARAM_INT, 'Lecture ID'),
            'questions' => new external_multiple_structure(new external_single_structure([
                'slot' => new external_value(PARAM_ALPHANUMEXT, 'Question position in the displayed lecture'),
                'key' => new external_value(PARAM_ALPHANUM, 'Stable question key'),
                'choice' => new external_value(PARAM_INT, 'Saved choice index, or -1 if unanswered'),
            ])),
        ]);
    }
}
