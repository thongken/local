<?php
require_once(__DIR__ . '/../../config.php');

use local_microlearning\local\visibility;

require_login();
$context = context_system::instance();
require_capability('local/microlearning:use', $context);

$id = required_param('id', PARAM_INT);
$item = $DB->get_record('local_microlearning_items', ['id' => $id], '*', MUST_EXIST);
$isowner = (int)$item->userid === (int)$USER->id;
$islecture = $item->outputtype === 'lecture';
if ($islecture ? !$isowner : !visibility::can_view($item, (int)$USER->id)) {
    throw new moodle_exception('noaccess', 'local_microlearning');
}

$params = $islecture ? ['output' => 'lecture'] : [];
$PAGE->set_context($context);
$PAGE->set_url('/local/microlearning/view.php', ['id' => $id] + $params);
$PAGE->set_title(s($item->title));
$PAGE->set_heading(s($item->title));
$historyurl = new moodle_url('/local/microlearning/history.php', $params);

if ($islecture) {
    $haspractice = class_exists(\local_pdfquiz\local\practice_progress::class);
    $progress = null;
    if ($haspractice) {
        $decoded = json_decode($item->content, true);
        $questions = \local_pdfquiz\local\practice_questions::from_content(is_array($decoded) ? $decoded : null);
        $progress = \local_pdfquiz\local\practice_progress::configuration('audio', $id, $questions);
    }
    $adaptive = $haspractice ? [
        'url' => (new moodle_url('/local/pdfquiz/adaptive_quiz.php'))->out(false),
        'sesskey' => sesskey(),
        'source' => 'audio',
        'itemid' => $id,
    ] : null;
    $PAGE->requires->css('/local/microlearning/dist/style.css');
    $PAGE->requires->js_call_amd('local_microlearning/loader', 'init', [[
        'kind' => 'savedlecture',
        'practiceEnabled' => $haspractice,
        'practiceProgress' => $progress,
        'adaptiveConfig' => $adaptive,
        'distUrl' => (new moodle_url('/local/microlearning/dist/'))->out(false),
        'rev' => filemtime(__DIR__ . '/dist/app.js'),
    ]]);
    echo $OUTPUT->header();
    $meta = get_string('kind_' . $item->kind, 'local_microlearning') . ' · ' . format_time($item->durationsec);
    echo html_writer::tag('p', s($meta), ['class' => 'text-muted']);
    echo html_writer::link($historyurl, get_string('lecturehistory', 'local_microlearning'), ['class' => 'btn btn-secondary mb-3']);
    echo html_writer::div('', '', ['data-kind' => 'savedlecture', 'data-lecture' => $item->content]);
    echo html_writer::tag('noscript', get_string('nojs', 'local_microlearning'));
    echo $OUTPUT->footer();
    return;
}

$content = json_decode($item->content, true);
if (!is_array($content)) {
    $content = [];
}

$hasframework = class_exists(\local_pdfquiz\local\assessment_framework::class)
    && class_exists(\local_pdfquiz\local\practice_progress::class);
if ($hasframework) {
    $quizquestions = \local_pdfquiz\local\practice_questions::from_content($content);
    if ($quizquestions) {
        $practiceopts = [
            'selector' => '#ml-personal-quiz',
            'readmore' => get_string('lecturelegacyreadmore', 'local_pdfquiz'),
        ];
        if ($isowner) {
            $practiceopts['progress'] = \local_pdfquiz\local\practice_progress::configuration('audioquiz', $id, $quizquestions);
            $practiceopts['adaptive'] = [
                'url' => (new moodle_url('/local/pdfquiz/adaptive_quiz.php'))->out(false),
                'sesskey' => sesskey(),
                'source' => 'audioquiz',
                'itemid' => $id,
            ];
        }
        $PAGE->requires->js_call_amd('local_pdfquiz/lecture_legacy', 'init', [$practiceopts]);
    }
}
$PAGE->requires->css('/local/microlearning/dist/style.css');

echo $OUTPUT->header();

