<?php
namespace local_pdfquiz\privacy;

defined('MOODLE_INTERNAL') || die();

use core_privacy\local\metadata\collection;
use core_privacy\local\request\approved_contextlist;
use core_privacy\local\request\approved_userlist;
use core_privacy\local\request\contextlist;
use core_privacy\local\request\userlist;
use core_privacy\local\request\writer;
use local_pdfquiz\local\practice_progress;

class provider implements
    \core_privacy\local\metadata\provider,
    \core_privacy\local\request\core_userlist_provider,
    \core_privacy\local\request\plugin\provider {

    private const TABLE = 'local_pdfquiz_items';
    private const REQTABLE = 'local_pdfquiz_quizreq';

    public static function get_metadata(collection $c): collection {
        $c->add_database_table(self::TABLE, [
            'userid' => 'privacy:metadata:userid',
            'title' => 'privacy:metadata:title',
            'extractedtext' => 'privacy:metadata:extractedtext',
            'content' => 'privacy:metadata:content',
            'outputtype' => 'privacy:metadata:outputtype',
            'lecturehash' => 'privacy:metadata:lecturehash',
            'visibility' => 'privacy:metadata:visibility',
            'timecreated' => 'privacy:metadata:timecreated',
        ], 'privacy:metadata:items');
        $c->add_database_table(self::REQTABLE, [
            'userid' => 'privacy:metadata:userid',
            'title' => 'privacy:metadata:title',
            'courseid' => 'privacy:metadata:courseid',
            'cmid' => 'privacy:metadata:cmid',
            'sourcehash' => 'privacy:metadata:sourcehash',
            'timecreated' => 'privacy:metadata:timecreated',
        ], 'privacy:metadata:quizreq');
        $c->add_database_table(practice_progress::TABLE, [
            'contextid' => 'privacy:metadata:practicecontext',
            'source' => 'privacy:metadata:practicesource',
            'itemid' => 'privacy:metadata:practiceitem',
            'userid' => 'privacy:metadata:userid',
            'answers' => 'privacy:metadata:practiceanswers',
            'timemodified' => 'privacy:metadata:practicetime',
        ], 'privacy:metadata:practice');
        $c->add_external_location_link('pdfservice', [
            'pdfcontent' => 'privacy:metadata:pdfcontent',
        ], 'privacy:metadata:pdfservice');
        return $c;
    }

    public static function get_contexts_for_userid(int $userid): contextlist {
        $cl = new contextlist();
        $cl->add_from_sql(
            'SELECT ctx.id FROM {context} ctx WHERE ctx.contextlevel = :lvl
               AND (EXISTS (SELECT 1 FROM {' . self::TABLE . '} i WHERE i.userid = :userid)
                    OR EXISTS (SELECT 1 FROM {' . self::REQTABLE . '} r WHERE r.userid = :requestuserid))',
            ['lvl' => CONTEXT_SYSTEM, 'userid' => $userid, 'requestuserid' => $userid]
        );
        $cl->add_from_sql('SELECT DISTINCT ctx.id FROM {context} ctx
                              JOIN {' . practice_progress::TABLE . '} p ON p.contextid = ctx.id
                             WHERE p.userid = :userid', ['userid' => $userid]);
        return $cl;
    }

    public static function get_users_in_context(userlist $userlist): void {
        if ($userlist->get_context() instanceof \context_system) {
            $userlist->add_from_sql('userid', 'SELECT userid FROM {' . self::TABLE . '}', []);
            $userlist->add_from_sql('userid', 'SELECT userid FROM {' . self::REQTABLE . '}', []);
        }
        $userlist->add_from_sql('userid', 'SELECT userid FROM {' . practice_progress::TABLE . '} WHERE contextid = :contextid',
            ['contextid' => $userlist->get_context()->id]);
    }

    public static function export_user_data(approved_contextlist $cl): void {
        global $DB;
        $userid = $cl->get_user()->id;
        foreach ($cl->get_contexts() as $context) {
            $practice = $DB->get_records(practice_progress::TABLE, ['contextid' => $context->id, 'userid' => $userid]);
            if ($practice) {
                $out = [];
                foreach ($practice as $attempt) {
                    $out[] = (object)[
                        'source' => $attempt->source,
                        'itemid' => $attempt->itemid,
                        'answers' => json_decode($attempt->answers),
                        'timemodified' => \core_privacy\local\request\transform::datetime($attempt->timemodified),
                    ];
                }
                writer::with_context($context)->export_data(
                    [get_string('pluginname', 'local_pdfquiz'), get_string('practiceprogress', 'local_pdfquiz')],
                    (object)['attempts' => $out]
                );
            }
            if (!($context instanceof \context_system)) {
                continue;
            }
            $items = $DB->get_records(self::TABLE, ['userid' => $userid], 'timecreated ASC');
            $out = [];
            foreach ($items as $i) {
                $out[] = (object)[
                    'title' => $i->title,
                    'extractedtext' => $i->extractedtext,
                    'content' => $i->content,
                    'outputtype' => $i->outputtype,
                    'pagecount' => $i->pagecount,
                    'visibility' => $i->visibility,
                    'timecreated' => \core_privacy\local\request\transform::datetime($i->timecreated),
                    'timemodified' => \core_privacy\local\request\transform::datetime($i->timemodified),
                ];
            }
            writer::with_context($context)->export_data(
                [get_string('pluginname', 'local_pdfquiz')],
                (object)[
                    'items' => $out,
                    'quizrequests' => array_values($DB->get_records(self::REQTABLE, ['userid' => $userid])),
                ]
            );
        }
    }

    public static function delete_data_for_all_users_in_context(\context $context): void {
        global $DB;
        $DB->delete_records(practice_progress::TABLE, ['contextid' => $context->id]);
        if ($context instanceof \context_system) {
            $DB->delete_records(self::TABLE);
            $DB->delete_records(self::REQTABLE);
        }
    }

    public static function delete_data_for_user(approved_contextlist $cl): void {
        global $DB;
        foreach ($cl->get_contexts() as $context) {
            $DB->delete_records(practice_progress::TABLE, ['contextid' => $context->id, 'userid' => $cl->get_user()->id]);
            if ($context instanceof \context_system) {
                $DB->delete_records(self::TABLE, ['userid' => $cl->get_user()->id]);
                $DB->delete_records(self::REQTABLE, ['userid' => $cl->get_user()->id]);
            }
        }
    }

    public static function delete_data_for_users(approved_userlist $ul): void {
        global $DB;
        $ids = $ul->get_userids();
        if (!$ids) {
            return;
        }
        [$in, $params] = $DB->get_in_or_equal($ids, SQL_PARAMS_NAMED);
        $context = $ul->get_context();
        $DB->delete_records_select(practice_progress::TABLE, "userid $in AND contextid = :practicecontextid",
            $params + ['practicecontextid' => $context->id]);
        if ($context instanceof \context_system) {
            $DB->delete_records_select(self::TABLE, "userid $in", $params);
            $DB->delete_records_select(self::REQTABLE, "userid $in", $params);
        }
    }
}

