import {el} from './dom.js';
import {renderQuestionBadgesNode} from './assessment_ui.js';

const text = value => typeof value === 'string' ? value : '';
const paragraph = value => el('p', {class: 'ml-lecture-text'}, text(value));
const bulletList = lines => el('ul', {}, lines.map(text).filter(Boolean).map(line => el('li', {}, line)));
const details = (label, content) => el('details', {class: 'mb-2'}, [
  el('summary', {}, label),
  el('div', {class: 'mt-2'}, content),
]);
const card = (title, content) => el('article', {class: 'card mb-3'}, el('div', {class: 'card-body'}, [
  el('h3', {class: 'h5 card-title'}, title), ...content,
]));

export function lectureCards(lecture, renderPractice) {
  const summary = card('Tóm tắt', [paragraph(lecture.summary.short_summary), bulletList(lecture.summary.main_points)]);

  const sections = lecture.segments.map((segment, segmentIndex) => {
    const lesson = segment.lesson;
    const takeaways = lesson.key_takeaways;
    const examples = Array.isArray(lesson.examples)
      ? lesson.examples.filter(example => text(example?.title) || text(example?.explanation)) : [];
    const questions = Array.isArray(segment.quiz) ? segment.quiz : [];
    const start = text(segment.start_time);
    const end = text(segment.end_time);
    const sectionContent = [
      start && end ? el('p', {class: 'small text-muted mb-3'}, `${start} – ${end}`) : null,
      segment.segment_summary !== lesson.teaching_text ? paragraph(segment.segment_summary) : null,
      bulletList(takeaways.slice(0, 3)),
      details('Đọc lời giảng và ví dụ', [
        paragraph(lesson.teaching_text),
        takeaways.length > 3 ? bulletList(takeaways.slice(3)) : null,
        ...examples.map(example => el('div', {}, [
          text(example.title) ? el('h4', {class: 'h6'}, example.title) : null, paragraph(example.explanation),
        ])),
      ]),
      details('Bài tập', el('ol', {}, segment.exercises.map(exercise => el('li', {class: 'mb-2'}, [
        paragraph(exercise.instruction),
        details('Xem lời giải', [paragraph(exercise.expected_answer), paragraph(exercise.solution)]),
      ])))),
    ];
    if (questions.length) {
      const items = questions.map((question, questionIndex) => {
        if (!text(question?.question)) return null;
        const control = renderPractice?.(question, `${segmentIndex}-${questionIndex}`);
        if (control) {
          return el('li', {class: 'mb-3'}, control);
        }
        return el('li', {class: 'mb-2'}, [
          renderQuestionBadgesNode(question),
          paragraph(question.question),
          Array.isArray(question.options) ? bulletList(question.options) : null,
          details('Xem đáp án', [paragraph(question.correct_answer), paragraph(question.explanation)]),
        ]);
      }).filter(Boolean);
      if (items.length) sectionContent.push(details('Câu hỏi ôn tập', el('ol', {}, items)));
    }
    return card(lesson.title, sectionContent);
  });

  return [summary, ...sections];
}
