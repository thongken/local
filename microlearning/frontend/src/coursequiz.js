import { el, mount, clear } from './dom.js';
import { KeyStore } from './keystore.js';
import { decodeAudioBatch, RecordingBuffer, startMic, validateAudioBatch, validateAudioFile, wavBlob } from './audio.js';
import { Pipeline } from './pipeline.js';
import { fullTranscript, groupParts } from './segmenter.js';
import { planQuizParts } from './quizplan.js';
import { generateQuiz } from './gemini.js';
import { generateLecture } from './lecture.js';
import { audioInfo, previewBar, previewCard, previewQuestion, previewSummary, segmentHeading } from './preview.js';
import { createAssessmentSelector, renderAssessmentSummaryNode, renderQuestionBadgesNode } from './assessment_ui.js';
import { callAjax } from './ajax.js';
import { confirmDownload, onReadyEvent } from './modelmanager.js';
import { ProgressView } from './progress.js';
import { DEFAULT_GEMINI_MODEL, SAMPLE_RATE } from './config.js';
import { S } from './strings.js';

const MODEL = 'onnx-community/whisper-base';
const button = (label, fn, style = 'primary') => el('button', {type: 'button', class: `btn btn-${style}`, onclick: fn}, label);
const field = (label, input) => el('div', {class: 'mb-3'}, [
  el('label', {class: 'form-label fw-semibold', for: input.id}, label), input,
]);
const sourceGroup = (title, children) => el('fieldset', {class: 'mb-3'}, [
  el('legend', {class: 'form-label fw-bold fs-6'}, title), ...children,
]);

const VERDICT = {
  pass: ['success', 'Khớp với nguồn'],
  fail: ['danger', 'Cần xem lại'],
  unsure: ['secondary', 'Chưa kiểm tra được'],
};

/** Nhãn kết quả kiểm chéo của một câu hỏi (null nếu chưa kiểm chéo). */
function verifyBadge(question) {
  const result = question.verification;
  if (!result || typeof result !== 'object') return null;
  const [tone, label] = VERDICT[result.verdict] || VERDICT.unsure;
  const issues = (Array.isArray(result.issues) ? result.issues : []).filter(Boolean).join(' ');
  return el('p', {class: 'small mb-1'}, [
    el('span', {class: `badge bg-${tone} text-bg-${tone} me-1`}, label),
    result.verdict === 'pass' && result.evidence
      ? el('span', {class: 'text-muted fst-italic'}, `Bằng chứng: “${result.evidence}”`)
      : (issues ? el('span', {class: `text-${tone}`}, issues) : null),
  ]);
}

function verifyBanner(draft) {
  const v = draft.verification;
  if (!v || typeof v !== 'object') return null;
  return el('div', {class: `alert alert-${v.failed ? 'warning' : 'success'}`}, [
    `Đã kiểm chéo bằng ${v.model}: ${v.passed}/${v.checked} câu khớp với nguồn, ${v.failed} câu cần xem lại, ${v.unsure} câu chưa kiểm tra được.`,
    v.same_model_as_generator ? el('div', {class: 'small'}, 'Model kiểm tra trùng model sinh nội dung nên độ tin cậy thấp hơn.') : null,
  ]);
}

/** Bỏ kết quả kiểm chéo cũ trước khi gửi lại cho Gemini để sinh lại. */
function withoutVerification(draft) {
  if (!draft) return draft;
  const {verification, ...rest} = draft;
  return {...rest, segments: (draft.segments || []).map(segment => ({
    ...segment,
    quiz: (segment.quiz || []).map(({verification: omitted, ...question}) => question),
  }))};
}

class CourseQuiz {
  constructor(root, opts, lectureEditor) {
    this.root = root; this.opts = opts; this.key = new KeyStore();
    this.isLecture = opts.outputType === 'lecture';
    this.lectureEditor = lectureEditor;
    this.editingLecture = false;
    this.processLabel = this.isLecture ? 'Tạo bản nháp bài giảng' : 'Sinh câu hỏi';
    this.recordingBuffer = new RecordingBuffer(opts.maxSeconds);
    this.recording = false;
    this.busy = false;
    this.created = null; this.quizDraft = null; this.parts = null; this.transcript = null;
    this.onUnload = event => {
      if (this.busy || this.recording || this.micStarting) { event.preventDefault(); event.returnValue = ''; }
    };
    window.addEventListener('beforeunload', this.onUnload);
    window.addEventListener('pagehide', () => {
      this.stopRecording(false);
      this.mic?.stop();
      this.mic = null;
      this.cancelTranscription();
    });
    this.render();
    if (this.opts.kind === 'record') queueMicrotask(() => this.startMicMonitor());
  }

