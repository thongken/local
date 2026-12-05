<?php
require_once(__DIR__ . '/../../config.php');

use local_pdfquiz\local\assessment_framework;
use local_pdfquiz\local\practice_progress;
use local_pdfquiz\local\practice_questions;

$id = required_param('id', PARAM_INT);
$page = max(0, optional_param('page', 0, PARAM_INT));
$perpage = 50;
$cm = get_coursemodule_from_id('page', $id, 0, false, MUST_EXIST);
$course = get_course($cm->course);
require_login($course, false, $cm);
$context = context_module::instance($id);
require_capability('mod/page:view', $context);
require_capability(practice_progress::REPORT_CAPABILITY, $context);

$lecture = $DB->get_record('page', ['id' => $cm->instance], 'id, name, content', MUST_EXIST);
if (!practice_questions::is_lecture($lecture->content)) {
    throw new moodle_exception('lectureunavailable', 'local_pdfquiz');
}
$questions = practice_questions::from_html($lecture->content);
$questioncount = count($questions);
$lectureurl = new moodle_url('/mod/page/view.php', ['id' => $id]);
$title = get_string('practiceprogress', 'local_pdfquiz');
$PAGE->set_url('/local/pdfquiz/lecture_progress.php', ['id' => $id]);
$PAGE->set_context($context);
$PAGE->set_pagelayout('incourse');
$PAGE->set_title($title);
$PAGE->set_heading(format_string($course->fullname));
$PAGE->navbar->add(format_string($lecture->name), $lectureurl);
$PAGE->navbar->add($title);

$report = practice_progress::report($course, $context, $questions, $page, $perpage);
$analytics = $report['analytics'];
$hascognitive = false;
foreach ($analytics['blooms'] as $b) {
    if ($b['question_count'] > 0) {
        $hascognitive = true;
        break;
    }
}

