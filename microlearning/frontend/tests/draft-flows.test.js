import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {IDBFactory} from 'fake-indexeddb';
import {JSDOM} from 'jsdom';
import {Pipeline} from '../src/pipeline.js';
import {init as courseAudio} from '../src/coursequiz.js';
import {init as personalAudio} from '../src/app.js';

const query = selector => document.querySelector(selector);
const response = data => ({ok: true, json: async () => data});
const config = {
  userid: 14, sesskey: 'fake-session', maxFiles: 10, maxSeconds: 600, maxFileBytes: 2000000,
  allowUserKey: true, distUrl: '/local/microlearning/dist/', prepareUrl: '/prepare',
  processUrl: '/process', refineUrl: '/refine', verifyUrl: '/verify', viewBaseUrl: '/view',
};
const course = {courseid: 9, section: 3, beforemod: 0};
const parts = [{index: 1, start: 0, end: 15, text: 'Graph theory'}];

function content(type, label = 'Initial') {
  const question = {question: 'What is a vertex?', options: ['Node', 'Edge', 'Arc', 'Path'],
    correct_answer: 'Node', explanation: 'A vertex is a node.'};
  const section = {segment_summary: 'Graph theory', quiz: [question, {...question, question: 'Which is a node?'}]};
  if (type === 'lecture') {
    section.lesson = {title: 'Graph', teaching_text: 'Graphs have edges.', key_takeaways: ['Edges']};
    section.exercises = [{instruction: 'Draw 2 vertices.', expected_answer: '2 nodes', solution: 'A, B'}];
  }
  return {output_type: type, summary: {short_summary: label, main_points: ['Vertices']}, segments: [section]};
}