  render() {
    this.title = el('input', {id: 'ml-quiz-title', class: 'form-control', type: 'text', maxlength: 255,
      placeholder: this.isLecture ? 'Ví dụ: Bài 1 — Nhập môn' : 'Ví dụ: Trắc nghiệm — Bài 1'});
    this.count = el('input', {id: 'ml-quiz-count', class: 'form-control', type: 'number', min: 1, max: 30, value: 10});
    this.apiKey = el('input', {id: 'ml-quiz-key', class: 'form-control', type: 'password', autocomplete: 'new-password', value: this.key.get()});
    this.remember = el('input', {id: 'ml-quiz-remember', type: 'checkbox', class: 'form-check-input', checked: this.key.isRemembered()});
    this.note = el('textarea', {id: 'ml-quiz-note', class: 'form-control', rows: 3, maxlength: 1000, placeholder: S.feedbackPlaceholder});
    const persist = () => this.key.set(this.apiKey.value, this.remember.checked);
    this.apiKey.addEventListener('input', persist); this.remember.addEventListener('change', persist);
    this.progressHost = el('div', {class: 'mb-3', role: 'status', 'aria-live': 'polite'});
    this.progress = new ProgressView(this.progressHost);
    this.error = el('div', {role: 'alert', tabindex: '-1'});
    this.result = el('div', {class: 'ml-preview', 'aria-live': 'polite'});
    this.process = button(this.processLabel, () => this.run());
    this.cancel = button('Hủy xử lý', () => this.controller?.abort(), 'outline-secondary');
    this.cancel.classList.add('d-none');
    const sourceCard = this.opts.kind === 'audio' ? this.audioCard() : this.recordCard();
    this.assessmentSelector = createAssessmentSelector('ml-course-assess');
    this.form = el('form', {class: 'card shadow-sm mb-3'}, el('div', {class: 'card-body'}, [
      field(this.isLecture ? 'Tiêu đề' : 'Tên bài trắc nghiệm', this.title),
      field(this.isLecture ? 'Yêu cầu thêm cho bài giảng (không bắt buộc)' : 'Yêu cầu AI chỉnh sửa lại tóm tắt & quiz', this.note),
      this.isLecture ? null : el('div', {class: 'col-md-4'}, field('Số câu hỏi (1–30)', this.count)),
      this.assessmentSelector.node,
      sourceCard,
      field(S.apiKeyLabel, this.apiKey),
      el('div', {class: 'form-text'}, 'Khi kiểm chéo, khóa được gửi qua Moodle đến dịch vụ kiểm chéo.'),
      el('div', {class: 'form-check mt-2 mb-3'}, [this.remember,
        el('label', {class: 'form-check-label', for: this.remember.id}, S.rememberKey)]),
      el('div', {class: 'd-flex gap-2'}, [this.process, this.cancel]),
    ]));
    this.form.addEventListener('submit', event => { event.preventDefault(); this.run(); });
    mount(this.root, [this.form, this.error, this.progressHost, this.result]);
  }

  audioCard() {
    this.source = el('select', {id: 'ml-quiz-source', class: 'form-select'}, [
      el('option', {value: ''}, 'Tải tệp audio mới'),
      ...(this.opts.sources || []).map(item => el('option', {value: item.id}, item.label)),
    ]);
    this.file = el('input', {id: 'ml-quiz-file', type: 'file', class: 'form-control', accept: '.mp3,.wav,.m4a,.ogg', multiple: ''});
    const selected = el('ol', {class: 'small mt-2 mb-1', 'aria-live': 'polite'});
    this.clearFile = button('Bỏ chọn tệp', () => {
      this.file.value = '';
      this.file.dispatchEvent(new Event('change'));
    }, 'outline-secondary');
    this.clearFile.hidden = true;
    const fileField = el('div', {class: 'mb-3'}, [field(S.chooseFile, this.file), selected, this.clearFile]);
    this.source.addEventListener('change', () => {
      this.requestSignature = null;
      fileField.classList.toggle('d-none', !!this.source.value);
    });
    this.file.addEventListener('change', () => {
      this.requestSignature = null;
      this.showError('');
      const files = Array.from(this.file.files);
      this.clearFile.hidden = !files.length;
      mount(selected, files.map(file => el('li', {}, file.name)));
      if (!files.length) return;
      try {
        this.validateUploads(files);
        if (!this.title.value.trim()) {
          this.title.value = (this.isLecture ? 'Bài giảng — ' : 'Trắc nghiệm — ') + files[0].name.replace(/\.[^.]+$/, '');
        }
      } catch (error) { this.showError(error.message); }
    });
    return el('div', {class: 'mb-3'}, [field('Nguồn audio', this.source), fileField,
      el('p', {class: 'form-text'}, `Các tệp MP3, WAV, M4A, OGG được xử lý theo thứ tự trong danh sách. Tối đa ${this.opts.maxFiles} tệp, tổng ${Math.floor(this.opts.maxFileBytes / 1024 / 1024)} MB và ${Math.floor(this.opts.maxSeconds / 60)} phút.`),
      el('p', {class: 'form-text'}, 'Có thể chọn bất kỳ audio hợp lệ trong các tài nguyên File của khóa học, kể cả tệp đính kèm không phải file chính.'),
    ]);
  }

  recordCard() {
    this.record = button(S.startRecord, () => this.toggleMic(), 'danger');
    this.recordAgain = button(S.restartRecord, () => this.toggleMic(true), 'outline-secondary');
    this.recordAgain.hidden = true;
    this.micLabel = el('span', {class: 'ml-mic-label'}, 'Đang yêu cầu quyền truy cập micro…');
    this.micMeter = el('div', {class: 'ml-mic-meter', role: 'meter', 'aria-label': 'Mức âm thanh micro',
      'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': 0},
      el('div', {class: 'ml-mic-meter-fill'}));
    this.micMeterFill = this.micMeter.firstChild;
    this.micIndicator = el('div', {class: 'ml-mic-indicator', role: 'status', 'aria-live': 'polite'}, [
      el('span', {class: 'ml-mic-dot', 'aria-hidden': 'true'}), this.micLabel,
    ]);
    this.recordStatus = el('p', {class: 'form-text mb-2', role: 'status'}, 'Đang kết nối micro…');
    this.process.disabled = true;
    return sourceGroup('Ghi âm trực tiếp', [this.micIndicator, this.micMeter,
      this.recordStatus, el('div', {class: 'd-flex flex-wrap gap-2'}, [this.record, this.recordAgain]),
      el('p', {class: 'form-text mt-2'}, `Sau khi dừng ghi âm, bấm “${this.processLabel}”.`)]);
  }

