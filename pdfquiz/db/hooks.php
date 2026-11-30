<?php
defined('MOODLE_INTERNAL') || die();

$callbacks = [
    [
        'hook' => \core\hook\navigation\primary_extend::class,
        'callback' => [\local_pdfquiz\local\student_navigation::class, 'extend'],
    ],
    [
        'hook' => \core\hook\output\before_standard_head_html_generation::class,
        'callback' => [\local_pdfquiz\local\lecture_cards::class, 'native_page'],
    ],
];