// A new DOM and new controllers on every visit, sharing only the site's IndexedDB.
function browser(t) {
  const db = new IDBFactory();
  const previousFetch = globalThis.fetch;
  const calls = [];
  const api = {
    calls, fail: false,
    call([request]) {
      calls.push(request);
      // Moodle's jQuery Deferred is a thenable, not a native Promise.
      return [{then(resolve, reject) {
        if (api.fail) reject(new Error('Save interrupted'));
        else resolve({id: 28, viewurl: '/view', questioncount: 2});
      }}];
    },
    visit() {
      globalThis.window?.close();
      globalThis.window = new JSDOM('<main></main>', {url: 'https://moodle.test'}).window;
      globalThis.document = window.document;
      window.indexedDB = db;
      window.__mlCoreAjax = api;
      window.HTMLElement.prototype.scrollIntoView = window.scrollTo = () => {};
      return query('main');
    },
    async records() {
      const database = await new Promise((resolve, reject) => {
        const request = db.open('microlms-previews');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await Promise.all(['drafts', 'audio'].map(name => new Promise((resolve, reject) => {
          const request = database.transaction(name).objectStore(name).getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        })));
      } finally { database.close(); }
    },
  };
  t.after(() => {
    window.close();
    delete globalThis.window;
    delete globalThis.document;
    globalThis.fetch = previousFetch;
  });
  return api;
}

// Exercise the shipped AMD modules, including the shared drafts module's exports.
function amd(name, modules = {}) {
  const source = new URL('../../../pdfquiz/amd/build/' + name + '.min.js', import.meta.url);
  const module = {exports: {}};
  let result;
  vm.runInNewContext(readFileSync(source, 'utf8'), {
    document, window, FormData, URLSearchParams, File, fetch: (...args) => globalThis.fetch(...args),
    define(id, deps, factory) {
      assert.equal(id, 'local_pdfquiz/' + name);
      result = factory(...deps.map(key => key === 'module' ? module : modules[key])) ?? module.exports;
    },
  });
  return result;
}

async function until(predicate) {
  for (let i = 0; i < 150; i++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('Unexpected page state: ' + document.body.textContent.replace(/\s+/g, ' ').slice(-480));
}

function changeText(field, value) {
  field.value = value;
  field.dispatchEvent(new window.Event('input', {bubbles: true}));
}

async function editAndReopen(open, edit, result) {
  edit().click();
  changeText(query(result + ' form textarea'), 'Unfinished');
  await until(() => document.body.textContent.includes('Đã tự lưu'));
  await open();
  assert.equal(query(result + ' form textarea').value, 'Unfinished');
  query(result + ' form button[type=button]').click();
  assert.doesNotMatch(query(result).textContent, /Unfinished/);
  edit().click();
  changeText(query(result + ' form textarea'), 'Applied');
  query(result + ' form button[type=submit]').click();
  await until(() => document.body.textContent.includes('Đã tự lưu'));
  await open();
  assert.match(query(result).textContent, /Applied/);
  assert.equal(query(result + ' form textarea'), null);
}

for (const outputType of ['quiz', 'lecture']) {
  for (const teacher of [true, false]) {
    test('PDF ' + outputType + ' restores for ' + (teacher ? 'course publication' : 'personal history'), async t => {
      const api = browser(t);
      const cfg = {...config, outputType, ...(teacher ? course : {})};
      const prefix = teacher ? '#pq-' : '#pp-';
      const field = suffix => query(prefix + suffix);
      const lecture = outputType === 'lecture';
      let requests = 0;
      let practice;
      const vietnamese = 'Viết toàn bộ bài giảng bằng tiếng Việt';
      globalThis.fetch = async (url, {body}) => {
        requests++;
        const label = url === '/refine' ? 'Refined' : url === '/verify' ? 'Verified' : 'Initial';
        if (!teacher && lecture) assert.equal(body.get('cardcontext'), '1');
        const result = content(outputType, label);
        if (teacher && lecture && url === '/refine' && !api.invalid) {
          assert.equal(body.get('feedback'), vietnamese);
          assert.equal(body.get('outputtype'), 'lecture');
          assert.equal(JSON.parse(body.get('content')).segments[0].lesson.teaching_text, 'Graphs have edges.');
          const card = result.segments[0];
          card.lesson.teaching_text = 'Đồ thị có cạnh.';
          card.lesson.examples = [{title: 'Bản đồ', explanation: 'Mỗi thành phố là một đỉnh.'}];
          card.exercises[0].instruction = 'Vẽ hai đỉnh.';
          card.quiz[0].question = 'Đỉnh là gì?';
        }
        if (url === '/verify') result.segments = JSON.parse(body.get('content')).segments;
        if (api.invalid) {
          if (lecture) result.segments[0].lesson.examples = [null];
          else result.segments = [];
        }
        return response({requestid: teacher ? 45 : undefined, content: result,
          pagecount: 7, extractedtext: 'Original PDF', source_names: ['Chapter.pdf'],
          lecturecontext: lecture && !teacher ? {sections: [{title: 'Card'}]} : undefined,
          apikey: 'fake-key', sesskey: 'fake-session', lecturehtml: '<b>Ignored HTML</b>'});
      };
      async function open() {
        api.visit().id = teacher ? 'pdfquiz-course-app' : 'pdfquiz-personal-app';
        const modules = {
          'core/ajax': api,
          'core/str': {get_strings: async items => items.map(({key}) => key === 'lecturewritevietnamese' ? vietnamese : key)},
          'core/templates': {renderForPromise: async (template, data) => {
            assert.equal(template, 'local_pdfquiz/lecture_cards');
            return {html: '<article>' + data.sections[0].title + '</article>'};
          }},
          'local_pdfquiz/lecture_practice': {enhance: async (_, options) => { practice = options.saveDraft; }},
        };
        for (const name of ['drafts', 'lecture_editor', 'pdf_files', 'assessment_ui']) {
          modules['local_pdfquiz/' + name] = amd(name);
        }
        await amd(teacher ? 'coursequiz' : 'personalpdf', modules).init(cfg);
      }
      await open();
      const file = new File(['pdf'], 'Chapter.pdf', {type: 'application/pdf'});
      Object.defineProperty(field('file'), 'files', {value: [file]});
      field('file').dispatchEvent(new window.Event('change'));
      field('apikey').value = 'fake-key';
      field('remember').checked = false;
      field('pagefrom').value = '2';
      field('form').requestSubmit();
      const saved = () => document.body.textContent.includes('Đã tự lưu');
      await until(saved);
      if (teacher || !lecture) {
        if (teacher && lecture) {
          query('#pq-result .pdfquiz-chip').click();
          assert.equal(field('refine-input').value, vietnamese);
        } else {
          assert.doesNotMatch(field('result').textContent, /Viết toàn bộ bài giảng/);
          field('refine-input').value = 'Review wording';
        }
        field('refine-btn').click();
        await until(() => saved() && field('result').textContent.includes('Refined'));
      }
      if (teacher) {
        field('verify-btn').click();
        await until(() => saved() && field('result').textContent.includes('Verified'));
      }
      assert.doesNotMatch(JSON.stringify(await api.records()), /fake-key|fake-session|Ignored HTML/);
      await open();
      assert.match(document.body.textContent, /Đã khôi phục/);
      assert.match(field('result').textContent, teacher ? /Verified/ : lecture ? /Card/ : /Refined/);
      assert.equal(field('pagefrom').value, '2');
      assert.equal(field('apikey').value, '');
      assert.equal(field('file').files.length, 0);
      if (teacher && lecture) {
        for (const phrase of ['Đồ thị có cạnh.', 'Mỗi thành phố là một đỉnh.', 'Vẽ hai đỉnh.', 'Đỉnh là gì?']) {
          assert.ok(field('result').textContent.includes(phrase));
        }
        await editAndReopen(open, () => field('edit-lecture-btn'), prefix + 'result');
      }
      assert.equal(requests, teacher ? 3 : lecture ? 1 : 2);
      assert.equal(api.calls.length, 0);
      // A bad response must not replace the restored preview or its publication payload.
      if (teacher || !lecture) {
        api.invalid = true;
        field('refine-input').value = 'Simulate malformed response';
        field('refine-btn').click();
        await until(() => field('refine-status').querySelector('.alert-danger'));
        assert.match(field('result').textContent, teacher ? (lecture ? /Applied/ : /Verified/) : /Refined/);
        api.invalid = false;
      }
      const save = () => field(teacher ? 'save-moodle-btn' : 'save-btn').click();
      api.fail = true;
      save();
      await until(() => document.body.textContent.includes('Save interrupted'));
      assert.equal(JSON.parse(api.calls.at(-1).args.content).summary.short_summary,
        teacher ? (lecture ? 'Applied' : 'Verified') : (lecture ? 'Initial' : 'Refined'));
      await open();
      assert.match(document.body.textContent, /Đã khôi phục/);
      api.fail = false;
      if (!teacher && lecture) await practice();
      else save();
      await until(() => document.querySelector('.alert-success a'));
      await open();
      assert.equal(field('result').childElementCount, 0);
      assert.deepEqual(await api.records(), [[], []]);
      const {methodname, args} = api.calls.at(-1);
      assert.equal(methodname, 'local_pdfquiz_' + (teacher ? 'create_' + outputType : 'save_item'));
      if (teacher) assert.equal(args.requestid, 45);
      if (teacher && lecture) assert.equal(JSON.parse(args.content).segments[0].lesson.teaching_text, 'Đồ thị có cạnh.');
      assert.equal(args.pagecount, 7);
      assert.equal(JSON.parse(args.content).summary.short_summary,
        teacher ? (lecture ? 'Applied' : 'Verified') : (lecture ? 'Initial' : 'Refined'));
    });
  }
}

// Run the real controllers and WAV encoder. Only media devices, transcription and network calls are fake.
function audioBrowser(t, outputType, kind, teacher, sources = []) {
  const api = browser(t);
  const calls = {mic: 0, transcribe: 0, ai: 0, prepare: [], verify: 0};
  t.mock.method(Pipeline.prototype, 'start', async () => {
    calls.transcribe++;
    return {device: 'wasm', model: 'mock'};
  });
  t.mock.method(Pipeline.prototype, 'feed', () => {});
  t.mock.method(Pipeline.prototype, 'finish', async () => parts);
  globalThis.AudioContext = class {
    async close() {}
    async decodeAudioData() {
      return {duration: 1, length: 16000, numberOfChannels: 1, getChannelData: () => new Float32Array(16000)};
    }
  };
  t.after(() => { delete globalThis.AudioContext; });
  globalThis.fetch = async (url, {body}) => {
    if (url instanceof URL && url.pathname === '/source') {
      assert.equal(url.searchParams.get('fileid'), '74');
      calls.downloads = (calls.downloads || 0) + 1;
      return new Response(new Blob(['course audio'], {type: 'audio/mpeg'}));
    }
    if (url === '/prepare') {
      calls.prepare.push(body);
      if (calls.prepare.length === 1) throw new Error('Upload interrupted');
      return response({requestid: 55});
    }
    if (url === '/verify') {
      calls.verify++;
      const verified = JSON.parse(body.get('content'));
      verified.summary.short_summary = 'Verified';
      return response({content: api.invalid ? {segments: []} : verified});
    }
    calls.ai++;
    const text = JSON.stringify(content(outputType, calls.ai === 1 ? 'Initial' : 'Refined'));
    return response({candidates: [{content: {parts: [{text}]}}]});
  };
  const cfg = {...config, outputType, kind, ...(teacher ? course : {}), sources, sourceUrl: 'https://moodle.test/source'};
  async function open() {
    const root = api.visit();
    if (teacher) {
      const editor = amd('lecture_editor');
      const strings = Object.fromEntries([...editor.stringKeys, 'savelecture'].map(key => [key, key]));
      api.page = courseAudio(root, cfg, {editor, strings});
      api.page.startMicMonitor = async () => { calls.mic++; };
      api.page.logProcessingMetrics = () => { api.page.elapsed = 1; };
    } else {
      api.page = await personalAudio(root, {...cfg, practiceModule: {
        renderer: async options => { api.practice = options.saveDraft; },
      }});
    }
    await api.page.ready;
    return api.page;
  }
  async function generate() {
    const page = await open();
    query('input[type=text]').value = 'Graphs';
    query('input[type=password]').value = 'fake-key';
    query('[id$="-qcheck"]').checked = false;
    if (teacher) page.count.value = '2';
    if (kind === 'record') {
      page.recordingBuffer.append(new Float32Array(16000));
    } else if (sources.length) {
      page.source.value = String(sources[0].id);
      page.source.dispatchEvent(new window.Event('change'));
    } else {
      const file = new File(['voice'], 'voice.mp3', {type: 'audio/mpeg', lastModified: 111});
      Object.defineProperty(query('input[type=file]'), 'files', {value: [file]});
    }
    const running = teacher ? page.run() : page.onProcess();
    await until(() => query('.ml-modal .btn-primary'));
    query('.ml-modal .btn-primary').click();
    await running;
    await page.draft.pending;
    assert.match(document.body.textContent, /Đã tự lưu/);
  }
  return Object.assign(api, {counts: calls, open, generate});
}

for (const kind of ['audio', 'record']) {
  for (const outputType of ['quiz', 'lecture']) {
    const lecture = outputType === 'lecture';
    test(kind + ' ' + outputType + ' resumes edits and retries course publication without duplicate uploads', async t => {
      const api = audioBrowser(t, outputType, kind, true);
      const {open, counts} = api;
      await api.generate();
      await api.page.generateFromParts(api.page.quizDraft, 'Review wording');
      await api.page.draft.pending;
      await open();
      assert.equal(api.page.quizDraft.summary.short_summary, 'Refined');
      assert.equal(api.page.apiKey.value, '');
      assert.equal(api.page.pendingQuiz.files.length, 1);
      assert.equal(api.page.assessmentSelector.read().qualityCheck, false);
      assert.equal(api.calls.length, 0);
      assert.equal(counts.prepare.length, 0);
      await api.page.verifyDraft();
      await api.page.draft.pending;
      await open();
      assert.equal(api.page.quizDraft.summary.short_summary, 'Verified');
      api.invalid = true;
      await api.page.verifyDraft();
      assert.equal(api.page.quizDraft.summary.short_summary, 'Verified');
      if (lecture) await editAndReopen(open, () => api.page.editLectureBtn, '.ml-preview');
      assert.doesNotMatch(JSON.stringify(await api.records()), /fake-key|fake-session/);
      await api.page.saveToMoodle();
      await api.page.draft.pending;
      assert.match(document.body.textContent, /Upload interrupted/);
      const file = counts.prepare[0].get('source');
      assert.equal(file.name, kind === 'record' ? 'recording.wav' : 'voice.mp3');
      assert.equal(await file.slice(0, kind === 'record' ? 4 : 5).text(), kind === 'record' ? 'RIFF' : 'voice');
      await open();
      api.fail = true;
      await api.page.saveToMoodle();
      await api.page.draft.pending;
      assert.ok(counts.prepare[0].get('requestkey'));
      assert.equal(counts.prepare[0].get('requestkey'), counts.prepare[1].get('requestkey'));
      await open();
      assert.equal(api.page.requestid, 55);
      assert.equal(api.calls.length, 1);
      api.fail = false;
      await api.page.saveToMoodle();
      await api.page.draft.pending;
      assert.equal(counts.mic, kind === 'record' ? 1 : 0);
      assert.equal(counts.transcribe, 1);
      assert.equal(counts.ai, 2);
      assert.equal(counts.verify, 2);
      assert.equal(counts.prepare.length, 2);
      assert.equal(api.calls.length, 2);
      assert.equal(api.calls[1].methodname, 'local_microlearning_create_' + outputType);
      assert.equal(api.calls[1].args.requestid, 55);
      assert.equal(JSON.parse(api.calls[1].args.content).summary.short_summary, lecture ? 'Applied' : 'Verified');
      assert.deepEqual(await api.records(), [[], []]);
    });

    test(kind + ' ' + outputType + ' restores personal work until history save succeeds', async t => {
      const api = audioBrowser(t, outputType, kind, false);
      await api.generate();
      const [drafts, audio] = await api.records();
      assert.equal(audio.length, 0);
      assert.doesNotMatch(JSON.stringify(drafts), /fake-key|fake-session/);
      await api.open();
      assert.match(document.body.textContent, /Đã khôi phục/);
      assert.equal(api.page.state.content.summary.short_summary, 'Initial');
      assert.equal(api.page.titleInput.value, 'Graphs');
      assert.equal(api.page.apiKeyInput.value, '');
      assert.equal(api.calls.length, 0);
      changeText(api.page.titleInput, 'Revised title');
      await api.page.draft.pending;
      api.fail = true;
      if (lecture) await assert.rejects(api.practice(), /Save interrupted/);
      else await api.page.save();
      await api.open();
      assert.equal(api.page.titleInput.value, 'Revised title');
      api.fail = false;
      if (lecture) await api.practice();
      else await api.page.save();
      assert.equal(api.calls.length, 2);
      assert.equal(api.calls[1].methodname, 'local_microlearning_save_item');
      assert.equal(api.calls[1].args.title, 'Revised title');
      assert.match(api.calls[1].args.transcript, /Graph theory/);
      assert.equal(api.counts.transcribe, 1);
      assert.equal(api.counts.ai, 1);
      assert.deepEqual(await api.records(), [[], []]);
    });
  }
}

test('course audio restores by id and blocks publication while the source is unavailable', async t => {
  const file = {id: 74, label: 'Voice', filename: 'voice.mp3', mimetype: 'audio/mpeg'};
  const sources = [file];
  const api = audioBrowser(t, 'lecture', 'audio', true, sources);
  await api.generate();
  const [drafts, audio] = await api.records();
  assert.equal(drafts[0].data.sourcefileid, '74');
  assert.equal(audio.length, 0);
  sources.pop();
  const missing = await api.open();
  assert.match(missing.error.textContent, /không còn khả dụng/);
  assert.match(missing.result.textContent, /Initial/);
  assert.equal(missing.saveBtn2.disabled, true);
  await missing.saveToMoodle();
  assert.equal(api.counts.prepare.length, 0);
  sources.push(file);
  const restored = await api.open();
  assert.equal(restored.source.value, '74');
  assert.equal(restored.saveBtn2.disabled, false);
  await restored.saveToMoodle();
  await restored.draft.pending;
  await (await api.open()).saveToMoodle();
  await api.page.draft.pending;
  assert.equal(api.counts.downloads, 1);
  assert.equal(api.counts.ai, 1);
  assert.equal(api.counts.prepare[1].get('sourcefileid'), '74');
  assert.equal(api.counts.prepare[1].has('source'), false);
  assert.equal(api.calls.length, 1);
  assert.deepEqual(await api.records(), [[], []]);
});

for (const teacher of [true, false]) {
  test('discarding a restored ' + (teacher ? 'course' : 'personal') + ' preview clears both stores', async t => {
    const api = audioBrowser(t, 'quiz', 'audio', teacher);
    await api.generate();
    const page = await api.open();
    page.draft.discardButton.click();
    await page.draft.pending;
    assert.deepEqual(await api.records(), [[], []]);
    assert.doesNotMatch(document.body.textContent, /Initial/);
    await api.open();
    assert.doesNotMatch(document.body.textContent, /Đã khôi phục|Initial/);
    assert.equal(api.calls.length, 0);
    assert.equal(api.counts.prepare.length, 0);
  });
}
