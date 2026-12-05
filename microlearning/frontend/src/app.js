import { el, mount, clear } from './dom.js';
import { S } from './strings.js';
import { KeyStore } from './keystore.js';
import { decodeAudioBatch, MAX_FILE_BYTES, RecordingBuffer, startMic, UserError, validateAudioBatch } from './audio.js';
import { Pipeline } from './pipeline.js';
import { fullTranscript, groupParts } from './segmenter.js';
import { generateQuiz, GeminiError } from './gemini.js';
import { generateLecture } from './lecture.js';
import { lectureCards } from './lecture_cards.js';
import { createAssessmentSelector, renderAssessmentSummaryNode, renderQuestionBadgesNode } from './assessment_ui.js';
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
    this.practiceModule = opts.practiceModule;
    this.practiceDraftHelp = opts.practiceDraftHelp;
    this.maxSeconds = opts.maxSeconds || MAX_AUDIO_SEC;
    this.rev = opts.rev || '';
    this.keystore = new KeyStore();
    this.wantWebgpu = typeof navigator !== 'undefined' && !!navigator.gpu;
    this.geminiModel = DEFAULT_GEMINI_MODEL;
    this.state = { parts: [], content: null, usage: null, durationSec: 0 };
    this.recordingBuffer = new RecordingBuffer(this.maxSeconds);
    this.render();
    if (this.kind === 'record') window.addEventListener('pagehide', () => this.stopRecording(false));
  }

  render() {
    clear(this.root);
    const persistKey = () => this.keystore.set(this.apiKeyInput.value, this.rememberBox.checked);
    this.apiKeyInput = el('input', { type: 'password', class: 'form-control', id: 'ml-key', autocomplete: 'new-password',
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

    this.assessmentSelector = createAssessmentSelector('ml-app-assess');

    const advanced = el('details', { class: 'mb-3' }, [
      el('summary', {}, S.advanced),
      el('div', { class: 'mt-2' }, [el('label', { class: 'form-label' }, S.modelLabel), this.modelSelect]),
    ]);

    this.processBtn = el('button', { class: 'btn btn-primary', onclick: () => this.onProcess() },
      this.isLecture ? S.lectureProcess : S.processBtn);
    this.cancelBtn = el('button', { class: 'btn btn-outline-secondary ms-2 d-none', onclick: () => this.onCancel() }, S.cancelBtn);

    mount(this.root, [keyCard, sourceCard, titleCard, this.assessmentSelector.node, advanced,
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
    this.recordBtn = el('button', {type: 'button', class: 'btn btn-danger', onclick: () => this.toggleRecord()}, S.startRecord);
    this.recordAgain = el('button', {type: 'button', class: 'btn btn-outline-secondary',
      onclick: () => this.toggleRecord(true)}, S.restartRecord);
    this.recordAgain.hidden = true;
    this.recordStatus = el('div', { class: 'form-text', role: 'status' });
    this.recordHint = `Ghi âm sẽ tự dừng ở phút ${Math.floor(this.maxSeconds / 60)}.`;
    this.recordStatus.textContent = this.recordHint;
    return el('div', { class: 'card mb-3' }, el('div', { class: 'card-body' }, [
      el('div', {class: 'd-flex flex-wrap gap-2'}, [this.recordBtn, this.recordAgain]),
      this.recordStatus,
    ]));
  }

  updateRecordingActions() {
    if (!this.recordBtn) return;
    const recording = !!this.mic;
    const hasRecording = this.recordingBuffer.sampleCount > 0;
    const locked = this.processBtn.disabled || this.micStarting || this.micStopping;
    this.recordBtn.textContent = recording ? S.stopRecord : (hasRecording ? S.resumeRecord : S.startRecord);
    this.recordBtn.classList.toggle('btn-danger', !recording);
    this.recordBtn.classList.toggle('btn-outline-danger', recording);
    this.recordBtn.disabled = locked || (!recording && this.recordingBuffer.full);
    this.recordAgain.hidden = recording || !hasRecording;
    this.recordAgain.disabled = locked;
  }

  async toggleRecord(restart = false) {
    if (this.processBtn.disabled || this.micStarting || (!restart && this.recordBtn.disabled)) return;
    if (this.mic) { await this.stopRecording(); return; }
    this.showError(null);
    this.micStarting = true;
    this.updateRecordingActions();
    try {
      const h = await startMic({ distUrl: this.distUrl, rev: this.rev, onSamples: (s) => {
        if (!this.mic) return;
        this.recordingBuffer.append(s);
        const seconds = Math.floor(this.recordingBuffer.sampleCount / SAMPLE_RATE);
        this.recordStatus.textContent = `Đang ghi ${seconds} giây / ${this.maxSeconds} giây.`;
        if (this.recordingBuffer.full) this.stopRecording(false);
      } });
      if (restart) this.recordingBuffer.reset();
      this.mic = h;
      this.recordStatus.textContent = `Đang ghi từ giây ${Math.floor(this.recordingBuffer.sampleCount / SAMPLE_RATE)}…`;
    } catch (e) { this.showError(errorText(e)); }
    finally {
      this.micStarting = false;
      this.updateRecordingActions();
    }
  }
  async stopRecording(flush = true) {
    if (!this.mic || (flush && this.micStopping)) return;
    const mic = this.mic;
    this.micStopping = true;
    this.updateRecordingActions();
    if (flush) await mic.flush();
    mic.stop();
    this.mic = null;
    this.micStopping = false;
    const seconds = Math.floor(this.recordingBuffer.sampleCount / SAMPLE_RATE);
    const limit = this.recordingBuffer.full ? ' Đã đạt giới hạn thời lượng.' : '';
    this.recordStatus.textContent = `Đã ghi ${seconds} giây.${limit}`;
    this.updateRecordingActions();
  }

  showError(msg) {
    clear(this.errorHost);
    if (msg) mount(this.errorHost, el('div', { class: 'alert alert-danger' }, msg));
  }

  async onProcess() {
    if (this.processBtn.disabled || this.micStarting || this.micStopping) return;
    this.showError(null);
    const apiKey = this.apiKeyInput.value.trim();
    const title = this.titleInput.value.trim();
    const files = this.kind === 'audio' ? Array.from(this.fileInput.files) : [];
    this.geminiModel = this.modelSelect.value;
    if (!apiKey) return this.showError(S.errNoKey);
    if (this.kind === 'audio' && !files.length) return this.showError(S.errNoFile);
    if (this.kind === 'record' && !this.mic && !this.recordingBuffer.sampleCount) return this.showError(S.errNoRecording);
    if (!title) return this.showError(S.errNoTitle);
    this.keystore.set(apiKey, this.rememberBox.checked);

    this.processBtn.disabled = true;
    this.updateRecordingActions();
    try {
      await this.stopRecording();
      if (this.kind === 'record' && !this.recordingBuffer.sampleCount) return this.showError(S.errNoRecording);
      if (this.kind === 'audio') validateAudioBatch(files);
      const likelyModel = this.wantWebgpu ? STT_MODELS.webgpu : STT_MODELS.wasm;
      if (!await confirmDownload(likelyModel)) return this.showError(S.consentDeclined);

      this.controller = new AbortController();
      const signal = this.controller.signal;
      this.cancelBtn.classList.remove('d-none');
      clear(this.resultHost);
      const source = this.kind === 'audio'
        ? await decodeAudioBatch(files, {
          maxSeconds: this.maxSeconds, signal,
          onFile: (index, total, name) => this.progress.setStep(`${S.stepDecode} ${index}/${total} · ${name}`),
        })
        : {chunks: [this.recordingBuffer.toSamples()], sampleCount: this.recordingBuffer.sampleCount};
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
      this.updateRecordingActions();
      this.cancelBtn.classList.add('d-none');
      this.progress.setStep('', null);
    }
  }

  onCancel() { if (this.controller) this.controller.abort(); if (this.state.pipeline) this.state.pipeline.cancel(); }

  async runGemini(apiKey, { previous = null, feedback = '' } = {}) {
    const step = this.isLecture ? S.stepLecture : S.stepGemini;
    const generate = this.isLecture ? generateLecture : generateQuiz;
    this.progress.setStep(step);
    const assessmentConfig = this.assessmentSelector ? this.assessmentSelector.read() : null;
    const { content, usage } = await generate({
      apiKey, model: this.geminiModel, parts: this.state.parts, previous, feedback, assessmentConfig,
      signal: this.controller && this.controller.signal,
      onStage: (label) => this.progress.setStep(label),
      onRetry: (n) => this.progress.setStep(`${step} (thử lại lần ${n})`),
    });
    this.controller?.signal.throwIfAborted();
    this.state.content = content; this.state.usage = usage;
    await this.renderResult();
  }

  /** Vô hiệu hóa nút + đổi chữ sang trạng thái đang chạy trong lúc chờ promise, rồi khôi phục. */
  async withLoading(btn, loadingText, fn) {
    const original = btn.textContent;
    btn.disabled = true;
    btn.textContent = loadingText;
    try { await fn(); }
    finally { btn.disabled = false; btn.textContent = original; }
  }

  async renderResult() {
    const c = this.state.content;
    if (this.isLecture) {
      const heading = el('h2', {class: 'h4 mb-3', tabindex: '-1'}, this.state.title);
      const status = el('div', {class: 'mt-2', role: 'status'});
      const args = {
        kind: this.kind, title: this.state.title, transcript: this.state.transcript || '', content: JSON.stringify(c),
        durationsec: Math.max(1, this.state.durationSec), outputtype: 'lecture',
      };
      const saveBtn = el('button', {type: 'button', class: 'btn btn-success'}, S.saveBtn);
      const saveDraft = this.bindLectureSave(args, saveBtn, status);
      const renderPractice = await this.practiceModule?.renderer({source: 'audio', saveDraft});
      const hint = renderPractice ? el('div', {class: 'form-text'}, this.practiceDraftHelp) : null;
      mount(this.resultHost, [heading, el('div', {class: 'mb-3'}, [saveBtn, hint, status]),
        renderAssessmentSummaryNode(c), ...lectureCards(c, renderPractice)]);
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
      renderAssessmentSummaryNode(c),
      el('p', {}, c.summary.short_summary),
      el('ul', {}, c.summary.main_points.map((p) => el('li', {}, p))),
      ...c.segments.map((seg, i) => el('div', { class: 'card mb-2' }, el('div', { class: 'card-body' }, [
        el('h5', {}, `Phần ${i + 1} (${seg.start_time} - ${seg.end_time})`),
        el('p', {}, seg.segment_summary),
        ...seg.quiz.map((q, j) => el('div', { class: 'border rounded p-2 mb-2' }, [
          renderQuestionBadgesNode(q),
          el('strong', {}, `${j + 1}. ${q.question}`),
          el('ul', { class: 'mb-1 mt-1' }, q.options.map((o) => el('li', {
            class: o === q.correct_answer ? 'text-success fw-semibold' : '',
          }, (o === q.correct_answer ? '✓ ' : '') + o))),
          el('p', { class: 'text-muted small mb-0' }, 'Giải thích: ' + (q.explanation || '')),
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
    return {id, url: this.distUrl.replace(/\/dist\/$/, '/') + 'view.php?' + query};
  }

  savedNotice(url) {
    return el('div', {class: 'alert alert-success'}, [S.savedOk + ' ',
      el('a', {href: url, class: 'alert-link'}, S.viewResultBtn)]);
  }

  bindLectureSave(args, button, status) {
    let pending;
    const save = () => {
      if (pending) return pending;
      button.disabled = true;
      button.textContent = S.savingBtn;
      clear(status);
      pending = this.saveItem(args).then(item => {
        mount(status, this.savedNotice(item.url));
        return item;
      }).catch(error => {
        pending = null;
        button.disabled = false;
        mount(status, el('div', {class: 'alert alert-danger'}, errorText(error)));
        throw error;
      }).finally(() => { button.textContent = S.saveBtn; });
      return pending;
    };
    button.addEventListener('click', () => save().catch(() => {}));
    return save;
  }

  async save() {
    this.showError(null);
    const errs = validateContent(this.state.content, this.state.parts.length);
    if (errs.length) return this.showError('Nội dung không hợp lệ: ' + errs.slice(0, 3).join('; '));
    try {
      this.progress.setStep(S.stepSaving);
      const {url} = await this.saveItem({
        kind: this.kind, title: this.titleInput.value.trim(),
        transcript: this.state.transcript, content: JSON.stringify(this.state.content),
        durationsec: this.state.durationSec,
      });
      this.progress.setStep('', null);
      mount(this.errorHost, this.savedNotice(url));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) { this.showError(errorText(e)); }
  }
}

export async function init(root, opts) {
  if (opts.kind === 'savedlecture') {
    const lecture = JSON.parse(root.dataset.lecture);
    const renderPractice = await opts.practiceModule?.renderer({
      progress: opts.practiceProgress,
      adaptive: opts.adaptiveConfig || null,
    });
    mount(root, [renderAssessmentSummaryNode(lecture), ...lectureCards(lecture, renderPractice)]);
    if (opts.practiceModule?.mountProfile) {
      await opts.practiceModule.mountProfile(root, {
        progress: opts.practiceProgress,
        adaptive: opts.adaptiveConfig || null,
      });
    }
    return;
  }
  new App(root, opts);
}
