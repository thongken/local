import { el, mount, clear } from './dom.js';
import { S } from './strings.js';
import { KeyStore } from './keystore.js';
import { decodeAudioBatch, MAX_FILE_BYTES, startMic, UserError, validateAudioBatch } from './audio.js';
import { Pipeline } from './pipeline.js';
import { fullTranscript, groupParts } from './segmenter.js';
import { generateQuiz, GeminiError } from './gemini.js';
import { generateLecture } from './lecture.js';
import { lectureCards } from './lecture_cards.js';
import { validateContent } from './validator.js';
import { confirmDownload, onReadyEvent } from './modelmanager.js';
import { ProgressView } from './progress.js';
import { DEFAULT_GEMINI_MODEL, MAX_AUDIO_SEC, SAMPLE_RATE } from './config.js';
import { callAjax } from './ajax.js';

// Ưu tiên tốc độ: luôn dùng whisper-base (dù chạy GPU hay CPU), không dùng whisper-small.
const STT_MODELS = { webgpu: 'onnx-community/whisper-base', wasm: 'onnx-community/whisper-base' };

function errorText(e) {
  if (e instanceof UserError || e instanceof GeminiError) return e.message;
  return 'Có lỗi xảy ra: ' + ((e && e.message) || String(e));
}

class App {
  constructor(root, opts) {
    this.root = root; this.kind = opts.kind; this.distUrl = opts.distUrl;
    this.isLecture = opts.outputType === 'lecture';
    this.maxSeconds = opts.maxSeconds || MAX_AUDIO_SEC;
    this.rev = opts.rev || '';
    this.keystore = new KeyStore();
    this.wantWebgpu = typeof navigator !== 'undefined' && !!navigator.gpu;
    this.geminiModel = DEFAULT_GEMINI_MODEL;
    this.state = { parts: [], content: null, usage: null, durationSec: 0, micStop: null };
    this.render();
  }

  render() {
    clear(this.root);
    const persistKey = () => this.keystore.set(this.apiKeyInput.value, this.rememberBox.checked);
    this.apiKeyInput = el('input', { type: 'password', class: 'form-control', id: 'ml-key',
      placeholder: S.apiKeyPlaceholder, value: this.keystore.get(), oninput: persistKey });
    this.rememberBox = el('input', { type: 'checkbox', class: 'form-check-input', id: 'ml-remember',
      checked: this.keystore.isRemembered(), onchange: persistKey });
    this.titleInput = el('input', { type: 'text', class: 'form-control', id: 'ml-title', maxlength: 255, placeholder: S.titlePlaceholder });
    this.modelSelect = el('select', { class: 'form-select' },
      ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.1-flash-lite'].map((m) =>
        el('option', { value: m, selected: m === this.geminiModel ? '' : null }, m)));
    this.progressHost = el('div', { class: 'ml-progress-host' });
    this.progress = new ProgressView(this.progressHost);
    this.resultHost = el('div', { class: 'ml-result-host mt-3' });
    this.errorHost = el('div', { class: 'ml-error-host' });

    const keyCard = el('div', { class: 'card mb-3' }, el('div', { class: 'card-body' }, [
      el('label', { class: 'form-label fw-bold', for: 'ml-key' }, S.apiKeyLabel),
      this.apiKeyInput,
      el('div', { class: 'form-text' }, S.apiKeyHelp),
      el('div', { class: 'form-check mt-2' }, [this.rememberBox,
        el('label', { class: 'form-check-label', for: 'ml-remember' }, S.rememberKey)]),
    ]));

    const sourceCard = this.kind === 'audio' ? this.renderFileSource() : this.renderRecordSource();

    const titleCard = el('div', { class: 'card mb-3' }, el('div', { class: 'card-body' }, [
      el('label', { class: 'form-label fw-bold', for: 'ml-title' }, S.titleLabel), this.titleInput,
    ]));

    const advanced = el('details', { class: 'mb-3' }, [
      el('summary', {}, S.advanced),
      el('div', { class: 'mt-2' }, [el('label', { class: 'form-label' }, S.modelLabel), this.modelSelect]),
    ]);

    this.processBtn = el('button', { class: 'btn btn-primary', onclick: () => this.onProcess() },
      this.isLecture ? S.lectureProcess : S.processBtn);
    this.cancelBtn = el('button', { class: 'btn btn-outline-secondary ms-2 d-none', onclick: () => this.onCancel() }, S.cancelBtn);

