import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function chooserHarness(legacy = false) {
  let plugin, model, hiddenCallback, shown = false, hidden = false;
  const modules = {
    'core/modal': {create: async () => ({show() { assert.ok(hidden); shown = true; }})},
    'core/modal_events': {hidden: 'modal-hidden'},
    'core/templates': {render: async (template, data) => { model = data; return '<cards>'; }},
    'core/str': {get_strings: async strings => strings.map(({key, component}) => `${component}:${key}`)},
    'core/config': {wwwroot: 'https://moodle.test'},
  };
  const window = {location: {href: 'https://moodle.test/course/view.php?id=2'}};
  vm.runInNewContext(readFileSync(new URL('../../amd/build/quizchooser.min.js', import.meta.url), 'utf8'), {
    URL, window,
    define(name, dependencies, factory) { plugin = factory(...dependencies.map(name => modules[name])); },
  });
  if (legacy) {
    modules['local_microlearning/quizchooser'] = plugin;
    vm.runInNewContext(readFileSync(new URL('../../../pdfquiz/amd/build/quizchooser.min.js', import.meta.url), 'utf8'), {
      define(name, dependencies, factory) { plugin = factory(...dependencies.map(name => modules[name])); },
    });
  }
  const modal = {getRoot: () => ({one(event, callback) { hiddenCallback = callback; }}),
    hide() { hidden = true; hiddenCallback(); }};
  return {plugin, modal, window, state: () => ({model, shown})};
}

test('shipped AMD chooser preserves the normal form and destination for audio, record and PDF', async () => {
  const harness = chooserHarness();
  const original = 'https://moodle.test/course/modedit.php?id=2&add=quiz&section=3&beforemod=17&sr=3';
  await harness.plugin.open(original, harness.modal);
  const {model, shown} = harness.state();
  assert.equal(model.choices.length, 4); assert.ok(shown);
  assert.equal(model.choices[0].url, original);
  assertOrder(model, 'quiz');
  for (const [index, plugin, kind] of [[1, 'pdfquiz', null], [2, 'microlearning', 'audio'], [3, 'microlearning', 'record']]) {
    const url = new URL(model.choices[index].url);
    assert.equal(url.pathname, `/local/${plugin}/quiz.php`);
    assert.equal(url.searchParams.get('courseid'), '2');
    assert.equal(url.searchParams.get('section'), '3');
    assert.equal(url.searchParams.get('beforemod'), '17');
    assert.equal(url.searchParams.get('kind'), kind);
  }
});

test('unknown course links fall back to the original Moodle form', async () => {
  const harness = chooserHarness();
  const original = 'https://moodle.test/course/modedit.php?add=quiz';
  await harness.plugin.open(original, harness.modal);
  assert.equal(harness.window.location.href, original);
  assert.equal(harness.state().shown, false);
});

test('Moodle 5.3 section IDs survive the chooser instead of defaulting to section zero', async () => {
  const harness = chooserHarness();
  const original = 'https://moodle.test/course/mod.php?id=2&add=quiz&sectionid=15&beforemod=17';
  await harness.plugin.open(original, harness.modal);
  const choices = harness.state().model.choices;
  assert.equal(choices[0].url, original);
  for (const choice of choices.slice(1)) {
    const url = new URL(choice.url);
    assert.equal(url.searchParams.get('sectionid'), '15');
    assert.equal(url.searchParams.has('section'), false);
    assert.equal(url.searchParams.get('beforemod'), '17');
  }
});

test('audio and recording lecture routes keep the selected Moodle 5.3 section', async () => {
  const harness = chooserHarness();
  const original = 'https://moodle.test/course/modedit.php?id=2&add=lesson&sectionid=15&beforemod=17';
  await harness.plugin.open(original, harness.modal, 'lecture');
  const {model, shown} = harness.state();
  assert.ok(shown);
  assertOrder(model, 'lecture');
  assert.equal(model.choices[0].url, original);
  const pdf = new URL(model.choices[1].url);
  assert.equal(pdf.pathname, '/local/pdfquiz/lecture.php');
  assert.equal(pdf.searchParams.get('sectionid'), '15');
  for (const kind of ['audio', 'record']) {
    const choice = model.choices.find(choice => new URL(choice.url).searchParams.get('kind') === kind);
    const url = new URL(choice.url);
    assert.equal(url.pathname, '/local/microlearning/quiz.php');
    assert.equal(url.searchParams.get('output'), 'lecture');
    assert.equal(url.searchParams.get('sectionid'), '15');
    assert.equal(url.searchParams.has('section'), false);
    assert.equal(url.searchParams.get('beforemod'), '17');
  }
});

function assertOrder(model, kind) {
  const keys = kind === 'quiz'
    ? ['local_microlearning:quizmanual', 'local_pdfquiz:quizpdf', 'local_microlearning:quizdocument', 'local_microlearning:quizrecord']
    : ['local_pdfquiz:lecturemanual', 'local_pdfquiz:lecturepdf', 'local_microlearning:lectureaudio', 'local_microlearning:lecturerecord'];
  assert.deepEqual(Array.from(model.choices, c => c.label), keys);
  assert.deepEqual(Array.from(model.choices, c => c.description), keys.map(key => key + 'help'));
}

test('both entry points use two columns on desktop and stack the same four choices on phones', async () => {
  const template = readFileSync(new URL('../../templates/quizchooser.mustache', import.meta.url), 'utf8');
  assert.match(template, /{{#choices}}\s*<div class="col-12 col-md-6">/);
  for (const kind of ['quiz', 'lecture']) {
    const harness = chooserHarness(true);
    await harness.plugin.open('https://moodle.test/course/mod.php?id=2&section=1', harness.modal, kind);
    assertOrder(harness.state().model, kind);
  }
});
