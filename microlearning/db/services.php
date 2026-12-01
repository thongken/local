<?php
defined('MOODLE_INTERNAL') || die();

$functions = [
    'local_microlearning_create_lecture' => [
        'classname' => 'local_microlearning\\external\\create_lecture',
        'description' => 'Create a Moodle Page from browser-generated lecture content.',
        'type' => 'write',
        'ajax' => true,
        'capabilities' => 'moodle/course:manageactivities,mod/quiz:addinstance,moodle/question:add',
    ],
    'local_microlearning_create_quiz' => [
        'classname' => 'local_microlearning\\external\\create_quiz',
        'description' => 'Create a hidden native Moodle Quiz from browser-generated questions.',
        'type' => 'write',
        'ajax' => true,
        'capabilities' => 'moodle/course:manageactivities,mod/quiz:addinstance,moodle/question:add',
    ],
    'local_microlearning_save_item' => [
        'classname'   => 'local_microlearning\external\save_item',
        'description' => 'Save a personal quiz or lecture from audio or a recording.',
        'type'        => 'write',
        'ajax'        => true,
        'capabilities' => 'local/microlearning:use',
    ],
    'local_microlearning_update_content' => [
        'classname'   => 'local_microlearning\external\update_content',
        'description' => 'Cap nhat tieu de/summary/quiz (chi chu so huu).',
        'type'        => 'write',
        'ajax'        => true,
        'capabilities' => 'local/microlearning:use',
    ],
];
