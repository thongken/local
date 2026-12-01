<?php
use local_microlearning\local\narration_workspace;

require_once(__DIR__ . '/../../config.php');

$courseid = required_param('courseid', PARAM_INT);
narration_workspace::authorise($courseid);

// AI providers are managed centrally in Moodle Site administration -> General -> AI.
if (has_capability('moodle/site:config', context_system::instance())) {
    redirect(new moodle_url('/ai/configure.php'));
}
redirect(
    narration_workspace::url('quick_lecture', $courseid),
    get_string('narrationcoreaimanagedbysite', 'local_microlearning')
);