    mount(this.root, [keyCard, sourceCard, titleCard, advanced,
      el('div', {}, [this.processBtn, this.cancelBtn]), this.errorHost, this.progressHost, this.resultHost]);
  }

  renderFileSource() {
    const selected = el('ol', {class: 'small mt-2 mb-0', 'aria-live': 'polite'});
    this.fileInput = el('input', { type: 'file', accept: 'audio/*', class: 'form-control',
      id: 'ml-file', multiple: '', onchange: event => {
        mount(selected, Array.from(event.target.files, file => el('li', {}, file.name)));
      } });
    return el('div', { class: 'card mb-3' }, el('div', { class: 'card-body' }, [
      el('label', { class: 'form-label fw-bold', for: 'ml-file' }, S.chooseFile), this.fileInput,
      el('p', {class: 'form-text mb-0'}, `Các tệp được xử lý theo thứ tự trong danh sách. Tổng dung lượng tối đa ${MAX_FILE_BYTES / 1048576} MB và thời lượng tối đa ${Math.floor(this.maxSeconds / 60)} phút.`),
      selected,
    ]));
  }

  renderRecordSource() {
    this.recordBtn = el('button', { class: 'btn btn-danger', onclick: () => this.toggleRecord() }, S.startRecord);
    this.recordStatus = el('div', { class: 'form-text', role: 'status' });
    this.recordHint = `Ghi âm sẽ tự dừng ở phút ${Math.floor(this.maxSeconds / 60)}.`;
    this.recordStatus.textContent = this.recordHint;
    return el('div', { class: 'card mb-3' }, el('div', { class: 'card-body' }, [this.recordBtn, this.recordStatus]));
  }

  async toggleRecord() {
    if (this.processBtn.disabled || this.recordBtn.disabled) return;
    if (this.state.micStop) { this.stopRecording(); return; }
    this.showError(null);
    this.state.samples = [];
    this.state.sampleCount = 0;
    this.recordBtn.disabled = true;
    this.recordStatus.textContent = this.recordHint;
    try {
      const h = await startMic({ distUrl: this.distUrl, rev: this.rev, onSamples: (s) => {
        const remaining = this.maxSeconds * SAMPLE_RATE - this.state.sampleCount;
        const samples = s.subarray(0, remaining);
        this.state.samples.push(samples);
        this.state.sampleCount += samples.length;
        if (this.state.sampleCount >= this.maxSeconds * SAMPLE_RATE) this.stopRecording();
      } });
      this.state.micStop = h.stop;
      this.recordBtn.textContent = S.stopRecord;
      this.recordBtn.classList.replace('btn-danger', 'btn-outline-danger');
    } catch (e) { this.showError(errorText(e)); }
    finally { this.recordBtn.disabled = false; }
  }
  stopRecording() {
    if (!this.state.micStop) return;
    this.state.micStop(); this.state.micStop = null;
    this.recordStatus.textContent = `Đã ghi ${Math.floor(this.state.sampleCount / SAMPLE_RATE)} giây.`;
    this.recordBtn.textContent = S.startRecord;
    this.recordBtn.classList.replace('btn-outline-danger', 'btn-danger');
  }

  showError(msg) {
    clear(this.errorHost);
    if (msg) mount(this.errorHost, el('div', { class: 'alert alert-danger' }, msg));
  }

  async onProcess() {
    if (this.processBtn.disabled || this.recordBtn?.disabled) return;
    this.showError(null);
    const apiKey = this.apiKeyInput.value.trim();
    const title = this.titleInput.value.trim();
    const files = this.kind === 'audio' ? Array.from(this.fileInput.files) : [];
    this.geminiModel = this.modelSelect.value;
    if (!apiKey) return this.showError(S.errNoKey);
    if (this.kind === 'audio' && !files.length) return this.showError(S.errNoFile);
    if (this.kind === 'record' && !this.state.sampleCount) return this.showError(S.errNoRecording);
    if (!title) return this.showError(S.errNoTitle);
    this.keystore.set(apiKey, this.rememberBox.checked);

    this.processBtn.disabled = true;
    try {
      this.stopRecording();
      if (this.kind === 'audio') validateAudioBatch(files);
      const likelyModel = this.wantWebgpu ? STT_MODELS.webgpu : STT_MODELS.wasm;
      if (!await confirmDownload(likelyModel)) return this.showError(S.consentDeclined);

      this.controller = new AbortController();
      const signal = this.controller.signal;
      this.cancelBtn.classList.remove('d-none');
      clear(this.resultHost);
      let source;
      if (this.kind === 'audio') {
        source = await decodeAudioBatch(files, {
          maxSeconds: this.maxSeconds, signal,
          onFile: (index, total, name) => this.progress.setStep(`${S.stepDecode} ${index}/${total} · ${name}`),
        });
      } else {
        const samples = new Float32Array(this.state.sampleCount);
        let offset = 0;
        for (const chunk of this.state.samples) {
          samples.set(chunk, offset);
          offset += chunk.length;
        }
        source = {chunks: [samples], sampleCount: samples.length};
      }
      signal.throwIfAborted();
      this.state.durationSec = Math.max(1, Math.round(source.sampleCount / SAMPLE_RATE));
      this.state.title = title;

      this.progress.setStep(S.stepDownload);
      const pipeline = new Pipeline({
        distUrl: this.distUrl, models: STT_MODELS, wantWebgpu: this.wantWebgpu,
        createWorker: (n) => new Worker(this.distUrl + n + '.worker.js?v=' + this.rev, { type: 'module' }),
        onEvent: (e) => {
          if (e.type === 'download' && e.total) this.progress.setStep(S.stepDownload, e.loaded / e.total);
          else if (e.type === 'item') this.progress.setStep(this.transcribeLabel, e.done / Math.max(1, e.total));
        },
      });
      this.state.pipeline = pipeline;
      const { device, model } = await pipeline.start();
      const sttT0 = performance.now(); // bấm giờ SAU khi model đã sẵn sàng, không tính thời gian tải model
      onReadyEvent(model);
      this.state.device = device;
      this.transcribeLabel = S.stepTranscribe + (device === 'wasm' ? S.cpuNote : S.gpuNote);
      this.progress.setStep(this.transcribeLabel, 0);
      const step = SAMPLE_RATE * 4;
      for (const samples of source.chunks) {
        for (let i = 0; i < samples.length; i += step) {
          signal.throwIfAborted();
          pipeline.feed(samples.subarray(i, i + step));
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      const items = await pipeline.finish();
      signal.throwIfAborted();
      this.state.sttElapsedSec = (performance.now() - sttT0) / 1000;
      if (!items.length) throw new UserError(S.errNoSpeech);
      this.state.transcript = fullTranscript(items);
      this.state.parts = groupParts(items);

      await this.runGemini(apiKey);
    } catch (e) {
      if (!(e && e.name === 'AbortError')) this.showError(errorText(e));
    } finally {
      this.state.pipeline?.terminate();
      this.state.pipeline = null;
      this.controller = null;
      this.processBtn.disabled = false;
      this.cancelBtn.classList.add('d-none');
      this.progress.setStep('', null);
    }
  }

  onCancel() { if (this.controller) this.controller.abort(); if (this.state.pipeline) this.state.pipeline.cancel(); }

  async runGemini(apiKey, { previous = null, feedback = '' } = {}) {
    const step = this.isLecture ? S.stepLecture : S.stepGemini;
    const generate = this.isLecture ? generateLecture : generateQuiz;
    this.progress.setStep(step);
    const { content, usage } = await generate({
      apiKey, model: this.geminiModel, parts: this.state.parts, previous, feedback,
      signal: this.controller && this.controller.signal,
      onRetry: (n) => this.progress.setStep(`${step} (thử lại lần ${n})`),
    });
    this.controller?.signal.throwIfAborted();
    this.state.content = content; this.state.usage = usage;
    this.renderResult();
  }

  /** Vô hiệu hóa nút + đổi chữ sang trạng thái đang chạy trong lúc chờ promise, rồi khôi phục. */
  async withLoading(btn, loadingText, fn) {
    const original = btn.textContent;
    btn.disabled = true;
    btn.textContent = loadingText;
    try { await fn(); }
    finally { btn.disabled = false; btn.textContent = original; }
  }

  renderResult() {
    const c = this.state.content;
    if (this.isLecture) {
      const heading = el('h2', {class: 'h4 mb-3', tabindex: '-1'}, this.state.title);
      const status = el('div', {class: 'mt-2', role: 'status'});
      const args = {
        kind: this.kind, title: this.state.title, transcript: '', content: JSON.stringify(c),
        durationsec: Math.max(1, this.state.durationSec), outputtype: 'lecture',
      };
      const saveBtn = el('button', {type: 'button', class: 'btn btn-success',
        onclick: () => this.saveLecture(args, saveBtn, status)}, S.saveBtn);
      mount(this.resultHost, [heading, el('div', {class: 'mb-3'}, [saveBtn, status]), ...lectureCards(c)]);
      heading.focus();
      return;
    }
    const retryBtn = el('button', { class: 'btn btn-outline-primary',
      onclick: () => this.withLoading(retryBtn, S.retryingBtn, () => this.retry()) }, S.retryBtn);
    const feedback = el('textarea', { class: 'form-control mb-2', rows: 2, placeholder: S.feedbackPlaceholder });
    const regenBtn = el('button', { class: 'btn btn-outline-primary',
      onclick: () => this.withLoading(regenBtn, S.regeneratingBtn, () => this.regenerate(feedback.value)) }, S.regenBtn);
    const saveBtn = el('button', { class: 'btn btn-success',
      onclick: () => this.withLoading(saveBtn, S.savingBtn, () => this.save()) }, S.saveBtn);
    mount(this.resultHost, [
      el('h3', {}, S.done),
      el('p', { class: 'text-muted' }, this.sttTimingLine()),
      el('p', {}, c.summary.short_summary),
      el('ul', {}, c.summary.main_points.map((p) => el('li', {}, p))),
      ...c.segments.map((seg, i) => el('div', { class: 'card mb-2' }, el('div', { class: 'card-body' }, [
        el('h5', {}, `Phần ${i + 1} (${seg.start_time} - ${seg.end_time})`),
        el('p', {}, seg.segment_summary),
        ...seg.quiz.map((q, j) => el('div', { class: 'mb-2' }, [
          el('strong', {}, `${j + 1}. ${q.question}`),
          el('ul', {}, q.options.map((o) => el('li', {}, o))),
        ])),
      ]))),
      el('div', { class: 'mb-2' }, [retryBtn]),
      el('div', { class: 'mb-2' }, [feedback, regenBtn]),
      saveBtn,
    ]);
  }

  sttTimingLine() {
    const sec = this.state.sttElapsedSec, dur = this.state.durationSec;
    if (!sec || !dur) return '';
    const ratio = dur / sec;
    return `Nhận dạng giọng nói (${this.state.device === 'wasm' ? 'CPU' : 'GPU'}): ${sec.toFixed(1)}s cho ${dur}s audio `
      + `(nhanh gấp ${ratio.toFixed(2)}x so với thời lượng thật${ratio < 1 ? ', tức CHẬM HƠN thời gian thực' : ''}).`;
  }

  async retry() {
    try { await this.runGemini(this.keystore.get()); } catch (e) { this.showError(errorText(e)); }
  }
  async regenerate(feedback) {
    try { await this.runGemini(this.keystore.get(), { previous: this.state.content, feedback }); }
    catch (e) { this.showError(errorText(e)); }
  }

  async saveItem(args) {
    const {id} = await callAjax('local_microlearning_save_item', args);
    const query = new URLSearchParams({id});
    if (args.outputtype === 'lecture') query.set('output', 'lecture');
    const url = this.distUrl.replace(/\/dist\/$/, '/') + 'view.php?' + query;
    return el('div', {class: 'alert alert-success'}, [S.savedOk + ' ',
      el('a', {href: url, class: 'alert-link'}, S.viewResultBtn)]);
  }

  async saveLecture(args, button, status) {
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = S.savingBtn;
    clear(status);
    try {
      mount(status, await this.saveItem(args));
    } catch (error) {
      mount(status, el('div', {class: 'alert alert-danger'}, errorText(error)));
      button.disabled = false;
    } finally {
      button.textContent = S.saveBtn;
    }
  }

  async save() {
    this.showError(null);
    const errs = validateContent(this.state.content, this.state.parts.length);
    if (errs.length) return this.showError('Nội dung không hợp lệ: ' + errs.slice(0, 3).join('; '));
    try {
      this.progress.setStep(S.stepSaving);
      const message = await this.saveItem({
        kind: this.kind, title: this.titleInput.value.trim(),
        transcript: this.state.transcript, content: JSON.stringify(this.state.content),
        durationsec: this.state.durationSec,
      });
      this.progress.setStep('', null);
      mount(this.errorHost, message);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) { this.showError(errorText(e)); }
  }
}

export function init(root, opts) {
  if (opts.kind === 'savedlecture') {
    mount(root, lectureCards(JSON.parse(root.dataset.lecture)));
    return;
  }
  new App(root, opts);
}
