<?php
use local_microlearning\local\narration_workspace;

require_once(__DIR__ . '/../../config.php');

$courseid = required_param('courseid', PARAM_INT);
narration_workspace::authorise($courseid);
redirect(narration_workspace::url('quick_lecture', $courseid));
