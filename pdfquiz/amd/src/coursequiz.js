/** Teacher course PDF-to-Quiz frontend controller with AI preview & refinement before saving to Moodle. */
define(['core/ajax', 'core/str', 'local_pdfquiz/lecture_editor', 'local_pdfquiz/pdf_files', 'local_pdfquiz/assessment_ui',
    'local_pdfquiz/drafts'], function(Ajax, Str, LectureEditor, PdfFiles, AssessmentUI, Drafts) {
    const KEY_STORAGE = 'local_pdfquiz_gemini_key';
    const QUICK_CHIPS = [
        'Viết toàn bộ tóm tắt và câu hỏi bằng tiếng Việt',
        'Làm câu hỏi chi tiết và khó hơn',
        'Viết tóm tắt dài và đầy đủ ý hơn',
        'Giải thích đáp án kỹ hơn',
        'Rewrite everything in English',
    ];

    function randomHex32() {
        const bytes = new Uint8Array(16);
        window.crypto.getRandomValues(bytes);
        return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text == null ? '' : String(text);
        return div.innerHTML.replaceAll('"', '&quot;').replaceAll("'", '&#39;');
    }

    return {
        init: async function(cfg) {
            const root = document.getElementById('pdfquiz-course-app');
            if (!root) {
                return;
            }
            const isLecture = cfg.outputType === 'lecture';
            const strKeys = [
                'quiztitle', 'titlefield', 'questioncount', 'pdfsource', 'uploadnewpdf', 'choosecoursepdf',
                'nocoursepdfs', 'advancedoptions', 'pagefrom', 'pageto', 'geminimodel',
                'geminiapikey', 'apikeyplaceholder', 'apikeysystemconfigured', 'apikeysystemonly',
                'rememberkey', 'generatequiz', 'processingpdf', 'savingquiz', 'retrycreatequiz',
                'quizcreated', 'viewquiz', 'editquestions', 'quizsettings', 'backtocourse',
                'summary', 'mainpoints', 'segment', 'answer', 'explanation', 'missingapikey',
                ...PdfFiles.stringKeys,
                'savetomoodle', 'previewheading', 'refineheading', 'refineplaceholder',
                'refinebutton', 'refining', 'refinedsuccess', 'refineempty',
                'lecturemessage', 'lecturegenerate', 'savelecture', 'lecturecreated', 'viewlecture',
                'lectureexercises', 'lecturequiz', 'lectureexerciseexpected', 'lectureexercisesolution',
                'lectureincomplete',
                'verify_button', 'verify_running', 'verify_done', 'verify_failed',
                'verify_banner', 'verify_samemodel', 'verify_pass', 'verify_fail', 'verify_unsure', 'verify_evidence',
            ];
            if (isLecture) {
                strKeys.push('lecturepreviewheading', 'lecturerefineheading', 'lecturerefineplaceholder',
                    'lecturerefining', 'lecturewritevietnamese', 'lecturefeedbacktoolong',
                    ...LectureEditor.stringKeys.filter(key => !strKeys.includes(key)));
            }
            const list = await Str.get_strings(strKeys.map(key => ({key, component: 'local_pdfquiz'})));
            const S = {};
            strKeys.forEach((k, i) => { S[k] = list[i]; });

            const sources = Array.isArray(cfg.sources) ? cfg.sources : [];
            const savedKey = cfg.allowUserKey ? (Drafts.rememberedKey(KEY_STORAGE)) : '';

            let pendingResult = null;
            let editingLecture = false;
            let busy = false;

            const sourceOptionsHtml = sources.length
                ? sources.map(s => `<option value="${s.id}">${escapeHtml(s.label)}</option>`).join('')
                : `<option value="">${escapeHtml(S.nocoursepdfs)}</option>`;

            const apiKeyBlock = cfg.allowUserKey
                ? `<div class="mb-3">
                        <label class="form-label fw-bold" for="pq-apikey">${escapeHtml(S.geminiapikey)}</label>
                        <input type="password" id="pq-apikey" name="pq_gemini_key_override" class="form-control" value="${escapeHtml(savedKey)}"
                               placeholder="${escapeHtml(S.apikeyplaceholder)}" autocomplete="new-password" data-lpignore="true" readonly>
                        ${cfg.hasSystemKey ? `<div class="form-text text-success">${escapeHtml(S.apikeysystemconfigured)}</div>` : ''}
                        <div class="form-check mt-2">
                            <input class="form-check-input" type="checkbox" id="pq-remember" ${savedKey ? 'checked' : ''}>
                            <label class="form-check-label" for="pq-remember">${escapeHtml(S.rememberkey)}</label>
                        </div>
                   </div>`
                : `<div class="alert alert-secondary py-2 mb-3">${escapeHtml(S.apikeysystemonly)}</div>`;

            root.innerHTML = `
                <div class="card shadow-sm mb-3">
                    <div class="card-body">
                        <form id="pq-form">
                            <div class="mb-3">
                                <label class="form-label fw-bold" for="pq-title">${escapeHtml(cfg.outputType === 'lecture' ? S.titlefield : S.quiztitle)}</label>
                                <input type="text" id="pq-title" class="form-control" maxlength="255" required
                                       placeholder="VD: Kiểm tra chương 1 - Giáo trình PDF">
                            </div>

                            <div class="mb-3">
                                <label class="form-label fw-bold" for="pq-message">${escapeHtml(cfg.outputType === 'lecture' ? S.lecturemessage : S.refineheading)}</label>
                                <textarea id="pq-message" class="form-control" rows="3" maxlength="1000" placeholder="${escapeHtml(cfg.outputType === 'lecture' ? S.lecturemessage : S.refineplaceholder)}"></textarea>
                            </div>

                            ${cfg.outputType === 'lecture' ? '' : `<div class="row g-3 mb-3">
                                <div class="col-md-4">
                                    <label class="form-label fw-bold" for="pq-count">${escapeHtml(S.questioncount)}</label>
                                    <input type="number" id="pq-count" class="form-control" min="1" max="30" value="5" required>
                                </div>
                            </div>`}

                            ${AssessmentUI.renderSelectorHtml('pq')}

                            <div class="mb-3">
                                <label class="form-label fw-bold d-block">${escapeHtml(S.pdfsource)}</label>
                                <div class="form-check form-check-inline">
                                    <input class="form-check-input" type="radio" name="pq_mode" id="pq-mode-upload" value="upload" checked>
                                    <label class="form-check-label" for="pq-mode-upload">${escapeHtml(S.uploadnewpdf)}</label>
                                </div>
                                <div class="form-check form-check-inline">
                                    <input class="form-check-input" type="radio" name="pq_mode" id="pq-mode-course" value="course" ${sources.length ? '' : 'disabled'}>
                                    <label class="form-check-label" for="pq-mode-course">${escapeHtml(S.choosecoursepdf)}</label>
                                </div>
                            </div>

                            <div id="pq-upload-wrap" class="mb-3">
                                <input type="file" id="pq-file" class="form-control" accept=".pdf,application/pdf" multiple>
                            </div>

                            <div id="pq-course-wrap" class="mb-3 d-none">
                                <select id="pq-course-file" class="form-select">${sourceOptionsHtml}</select>
                            </div>

                            ${apiKeyBlock}

                            <details class="mb-3">
                                <summary class="fw-bold mb-2">${escapeHtml(S.advancedoptions)}</summary>
                                <div class="row g-3 mt-1">
                                    <div class="col-md-3">
                                        <label class="form-label" for="pq-pagefrom">${escapeHtml(S.pagefrom)}</label>
                                        <input type="number" id="pq-pagefrom" class="form-control" min="1" placeholder="1">
                                    </div>
                                    <div class="col-md-3">
                                        <label class="form-label" for="pq-pageto">${escapeHtml(S.pageto)}</label>
                                        <input type="number" id="pq-pageto" class="form-control" min="1" placeholder="${cfg.maxPages || 100}">
                                    </div>
                                    <div class="col-md-6">
                                        <label class="form-label" for="pq-model">${escapeHtml(S.geminimodel)}</label>
                                        <input type="text" id="pq-model" class="form-control" value="${escapeHtml(cfg.defaultModel || 'gemini/gemini-3.5-flash-lite')}">
                                    </div>
                                </div>
                            </details>

                            <button type="submit" id="pq-submit" class="btn btn-primary">
                                ${escapeHtml(cfg.outputType === 'lecture' ? S.lecturegenerate : S.generatequiz)}
                            </button>
                        </form>
                    </div>
                </div>
                <div id="pq-status"></div>
                <div id="pq-result"></div>
            `;

            const form = root.querySelector('#pq-form');
            const titleEl = root.querySelector('#pq-title');
            const countEl = root.querySelector('#pq-count');
            const modeUpload = root.querySelector('#pq-mode-upload');
            const modeCourse = root.querySelector('#pq-mode-course');
            const uploadWrap = root.querySelector('#pq-upload-wrap');
            const courseWrap = root.querySelector('#pq-course-wrap');
            const fileEl = root.querySelector('#pq-file');
            const courseSelectEl = root.querySelector('#pq-course-file');
            const apiKeyEl = root.querySelector('#pq-apikey');
            if (apiKeyEl) {
                const unlockKey = () => apiKeyEl.removeAttribute('readonly');
                apiKeyEl.addEventListener('focus', unlockKey, {once: true});
                apiKeyEl.addEventListener('pointerdown', unlockKey, {once: true});
            }
            const rememberEl = root.querySelector('#pq-remember');
            const pageFromEl = root.querySelector('#pq-pagefrom');
            const pageToEl = root.querySelector('#pq-pageto');
            const modelEl = root.querySelector('#pq-model');
            const submitBtn = root.querySelector('#pq-submit');
            const statusBox = root.querySelector('#pq-status');
            const resultBox = root.querySelector('#pq-result');
            const draft = new Drafts.Draft(cfg, resultBox, () => {
                if (busy || editingLecture) {
                    return;
                }
                draft.clear();
                pendingResult = null;
                resultBox.replaceChildren();
                statusBox.replaceChildren();
            });

            function setBusy(value) {
                busy = value;
                submitBtn.disabled = value;
                draft.discardButton.disabled = value;
                form.inert = resultBox.inert = value;
            }

            function syncMode() {
                const isCourse = modeCourse.checked;
                uploadWrap.classList.toggle('d-none', isCourse);
                courseWrap.classList.toggle('d-none', !isCourse);
            }
            modeUpload.addEventListener('change', syncMode);
            modeCourse.addEventListener('change', syncMode);

            const readPdfFiles = PdfFiles.bind(fileEl, cfg, S, titleEl);
            const readAssessment = AssessmentUI.bindSelector(root, 'pq');
            courseSelectEl.addEventListener('change', () => {
                if (!titleEl.value.trim() && courseSelectEl.value) {
                    const found = sources.find(s => String(s.id) === String(courseSelectEl.value));
                    if (found) {
                        titleEl.value = found.filename.replace(/\.pdf$/i, '');
                    }
                }
            });

            function showLoading(msg) {
                statusBox.innerHTML = `<div class="alert alert-info pdfquiz-progress">
                    <span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                    <span>${escapeHtml(msg)}</span>
                </div>`;
            }

            function showError(msg, allowRetry) {
                statusBox.innerHTML = `<div class="alert alert-danger">
                    <div>${escapeHtml(msg)}</div>
                    ${allowRetry ? `<button type="button" id="pq-retry-btn" class="btn btn-sm btn-warning mt-2">${escapeHtml(S.retrycreatequiz)}</button>` : ''}
                </div>`;
                const retryBtn = statusBox.querySelector('#pq-retry-btn');
                if (retryBtn) {
                    retryBtn.addEventListener('click', () => saveQuizToMoodle());
                }
            }

            function renderSuccess(quiz, meta) {
                draft.clear();
                pendingResult = null;
                statusBox.innerHTML = `<div class="alert alert-success">
                    <h5 class="alert-heading mb-2">${escapeHtml(cfg.outputType === 'lecture' ? S.lecturecreated : S.quizcreated)}</h5>
                    <div class="d-flex flex-wrap gap-2 mt-2">
                        <a href="${escapeHtml(quiz.viewurl)}" class="btn btn-primary btn-sm">${escapeHtml(cfg.outputType === 'lecture' ? S.viewlecture : S.viewquiz)}</a>
                        ${cfg.outputType === 'lecture' ? '' : `<a href="${escapeHtml(quiz.editurl)}" class="btn btn-outline-primary btn-sm">${escapeHtml(S.editquestions)}</a><a href="${escapeHtml(quiz.settingsurl)}" class="btn btn-outline-secondary btn-sm">${escapeHtml(S.quizsettings)}</a>`}
                        <a href="${escapeHtml(quiz.courseurl)}" class="btn btn-link btn-sm">${escapeHtml(S.backtocourse)}</a>
                    </div>
                </div>`;

                if (isLecture) {
                    resultBox.replaceChildren();
                } else if (meta && meta.content) {
                    const rs = meta.routing_summary || {};
                    const sum = meta.content.summary || {};
                    const points = Array.isArray(sum.main_points) ? sum.main_points : [];
                    resultBox.innerHTML = `<div class="card mb-3">
                        <div class="card-body">
                            <p class="text-muted small mb-2">
                                Trang: <strong>${rs.total || meta.pagecount || 1}</strong>
                                (Text: ${rs.text_heavy || 0}, Mixed: ${rs.mixed || 0}, Visual: ${rs.visual_heavy || 0}, OCR: ${meta.ocr_pages_count || 0})
                                · Thời gian xử lý: ${meta.processing_time_seconds || 0}s
                                · Số câu hỏi đã lưu: <strong>${quiz.questioncount}</strong>
                            </p>
                            <h5>${escapeHtml(S.summary)}</h5>
                            <p>${escapeHtml(sum.short_summary || '')}</p>
                            ${points.length ? `<h6>${escapeHtml(S.mainpoints)}</h6><ul>${points.map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul>` : ''}
                        </div>
                    </div>`;
                }
            }

            function renderPreview(meta, refineNotice, restoring = false) {
                const content = meta.content || {};
                const rs = meta.routing_summary || {};
                const sum = content.summary || {};
                const points = Array.isArray(sum.main_points) ? sum.main_points : [];
                const segments = Array.isArray(content.segments) ? content.segments : [];
                const showSummary = !isLecture || sum.short_summary || points.length;

                let totalQ = 0;
                let totalExercises = 0;
                let lectureMissingExercises = false;
                let segsHtml = '';
                segments.forEach((seg, i) => {
                    const pageInfo = (seg.page_start || seg.page_end)
                        ? ` (Trang ${seg.page_start || 1}–${seg.page_end || seg.page_start || 1})`
                        : '';
                    let qsHtml = '';
                    const exercises = Array.isArray(seg.exercises) ? seg.exercises : [];
                    if (cfg.outputType === 'lecture' && exercises.length === 0) {
                        lectureMissingExercises = true;
                    }
                    let exercisesHtml = '';
                    const lesson = seg.lesson && typeof seg.lesson === 'object' ? seg.lesson : {};
                    const examples = Array.isArray(lesson.examples) ? lesson.examples : [];
                    const takeaways = Array.isArray(lesson.key_takeaways) ? lesson.key_takeaways : [];
                    const lessonHtml = cfg.outputType === 'lecture' ? `
                        <div class="alert alert-light border mb-3">
                            <h6>${escapeHtml(lesson.title || S.lectureexercises)}</h6>
                            <div class="mb-2 pdfquiz-lecture-text">${escapeHtml(lesson.teaching_text || seg.segment_summary || '')}</div>
                            ${examples.length ? `<h6 class="mt-3">Ví dụ</h6>${examples.map(example => `<div class="mb-2"><strong>${escapeHtml(example.title || '')}</strong><div>${escapeHtml(example.explanation || '')}</div></div>`).join('')}` : ''}
                            ${takeaways.length ? `<h6 class="mt-3">Điểm cần nhớ</h6><ul>${takeaways.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : ''}
                        </div>` : '';
                    exercises.forEach((exercise, j) => {
                        totalExercises++;
                        exercisesHtml += `
                            <div class="border rounded p-3 mb-2">
                                <h6>${j + 1}. ${escapeHtml(exercise.instruction || '')}</h6>
                                ${exercise.expected_answer ? `<p class="small mb-1"><strong>${escapeHtml(S.lectureexerciseexpected)}:</strong> ${escapeHtml(exercise.expected_answer)}</p>` : ''}
                                ${exercise.solution ? `<details><summary>${escapeHtml(S.lectureexercisesolution)}</summary><p class="mt-2 mb-0">${escapeHtml(exercise.solution)}</p></details>` : ''}
                            </div>
                        `;
                    });
                    (seg.quiz || []).forEach((q, j) => {
                        totalQ++;
                        const optsHtml = (q.options || []).map(o => {
                            const isCorrect = String(o).trim() === String(q.correct_answer || '').trim();
                            return `<li class="${isCorrect ? 'pdfquiz-option-correct' : ''}">${escapeHtml(o)}${isCorrect ? ' ✓' : ''}</li>`;
                        }).join('');
                        const vr = q.verification && typeof q.verification === 'object' ? q.verification : null;
                        let verifyHtml = '';
                        if (vr) {
                            const kind = ['pass', 'fail'].includes(vr.verdict) ? vr.verdict : 'unsure';
                            const cls = {pass: 'success', fail: 'danger', unsure: 'secondary'}[kind];
                            const issues = Array.isArray(vr.issues) ? vr.issues.filter(Boolean) : [];
                            verifyHtml = `<div class="small mb-2"><span class="badge bg-${cls} text-bg-${cls}">${escapeHtml(S['verify_' + kind])}</span>
                                ${kind !== 'pass' && issues.length ? ` <span class="text-${cls}">${escapeHtml(issues.join(' '))}</span>` : ''}
                                ${kind === 'pass' && vr.evidence ? ` <span class="text-muted fst-italic">${escapeHtml(S.verify_evidence)}: “${escapeHtml(vr.evidence)}”</span>` : ''}</div>`;
                        }
                        qsHtml += `
                            <div class="border rounded p-3 mb-2 ${vr && vr.verdict === 'fail' ? 'border-danger' : ''}">
                                ${AssessmentUI.renderQuestionBadgesHtml(q)}
                                <h6>${j + 1}. ${escapeHtml(q.question)}</h6>
                                ${verifyHtml}
                                <ol type="A">${optsHtml}</ol>
                                <p class="text-muted small mb-0"><strong>${escapeHtml(S.explanation)}:</strong> ${escapeHtml(q.explanation || '')}</p>
                            </div>
                        `;
                    });
                    segsHtml += `
                        <div class="card mb-3">
                            <div class="card-body">
                                <h5>${escapeHtml(S.segment)} ${i + 1}${escapeHtml(pageInfo)}</h5>
                                ${cfg.outputType === 'lecture' ? lessonHtml : `<p>${escapeHtml(seg.segment_summary || '')}</p>`}
                                ${cfg.outputType === 'lecture' ? `<h6 class="mt-3">${escapeHtml(S.lectureexercises)}</h6>${exercisesHtml}` : ''}
                                ${cfg.outputType === 'lecture' && (seg.quiz || []).length ? `<h6 class="mt-3">${escapeHtml(S.lecturequiz)}</h6>` : ''}
                                ${qsHtml}
                            </div>
                        </div>
                    `;
                });

                const vs = content.verification && typeof content.verification === 'object' ? content.verification : null;
                const verifyBannerHtml = vs ? `<div class="alert alert-${vs.failed ? 'warning' : 'success'} py-2 mb-3">
                    ${escapeHtml(S.verify_banner
                        .replace('{$a->model}', vs.model || '')
                        .replace('{$a->passed}', vs.passed || 0)
                        .replace('{$a->checked}', vs.checked || 0)
                        .replace('{$a->failed}', vs.failed || 0)
                        .replace('{$a->unsure}', vs.unsure || 0)
                        .replace('{$a->regenerated}', vs.regenerated || 0))}
                    ${vs.same_model_as_generator ? `<div class="small">${escapeHtml(S.verify_samemodel)}</div>` : ''}
                </div>` : '';

                const chips = isLecture ? [S.lecturewritevietnamese, ...QUICK_CHIPS.slice(1)] : QUICK_CHIPS;
                const maxFeedback = cfg.maxFeedback || (isLecture ? 6000 : 1000);
                const chipsHtml = chips.map(chip =>
                    `<button type="button" class="btn btn-outline-secondary btn-sm pdfquiz-chip" data-chip="${escapeHtml(chip)}">${escapeHtml(chip)}</button>`
                ).join('');

                resultBox.innerHTML = `
                    <div class="card mb-3 border-primary pdfquiz-refine-bar">
                        <div class="card-body">
                            <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
                                <h5 class="mb-0">${escapeHtml(isLecture ? S.lecturepreviewheading : S.previewheading)}</h5>
                                <div class="d-flex flex-wrap gap-2">
                                    ${isLecture ? `<button type="button" id="pq-edit-lecture-btn" class="btn btn-outline-primary">${escapeHtml(S.lectureeditbutton)}</button>` : ''}
                                    <button type="button" id="pq-verify-btn" class="btn btn-outline-primary" ${meta.extractedtext ? '' : 'disabled'}>${escapeHtml(S.verify_button)}</button>
                                    <button type="button" id="pq-save-moodle-btn" class="btn btn-success" ${lectureMissingExercises ? 'disabled' : ''}>${escapeHtml(isLecture ? S.savelecture : S.savetomoodle)} (${isLecture ? `${totalExercises} ${escapeHtml(S.lectureexercises)}, ${totalQ} ${escapeHtml(S.lecturequiz)}` : totalQ})</button>
                                </div>
                            </div>
                            <p class="text-muted small mb-3">
                                Trang: <strong>${rs.total || meta.pagecount || 1}</strong>
                                (Text: ${rs.text_heavy || 0}, Mixed: ${rs.mixed || 0}, Visual: ${rs.visual_heavy || 0}, OCR: ${meta.ocr_pages_count || 0})
                                · Thời gian: ${meta.processing_time_seconds || 0}s
                            </p>

                            <label class="form-label fw-bold mb-2" for="pq-refine-input">${escapeHtml(isLecture ? S.lecturerefineheading : S.refineheading)}</label>
                            <div class="d-flex flex-wrap gap-1 mb-2">${chipsHtml}</div>
                            <div class="input-group">
                                ${isLecture
                                    ? `<textarea id="pq-refine-input" class="form-control" rows="3"
                                          placeholder="${escapeHtml(S.lecturerefineplaceholder)}"></textarea>`
                                    : `<input type="text" id="pq-refine-input" class="form-control" maxlength="${maxFeedback}"
                                          placeholder="${escapeHtml(S.refineplaceholder)}">`}
                                <button type="button" id="pq-refine-btn" class="btn btn-primary">${escapeHtml(S.refinebutton)}</button>
                            </div>
                            <div id="pq-refine-status" class="mt-2">${refineNotice ? `<div class="alert alert-success py-2 mb-0">${escapeHtml(refineNotice)}</div>` : ''}</div>
                             ${lectureMissingExercises ? `<div class="alert alert-warning py-2 mb-0 mt-2">${escapeHtml(S.lectureincomplete)}</div>` : ''}
                        </div>
                    </div>

                    ${AssessmentUI.renderSummaryHtml(content)}
                    ${verifyBannerHtml}
                    ${showSummary ? `<div class="card mb-3">
                        <div class="card-body">
                            <h5>${escapeHtml(S.summary)}</h5>
                            <p class="pdfquiz-lecture-text">${escapeHtml(sum.short_summary || '')}</p>
                            ${points.length ? `<h6>${escapeHtml(S.mainpoints)}</h6><ul>${points.map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul>` : ''}
                        </div>
                    </div>` : ''}
                    ${segsHtml}
                `;

                const saveMoodleBtn = resultBox.querySelector('#pq-save-moodle-btn');
                saveMoodleBtn.addEventListener('click', () => saveQuizToMoodle());
                const editLectureBtn = resultBox.querySelector('#pq-edit-lecture-btn');
                const openEditor = saved => {
                    if (busy || !pendingResult) {
                        return;
                    }
                    editingLecture = true;
                    draft.discardButton.disabled = true;
                    submitBtn.disabled = true;
                    statusBox.replaceChildren();
                    const closeEditor = updated => {
                        editingLecture = false;
                        draft.discardButton.disabled = false;
                        submitBtn.disabled = false;
                        renderPreview(updated ? {...meta, content: updated} : meta, updated ? S.lectureeditapplied : refineNotice);
                        resultBox.querySelector('#pq-edit-lecture-btn').focus();
                    };
                    LectureEditor.open(resultBox, content, S, closeEditor, () => closeEditor());
                    Drafts.watchEditor(resultBox, saved, editor => draft.save({...meta, editor}));
                };
                editLectureBtn?.addEventListener('click', () => openEditor());

                const verifyBtn = resultBox.querySelector('#pq-verify-btn');
                verifyBtn.addEventListener('click', async() => {
                    if (busy || editingLecture || !pendingResult) {
                        return;
                    }
                    setBusy(true);
                    [verifyBtn, saveMoodleBtn, editLectureBtn].forEach(btn => { if (btn) { btn.disabled = true; } });
                    const status = resultBox.querySelector('#pq-refine-status');
                    status.innerHTML = `<div class="alert alert-info py-2 mb-0 pdfquiz-progress">
                        <span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                        <span>${escapeHtml(S.verify_running)}</span></div>`;
                    let notice = '';
                    try {
                        const fd = new FormData();
                        fd.append('sesskey', cfg.sesskey);
                        fd.append('courseid', String(cfg.courseid));
                        fd.append('extractedtext', pendingResult.extractedtext);
                        fd.append('content', JSON.stringify(pendingResult.content));
                        if (modelEl.value.trim()) {
                            fd.append('model', modelEl.value.trim());
                        }
                        const apiKey = apiKeyEl ? apiKeyEl.value.trim() : '';
                        if (apiKey) {
                            fd.append('apikey', apiKey);
                        }
                        const resp = await fetch(cfg.verifyUrl, {method: 'POST', credentials: 'same-origin', body: fd});
                        const verified = await resp.json();
                        if (!resp.ok || verified.error || verified.exception) {
                            throw new Error(verified.error || verified.message || ('HTTP ' + resp.status));
                        }
                        Drafts.checkContent(verified.content);
                        notice = S.verify_done.replace('{$a}', verified.processing_time_seconds || 0);
                        setBusy(false);
                        renderPreview({...pendingResult, content: verified.content}, notice);
                    } catch (err) {
                        setBusy(false);
                        [verifyBtn, saveMoodleBtn, editLectureBtn].forEach(btn => { if (btn) { btn.disabled = false; } });
                        saveMoodleBtn.disabled = lectureMissingExercises;
                        status.innerHTML = `<div class="alert alert-danger py-2 mb-0">${escapeHtml(S.verify_failed)} ${escapeHtml((err && err.message) || '')}</div>`;
                    }
                });

                const refineInput = resultBox.querySelector('#pq-refine-input');
                const refineBtn = resultBox.querySelector('#pq-refine-btn');
                const refineStatus = resultBox.querySelector('#pq-refine-status');
                resultBox.querySelectorAll('.pdfquiz-chip').forEach(btn => {
                    btn.addEventListener('click', () => {
                        const text = btn.getAttribute('data-chip') || '';
                        const cur = refineInput.value.trim();
                        refineInput.value = cur ? (cur + '; ' + text) : text;
                        refineInput.focus();
                    });
                });

                async function handleRefine() {
                    if (busy || editingLecture) {
                        return;
                    }
                    const feedback = refineInput.value.trim();
                    if (!feedback) {
                        refineStatus.innerHTML = `<div class="alert alert-warning py-2 mb-0">${escapeHtml(S.refineempty)}</div>`;
                        refineInput.focus();
                        return;
                    }
                    if (isLecture && Array.from(feedback).length > maxFeedback) {
                        const message = S.lecturefeedbacktoolong.replace('{$a}', maxFeedback);
                        refineStatus.innerHTML = `<div class="alert alert-warning py-2 mb-0">${escapeHtml(message)}</div>`;
                        refineInput.focus();
                        return;
                    }
                    if (!pendingResult) {
                        return;
                    }
                    setBusy(true);
                    refineBtn.disabled = true;
                    saveMoodleBtn.disabled = true;
                    if (editLectureBtn) {
                        editLectureBtn.disabled = true;
                    }
                    refineStatus.innerHTML = `<div class="alert alert-info py-2 mb-0 pdfquiz-progress">
                        <span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                        <span>${escapeHtml(isLecture ? S.lecturerefining : S.refining)}</span>
                    </div>`;
                    try {
                        const fd = new FormData();
                        fd.append('sesskey', cfg.sesskey);
                        fd.append('courseid', String(cfg.courseid));
                        fd.append('feedback', feedback);
                        fd.append('extractedtext', pendingResult.extractedtext);
                        fd.append('content', JSON.stringify(pendingResult.content));
                        const existingTotalQ = (pendingResult.content?.segments || [])
                            .reduce((total, seg) => total + (Array.isArray(seg?.quiz) ? seg.quiz.length : 0), 0);
                        const refineCount = countEl
                            ? (parseInt(countEl.value, 10) || 5)
                            : Math.min(30, Math.max(1, existingTotalQ || 5));
                        fd.append('questioncount', String(refineCount));
                        fd.append('outputtype', cfg.outputType || 'quiz');
                        if (modelEl.value.trim()) {
                            fd.append('model', modelEl.value.trim());
                        }
                        const apiKey = apiKeyEl ? apiKeyEl.value.trim() : '';
                        if (apiKey) {
                            fd.append('apikey', apiKey);
                        }
                        const resp = await fetch(cfg.refineUrl, {
                            method: 'POST',
                            credentials: 'same-origin',
                            body: fd,
                        });
                        const refined = await resp.json();
                        if (!resp.ok || refined.error || refined.exception) {
                            throw new Error(refined.error || refined.message || ('HTTP ' + resp.status));
                        }
                        Drafts.checkContent(refined.content);
                        const notice = S.refinedsuccess.replace('{$a}', refined.processing_time_seconds || 0);
                        renderPreview({...pendingResult, content: refined.content}, notice);
                    } catch (err) {
                        const msg = (err && (err.message || err.error)) || 'Refinement failed.';
                        refineStatus.innerHTML = `<div class="alert alert-danger py-2 mb-0">${escapeHtml(msg)}</div>`;
                    } finally {
                        setBusy(false);
                        refineBtn.disabled = false;
                        saveMoodleBtn.disabled = lectureMissingExercises;
                        if (editLectureBtn) {
                            editLectureBtn.disabled = false;
                        }
                    }
                }

                refineBtn.addEventListener('click', handleRefine);
                refineInput.addEventListener('keydown', (ev) => {
                    if (ev.key === 'Enter' && (!isLecture || ev.ctrlKey || ev.metaKey) && !ev.isComposing) {
                        ev.preventDefault();
                        handleRefine();
                    }
                });
                // Keep the last usable preview if a response fails validation or rendering.
                pendingResult = meta;
                if (!restoring) {
                    draft.save(meta);
                } else if (isLecture && meta.editor) {
                    const {editor} = meta;
                    delete meta.editor;
                    openEditor(editor);
                }
            }

            async function saveQuizToMoodle() {
                if (!pendingResult || busy || editingLecture) {
                    return;
                }
                setBusy(true);
                const enabled = resultBox.querySelectorAll(
                    '#pq-save-moodle-btn:not(:disabled), #pq-edit-lecture-btn:not(:disabled), #pq-refine-btn:not(:disabled)',
                );
                enabled.forEach(button => { button.disabled = true; });
                showLoading(cfg.outputType === 'lecture' ? S.savelecture : S.savingquiz);
                try {
                    const quiz = await Ajax.call([{
                        methodname: cfg.outputType === 'lecture' ? 'local_pdfquiz_create_lecture' : 'local_pdfquiz_create_quiz',
                        args: {
                            requestid: pendingResult.requestid,
                            ...(cfg.outputType === 'lecture' ? {} : {extractedtext: pendingResult.extractedtext}),
                            content: JSON.stringify(pendingResult.content),
                            pagecount: pendingResult.pagecount || 1,
                        },
                    }])[0];
                    renderSuccess(quiz, pendingResult);
                } catch (err) {
                    const msg = (err && (err.message || err.error)) || 'Failed to save Quiz in Moodle.';
                    showError(msg, true);
                } finally {
                    setBusy(false);
                    enabled.forEach(button => { button.disabled = false; });
                }
            }

            form.addEventListener('submit', async(e) => {
                e.preventDefault();
                if (busy || editingLecture || submitBtn.disabled) {
                    return;
                }
                const title = titleEl.value.trim();
                const count = countEl ? (parseInt(countEl.value, 10) || 5) : 3;
                const isCourse = modeCourse.checked;
                const apiKey = apiKeyEl ? apiKeyEl.value.trim() : '';

                if (cfg.allowUserKey && rememberEl) {
                    Drafts.rememberedKey(KEY_STORAGE, rememberEl.checked ? apiKey : '');
                }

                if (!title) {
                    titleEl.focus();
                    return;
                }
                if (isCourse && !courseSelectEl.value) {
                    showError(S.nocoursepdfs, false);
                    return;
                }

                setBusy(true);
                showLoading(S.processingpdf);

                try {
                    const fd = new FormData();
                    fd.append('sesskey', cfg.sesskey);
                    fd.append('courseid', String(cfg.courseid));
                    fd.append('section', String(cfg.section));
                    fd.append('beforemod', String(cfg.beforemod || 0));
                    fd.append('title', title);
                    fd.append('questioncount', String(count));
                    fd.append('requestkey', randomHex32());
                    if (isCourse) {
                        fd.append('sourcefileid', String(courseSelectEl.value));
                    } else {
                        PdfFiles.append(fd, readPdfFiles());
                    }
                    if (pageFromEl.value) {
                        fd.append('pagefrom', pageFromEl.value);
                    }
                    if (pageToEl.value) {
                        fd.append('pageto', pageToEl.value);
                    }
                    if (modelEl.value.trim()) {
                        fd.append('model', modelEl.value.trim());
                    }
                    if (apiKey) {
                        fd.append('apikey', apiKey);
                    }
                    fd.append('outputtype', cfg.outputType || 'quiz');
                    fd.append('message', (root.querySelector('#pq-message')?.value || '').trim());
                    const assess = readAssessment();
                    fd.append('assessment_preset', assess.preset);
                    if (assess.bloomLevels.length) {
                        fd.append('bloom_levels', assess.bloomLevels.join(','));
                    }
                    if (assess.skillIds.length) {
                        fd.append('skill_ids', assess.skillIds.join(','));
                    }
                    fd.append('enable_quality_check', assess.qualityCheck ? '1' : '0');

                    const resp = await fetch(cfg.prepareUrl, {
                        method: 'POST',
                        credentials: 'same-origin',
                        body: fd,
                    });
                    const data = await resp.json();
                    if (!resp.ok || data.error || data.exception) {
                        throw new Error(data.error || data.message || ('HTTP ' + resp.status));
                    }
                    statusBox.innerHTML = '';
                    if (data.quiz) {
                        renderSuccess(data.quiz, data);
                        return;
                    }
                    if (!Number.isSafeInteger(data.requestid) || data.requestid < 1) {
                        throw new Error('Moodle chưa cấp mã lưu bài. Hãy thử tạo lại.');
                    }
                    const preview = Drafts.pdfPreview(data, title, form, 'pq', assess);
                    renderPreview(preview, '');
                } catch (err) {
                    const msg = (err && (err.message || err.error)) || 'PDF processing failed.';
                    showError(msg, false);
                } finally {
                    setBusy(false);
                }
            });

            await draft.restore(data => {
                if (!Number.isSafeInteger(data.requestid) || data.requestid < 1) {
                    throw new Error('Missing PDF request');
                }
                Drafts.restorePdfForm(form, 'pq', data);
                renderPreview(data, '', true);
            }, form);
        }
    };
});