  setMicState(state, label) {
    this.micIndicator?.classList.toggle('is-recording', state === 'recording');
    this.micIndicator?.classList.toggle('is-error', state === 'error');
    if (this.micLabel) this.micLabel.textContent = label;
    if (state !== 'recording' && this.micMeterFill) {
      this.micMeterFill.style.width = '0%';
      this.micMeter?.setAttribute('aria-valuenow', '0');
    }
  }

  updateMicMeter(samples) {
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    const level = Math.min(100, Math.round(Math.sqrt(sum / Math.max(1, samples.length)) * 1200));
    this.micMeterFill.style.width = level + '%';
    this.micMeter.setAttribute('aria-valuenow', String(level));
  }

  async startMicMonitor() {
    if (this.mic || this.micStarting) return;
    this.micStarting = true;
    this.record.disabled = true;
    this.setMicState('idle', 'Đang yêu cầu quyền truy cập micro…');
    try {
      this.mic = await startMic({distUrl: this.opts.distUrl, rev: this.opts.rev,
        onSamples: samples => this.handleMicSamples(samples)});
      this.setMicState('recording', 'Micro đang hoạt động');
      this.recordStatus.textContent = 'Micro sẵn sàng. Nhấn “Bắt đầu ghi âm” khi bạn muốn ghi.';
    } catch (error) {
      this.setMicState('error', 'Không truy cập được micro');
      this.showError(error.message);
    } finally {
      this.micStarting = false;
      this.updateRecordControls();
    }
  }

  handleMicSamples(samples) {
    this.updateMicMeter(samples);
    if (!this.recording) return;
    const part = this.recordingBuffer.append(samples);
    if (part.length && this.recordingPreparation?.feeding) this.pipeline.feed(part);
    this.recordStatus.textContent = `Đang ghi ${Math.floor(this.recordingBuffer.sampleCount / SAMPLE_RATE)} giây / ${this.opts.maxSeconds} giây.`;
    if (this.recordingBuffer.full) this.stopRecording(false);
  }

  updateRecordControls() {
    if (this.opts.kind !== 'record') return;
    const hasRecording = this.recordingBuffer.sampleCount > 0;
    const locked = this.busy || !!this.quizDraft || !!this.created || this.micStarting || this.micStopping;
    this.record.textContent = this.recording ? S.stopRecord : (hasRecording ? S.resumeRecord : S.startRecord);
    this.record.disabled = locked || (!this.recording && this.recordingBuffer.full);
    this.recordAgain.hidden = this.recording || !hasRecording;
    this.recordAgain.disabled = locked;
    this.process.disabled = locked || this.recording || !hasRecording;
  }

  async startPipeline() {
    const pipeline = new Pipeline({
      createWorker: name => new Worker(this.opts.distUrl + name + '.worker.js?v=' + this.opts.rev, {type: 'module'}),
      distUrl: this.opts.distUrl, models: {webgpu: MODEL, wasm: MODEL}, wantWebgpu: !!navigator.gpu,
      maxSamples: this.opts.maxSeconds * SAMPLE_RATE,
      onEvent: event => {
        if (event.type === 'download') this.progress.setStep(S.stepDownload, event.total ? event.loaded / event.total : null);
        if (event.type === 'item') this.progress.setStep(S.stepTranscribe, event.done / Math.max(1, event.total));
      },
    });
    this.pipeline = pipeline;
    const {device, model} = await pipeline.start();
    this.pipelineDevice = device;
    onReadyEvent(model);
  }

  prepareRecordingTranscription() {
    const controller = new AbortController();
    const preparation = {controller, feeding: false};
    this.recordingPreparation = preparation;
    preparation.ready = (async () => {
      if (!await confirmDownload(MODEL)) throw new Error(S.consentDeclined);
      controller.signal.throwIfAborted();
      await this.startPipeline();
      controller.signal.throwIfAborted();
      this.recordingBuffer.chunks.forEach(samples => this.pipeline.feed(samples));
      preparation.feeding = true;
    })();
    preparation.ready.catch(error => {
      if (this.recordingPreparation !== preparation || this.busy) return;
      this.cancelTranscription();
      this.progress.setStep('', null);
      this.showError(error.message);
    });
  }

  cancelTranscription() {
    this.recordingPreparation?.controller.abort();
    this.recordingPreparation = null;
    this.pipeline?.cancel();
    this.pipeline = null;
  }

  async toggleMic(restart = false) {
    if (this.busy || this.quizDraft || this.created || this.micStarting || this.micStopping) return;
    if (this.recording) { await this.stopRecording(); return; }
    if (!this.mic) {
      await this.startMicMonitor();
      if (!this.mic) return;
    }
    this.micStarting = true;
    this.updateRecordControls();
    try {
      // Audio buffered by the level monitor while paused belongs to neither segment.
      await this.mic.flush();
      if (!this.mic) return;
      if (restart) {
        this.cancelTranscription();
        this.progress.setStep('', null);
        this.recordingBuffer.reset();
      }
      if (this.recordingBuffer.full) return;
      this.showError('');
      this.requestSignature = null;
      this.recording = true;
      this.recordStatus.textContent = `Đang ghi ${Math.floor(this.recordingBuffer.sampleCount / SAMPLE_RATE)} giây…`;
      this.setMicState('recording', 'Micro đang hoạt động · ĐANG GHI');
      if (!this.recordingPreparation) this.prepareRecordingTranscription();
    } finally {
      this.micStarting = false;
      this.updateRecordControls();
    }
  }

