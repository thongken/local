import { el, mount } from './dom.js';
import { renderQuestionBadgesNode } from './assessment_ui.js';
import { fmtTime } from './segmenter.js';
import { S } from './strings.js';

const suggestions = [
  'Viết toàn bộ tóm tắt và câu hỏi bằng tiếng Việt',
  'Làm câu hỏi chi tiết và khó hơn',
  'Viết tóm tắt dài và đầy đủ ý hơn',
  'Giải thích đáp án kỹ hơn',
  'Rewrite everything in English',
];

export function previewCard(title, children) {
  return el('section', {class: 'card mb-3'}, el('div', {class: 'card-body'}, [
    el('h3', {class: 'h5 card-title'}, title), ...children,
  ]));
}

export function previewSummary({short_summary, main_points}) {
  return previewCard('Tóm tắt', [
    el('p', {class: 'ml-lecture-text'}, short_summary),
    main_points?.length ? el('h4', {class: 'h6'}, 'Ý chính') : null,
    main_points?.length ? el('ul', {}, main_points.map(point => el('li', {}, point))) : null,
  ]);
}

export function previewQuestion(q, index, {personal = false, verification = null} = {}) {
  const failed = q.verification?.verdict === 'fail';
  const options = q.options.map(option => {
    const correct = !personal && String(option).trim() === String(q.correct_answer || '').trim();
    return el('li', {class: correct ? 'ml-option-correct' : ''}, option + (correct ? ' ✓' : ''));
  });
  const explanation = el('p', {class: 'text-muted small mb-0 ml-lecture-text'}, [
    el('strong', {}, 'Giải thích: '), q.explanation || '',
  ]);
  return el('div', {class: 'border rounded p-3 mb-2' + (failed ? ' border-danger' : '')}, [
    renderQuestionBadgesNode(q),
    el('h4', {class: 'h6'}, (index + 1) + '. ' + q.question),
    verification,
    el('ol', {type: 'A'}, options),
    personal ? el('details', {}, [
      el('summary', {}, 'Xem đáp án'),
      el('p', {class: 'mt-2 mb-1'}, [
        el('strong', {}, 'Đáp án: '), el('span', {class: 'ml-option-correct'}, q.correct_answer),
      ]),
      explanation,
    ]) : explanation,
  ]);
}

/** A teacher can inspect the full lesson, exercises and review questions before publishing. */
export function previewLesson(segment, strings) {
  const lesson = segment.lesson || {};
  const examples = Array.isArray(lesson.examples) ? lesson.examples : [];
  const exercises = segment.exercises || [];
  return [
    el('div', {class: 'alert alert-light border mb-3'}, [
      el('h4', {class: 'h6'}, lesson.title || segment.segment_summary),
      el('div', {class: 'mb-2 ml-lecture-text'}, lesson.teaching_text || segment.segment_summary),
      examples.length ? el('h4', {class: 'h6 mt-3'}, 'Ví dụ') : null,
      ...examples.map(example => el('div', {class: 'mb-2'}, [
        el('strong', {}, example.title || ''),
        el('div', {class: 'ml-lecture-text'}, example.explanation || ''),
      ])),
      lesson.key_takeaways?.length ? el('h4', {class: 'h6 mt-3'}, 'Điểm cần nhớ') : null,
      lesson.key_takeaways?.length ? el('ul', {}, lesson.key_takeaways.map(point => el('li', {}, point))) : null,
    ]),
    el('h4', {class: 'h6 mt-3'}, strings.lectureexercises),
    ...exercises.map((exercise, index) => el('div', {class: 'border rounded p-3 mb-2'}, [
      el('h5', {class: 'h6 ml-lecture-text'}, (index + 1) + '. ' + exercise.instruction),
      exercise.expected_answer ? el('p', {class: 'small mb-1 ml-lecture-text'}, [
        el('strong', {}, strings.lectureexerciseexpected + ': '), exercise.expected_answer,
      ]) : null,
      exercise.solution ? el('details', {}, [
        el('summary', {}, strings.lectureexercisesolution),
        el('p', {class: 'mt-2 mb-0 ml-lecture-text'}, exercise.solution),
      ]) : null,
    ])),
    segment.quiz?.length ? el('h4', {class: 'h6 mt-3'}, strings.lecturequiz) : null,
  ];
}

export function segmentHeading(segment, index) {
  const times = segment.start_time && segment.end_time ? ' (' + segment.start_time + '–' + segment.end_time + ')' : '';
  return 'Phần ' + (index + 1) + times;
}

export function audioInfo(kind, seconds, parts, elapsed) {
  return [
    kind === 'record' ? 'Ghi âm trực tiếp' : 'Audio',
    seconds ? fmtTime(seconds) : '',
    parts + ' phần',
    elapsed ? 'Thời gian xử lý: ' + elapsed.toFixed(2) + 's' : '',
  ].filter(Boolean).join(' · ');
}

/** Build the same preview/feedback layout as PDF. Suggestions never send a request on their own. */
export function previewBar({heading, actions, metadata, refine, notice, extras = []}) {
  const input = el('input', {type: 'text', id: 'ml-refine-input', class: 'form-control', maxlength: 1000,
    placeholder: S.feedbackPlaceholder});
  const submit = el('button', {type: 'submit', class: 'btn btn-primary'}, 'Chỉnh sửa bằng AI');
  const status = el('div', {role: 'status', 'aria-live': 'polite'});
  const message = (text, tone) => mount(status, text
    ? el('div', {class: 'alert alert-' + tone + ' py-2 mb-0 mt-2'}, text) : []);
  message(notice, 'success');
  const chips = suggestions.map(text => el('button', {
    class: 'btn btn-outline-secondary btn-sm ml-chip', type: 'button',
    onclick: () => {
      input.value = [input.value.trim(), text].filter(Boolean).join('; ').slice(0, input.maxLength);
      input.focus();
    },
  }, text));
  const form = el('form', {}, [
    el('label', {class: 'form-label fw-bold mb-2', for: input.id}, 'Yêu cầu AI chỉnh sửa lại tóm tắt & quiz'),
    el('div', {class: 'd-flex flex-wrap gap-1 mb-2'}, chips),
    el('div', {class: 'input-group'}, [input, submit]),
  ]);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (submit.disabled) return;
    if (!input.value.trim()) {
      message('Nhập yêu cầu chỉnh sửa hoặc chọn một gợi ý ở trên.', 'warning');
      input.focus();
      return;
    }
    message('');
    refine(input.value.trim());
  });
  const panel = el('section', {class: 'card mb-3 border-primary ml-refine-bar'}, el('div', {class: 'card-body'}, [
    el('div', {class: 'd-flex justify-content-between align-items-center flex-wrap gap-2 mb-2'}, [
      el('h3', {class: 'h5 mb-0'}, heading),
      el('div', {class: 'd-flex flex-wrap gap-2'}, actions),
    ]),
    el('p', {class: 'text-muted small mb-3'}, metadata),
    form, status,
    extras.length ? el('div', {class: 'd-flex flex-wrap gap-2 mt-2'}, extras) : null,
  ]));
  return {panel, input, submit, message};
}
