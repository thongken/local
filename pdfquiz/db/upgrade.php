<?php
defined('MOODLE_INTERNAL') || die();

function xmldb_local_pdfquiz_upgrade($oldversion) {
    global $DB;

    if ($oldversion < 2026120200) {
        $dbman = $DB->get_manager();
        $table = new xmldb_table('local_pdfquiz_items');
        $outputtype = new xmldb_field('outputtype', XMLDB_TYPE_CHAR, '10', null, XMLDB_NOTNULL, null, 'quiz', 'userid');
        if (!$dbman->field_exists($table, $outputtype)) {
            $dbman->add_field($table, $outputtype);
        }
        $lecturehash = new xmldb_field('lecturehash', XMLDB_TYPE_CHAR, '64', null, null, null, null, 'outputtype');
        if (!$dbman->field_exists($table, $lecturehash)) {
            $dbman->add_field($table, $lecturehash);
        }
        $index = new xmldb_index('user_output_created', XMLDB_INDEX_NOTUNIQUE, ['userid', 'outputtype', 'timecreated']);
        if (!$dbman->index_exists($table, $index)) {
            $dbman->add_index($table, $index);
        }
        upgrade_plugin_savepoint(true, 2026120200, 'local', 'pdfquiz');
    }
    return true;
}