  async stopRecording(flush = true) {
    if (!this.recording || (flush && this.micStopping)) return;
    this.micStopping = true;
    this.updateRecordControls();
    if (flush) await this.mic?.flush();
    // Keep the active transcription pipeline open so recording can resume at the same timestamp.
    this.recording = false;
    this.micStopping = false;
    const seconds = Math.floor(this.recordingBuffer.sampleCount / SAMPLE_RATE);
    const limit = this.recordingBuffer.full ? ' Đã đạt giới hạn thời lượng.' : '';
    this.recordStatus.textContent = `Đã ghi ${seconds} giây.${limit} Bạn có thể tiếp tục, ghi lại hoặc bấm “${this.processLabel}”.`;
    if (this.mic) this.setMicState('recording', 'Micro sẵn sàng');
    this.updateRecordControls();
  }

  showError(message) {
    mount(this.error, message ? el('div', {class: 'alert alert-danger'}, message) : []);
    if (message) this.error.focus();
  }

  lock(value) {
    const locked = value || !!this.quizDraft || !!this.created;
    this.form.querySelectorAll('input,select,textarea,button').forEach(input => { input.disabled = locked; });
    if (!value && this.quizDraft && !this.created) {
      if (this.isLecture) this.note.disabled = false;
      this.apiKey.disabled = this.remember.disabled = false;
      this.assessmentSelector?.node?.querySelectorAll('input,select').forEach(input => { input.disabled = false; });
    }
    this.cancel.disabled = false;
    this.cancel.classList.toggle('d-none', !value);
  }

  validateUploads(files) {
    validateAudioBatch(files, this.opts.maxFileBytes, this.opts.maxFiles);
    files.forEach(file => validateAudioFile(file, this.opts.maxFileBytes));
  }

