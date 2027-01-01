/**
 * Browser drafts shared by the Moodle PDF controllers and the audio bundles.
 * Store a preview only after generation. Never persist a form, credentials or HTML.
 */
const DB = 'microlms-previews';
const CONTENT = 'drafts';
const SOURCES = 'audio';
const CONFLICT = 'DraftConflict';

function openDatabase() {
    return new Promise((resolve, reject) => {
        const request = window.indexedDB.open(DB, 1);
        request.onupgradeneeded = () => {
            request.result.createObjectStore(CONTENT);
            request.result.createObjectStore(SOURCES);
        };
        let blocked = false;
        request.onsuccess = () => {
            if (blocked) {
                request.result.close();
                return;
            }
            request.result.onversionchange = () => request.result.close();
            resolve(request.result);
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => {
            blocked = true;
            reject(new Error('Blocked'));
        };
    });
}

// Read and compare the revision in the same transaction as the write. A stale tab
// cannot overwrite or remove a more recent draft. Large audio blobs are stored once.
async function transaction(key, action = null) {
    const db = await openDatabase();
    try {
        return await new Promise((resolve, reject) => {
            const tx = db.transaction([CONTENT, SOURCES], action ? 'readwrite' : 'readonly');
            const drafts = tx.objectStore(CONTENT);
            const audio = tx.objectStore(SOURCES);
            const row = drafts.get(key);
            const files = action ? null : audio.get(key);
            let error;
            tx.oncomplete = () => resolve({record: row.result, files: files?.result});
            tx.onabort = () => reject(error || tx.error);
            if (action) {
                row.onsuccess = () => {
                    try {
                        action(row.result, drafts, audio);
                    } catch (e) {
                        error = e;
                        tx.abort();
                    }
                };
            }
        });
    } finally {
        db.close();
    }
}

function scope({userid, wwwroot, courseid, section, beforemod, kind = 'pdf', outputType = 'quiz'}) {
    if (!Number.isSafeInteger(userid) || userid < 1) {
        return null;
    }
    return JSON.stringify([wwwroot || window.M?.cfg?.wwwroot || window.location.origin, userid,
        courseid || 'personal', section || 0, beforemod || 0, kind, outputType]);
}

// A browser may block storage even when Moodle is usable. Keep the manual key input usable then.
export function rememberedKey(name, value) {
    try {
        if (value === undefined) {
            return window.localStorage.getItem(name) || '';
        }
        if (value) {
            window.localStorage.setItem(name, value);
        } else {
            window.localStorage.removeItem(name);
        }
    } catch {
        return '';
    }
}

/** The two plugins use the same field suffixes for Bloom, skills and quality checks. */
export function restoreAssessment(root, prefix, settings) {
    if (!settings) {
        return;
    }
    const preset = root.querySelector('#' + prefix + '-preset');
    if (!preset || !Array.from(preset.options).some(option => option.value === settings.preset)) {
        return;
    }
    preset.value = settings.preset;
    preset.dispatchEvent(new window.Event('change'));
    root.querySelector('#' + prefix + '-qcheck').checked = settings.qualityCheck !== false;
    if (settings.preset === 'custom') {
        for (const [suffix, values] of [['b', settings.bloomLevels], ['s', settings.skillIds]]) {
            root.querySelectorAll('[id^="' + prefix + '-' + suffix + '-"]').forEach(box => {
                box.checked = Array.isArray(values) && values.includes(box.value);
            });
        }
    }
}

/** Don't replace a usable preview with an incomplete response, or render malformed stored data. */
export function checkContent(content) {
    if (!Array.isArray(content?.segments) || !content.segments.length ||
            content.segments.some(s => !s || typeof s !== 'object' ||
                (s.quiz != null && (!Array.isArray(s.quiz) || s.quiz.some(q => !Array.isArray(q?.options)))) ||
                (s.exercises != null && (!Array.isArray(s.exercises) || s.exercises.some(e => !e))))) {
        throw new Error('Nội dung bài chưa đầy đủ. Hãy thử tạo lại.');
    }
}

/** Audio previews need the original transcript for refinement and a well-formed lesson for cards. */
export function checkAudioDraft({content, parts, title, transcript}, lecture) {
    checkContent(content);
    if (!Array.isArray(parts) || !parts.length || parts.some(p => typeof p?.text !== 'string') ||
            typeof title !== 'string' || !title.trim() || typeof transcript !== 'string' ||
            !Array.isArray(content.summary?.main_points) ||
            content.segments.length !== parts.length || content.segments.some(s => !Array.isArray(s.quiz) || !s.quiz.length ||
                (lecture && (!Array.isArray(s.lesson?.key_takeaways) || !Array.isArray(s.exercises))))) {
        throw new Error('Incomplete audio draft');
    }
}

/** Keep only fields required to display, refine and save a PDF result. */
export function pdfPreview(data, title, form, prefix, assessment) {
    checkContent(data.content);
    const value = suffix => form.querySelector('#' + prefix + '-' + suffix)?.value;
    const fields = {
        title, assessment, count: value('count'), message: value('message'), model: value('model'),
        from: value('pagefrom'), to: value('pageto'),
        source: form.querySelector('#' + prefix + '-mode-course').checked ? value('course-file') : '',
    };
    const routes = data.routing_summary || {};
    return {
        ...fields, content: data.content, extractedtext: data.extractedtext || '',
        requestid: data.requestid, lecturecontext: data.lecturecontext,
        pagecount: Number(data.pagecount) || 1,
        routing_summary: Object.fromEntries(['total', 'text_heavy', 'mixed', 'visual_heavy']
            .map(key => [key, Number(routes[key]) || 0])),
        ocr_pages_count: Number(data.ocr_pages_count) || 0,
        processing_time_seconds: Number(data.processing_time_seconds) || 0,
    };
}

export function restorePdfForm(form, prefix, data) {
    // This metadata is interpolated into the preview. Treat stored values as untrusted.
    if (![data.pagecount, data.ocr_pages_count, data.processing_time_seconds,
        ...Object.values(data.routing_summary || {})].every(Number.isFinite)) {
        throw new Error('Invalid PDF metadata');
    }
    const field = suffix => form.querySelector('#' + prefix + '-' + suffix);
    for (const [key, value] of Object.entries({
        title: data.title, count: data.count, message: data.message, model: data.model,
        pagefrom: data.from, pageto: data.to,
    })) {
        if (field(key) && value != null) {
            field(key).value = value;
        }
    }
    if (data.source && Array.from(field('course-file').options).some(option => option.value === data.source)) {
        field('course-file').value = data.source;
        field('mode-course').checked = true;
        field('mode-course').dispatchEvent(new window.Event('change'));
    }
    restoreAssessment(form, prefix, data.assessment);
}

/** Preserve unfinished editor fields separately. Apply/Cancel still validates or discards them. */
export function watchEditor(root, saved, onEdit) {
    const form = root.querySelector('form');
    if (!form) {
        return;
    }
    const fields = Array.from(form.querySelectorAll('input[type="text"], textarea, select'));
    const edits = new Map();
    if (saved?.length === fields.length && Array.isArray(saved.changes)) {
        for (const change of saved.changes) {
            if (!Array.isArray(change)) {
                continue;
            }
            const [index, value] = change;
            if (!Number.isInteger(index) || !fields[index] || typeof value !== 'string') {
                continue;
            }
            fields[index].value = value;
            edits.set(index, value);
            for (let group = fields[index].closest('details'); group; group = group.parentElement.closest('details')) {
                group.open = true;
            }
        }
    }
    form.addEventListener('input', event => {
        const index = fields.indexOf(event.target);
        if (index >= 0) {
            edits.set(index, fields[index].value);
            onEdit({length: fields.length, changes: Array.from(edits)});
        }
    });
}

function warnWhileWriting(event) {
    event.preventDefault();
    event.returnValue = '';
}

export class Draft {
    constructor(config, result, onDiscard) {
        this.key = scope(config);
        this.pending = Promise.resolve();
        this.warn = event => warnWhileWriting(event);
        this.panel = document.createElement('div');
        this.panel.hidden = true;
        this.panel.className = 'mb-2';
        this.status = document.createElement('span');
        this.status.className = 'small text-muted';
        this.status.setAttribute('role', 'status');
        this.panel.append(this.status);
        if (onDiscard) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'btn btn-link text-danger btn-sm ms-2';
            button.textContent = 'Bỏ bản nháp';
            button.addEventListener('click', onDiscard);
            this.discardButton = button;
            this.panel.append(button);
        }
        result.before(this.panel);
    }

    message(text, warning = false) {
        this.panel.hidden = !text;
        this.status.className = warning ? 'small text-danger' : 'small text-muted';
        this.status.textContent = text;
        if (this.discardButton) {
            this.discardButton.hidden = !this.active;
        }
    }

    // Block the form only during the initial read, before the microphone or a new job can start.
    async restore(apply, form) {
        if (!this.key) {
            return;
        }
        const initial = this.pending;
        form.inert = true;
        try {
            const {record, files} = await transaction(this.key);
            if (!record) {
                return;
            }
            if (this.pending !== initial || !form.isConnected) {
                return;
            }
            this.revision = record.revision;
            this.active = true;
            checkContent(record.data?.content);
            this.files = files?.map(({blob, name, lastModified}) =>
                new File([blob], name, {type: blob.type, lastModified}));
            await apply(record.data, this.files || []);
            if (this.pending === initial) {
                this.message('Đã khôi phục bản nháp trên trình duyệt này.');
            }
        } catch {
            this.message(this.active
                ? 'Không thể mở bản nháp. Bạn có thể bỏ bản nháp này và tạo bài mới.'
                : 'Trình duyệt không cho truy cập bản nháp. Hãy lưu bài trước khi rời trang.', true);
        } finally {
            form.inert = false;
        }
    }

    save(data, files) {
        if (!this.key) {
            return this.pending;
        }
        this.active = true;
        return this.write(data, files);
    }

    clear() {
        if (!this.active) {
            return this.pending;
        }
        this.active = false;
        return this.write(null);
    }

    write(data, files) {
        if (!this.key) {
            return this.pending;
        }
        window.addEventListener('beforeunload', this.warn);
        this.message(data ? 'Đang lưu bản nháp…' : '');
        const operation = this.pending.then(async() => {
            // Rapid input events can queue up while a large blob is being written.
            // An intervening clear or a more recent full snapshot supersedes this one.
            if (this.pending !== operation) {
                return;
            }
            const revision = data ? window.crypto.getRandomValues(new Uint32Array(4)).join('-') : undefined;
            await transaction(this.key, (current, drafts, audio) => {
                if (current?.revision !== this.revision) {
                    throw new Error(CONFLICT);
                }
                if (!data) {
                    drafts.delete(this.key);
                    audio.delete(this.key);
                    return;
                }
                drafts.put({revision, data}, this.key);
                if (files !== this.files) {
                    if (files?.length) {
                        audio.put(files.map(file => ({
                            blob: file.slice(0, file.size, file.type), name: file.name, lastModified: file.lastModified,
                        })), this.key);
                    } else {
                        audio.delete(this.key);
                    }
                }
            });
            this.revision = revision;
            this.files = files;
            if (this.pending === operation) {
                const label = files?.length ? 'bản nháp và tệp âm thanh' : 'bản nháp';
                this.message(data ? 'Đã tự lưu ' + label + ' trên trình duyệt này.' : '');
            }
        }).catch(error => {
            if (this.pending !== operation) {
                return;
            }
            if (error?.message === CONFLICT) {
                this.active = false;
                this.message('Bản nháp đã thay đổi ở tab khác. Tải lại trang để xem bản hiện tại.', true);
            } else if (data) {
                this.message('Chưa tự lưu được bản nháp. Hãy lưu bài trước khi rời trang hoặc kiểm tra bộ nhớ trình duyệt.', true);
            } else {
                this.active = true;
                this.message('Không thể xóa bản nháp trên trình duyệt này.', true);
            }
        }).finally(() => {
            if (this.pending === operation) {
                window.removeEventListener('beforeunload', this.warn);
            }
        });
        this.pending = operation;
        return operation;
    }
}
