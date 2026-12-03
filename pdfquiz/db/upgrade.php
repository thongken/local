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
    if ($oldversion < 2026120300) {
        $dbman = $DB->get_manager();
        $table = new xmldb_table('local_pdfquiz_practice');
        $table->add_field('id', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, XMLDB_SEQUENCE);
        $table->add_field('contextid', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL);
        $table->add_field('source', XMLDB_TYPE_CHAR, '10', null, XMLDB_NOTNULL);
        $table->add_field('itemid', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL);
        $table->add_field('userid', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL);
        $table->add_field('answers', XMLDB_TYPE_TEXT, null, null, XMLDB_NOTNULL);
        $table->add_field('timemodified', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL);
        $table->add_key('primary', XMLDB_KEY_PRIMARY, ['id']);
        $table->add_key('contextid', XMLDB_KEY_FOREIGN, ['contextid'], 'context', ['id']);
        $table->add_key('userid', XMLDB_KEY_FOREIGN, ['userid'], 'user', ['id']);
        $table->add_index('source_item_user', XMLDB_INDEX_UNIQUE, ['source', 'itemid', 'userid']);
        if (!$dbman->table_exists($table)) {
            $dbman->create_table($table);
        }
        upgrade_plugin_savepoint(true, 2026120300, 'local', 'pdfquiz');
    }
    return true;
}

