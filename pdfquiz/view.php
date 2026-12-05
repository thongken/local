<?php
require_once(__DIR__ . '/../../config.php');

use local_pdfquiz\local\assessment_framework;
use local_pdfquiz\local\lecture_cards;
use local_pdfquiz\local\practice_progress;
use local_pdfquiz\local\practice_questions;
use local_pdfquiz\local\visibility;

require_login();
$context = context_system::instance();
require_capability('local/pdfquiz:use', $context);

$id = required_param('id', PARAM_INT);
$item = $DB->get_record('local_pdfquiz_items', ['id' => $id], '*', MUST_EXIST);
$isowner = (int)$item->userid === (int)$USER->id;
$islecture = $item->outputtype === 'lecture';
if ($islecture ? !$isowner : !visibility::can_view($item, (int)$USER->id)) {
    throw new moodle_exception('noaccess', 'local_pdfquiz');
}
$content = json_decode($item->content, true);
if (!is_array($content)) {
    $content = [];
}

$params = $islecture ? ['output' => 'lecture'] : [];
$PAGE->set_context($context);
$PAGE->set_url('/local/pdfquiz/view.php', ['id' => $id] + $params);
$PAGE->set_title(s($item->title));
$PAGE->set_heading(s($item->title));
$historyurl = new moodle_url('/local/pdfquiz/history.php', $params);
$cards = $islecture ? lecture_cards::render($content) : '';
if ($cards !== '') {
    $questions = practice_questions::from_content($content);
    lecture_cards::require_assets($cards, [
        'selector' => '#pdfquiz-personal-lecture',
        'progress' => practice_progress::configuration('pdf', $id, $questions),
        'adaptive' => [
            'url' => (new moodle_url('/local/pdfquiz/adaptive_quiz.php'))->out(false),
            'sesskey' => sesskey(),
            'source' => 'pdf',
            'itemid' => $id,
        ],
    ]);
} else if (!$islecture) {
    $quizquestions = practice_questions::from_content($content);
    if ($quizquestions) {
        $practiceopts = [
            'selector' => '#pdfquiz-personal-quiz',
            'readmore' => get_string('lecturelegacyreadmore', 'local_pdfquiz'),
        ];
        if ($isowner) {
            $practiceopts['progress'] = practice_progress::configuration('pdfquiz', $id, $quizquestions);
            $practiceopts['adaptive'] = [
                'url' => (new moodle_url('/local/pdfquiz/adaptive_quiz.php'))->out(false),
                'sesskey' => sesskey(),
                'source' => 'pdfquiz',
                'itemid' => $id,
            ];
        }
        $PAGE->requires->js_call_amd('local_pdfquiz/lecture_legacy', 'init', [$practiceopts]);
    }
}
echo $OUTPUT->header();

$meta = get_string('vis_' . $item->visibility, 'local_pdfquiz') . ' · '
    . get_string('pagescount', 'local_pdfquiz', (int)$item->pagecount);
$owner = core_user::get_user((int)$item->userid, '*', IGNORE_MISSING);
if ($owner && !$isowner) {
    $meta = fullname($owner) . ' · ' . $meta;
}
echo html_writer::tag('p', s($meta), ['class' => 'text-muted']);
if ($islecture) {
    echo html_writer::link($historyurl, get_string('lecturehistory', 'local_pdfquiz'), ['class' => 'btn btn-secondary mb-3']);
    echo $cards !== '' ? html_writer::div($cards, '', ['id' => 'pdfquiz-personal-lecture'])
        : $OUTPUT->notification(get_string('lecturecardsunavailable', 'local_pdfquiz'), 'info');
    echo $OUTPUT->footer();
    return;
}
if ($isowner) {
    echo html_writer::link(new moodle_url('/local/pdfquiz/edit.php', ['id' => $id]),
        get_string('edit', 'local_pdfquiz'), ['class' => 'btn btn-primary mb-3 me-2']);
}
echo html_writer::link($historyurl,
    get_string('history', 'local_pdfquiz'), ['class' => 'btn btn-secondary mb-3']);

$sum = $content['summary'] ?? [];
echo assessment_framework::render_assessment_summary($content);
echo html_writer::tag('h3', get_string('summary', 'local_pdfquiz'));
echo html_writer::tag('p', s($sum['short_summary'] ?? ''));
if (!empty($sum['main_points']) && is_array($sum['main_points'])) {
    echo html_writer::tag('h5', get_string('mainpoints', 'local_pdfquiz'));
    echo html_writer::start_tag('ul');
    foreach ($sum['main_points'] as $p) {
        echo html_writer::tag('li', s((string)$p));
    }
    echo html_writer::end_tag('ul');
}

echo html_writer::start_div('', ['id' => 'pdfquiz-personal-quiz']);
foreach (($content['segments'] ?? []) as $i => $seg) {
    echo html_writer::start_div('card mb-3');
    echo html_writer::start_div('card-body');
    $segtitle = get_string('segment', 'local_pdfquiz') . ' ' . ($i + 1);
    if (!empty($seg['page_start']) || !empty($seg['page_end'])) {
        $segtitle .= ' (' . get_string('pagerange', 'local_pdfquiz', (object)[
            'start' => (int)($seg['page_start'] ?? 1),
            'end' => (int)($seg['page_end'] ?? ($seg['page_start'] ?? 1)),
        ]) . ')';
    }
    echo html_writer::tag('h4', s($segtitle));
    echo html_writer::tag('p', s($seg['segment_summary'] ?? ''));
    echo html_writer::start_div('pq-practice-quiz-list');
    foreach (($seg['quiz'] ?? []) as $j => $q) {
        $bloom = assessment_framework::normalize_bloom($q['bloom_level'] ?? '');
        $skill = assessment_framework::normalize_skill($q['skill_id'] ?? '');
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
        echo assessment_framework::render_question_badges($q);
        echo html_writer::tag('p', s(($j + 1) . '. ' . ($q['question'] ?? '')), ['class' => 'fw-semibold mb-1']);
        $reasons = is_array($q['option_explanations'] ?? null) ? array_values($q['option_explanations']) : [];
        echo html_writer::start_tag('ul', ['class' => 'mb-1']);
        foreach (($q['options'] ?? []) as $k => $o) {
            echo html_writer::tag('li', s((string)$o), ['data-practice-feedback' => (string)($reasons[$k] ?? '')]);
        }
        echo html_writer::end_tag('ul');
        echo html_writer::tag('details',
            html_writer::tag('summary', get_string('showanswer', 'local_pdfquiz'))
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
        html_writer::tag('summary', get_string('extractedtext', 'local_pdfquiz'))
        . html_writer::tag('pre', s($item->extractedtext), ['style' => 'white-space:pre-wrap']));
}
echo $OUTPUT->footer();

