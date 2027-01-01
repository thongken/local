import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {JSDOM} from 'jsdom';
import {Draft, rememberedKey} from '../../../pdfquiz/amd/src/drafts.js';

const course = {userid: 7, courseid: 15, section: 3, kind: 'audio', outputType: 'lecture'};
const preview = title => ({title, content: {segments: [{quiz: []}]}});

function browser(t) {
  const dom = new JSDOM('<form></form><section></section>', {url: 'https://example.test'});
  globalThis.window = dom.window;
  globalThis.document = window.document;
  window.indexedDB = new IDBFactory();
  const form = document.querySelector('form');
  const result = document.querySelector('section');
  t.after(() => {
    dom.window.close();
    delete globalThis.window;
    delete globalThis.document;
  });
  const tab = cfg => new Draft(cfg ?? course, result, () => {});
  const read = async draft => {
    let snapshot;
    await draft.restore((data, files) => { snapshot = {data, files}; }, form);
    assert.equal(!!form.inert, false);
    return snapshot;
  };
  return {tab, read};
}

test('a preview is scoped to its site, account, destination, source and output', async t => {
  const {tab, read} = browser(t);
  await tab().save(preview('Only my class'));
  for (const different of [{wwwroot: 'https://example.test/another'}, {userid: 8}, {courseid: 0},
    {courseid: 16}, {section: 4}, {beforemod: 17}, {kind: 'record'}, {kind: 'pdf'}, {outputType: 'quiz'}]) {
    assert.equal(await read(tab({...course, ...different})), undefined);
  }
  assert.equal(tab({...course, userid: 0}).key, null);
  assert.equal(tab({}).key, null);
  assert.deepEqual((await read(tab())).data, preview('Only my class'));
});

test('queued edits restore only the newest version and preserve multiple audio files', async t => {
  const {tab, read} = browser(t);
  const first = tab();
  const files = ['một', 'two'].map((name, i) => new File([name], name + '.mp3', {type: 'audio/mpeg', lastModified: i}));
  await first.save(preview('Initial'), files);
  for (let i = 1; i <= 10; i++) first.save(preview('Edit ' + i), files);
  assert.equal(window.dispatchEvent(new window.Event('beforeunload', {cancelable: true})), false);
  await first.pending;
  assert.equal(window.dispatchEvent(new window.Event('beforeunload', {cancelable: true})), true);
  const second = tab();
  const restored = await read(second);
  assert.equal(restored.data.title, 'Edit 10');
  for (const [i, file] of restored.files.entries()) {
    assert.ok(file instanceof File);
    assert.equal(file.name, files[i].name);
    assert.equal(file.type, files[i].type);
    assert.equal(file.lastModified, i);
    assert.equal(await file.text(), await files[i].text());
  }
  assert.equal(restored.files.length, 2);
  await second.save(preview('From course'), []);
  assert.deepEqual((await read(tab())).files, []);
  await second.clear();
  assert.equal(await read(tab()), undefined);
});

test('quick discard cancels pending input and can be followed by a new draft', async t => {
  const {tab, read} = browser(t);
  const draft = tab();
  draft.save(preview('Discard me'), [new File(['recording'], 'voice.wav')]);
  await draft.clear();
  assert.equal(await read(tab()), undefined);
  await draft.save(preview('Second'));
  draft.clear();
  await draft.save(preview('Third'));
  assert.equal((await read(tab())).data.title, 'Third');
  assert.equal(draft.discardButton.hidden, false);
});

test('stale tabs cannot replace, resurrect or discard the most recent revision', async t => {
  const {tab, read} = browser(t);
  const writer = tab();
  await writer.save(preview('Original'));
  const stale = tab();
  const staleDelete = tab();
  await read(stale);
  await read(staleDelete);
  await writer.save(preview('Updated'));
  await stale.save(preview('Old'));
  assert.match(stale.status.textContent, /tab khác/);
  await staleDelete.clear();
  assert.match(staleDelete.status.textContent, /tab khác/);
  assert.equal((await read(tab())).data.title, 'Updated');
  await writer.clear();
  await stale.save(preview('Still old'));
  assert.equal(await read(tab()), undefined);
});

test('an uncloneable update is rolled back and the same page can retry', async t => {
  const {tab, read} = browser(t);
  const draft = tab();
  await draft.save(preview('Original'));
  await draft.save({...preview('Bad update'), unsupported: () => {}});
  assert.match(draft.status.textContent, /Chưa tự lưu/);
  assert.equal((await read(tab())).data.title, 'Original');
  await draft.save(preview('Retry'));
  assert.equal((await read(tab())).data.title, 'Retry');
});

test('disabled storage leaves forms usable and never claims a successful save', async t => {
  const {tab, read} = browser(t);
  Object.defineProperty(window, 'indexedDB', {get() { throw new Error('Blocked'); }});
  Object.defineProperty(window, 'localStorage', {get() { throw new Error('Blocked'); }});
  assert.equal(rememberedKey('test'), '');
  const draft = tab();
  assert.equal(await read(draft), undefined);
  assert.match(draft.status.textContent, /không cho truy cập/);
  await draft.save(preview('Not saved'));
  assert.match(draft.status.textContent, /Chưa tự lưu/);
});

test('a damaged draft is never rendered and can be discarded', async t => {
  const {tab, read} = browser(t);
  await tab().save({content: {segments: [null]}});
  const restored = tab();
  assert.equal(await read(restored), undefined);
  assert.match(restored.status.textContent, /Không thể mở/);
  assert.equal(restored.discardButton.hidden, false);
  await restored.clear();
  assert.equal(await read(tab()), undefined);
});