echo $OUTPUT->header();
echo $OUTPUT->heading($title);
echo html_writer::tag('p', html_writer::link($lectureurl, format_string($lecture->name)));
if (!$questioncount) {
    echo $OUTPUT->notification(get_string('practicenoquestions', 'local_pdfquiz'), 'info', false);
} else if (!$report['students']) {
    echo $OUTPUT->notification(get_string('practicenostudents', 'local_pdfquiz'), 'info', false);
} else {
    if ($hascognitive) {
        // Class-level 06 Bloom x 09 Skills Competency Analytics (Step 7 Dashboard).
        echo html_writer::start_div('card mb-4 border-info');
        echo html_writer::start_div('card-body');
        echo html_writer::tag('h3', 'Thống kê kết quả lớp học theo 09 nhóm kỹ năng & 06 bậc Bloom', ['class' => 'h5 mb-2']);
        echo html_writer::tag('p', 'Các thanh Bloom tổng hợp phân cấp từ nhóm kỹ năng tương ứng; tỷ lệ đúng dựa trên đáp án đã lưu hiện tại của từng sinh viên (chỉ mang tính tham khảo khi số lượt làm ít).', ['class' => 'small text-muted mb-3']);
        echo html_writer::start_div('row g-3');

        // Left column: 06 Bloom cognitive levels.
        echo html_writer::start_div('col-md-6');
        echo html_writer::tag('h4', 'Theo 06 bậc nhận thức Bloom', ['class' => 'h6 mb-2']);
        foreach ($analytics['blooms'] as $b) {
            if ($b['question_count'] === 0) {
                continue;
            }
            $acc = $b['accuracy'];
            $pct = $acc !== null ? (int)round($acc) : 0;
            $barcls = $acc === null ? 'bg-secondary' : ($acc >= 75 ? 'bg-success' : ($acc >= 50 ? 'bg-warning' : 'bg-danger'));
            $stat = $acc !== null
                ? "{$b['correct']}/{$b['attempts']} lượt đúng ({$acc}%)"
                : "{$b['question_count']} câu · Chưa có lượt làm";
            echo html_writer::start_div('mb-2');
            echo '<div class="d-flex justify-content-between small mb-1">'
                . '<span class="badge pq-badge-bloom pq-bloom-' . s($b['id']) . '">' . s($b['code'] . ' · ' . $b['label_vi']) . '</span>'
                . '<span class="text-muted">' . s($stat) . '</span></div>';
            echo '<div class="progress" style="height:8px"><div class="progress-bar ' . $barcls . '" style="width:' . $pct . '%"></div></div>';
            echo html_writer::end_div();
        }
        echo html_writer::end_div();

        // Right column: 09 Comprehension Skills (S1..S9).
        echo html_writer::start_div('col-md-6');
        echo html_writer::tag('h4', 'Theo 09 kỹ năng đọc/nghe hiểu (S1–S9)', ['class' => 'h6 mb-2']);
        foreach ($analytics['skills'] as $sk) {
            if ($sk['question_count'] === 0) {
                continue;
            }
            $acc = $sk['accuracy'];
            $pct = $acc !== null ? (int)round($acc) : 0;
            $barcls = $acc === null ? 'bg-secondary' : ($acc >= 75 ? 'bg-success' : ($acc >= 50 ? 'bg-warning' : 'bg-danger'));
            $stat = $acc !== null
                ? "{$sk['correct']}/{$sk['attempts']} lượt đúng ({$acc}%)"
                : "{$sk['question_count']} câu · Chưa có lượt làm";
            echo html_writer::start_div('mb-2');
            echo '<div class="d-flex justify-content-between small mb-1">'
                . '<span class="badge pq-badge-skill">' . s($sk['id'] . ' · ' . $sk['label_vi']) . '</span>'
                . '<span class="text-muted">' . s($stat) . '</span></div>';
            echo '<div class="progress" style="height:8px"><div class="progress-bar ' . $barcls . '" style="width:' . $pct . '%"></div></div>';
            echo html_writer::end_div();
        }
        echo html_writer::end_div();
        echo html_writer::end_div(); // row
        echo html_writer::end_div(); // card-body
        echo html_writer::end_div(); // card
    }

    // Student progress table with per-student Bloom/Skill weak areas.
    $table = new html_table();
    $table->head = [
        get_string('practicestudent', 'local_pdfquiz'),
        get_string('practiceanswered', 'local_pdfquiz'),
        get_string('practicecorrectcount', 'local_pdfquiz'),
        'Kỹ năng cần củng cố (Bloom / S1–S9)',
        get_string('practicestatus', 'local_pdfquiz'),
        get_string('practicelastchange', 'local_pdfquiz'),
    ];
    foreach ($report['students'] as $student) {
        $answered = $student->answered;
        $status = match (true) {
            $answered === 0 => 'practicenotstarted',
            $answered === $questioncount => 'practicecomplete',
            default => 'practiceinprogress',
        };
        $weakbadges = [];
        foreach ((array)($student->weak_skills ?? []) as $sid) {
            $label = $sid . (isset(assessment_framework::SKILLS[$sid]) ? ' · ' . assessment_framework::SKILLS[$sid]['label_vi'] : '');
            $weakbadges[] = '<span class="badge bg-danger-subtle text-danger border border-danger-subtle me-1 mb-1">' . s($label) . '</span>';
        }
        $weakcell = $student->eligible_answered === 0
            ? '—'
            : ($weakbadges ? implode('', $weakbadges) : '<span class="badge bg-success-subtle text-success">Đạt tốt các kỹ năng đã làm</span>');
        $profile = new moodle_url('/user/view.php', ['id' => $student->id, 'course' => $course->id]);
        $table->data[] = [
            html_writer::link($profile, s(fullname($student))),
            get_string('practicefraction', 'local_pdfquiz', (object)['done' => $answered, 'total' => $questioncount]),
            (string)$student->correct . ($student->accuracy !== null ? ' (' . $student->accuracy . '%)' : ''),
            $weakcell,
            get_string($status, 'local_pdfquiz'),
            $answered ? userdate($student->timemodified) : '—',
        ];
    }
    echo html_writer::div(html_writer::table($table), 'table-responsive');
    echo $OUTPUT->paging_bar($report['total'], $report['page'], $perpage, $PAGE->url);

    // Per-question current correct rate table (based on latest saved student answers; NOT first-attempt difficulty).
    if ($analytics['items']) {
        echo html_writer::start_tag('details', ['class' => 'mt-4']);
        echo html_writer::tag('summary', 'Thống kê tỷ lệ trả lời đúng hiện tại từng câu hỏi chung (theo đáp án mới nhất · B/N)', ['class' => 'fw-bold mb-2']);
        echo html_writer::tag('p', 'Ghi chú: Tỷ lệ B/N phản ánh trạng thái đáp án mới nhất đã lưu của N sinh viên (có thể bao gồm lần chọn lại sau khi xem giải thích), dùng để theo dõi luyện tập — chưa phải chỉ số độ khó lượt làm đầu. Khi N < 3 hiển thị chú thích "ít dữ liệu".', ['class' => 'small text-muted mb-2']);
        $qtable = new html_table();
        $qtable->head = ['#', 'Câu hỏi', 'Bloom / Kỹ năng', 'Số SV đã làm (N)', 'Đang trả lời đúng (B)', 'Tỷ lệ đúng hiện tại (B/N)'];
        foreach ($analytics['items'] as $idx => $item) {
            $btext = $item['bloom_level'] ? assessment_framework::bloom_badge_text($item['bloom_level']) : '';
            $stext = $item['skill_id'] ? assessment_framework::skill_badge_text($item['skill_id']) : '';
            $badgehtml = ($btext ? '<span class="badge pq-badge-bloom pq-bloom-' . s($item['bloom_level']) . ' me-1">' . s($btext) . '</span>' : '')
                . ($stext ? '<span class="badge pq-badge-skill">' . s($stext) . '</span>' : '');
            $pcell = $item['difficulty_p'] !== null
                ? s($item['difficulty_label'])
                : '—';
            $qtable->data[] = [
                (string)($idx + 1),
                s(\core_text::substr($item['prompt'], 0, 120)),
                $badgehtml ?: '—',
                (string)$item['attempts'],
                (string)$item['correct'],
                $pcell,
            ];
        }
        echo html_writer::div(html_writer::table($qtable), 'table-responsive mt-2');
        echo html_writer::end_tag('details');
    }
}
echo $OUTPUT->footer();