$meta = get_string('vis_' . $item->visibility, 'local_microlearning') . ' · ' . format_time($item->durationsec);
$owner = core_user::get_user((int)$item->userid, '*', IGNORE_MISSING);
if ($owner && !$isowner) {
    $meta = fullname($owner) . ' · ' . $meta;
}
echo html_writer::tag('p', s($meta), ['class' => 'text-muted']);
if ($isowner) {
    echo html_writer::link(new moodle_url('/local/microlearning/edit.php', ['id' => $id]),
        get_string('edit', 'local_microlearning'), ['class' => 'btn btn-primary mb-3 me-2']);
}
echo html_writer::link($historyurl,
    get_string('history', 'local_microlearning'), ['class' => 'btn btn-secondary mb-3']);

if ($hasframework) {
    echo \local_pdfquiz\local\assessment_framework::render_assessment_summary($content);
}
$sum = $content['summary'] ?? [];
echo html_writer::tag('h3', get_string('summary', 'local_microlearning'));
echo html_writer::tag('p', s($sum['short_summary'] ?? ''));
if (!empty($sum['main_points']) && is_array($sum['main_points'])) {
    echo html_writer::tag('h5', get_string('mainpoints', 'local_microlearning'));
    echo html_writer::start_tag('ul');
    foreach ($sum['main_points'] as $p) {
        echo html_writer::tag('li', s((string)$p));
    }
    echo html_writer::end_tag('ul');
}

echo html_writer::start_div('', ['id' => 'ml-personal-quiz']);
foreach (($content['segments'] ?? []) as $i => $seg) {
    echo html_writer::start_div('card mb-3');
    echo html_writer::start_div('card-body');
    echo html_writer::tag('h4', s(get_string('segment', 'local_microlearning') . ' ' . ($i + 1)
        . ' (' . ($seg['start_time'] ?? '') . ' - ' . ($seg['end_time'] ?? '') . ')'));
    echo html_writer::tag('p', s($seg['segment_summary'] ?? ''));
    echo html_writer::start_div('pq-practice-quiz-list');
    foreach (($seg['quiz'] ?? []) as $j => $q) {
        $bloom = $hasframework ? \local_pdfquiz\local\assessment_framework::normalize_bloom($q['bloom_level'] ?? '') : '';
        $skill = $hasframework ? \local_pdfquiz\local\assessment_framework::normalize_skill($q['skill_id'] ?? '') : '';
        $qual = is_array($q['quality'] ?? null) ? $q['quality'] : null;
        $attrs = [
            'class' => 'pq-quiz-item border rounded p-3 mb-3',
            'data-practice-slot' => "$i-$j",
            'data-bloom' => $bloom,
            'data-skill' => $skill,
        ];
        if ($qual !== null) {
            $attrs['data-quality-score'] = (string)(int)($qual['score'] ?? 0);
            $attrs['data-quality-passed'] = !empty($qual['passed']) ? '1' : '0';
            $attrs['data-quality-tier'] = (string)($qual['tier'] ?? 'rule_checked');
        }
        echo html_writer::start_div($attrs['class'], $attrs);
        if ($hasframework) {
            echo \local_pdfquiz\local\assessment_framework::render_question_badges($q);
        }
        echo html_writer::tag('p', s(($j + 1) . '. ' . ($q['question'] ?? '')), ['class' => 'fw-semibold mb-1']);
        $reasons = is_array($q['option_explanations'] ?? null) ? array_values($q['option_explanations']) : [];
        echo html_writer::start_tag('ul', ['class' => 'mb-1']);
        foreach (($q['options'] ?? []) as $k => $o) {
            echo html_writer::tag('li', s((string)$o), ['data-practice-feedback' => (string)($reasons[$k] ?? '')]);
        }
        echo html_writer::end_tag('ul');
        echo html_writer::tag('details',
            html_writer::tag('summary', get_string('showanswer', 'local_microlearning'))
            . html_writer::tag('p', s($q['correct_answer'] ?? ''), ['class' => 'mb-1'])
            . html_writer::tag('p', s($q['explanation'] ?? '')));
        echo html_writer::end_div();
    }
    echo html_writer::end_div();
    echo html_writer::end_div() . html_writer::end_div();
}
echo html_writer::end_div();

if ($isowner) {
    echo html_writer::tag('details',
        html_writer::tag('summary', get_string('transcript', 'local_microlearning'))
        . html_writer::tag('pre', s($item->transcript), ['style' => 'white-space:pre-wrap']));
}
echo $OUTPUT->footer();
