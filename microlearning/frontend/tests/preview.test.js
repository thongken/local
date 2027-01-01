import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {init as course} from '../src/coursequiz.js';
import {init as personal} from '../src/app.js';
import {audioInfo, previewBar} from '../src/preview.js';

function page(t) {
  const dom = new JSDOM('<main></main>', {url: 'https://moodle.test'});
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  window.HTMLElement.prototype.scrollIntoView = () => {};
  t.after(() => {
    dom.window.close();
    delete globalThis.document;
    delete globalThis.window;
  });
  return document.querySelector('main');
}

function quiz() {
  const q = {question: 'What is <b>HTML</b>?', options: ['a', 'b', 'c', 'd'],
    correct_answer: 'b', explanation: 'Explanation', bloom_level: 'understand', skill_id: 'S3'};
  return {summary: {short_summary: 'Short', main_points: ['<img src=x>']},
    segments: [{segment_summary: 'Part', start_time: '00:00:01', end_time: '00:00:09',
      quiz: [q, {...q, verification: {verdict: 'fail', issues: ['Check source']}}]}]};
}

test('feedback chips fill the text field, only explicit non-empty submission runs AI', t => {
  const root = page(t);
  const calls = [];
  const {panel, input, submit} = previewBar({heading: 'Preview', actions: [],
    metadata: audioInfo('record', 70, 2), refine: text => calls.push(text)});
  root.append(panel);
  assert.match(root.textContent, /Ghi âm trực tiếp · 00:01:10 · 2 phần/);
  assert.equal(root.querySelectorAll('.ml-chip').length, 5);
  submit.click();
  assert.ok(root.querySelector('.alert-warning'));
  input.value = 'Custom';
  root.querySelector('.ml-chip').click();
  assert.equal(document.activeElement, input);
  assert.deepEqual(calls, []);
  submit.click();
  assert.deepEqual(calls, ['Custom; Viết toàn bộ tóm tắt và câu hỏi bằng tiếng Việt']);
  submit.disabled = true;
  input.form.requestSubmit();
  assert.equal(calls.length, 1);
});

test('teacher preview shows real counts, time, ABCD, verification, and protects busy actions', t => {
  const root = page(t);
  const app = course(root, {kind: 'audio', maxSeconds: 600, maxFileBytes: 1000000, maxFiles: 20});
  app.pendingQuiz = {duration: 9};
  app.quizDraft = quiz();
  app.renderDraft();
  app.lock(false);
  assert.equal(app.result.firstChild, app.preview.panel);
  assert.match(app.saveBtn2.textContent, /Moodle \(2\)/);
  assert.equal(app.result.querySelectorAll('ol[type=A]').length, 2);
  assert.equal(app.result.querySelectorAll('.ml-option-correct')[0].textContent, 'b ✓');
  assert.equal(app.result.querySelectorAll('.border-danger').length, 1);
  assert.match(app.result.textContent, /Check source/);
  assert.match(app.result.textContent, /Phần 1 \(00:00:01–00:00:09\)/);
  assert.match(app.result.textContent, /<b>HTML<\/b>/);
  assert.equal(app.result.querySelector('img,b'), null);
  assert.equal(app.apiKey.disabled, false);
  assert.equal(app.note.disabled, true);
  app.setDraftBusy(true);
  assert.equal(app.result.querySelector('button:enabled, input:enabled'), null);
  app.setDraftBusy(false);
  assert.equal(app.verifyBtn.disabled, true);
  assert.equal(app.saveBtn2.disabled, false);
  let last;
  app.generateFromParts = (...args) => { last = args; };
  app.preview.input.value = '   New feedback   ';
  app.preview.submit.click();
  assert.deepEqual(last, [app.quizDraft, 'New feedback']);
  app.retryBtn2.click();
  assert.deepEqual(last, [null, '']);
  app.startOverBtn.click();
  assert.equal(app.result.childElementCount, 0);
  assert.equal(app.quizDraft, null);
});