  async sourceFiles(signal) {
    if (!this.source?.value) {
      const files = Array.from(this.file.files);
      this.validateUploads(files);
      return files;
    }
    const item = this.opts.sources.find(item => String(item.id) === this.source.value);
    const url = new URL(this.opts.sourceUrl);
    Object.entries({courseid: this.opts.courseid, fileid: item.id, sesskey: this.opts.sesskey})
      .forEach(([key, value]) => url.searchParams.set(key, value));
    this.progress.setStep('Đang đọc audio từ khóa học');
    const response = await fetch(url, {credentials: 'same-origin', signal, cache: 'no-store'});
    if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
      throw new Error('Không đọc được file nguồn. Hãy tải lại trang để kiểm tra quyền và danh sách file.');
    }
    const file = new File([await response.blob()], item.filename, {type: item.mimetype, lastModified: 0});
    validateAudioFile(file, this.opts.maxFileBytes);
    return [file];
  }

  async prepare(files, duration, title, count, signal) {
    const fileSignatures = files.map(file => [file.name, file.size, file.lastModified]);
    const signature = JSON.stringify([this.source?.value || '', fileSignatures, duration, title, count]);
    if (this.requestSignature !== signature) {
      this.requestSignature = signature;
      this.requestKey = [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, '0')).join('');
    }
    const data = new FormData();
    Object.entries({courseid: this.opts.courseid, section: this.opts.section, beforemod: this.opts.beforemod,
      kind: this.opts.kind, title, questioncount: count, durationsec: duration, requestkey: this.requestKey,
      sourcefileid: this.source?.value || 0, sesskey: this.opts.sesskey}).forEach(([key, value]) => data.append(key, value));
    if (!this.source?.value) {
      data.append('filecount', files.length);
      const field = files.length === 1 ? 'source' : 'source[]';
      files.forEach(file => data.append(field, file));
    }
    this.progress.setStep('Đang kiểm tra nguồn audio với Moodle');
    const response = await fetch(this.opts.prepareUrl, {method: 'POST', body: data, credentials: 'same-origin', signal});
    let result;
    try { result = await response.json(); }
    catch { throw new Error('Moodle không nhận được file. Kiểm tra giới hạn upload của PHP hoặc đăng nhập lại.'); }
    if (!response.ok || !result.requestid) {
      throw new Error(result.message || result.error?.message || (typeof result.error === 'string' ? result.error : '') || 'Không chuẩn bị được bài trắc nghiệm.');
    }
    return result;
  }

  async run() {
    if (this.busy || this.created || this.quizDraft || this.micStarting || this.micStopping) return;
    if (this.opts.kind === 'record' && this.recording) {
      this.showError(`Hãy bấm “Dừng ghi âm” trước khi bấm “${this.processLabel}”.`);
      return;
    }
    this.showError('');
    const title = this.title.value.trim(), count = Number(this.count.value), apiKey = this.apiKey.value.trim();
    if (!title) return this.showError(this.isLecture ? 'Hãy nhập tên bài giảng.' : 'Hãy nhập tên bài trắc nghiệm.');
    if (!Number.isInteger(count) || count < 1 || count > 30) return this.showError('Số câu hỏi phải từ 1 đến 30.');
    if (!apiKey) return this.showError(S.errNoKey);
    this.key.set(apiKey, this.remember.checked);
    this.busy = true; this.lock(true); clear(this.result);
    const processingStartedAt = performance.now();
    this.pipelineMetrics = null;
    this.controller = new AbortController();
    const signal = this.controller.signal;
    const abortTranscription = () => this.cancelTranscription();
    signal.addEventListener('abort', abortTranscription, {once: true});
    try {
      let files = [];
      let source;
      if (this.opts.kind === 'audio') {
        files = await this.sourceFiles(signal);
        source = await decodeAudioBatch(files, {
          maxSeconds: this.opts.maxSeconds, maxBytes: this.opts.maxFileBytes, signal,
          onFile: (index, total, name) => this.progress.setStep(`Đang đọc audio ${index}/${total} · ${name}`),
        });
      } else {
        if (!this.recordingBuffer.sampleCount) throw new Error(S.errNoRecording);
        source = this.recordingBuffer;
      }
      const durationExact = source.sampleCount / SAMPLE_RATE;
      const duration = Math.max(1, Math.ceil(durationExact));
      signal.throwIfAborted();
      if (this.recordingPreparation) await this.recordingPreparation.ready;
      if (!this.pipeline) {
        if (!await confirmDownload(MODEL)) throw new Error(S.consentDeclined);
        signal.throwIfAborted();
        await this.startPipeline();
        const step = SAMPLE_RATE * 4;
        for (const samples of source.chunks) {
          for (let offset = 0; offset < samples.length; offset += step) {
            signal.throwIfAborted();
            this.pipeline.feed(samples.subarray(offset, offset + step));
          }
        }
      }
      signal.throwIfAborted();
      const items = await this.pipeline.finish();
      signal.throwIfAborted();
      if (!items.length) throw new Error(S.errNoSpeech);
      this.pipelineMetrics = this.pipeline.getMetrics();
      
      this.parts = planQuizParts(groupParts(items), count);
      this.transcript = fullTranscript(items);
      this.questionCount = count;
      this.pendingQuiz = {files, duration, title, count};
      this.progress.setStep(this.isLecture ? 'Đang soạn bài giảng bằng Gemini' : S.stepGemini);
      const geminiStartedAt = performance.now();
      const generate = this.isLecture ? generateLecture : generateQuiz;
      const assessmentConfig = this.assessmentSelector ? this.assessmentSelector.read() : null;
      const generated = await generate({apiKey, model: DEFAULT_GEMINI_MODEL,
        parts: this.parts, questionCount: this.questionCount, feedback: this.note.value.trim(), assessmentConfig, signal,
        onStage: label => this.progress.setStep(label),
        onRetry: attempt => this.progress.setStep(`Đang ${this.isLecture ? 'soạn bài giảng' : 'tạo câu hỏi'} (thử lại lần ${attempt})`)});
      this.geminiElapsedMs = performance.now() - geminiStartedAt;
      
      signal.throwIfAborted();
      this.logProcessingMetrics({
        processingMs: performance.now() - processingStartedAt,
        audioDurationSec: durationExact,
        usage: generated.usage,
        parts: this.parts.length,
        questions: this.questionCount,
      });
      this.quizDraft = generated.content;
      this.renderDraft();
    } catch (error) {
      this.showError(error.name === 'AbortError' ? 'Đã hủy xử lý.' : error.message || String(error));
    } finally {
      signal.removeEventListener('abort', abortTranscription);
      this.cancelTranscription();
      this.busy = false; this.lock(false); this.process.disabled = !!this.created || !!this.quizDraft;
      this.updateRecordControls();
      this.progress.setStep('', null);
    }
  }

  logProcessingMetrics({processingMs, audioDurationSec, usage, parts, questions}) {
    const metrics = {
      'Loại': this.opts.kind === 'audio' ? 'Audio to quiz' : 'Record to quiz',
      'Thời lượng audio (s)': Number(audioDurationSec.toFixed(3)),
      'Tổng thời gian xử lý (s)': Number((processingMs / 1000).toFixed(3)),
      'Thời gian STT (cộng dồn, s)': Number(((this.pipelineMetrics?.sttMs || 0) / 1000).toFixed(3)),
      'Thời gian VAD (cộng dồn, s)': Number(((this.pipelineMetrics?.vadMs || 0) / 1000).toFixed(3)),
      'Thời gian Gemini (s)': Number(((this.geminiElapsedMs || 0) / 1000).toFixed(3)),
      'Số chunk xử lý thành công': `${this.pipelineMetrics?.chunksSuccessful || 0} / ${this.pipelineMetrics?.chunksTotal || 0}`,
      'Số phần / số câu hỏi': `${parts} / ${questions}`,
      'Token input': usage?.prompt || 0,
      'Token output': usage?.output || 0,
      'Tổng token': usage?.total || 0,
      'Thiết bị STT': this.pipelineDevice || 'unknown',
      'Model Gemini': DEFAULT_GEMINI_MODEL,
    };
    console.group(`Microlearning performance — ${metrics['Loại']}`);
    console.table(metrics);
    console.log('Dữ liệu thống kê dạng JSON:', metrics);
    console.groupEnd();
    this.processingMetrics = metrics;
    this.elapsed = processingMs / 1000;
  }

  renderDraft(notice = '') {
    if (this.isLecture) return this.renderLectureDraft(notice);
    this.process.classList.add('d-none');
    this.cancel.classList.add('d-none');
    const draft = this.quizDraft;
    const count = draft.segments.reduce((n, part) => n + part.quiz.length, 0);
    this.saveLabel = 'Lưu thành bài Trắc nghiệm Moodle (' + count + ')';
    this.saveBtn2 = button(this.saveLabel, () => this.saveToMoodle(), 'success');
    this.retryBtn2 = button('Tạo lại', () => this.generateFromParts(null, ''), 'sm btn-outline-secondary');
    this.startOverBtn = button('Làm lại từ đầu', () => this.resetAll(), 'sm btn-outline-danger');
    this.verifyBtn = this.verifyButton();
    this.preview = previewBar({
      heading: 'Xem trước tóm tắt & câu hỏi đã tạo (chưa lưu vào khóa học)',
      actions: [this.verifyBtn, this.saveBtn2],
      metadata: audioInfo(this.opts.kind, this.pendingQuiz.duration, draft.segments.length, this.elapsed),
      refine: feedback => this.generateFromParts(draft, feedback),
      extras: [this.retryBtn2, this.startOverBtn],
      notice,
    });
    this.regenBtn2 = this.preview.submit;
    const segments = draft.segments.map((seg, index) => previewCard(segmentHeading(seg, index), [
      el('p', {class: 'ml-lecture-text'}, seg.segment_summary),
      ...seg.quiz.map((q, i) => previewQuestion(q, i, {verification: verifyBadge(q)})),
    ]));
    mount(this.result, [this.preview.panel, renderAssessmentSummaryNode(draft), verifyBanner(draft),
      previewSummary(draft.summary), ...segments]);
    this.preview.panel.scrollIntoView({behavior: 'smooth', block: 'nearest'});
  }

  renderLectureDraft(notice = '') {
    this.process.classList.add('d-none');
    this.cancel.classList.add('d-none');
    this.note.disabled = false;
    const draft = this.quizDraft;
    const {strings} = this.lectureEditor;
    const summary = previewCard('Tóm tắt (bản nháp, chưa công bố)', [
      el('p', {class: 'ml-lecture-text'}, draft.summary.short_summary),
      el('ul', {}, draft.summary.main_points.map(point => el('li', {}, point))),
    ]);
    const segments = draft.segments.map(segment => {
      const lesson = segment.lesson || {};
      const children = [el('p', {class: 'ml-lecture-text'}, lesson.teaching_text || segment.segment_summary)];
      if (lesson.key_takeaways?.length) children.push(el('h4', {class: 'h6'}, 'Ý chính'),
        el('ul', {}, lesson.key_takeaways.map(point => el('li', {}, point))));
      if (Array.isArray(lesson.examples) && lesson.examples.length) children.push(el('h4', {class: 'h6'}, 'Ví dụ'),
        el('ul', {}, lesson.examples.map(example => el('li', {class: 'ml-lecture-text'}, [
          el('strong', {}, example.title || 'Ví dụ'), ': ' + (example.explanation || ''),
        ]))));
      if (segment.exercises?.length) children.push(el('h4', {class: 'h6'}, 'Bài tập'),
        el('ol', {class: 'ps-3'}, segment.exercises.map(exercise => el('li', {class: 'mb-2'}, [
          el('p', {class: 'ml-lecture-text'}, exercise.instruction),
          el('p', {class: 'text-muted small ml-lecture-text'}, 'Đáp án mong đợi: ' + exercise.expected_answer),
          el('p', {class: 'text-muted small ml-lecture-text'}, 'Lời giải: ' + exercise.solution),
        ]))));
      if (Array.isArray(segment.quiz) && segment.quiz.length) children.push(el('h4', {class: 'h6'}, 'Câu hỏi ôn tập'),
        el('ol', {class: 'ps-3'}, segment.quiz.map(question => el('li', {class: 'mb-2'}, [
          renderQuestionBadgesNode(question),
          el('p', {class: 'fw-semibold'}, question.question),
          verifyBadge(question),
          el('ol', {type: 'A', class: 'mb-2'}, (Array.isArray(question.options) ? question.options : []).map(option => el('li', {
            class: option === question.correct_answer ? 'text-success fw-semibold' : '',
          }, option))),
          el('p', {class: 'text-success'}, 'Đáp án đúng: ' + question.correct_answer),
          el('p', {class: 'text-muted small ml-lecture-text'}, question.explanation),
        ]))));
      return previewCard(`Phần ${segment.segment_index} (${segment.start_time}–${segment.end_time})`, [
        el('p', {class: 'fw-semibold'}, lesson.title || segment.segment_summary),
        el('p', {class: 'text-muted ml-lecture-text'}, segment.segment_summary), ...children,
      ]);
    });
    this.editLectureBtn = button(strings.lectureeditbutton, () => this.openLectureEditor(), 'outline-primary');
    this.saveBtn2 = button(strings.savelecture, () => this.saveToMoodle(), 'success');
    this.retryBtn2 = button(S.retryBtn, () => this.generateFromParts(null, ''), 'outline-secondary');
    this.regenBtn2 = button(S.regenBtn, () => this.generateFromParts(draft, this.note.value.trim()), 'outline-primary');
    this.startOverBtn = button('Làm lại từ đầu', () => this.resetAll(), 'outline-danger');
    this.verifyBtn = this.verifyButton();
    const actions = el('div', {class: 'd-flex flex-wrap gap-2 mb-3'}, [
      this.editLectureBtn, this.saveBtn2, this.verifyBtn, this.retryBtn2, this.regenBtn2, this.startOverBtn,
    ]);
    mount(this.result, [notice ? el('p', {class: 'alert alert-success'}, notice) : null, actions,
      renderAssessmentSummaryNode(draft), verifyBanner(draft), summary, ...segments]);
    actions.scrollIntoView({behavior: 'smooth', block: 'nearest'});
  }

  openLectureEditor() {
    if (this.busy || this.editingLecture || this.created || !this.quizDraft) return;
    this.editingLecture = true;
    this.showError('');
    this.note.disabled = true;
    const {editor, strings} = this.lectureEditor;
    const closeEditor = updated => {
      if (updated) this.quizDraft = updated;
      this.editingLecture = false;
      this.renderLectureDraft(updated ? strings.lectureeditapplied : '');
      this.editLectureBtn.focus();
    };
    editor.open(this.result, this.quizDraft, strings, closeEditor, () => closeEditor(), {requireLectureFields: true});
  }

  setDraftBusy(value, activeBtn, busyLabel) {
    if (value) {
      this.activeControls = Array.from(this.result.querySelectorAll('button:enabled, input:enabled'));
      this.activeControls.forEach(control => { control.disabled = true; });
      if (activeBtn) activeBtn.textContent = busyLabel;
    } else {
      this.activeControls?.forEach(control => { control.disabled = false; });
    }
  }

  /** Nút kiểm chéo: chỉ chạy khi giảng viên bấm, để không tốn token ngoài ý muốn. */
  verifyButton() {
    const unavailable = !this.opts.verifyUrl || !this.parts?.length;
    const btn = button('Kiểm chéo bằng AI', () => this.verifyDraft(), 'outline-primary');
    if (unavailable) {
      btn.disabled = true;
      btn.title = 'Cần cài plugin local_pdfquiz và dịch vụ Python để kiểm chéo.';
    }
    return btn;
  }

  async verifyDraft() {
    if (this.busy || this.editingLecture || this.created || !this.quizDraft || !this.opts.verifyUrl) return;
    this.busy = true; this.showError('');
    this.setDraftBusy(true, this.verifyBtn, 'Đang kiểm chéo…');
    try {
      const data = new FormData();
      data.append('sesskey', this.opts.sesskey);
      data.append('courseid', this.opts.courseid);
      data.append('content', JSON.stringify(this.quizDraft));
      // Nguồn đối chiếu là transcript của đúng phần đó, nên model kiểm tra không phải đọc cả bài.
      data.append('sources', JSON.stringify(this.parts.map(part => part.text)));
      data.append('apikey', this.apiKey.value.trim());
      const response = await fetch(this.opts.verifyUrl, {method: 'POST', body: data, credentials: 'same-origin'});
      let result;
      try { result = await response.json(); }
      catch { throw new Error('Dịch vụ kiểm chéo không trả về dữ liệu hợp lệ. Kiểm tra dịch vụ Python và plugin local_pdfquiz.'); }
      if (!response.ok || !result.content) {
        throw new Error(result.message || result.error?.message || (typeof result.error === 'string' ? result.error : '') || 'Kiểm chéo không thành công.');
      }
      this.quizDraft = result.content;
      this.busy = false;
      this.renderDraft('Đã kiểm chéo câu hỏi với nguồn audio.');
    } catch (error) {
      this.showError(error.message);
      this.setDraftBusy(false);
      this.verifyBtn.textContent = 'Kiểm chéo bằng AI';
    } finally {
      this.busy = false;
    }
  }

  async generateFromParts(previous, feedback) {
    if (this.busy || this.editingLecture || this.created || !this.quizDraft) return;
    if (!this.apiKey.value.trim()) return this.showError(S.errNoKey);
    this.busy = true; this.showError('');
    const activeBtn = previous ? this.regenBtn2 : this.retryBtn2;
    const busyLabel = previous ? S.regeneratingBtn : S.retryingBtn;
    const normalLabel = activeBtn.textContent;
    this.setDraftBusy(true, activeBtn, busyLabel);
    this.controller = new AbortController();
    const signal = this.controller.signal;
    try {
      this.progress.setStep(this.isLecture ? 'Đang soạn bài giảng bằng Gemini' : S.stepGemini);
      const generate = this.isLecture ? generateLecture : generateQuiz;
      const assessmentConfig = this.assessmentSelector ? this.assessmentSelector.read() : null;
      const generated = await generate({apiKey: this.apiKey.value.trim(), model: DEFAULT_GEMINI_MODEL,
        parts: this.parts, questionCount: this.questionCount, previous: withoutVerification(previous), feedback, assessmentConfig, signal,
        onStage: label => this.progress.setStep(label),
        onRetry: attempt => this.progress.setStep(`Đang ${this.isLecture ? 'soạn bài giảng' : 'tạo câu hỏi'} (thử lại lần ${attempt})`)});
      signal.throwIfAborted();
      this.quizDraft = generated.content;
      this.renderDraft(previous ? 'AI đã cập nhật nội dung.' : 'Đã tạo lại nội dung.');
    } catch (error) {
      this.showError(error.name === 'AbortError' ? 'Đã hủy xử lý.' : error.message || String(error));
      this.setDraftBusy(false);
      activeBtn.textContent = normalLabel;
    } finally {
      this.busy = false; this.progress.setStep('', null);
    }
  }

  async saveToMoodle() {
    if (this.busy || this.editingLecture || this.created || !this.quizDraft) return;
    this.busy = true; this.showError('');
    this.setDraftBusy(true, this.saveBtn2, this.isLecture ? 'Đang công bố…' : S.savingBtn);
    this.generated = {transcript: this.transcript, content: JSON.stringify(this.quizDraft)};
    try {
      if (!this.requestid) {
        const {duration, title, count} = this.pendingQuiz;
        let {files} = this.pendingQuiz;
        if (!files.length) {
          const file = new File([wavBlob(this.recordingBuffer.toSamples())], 'recording.wav', {type: 'audio/wav', lastModified: 0});
          validateAudioFile(file, this.opts.maxFileBytes);
          files = [file];
        }
        const prepared = await this.prepare(files, duration, title, count, new AbortController().signal);
        if (prepared.quiz) { this.showCreated(prepared.quiz); return; }
        this.requestid = prepared.requestid;
      }
      await this.save();
    } catch (error) {
      this.showError(error.message);
      this.setDraftBusy(false);
      this.saveBtn2.textContent = this.isLecture ? this.lectureEditor.strings.savelecture : this.saveLabel;
    } finally {
      this.busy = false;
    }
  }

  async save() {
    this.progress.setStep(this.isLecture ? 'Đang công bố bài giảng trong khóa học' : 'Đang tạo bài trắc nghiệm và lưu câu hỏi vào Moodle');
    try {
      const service = this.isLecture ? 'local_microlearning_create_lecture' : 'local_microlearning_create_quiz';
      const payload = this.isLecture
        ? {requestid: this.requestid, content: this.generated.content, pagecount: this.parts.length}
        : {requestid: this.requestid, ...this.generated};
      const result = await callAjax(service, payload);
      this.showCreated(result);
    } catch (error) {
      mount(this.result, el('div', {class: 'alert alert-warning'}, [
        el('p', {}, this.isLecture ? 'Đã tạo xong bài giảng AI nhưng chưa xác nhận được kết quả lưu. Thử lưu lại sẽ dùng cùng yêu cầu để tránh tạo bài trùng.' : 'Đã tạo xong câu hỏi AI nhưng chưa xác nhận được kết quả lưu. Thử lưu lại sẽ dùng cùng yêu cầu để tránh tạo bài trùng.'),
        button(this.isLecture ? 'Thử công bố lại' : 'Thử lưu bài trắc nghiệm', async () => {
          if (this.busy) return;
          this.busy = true; this.showError('');
          try { await this.save(); } catch (error) { this.showError(error.message); }
          finally { this.busy = false; }
        }, 'warning'),
      ]));
      throw error;
    } finally {
      this.progress.setStep('', null);
    }
  }

  resetAll() {
    this.editingLecture = false;
    this.quizDraft = null; this.parts = null; this.transcript = null; this.created = null;
    this.generated = null; this.requestid = null; this.requestSignature = null;
    this.pendingQuiz = null;
    this.recordingBuffer.reset();
    this.busy = false; this.recording = false;
    this.cancelTranscription();
    clear(this.root);
    this.render();
    if (this.mic) {
      this.setMicState('recording', 'Micro sẵn sàng');
      this.recordStatus.textContent = 'Nhấn “Bắt đầu ghi âm” khi bạn muốn ghi.';
    }
  }

  showCreated(result) {
    this.created = result; this.showError('');
    if (this.isLecture) {
      mount(this.result, el('div', {class: 'alert alert-success'}, [
        el('h3', {class: 'h5'}, 'Đã tạo bài giảng Moodle'),
        el('p', {}, 'Bài giảng đã được lưu thành Page trong khóa học.'),
        el('div', {class: 'd-flex flex-wrap gap-2'}, [
          el('a', {href: result.viewurl, class: 'btn btn-success'}, 'Xem bài giảng'),
          el('a', {href: result.courseurl, class: 'btn btn-link'}, 'Về khóa học'),
          button('Tạo bài giảng khác', () => this.resetAll(), 'outline-secondary'),
        ]),
      ]));
      this.result.scrollIntoView({behavior: 'smooth', block: 'nearest'});
      return;
    }
    mount(this.result, el('div', {class: 'alert alert-success'}, [
      el('h3', {class: 'h5'}, `Đã tạo bài trắc nghiệm với ${result.questioncount} câu hỏi`),
      el('p', {}, 'Bài đang ẩn với sinh viên. Bạn có thể xem lại câu hỏi và vào cài đặt để bật hiển thị.'),
      el('div', {class: 'd-flex flex-wrap gap-2'}, [
        el('a', {href: result.viewurl, class: 'btn btn-success'}, 'Xem bài trắc nghiệm'),
        el('a', {href: result.editurl, class: 'btn btn-outline-success'}, 'Xem / sửa câu hỏi'),
        el('a', {href: result.settingsurl, class: 'btn btn-outline-success'}, 'Cài đặt và hiển thị'),
        el('a', {href: result.courseurl, class: 'btn btn-link'}, 'Về khóa học'),
        button('Tạo bài trắc nghiệm khác', () => this.resetAll(), 'outline-secondary'),
      ]),
    ]));
    this.result.scrollIntoView({behavior: 'smooth', block: 'nearest'});
  }
}

export function init(root, opts, lectureEditor) { return new CourseQuiz(root, opts, lectureEditor); }

