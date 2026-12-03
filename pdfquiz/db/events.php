<?php
defined('MOODLE_INTERNAL') || die();

$observers = [
    [
        'eventname' => \core\event\course_module_deleted::class,
        'callback' => [\local_pdfquiz\local\practice_progress::class, 'course_module_deleted'],
    ],
];