test('personal preview keeps the transcript and hides answers until opened', async t => {
  const root = page(t);
  const app = await personal(root, {kind: 'record', maxSeconds: 600});
  Object.assign(app.state, {title: 'Practice', content: quiz(), transcript: 'Example text'});
  await app.renderResult();
  assert.equal(root.querySelector('ol[type=A] .ml-option-correct'), null);
  assert.equal(root.querySelector('details:has(.ml-option-correct)').open, false);
  assert.equal(root.querySelector('.ml-transcript').textContent, 'Example text');
  assert.match(root.querySelector('.ml-refine-bar').textContent, /Lưu vào lịch sử/);
  assert.equal(root.querySelector('img,b'), null);
});

function lesson() {
  const content = quiz();
  content.output_type = 'lecture';
  Object.assign(content.segments[0], {
    lesson: {title: 'Algorithms', teaching_text: 'Teaching', key_takeaways: ['Point'],
      examples: [{title: 'Example', explanation: 'Details'}]},
    exercises: [{instruction: 'Task', expected_answer: 'Answer', solution: 'Solution'}],
  });
  return content;
}

test('lecture preview keeps the PDF action order, expandable solutions and manual edits', t => {
  const root = page(t);
  const strings = {lectureeditbutton: 'Chỉnh sửa nội dung', savelecture: 'Công bố bài giảng',
    lectureexercises: 'Bài tập', lecturequiz: 'Câu hỏi ôn tập', lectureexercisesolution: 'Lời giải tham khảo',
    lectureexerciseexpected: 'Đáp án mong đợi', lectureeditapplied: 'Applied'};
  const editor = {open(host, content, labels, apply, cancel, options) {
    assert.equal(host, app.result);
    assert.ok(options.requireLectureFields);
    apply({...content, summary: {short_summary: 'Edited', main_points: ['Point']}});
  }};
  const app = course(root, {kind: 'audio', outputType: 'lecture', maxSeconds: 60, maxFileBytes: 1024,
    verifyUrl: '/verify'}, {strings, editor});
  app.pendingQuiz = {duration: 9};
  app.parts = [{text: 'Source'}];
  app.quizDraft = lesson();
  app.renderDraft();
  app.lock(false);
  const actions = Array.from(app.preview.panel.querySelectorAll('button')).slice(0, 3);
  assert.deepEqual(actions.map(btn => btn.textContent), ['Chỉnh sửa nội dung', 'Kiểm chéo bằng AI',
    'Công bố bài giảng (1 Bài tập, 2 Câu hỏi ôn tập)']);
  assert.equal(app.result.querySelector('details').open, false);
  assert.match(app.result.textContent, /Teaching.*Ví dụ.*Example.*Điểm cần nhớ.*Point/);
  assert.equal(app.verifyBtn.disabled, false);
  app.editLectureBtn.click();
  assert.equal(app.quizDraft.summary.short_summary, 'Edited');
  assert.equal(app.editingLecture, false);
  assert.equal(document.activeElement, app.editLectureBtn);
  assert.match(app.result.textContent, /Applied/);
  app.quizDraft.segments[0].exercises = [];
  app.renderDraft();
  assert.equal(app.saveBtn2.disabled, true);
  assert.ok(app.result.querySelector('.alert-warning'));
});

test('personal lecture uses interactive cards and retains history save callback', async t => {
  const root = page(t);
  const keys = [];
  const practiceModule = {renderer: async ({source, saveDraft}) => {
    assert.equal(source, 'audio');
    assert.equal(typeof saveDraft, 'function');
    return (question, key) => { keys.push(key); return document.createElement('input'); };
  }};
  const app = await personal(root, {kind: 'audio', outputType: 'lecture', practiceModule});
  Object.assign(app.state, {title: 'Lesson', content: lesson(), durationSec: 9});
  await app.renderResult();
  assert.deepEqual(keys, ['0-0', '0-1']);
  assert.match(app.resultHost.textContent, /Lưu vào lịch sử/);
  assert.equal(app.resultHost.querySelectorAll('article input').length, 2);
});
