/** Personal PDF tools for practice quizzes and lesson cards. */
define(['core/ajax', 'core/str', 'local_pdfquiz/pdf_files', 'local_pdfquiz/lecture_practice', 'local_pdfquiz/assessment_ui',
    'local_pdfquiz/drafts', 'core/templates'], function(Ajax, Str, PdfFiles, Practice, AssessmentUI, Drafts, Templates) {
    const KEY_STORAGE = 'local_pdfquiz_gemini_key';
    const QUICK_CHIPS = [
        'Viết toàn bộ tóm tắt và câu hỏi bằng tiếng Việt',
        'Làm câu hỏi chi tiết và khó hơn',
        'Viết tóm tắt dài và đầy đủ ý hơn',
        'Giải thích đáp án kỹ hơn',
        'Rewrite everything in English',
    ];

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text == null ? '' : String(text);
        return div.innerHTML.replaceAll('"', '&quot;').replaceAll("'", '&#39;');
    }

    return {
        init: async function(cfg) {
            const root = document.getElementById('pdfquiz-personal-app');
            if (!root) {
                return;
            }
            const isLecture = cfg.outputType === 'lecture';
            const strKeys = [
                'titlefield', 'questioncount', 'pdfsource', 'uploadnewpdf', 'choosecoursepdf',
                'nocoursepdfs', 'advancedoptions', 'pagefrom', 'pageto', 'geminimodel',
                'geminiapikey', 'apikeyplaceholder', 'apikeysystemconfigured', 'apikeysystemonly',
                'rememberkey', 'generatepractice', 'processingpdf', 'savehistory', 'savedtohistory',
                'summary', 'mainpoints', 'segment', 'showanswer', 'answer', 'extractedtext',
                ...PdfFiles.stringKeys, 'open',
                'refineheading', 'refineplaceholder', 'refinebutton', 'refining', 'refinedsuccess', 'refineempty',
            ];
            if (isLecture) {
                strKeys.push('lecturegeneratecards', 'lecturecardsunavailable', 'lectureselfstudy', 'practicedrafthelp');
            }
            const list = await Str.get_strings(strKeys.map(key => ({key, component: 'local_pdfquiz'})));
            const S = {};
            strKeys.forEach((k, i) => { S[k] = list[i]; });

            const sources = Array.isArray(cfg.sources) ? cfg.sources : [];
            const savedKey = cfg.allowUserKey ? (Drafts.rememberedKey(KEY_STORAGE)) : '';
            let lastOutput = null;

            const sourceOptionsHtml = sources.length
                ? sources.map(s => `<option value="${s.id}">${escapeHtml(s.label)}</option>`).join('')
                : `<option value="">${escapeHtml(S.nocoursepdfs)}</option>`;

            const apiKeyBlock = cfg.allowUserKey
                ? `<div class="mb-3">
                        <label class="form-label fw-bold" for="pp-apikey">${escapeHtml(S.geminiapikey)}</label>
                        <input type="password" id="pp-apikey" name="pp_gemini_key_override" class="form-control" value="${escapeHtml(savedKey)}"
                               placeholder="${escapeHtml(S.apikeyplaceholder)}" autocomplete="new-password" data-lpignore="true" readonly>
                        ${cfg.hasSystemKey ? `<div class="form-text text-success">${escapeHtml(S.apikeysystemconfigured)}</div>` : ''}
                        <div class="form-check mt-2">
                            <input class="form-check-input" type="checkbox" id="pp-remember" ${savedKey ? 'checked' : ''}>
                            <label class="form-check-label" for="pp-remember">${escapeHtml(S.rememberkey)}</label>
                        </div>
                   </div>`
                : `<div class="alert alert-secondary py-2 mb-3">${escapeHtml(S.apikeysystemonly)}</div>`;

            root.innerHTML = `
                <div class="card shadow-sm mb-3">
                    <div class="card-body">
                        <form id="pp-form">
                            ${isLecture ? '' : `
                            <div class="mb-3">
                                <label class="form-label fw-bold" for="pp-title">${escapeHtml(S.titlefield)}</label>
                                <input type="text" id="pp-title" class="form-control" maxlength="255" required
                                       placeholder="VD: Ôn tập chương 1">
                            </div>

                            <div class="row g-3 mb-3">
                                <div class="col-md-4">
                                    <label class="form-label fw-bold" for="pp-count">${escapeHtml(S.questioncount)}</label>
                                    <input type="number" id="pp-count" class="form-control" min="1" max="30" value="5" required>
                                </div>
                            </div>
                            `}

                            ${AssessmentUI.renderSelectorHtml('pp')}

                            <div class="mb-3">
                                <label class="form-label fw-bold d-block">${escapeHtml(S.pdfsource)}</label>
                                <div class="form-check form-check-inline">
                                    <input class="form-check-input" type="radio" name="pp_mode" id="pp-mode-upload" value="upload" checked>
                                    <label class="form-check-label" for="pp-mode-upload">${escapeHtml(S.uploadnewpdf)}</label>
                                </div>
                                <div class="form-check form-check-inline">
                                    <input class="form-check-input" type="radio" name="pp_mode" id="pp-mode-course" value="course" ${sources.length ? '' : 'disabled'}>
                                    <label class="form-check-label" for="pp-mode-course">${escapeHtml(S.choosecoursepdf)}</label>
                                </div>
                            </div>

                            <div id="pp-upload-wrap" class="mb-3">
                                <input type="file" id="pp-file" class="form-control" accept=".pdf,application/pdf" multiple>
                            </div>

                            <div id="pp-course-wrap" class="mb-3 d-none">
                                <select id="pp-course-file" class="form-select" aria-label="${escapeHtml(S.choosecoursepdf)}">
                                    ${sourceOptionsHtml}
                                </select>
                            </div>

                            ${apiKeyBlock}

                            <details class="mb-3">
                                <summary class="fw-bold mb-2">${escapeHtml(S.advancedoptions)}</summary>
                                <div class="row g-3 mt-1">
                                    <div class="col-md-3">
                                        <label class="form-label" for="pp-pagefrom">${escapeHtml(S.pagefrom)}</label>
                                        <input type="number" id="pp-pagefrom" class="form-control" min="1" placeholder="1">
                                    </div>
                                    <div class="col-md-3">
                                        <label class="form-label" for="pp-pageto">${escapeHtml(S.pageto)}</label>
                                        <input type="number" id="pp-pageto" class="form-control" min="1" placeholder="${cfg.maxPages || 100}">
                                    </div>
                                    <div class="col-md-6">
                                        <label class="form-label" for="pp-model">${escapeHtml(S.geminimodel)}</label>
                                        <input type="text" id="pp-model" class="form-control" value="${escapeHtml(cfg.defaultModel || 'gemini/gemini-3.5-flash-lite')}">
                                    </div>
                                </div>
                            </details>

                            <button type="submit" id="pp-submit" class="btn btn-primary">
                                ${escapeHtml(isLecture ? S.lecturegeneratecards : S.generatepractice)}
                            </button>
                        </form>
                    </div>
                </div>
                <div id="pp-status" aria-live="polite"></div>
                <div id="pp-result"></div>
            `;

            const form = root.querySelector('#pp-form');
            const titleEl = root.querySelector('#pp-title');
            const countEl = root.querySelector('#pp-count');
            const modeUpload = root.querySelector('#pp-mode-upload');
            const modeCourse = root.querySelector('#pp-mode-course');
            const uploadWrap = root.querySelector('#pp-upload-wrap');
            const courseWrap = root.querySelector('#pp-course-wrap');
            const fileEl = root.querySelector('#pp-file');
            const courseSelectEl = root.querySelector('#pp-course-file');
            const apiKeyEl = root.querySelector('#pp-apikey');
            if (apiKeyEl) {
                const unlockKey = () => apiKeyEl.removeAttribute('readonly');
                apiKeyEl.addEventListener('focus', unlockKey, {once: true});
                apiKeyEl.addEventListener('pointerdown', unlockKey, {once: true});
            }
            const rememberEl = root.querySelector('#pp-remember');
            const pageFromEl = root.querySelector('#pp-pagefrom');
            const pageToEl = root.querySelector('#pp-pageto');
            const modelEl = root.querySelector('#pp-model');
            const submitBtn = root.querySelector('#pp-submit');
            const statusBox = root.querySelector('#pp-status');
            const resultBox = root.querySelector('#pp-result');
            const draft = new Drafts.Draft(cfg, resultBox, () => {
                if (submitBtn.disabled) {
                    return;
                }
                draft.clear();
                lastOutput = null;
                resultBox.replaceChildren();
                statusBox.replaceChildren();
            });

            function setBusy(value) {
                submitBtn.disabled = value;
                draft.discardButton.disabled = value;
                form.inert = value;
            }

            function syncMode() {
                const isCourse = modeCourse.checked;
                uploadWrap.classList.toggle('d-none', isCourse);
                courseWrap.classList.toggle('d-none', !isCourse);
            }
            modeUpload.addEventListener('change', syncMode);
            modeCourse.addEventListener('change', syncMode);

            const readPdfFiles = PdfFiles.bind(fileEl, cfg, S, titleEl);
            const readAssessment = AssessmentUI.bindSelector(root, 'pp');
            courseSelectEl.addEventListener('change', () => {
                if (titleEl && !titleEl.value.trim() && courseSelectEl.value) {
                    const found = sources.find(s => String(s.id) === String(courseSelectEl.value));
                    if (found) {
                        titleEl.value = found.filename.replace(/\.pdf$/i, '');
                    }
                }
            });

            function bindHistorySave(getArgs) {
                const saveBtn = resultBox.querySelector('#pp-save-btn');
                const saveMsg = resultBox.querySelector('#pp-save-msg');
                let pending;
                const save = () => {
                    if (pending) {
                        return pending;
                    }
                    if (submitBtn.disabled) {
                        return Promise.reject(new Error('Đang xử lý bài học.'));
                    }
                    const args = getArgs();
                    if (!args) {
                        return;
                    }
                    setBusy(true);
                    saveBtn.disabled = true;
                    saveMsg.replaceChildren();
                    // Moodle core/ajax returns a jQuery Deferred without Promise.finally().
                    pending = Promise.resolve().then(() =>
                        Ajax.call([{methodname: 'local_pdfquiz_save_item', args}])[0]
                    ).then(async res => {
                        await draft.clear();
                        const query = new URLSearchParams({id: res.id});
                        if (args.outputtype === 'lecture') {
                            query.set('output', 'lecture');
                        }
                        const viewUrl = cfg.viewBaseUrl + '?' + query;
                        saveMsg.innerHTML = `<div class="alert alert-success py-2">
                            ${escapeHtml(S.savedtohistory)}
                            <a href="${escapeHtml(viewUrl)}" class="alert-link ms-2">${escapeHtml(S.open)}</a>
                        </div>`;
                        return {id: res.id, url: viewUrl};
                    }).catch(err => {
                        pending = null;
                        saveBtn.disabled = false;
                        const msg = (err && (err.message || err.error)) || 'Could not save to history.';
                        saveMsg.innerHTML = `<div class="alert alert-danger py-2">${escapeHtml(msg)}</div>`;
                        throw err;
                    }).finally(() => setBusy(false));
                    return pending;
                };
                saveBtn.addEventListener('click', () => save()?.catch(() => {}));
                return save;
            }

            async function renderLecture(data) {
                if (!data.lecturecontext?.sections?.length || data.content?.output_type !== 'lecture') {
                    throw new Error(S.lecturecardsunavailable);
                }
                const {html} = await Templates.renderForPromise('local_pdfquiz/lecture_cards', data.lecturecontext);
                resultBox.innerHTML = `
                    <h3 class="h5 mt-4 mb-3" tabindex="-1">${escapeHtml(data.title)}</h3>
                    <div class="mb-3">
                        <button type="button" id="pp-save-btn" class="btn btn-success">${escapeHtml(S.savehistory)}</button>
                        <div class="form-text">${escapeHtml(S.practicedrafthelp)}</div>
                        <div id="pp-save-msg" class="mt-2" role="status"></div>
                    </div>
                    ${html}`;
                const saveDraft = bindHistorySave(() => ({
                    title: data.title, extractedtext: data.extractedtext, content: JSON.stringify(data.content),
                    pagecount: data.pagecount, outputtype: 'lecture',
                }));
                await Practice.enhance(resultBox, {source: 'pdf', saveDraft});
                resultBox.querySelector('h3').focus();
            }

            function renderResult(data, title, refineNotice) {
                const content = data.content || {};
                const sum = content.summary || {};
                const points = Array.isArray(sum.main_points) ? sum.main_points : [];
                const segments = Array.isArray(content.segments) ? content.segments : [];
                const rs = data.routing_summary || {};

                let segsHtml = '';
                segments.forEach((seg, i) => {
                    const pageInfo = (seg.page_start || seg.page_end)
                        ? ` (Trang ${seg.page_start || 1}–${seg.page_end || seg.page_start || 1})`
                        : '';
                    let qsHtml = '';
                    (seg.quiz || []).forEach((q, j) => {
                        const optsHtml = (q.options || []).map(o => `<li>${escapeHtml(o)}</li>`).join('');
                        qsHtml += `
                            <div class="border rounded p-3 mb-2">
                                ${AssessmentUI.renderQuestionBadgesHtml(q)}
                                <h6>${j + 1}. ${escapeHtml(q.question)}</h6>
                                <ol type="A">${optsHtml}</ol>
                                <details>
                                    <summary>${escapeHtml(S.showanswer)}</summary>
                                    <p class="mt-2 mb-1"><strong>${escapeHtml(S.answer)}:</strong> <span class="pdfquiz-option-correct">${escapeHtml(q.correct_answer)}</span></p>
                                    <p class="mb-0 text-muted">${escapeHtml(q.explanation || '')}</p>
                                </details>
                            </div>
                        `;
                    });
                    segsHtml += `
                        <div class="card mb-3">
                            <div class="card-body">
                                <h4>${escapeHtml(S.segment)} ${i + 1}${escapeHtml(pageInfo)}</h4>
                                <p>${escapeHtml(seg.segment_summary || '')}</p>
                                ${qsHtml}
                            </div>
                        </div>
                    `;
                });

                const chipsHtml = QUICK_CHIPS.map(chip =>
                    `<button type="button" class="btn btn-outline-secondary btn-sm pdfquiz-chip" data-chip="${escapeHtml(chip)}">${escapeHtml(chip)}</button>`
                ).join('');

                resultBox.innerHTML = `
                    <div class="card mb-3 border-primary pdfquiz-refine-bar">
                        <div class="card-body">
                            <label class="form-label fw-bold mb-2" for="pp-refine-input">${escapeHtml(S.refineheading)}</label>
                            <div class="d-flex flex-wrap gap-1 mb-2">${chipsHtml}</div>
                            <div class="input-group">
                                <input type="text" id="pp-refine-input" class="form-control" maxlength="1000"
                                       placeholder="${escapeHtml(S.refineplaceholder)}">
                                <button type="button" id="pp-refine-btn" class="btn btn-primary">${escapeHtml(S.refinebutton)}</button>
                            </div>
                            <div id="pp-refine-status" class="mt-2">${refineNotice ? `<div class="alert alert-success py-2 mb-0">${escapeHtml(refineNotice)}</div>` : ''}</div>
                        </div>
                    </div>

                    ${AssessmentUI.renderSummaryHtml(content)}
                    <div class="card mb-3 border-success">
                        <div class="card-body">
                            <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
                                <h4 class="mb-0">${escapeHtml(title)}</h4>
                                <button type="button" id="pp-save-btn" class="btn btn-success btn-sm">${escapeHtml(S.savehistory)}</button>
                            </div>
                            <p class="text-muted small mb-2">
                                Trang: <strong>${rs.total || data.pagecount || 1}</strong>
                                (Text: ${rs.text_heavy || 0}, Mixed: ${rs.mixed || 0}, Visual: ${rs.visual_heavy || 0}, OCR: ${data.ocr_pages_count || 0})
                                · Thời gian: ${data.processing_time_seconds || 0}s
                            </p>
                            <div id="pp-save-msg" role="status"></div>
                            <h5>${escapeHtml(S.summary)}</h5>
                            <p>${escapeHtml(sum.short_summary || '')}</p>
                            ${points.length ? `<h6>${escapeHtml(S.mainpoints)}</h6><ul>${points.map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul>` : ''}
                        </div>
                    </div>
                    ${segsHtml}
                    <details class="mb-3">
                        <summary>${escapeHtml(S.extractedtext)}</summary>
                        <pre class="border rounded p-3 mt-2 bg-light" style="white-space:pre-wrap;max-height:360px;overflow:auto;">${escapeHtml(data.extractedtext || '')}</pre>
                    </details>
                `;

                const refineInput = resultBox.querySelector('#pp-refine-input');
                const refineBtn = resultBox.querySelector('#pp-refine-btn');
                const refineStatus = resultBox.querySelector('#pp-refine-status');
                resultBox.querySelectorAll('.pdfquiz-chip').forEach(btn => {
                    btn.addEventListener('click', () => {
                        const text = btn.getAttribute('data-chip') || '';
                        const cur = refineInput.value.trim();
                        refineInput.value = cur ? (cur + '; ' + text) : text;
                        refineInput.focus();
                    });
                });

                async function handleRefine() {
                    const feedback = refineInput.value.trim();
                    if (!feedback) {
                        refineStatus.innerHTML = `<div class="alert alert-warning py-2 mb-0">${escapeHtml(S.refineempty)}</div>`;
                        refineInput.focus();
                        return;
                    }
                    if (submitBtn.disabled || !lastOutput) {
                        return;
                    }
                    setBusy(true);
                    refineBtn.disabled = true;
                    refineStatus.innerHTML = `<div class="alert alert-info py-2 mb-0 pdfquiz-progress">
                        <span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                        <span>${escapeHtml(S.refining)}</span>
                    </div>`;
                    try {
                        const fd = new FormData();
                        fd.append('sesskey', cfg.sesskey);
                        fd.append('feedback', feedback);
                        fd.append('extractedtext', lastOutput.extractedtext);
                        fd.append('content', JSON.stringify(lastOutput.content));
                        fd.append('questioncount', String(parseInt(countEl.value, 10) || 5));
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
                        const preview = {...data, content: refined.content};
                        const notice = S.refinedsuccess.replace('{$a}', refined.processing_time_seconds || 0);
                        renderResult(preview, title, notice);
                        lastOutput = preview;
                        draft.save(preview);
                    } catch (err) {
                        refineBtn.disabled = false;
                        const msg = (err && (err.message || err.error)) || 'Refinement failed.';
                        refineStatus.innerHTML = `<div class="alert alert-danger py-2 mb-0">${escapeHtml(msg)}</div>`;
                    } finally {
                        setBusy(false);
                    }
                }

                refineBtn.addEventListener('click', handleRefine);
                refineInput.addEventListener('keydown', (ev) => {
                    if (ev.key === 'Enter') {
                        ev.preventDefault();
                        handleRefine();
                    }
                });

                bindHistorySave(() => lastOutput && {
                    title: lastOutput.title,
                    extractedtext: lastOutput.extractedtext,
                    content: JSON.stringify(lastOutput.content),
                    pagecount: lastOutput.pagecount || 1,
                });
            }

            form.addEventListener('submit', async(e) => {
                e.preventDefault();
                if (submitBtn.disabled) {
                    return;
                }
                const title = titleEl?.value.trim() || '';
                const count = countEl ? (parseInt(countEl.value, 10) || 5) : 3;
                const isCourse = modeCourse.checked;
                const apiKey = apiKeyEl ? apiKeyEl.value.trim() : '';

                if (cfg.allowUserKey && rememberEl) {
                    Drafts.rememberedKey(KEY_STORAGE, rememberEl.checked ? apiKey : '');
                }

                if (titleEl && !title) {
                    titleEl.focus();
                    return;
                }
                if (isCourse && !courseSelectEl.value) {
                    statusBox.innerHTML = `<div class="alert alert-danger">${escapeHtml(S.nocoursepdfs)}</div>`;
                    return;
                }

                setBusy(true);
                resultBox.inert = true;
                statusBox.innerHTML = `<div class="alert alert-info pdfquiz-progress">
                    <span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
                    <span>${escapeHtml(S.processingpdf)}</span>
                </div>`;

                try {
                    const fd = new FormData();
                    fd.append('sesskey', cfg.sesskey);
                    fd.append('questioncount', String(count));
                    if (isLecture) {
                        fd.append('outputtype', 'lecture');
                        fd.append('cardcontext', '1');
                    }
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
                    const assess = readAssessment();
                    fd.append('assessment_preset', assess.preset);
                    if (assess.bloomLevels.length) {
                        fd.append('bloom_levels', assess.bloomLevels.join(','));
                    }
                    if (assess.skillIds.length) {
                        fd.append('skill_ids', assess.skillIds.join(','));
                    }
                    fd.append('enable_quality_check', assess.qualityCheck ? '1' : '0');

                    const resp = await fetch(cfg.processUrl, {
                        method: 'POST',
                        credentials: 'same-origin',
                        body: fd,
                    });
                    const data = await resp.json();
                    if (!resp.ok || data.error || data.exception) {
                        throw new Error(data.error || data.message || ('HTTP ' + resp.status));
                    }
                    statusBox.innerHTML = '';
                    const names = Array.isArray(data.source_names) ? data.source_names : [data.filename || ''];
                    const heading = isLecture ? (PdfFiles.title(names) || S.lectureselfstudy) : title;
                    const preview = Drafts.pdfPreview(data, heading, form, 'pp', assess);
                    if (isLecture) {
                        await renderLecture(preview);
                    } else {
                        renderResult(preview, heading, '');
                    }
                    lastOutput = preview;
                    draft.save(preview);
                } catch (err) {
                    const msg = (err && (err.message || err.error)) || 'PDF processing failed.';
                    statusBox.innerHTML = `<div class="alert alert-danger">${escapeHtml(msg)}</div>`;
                } finally {
                    resultBox.inert = false;
                    setBusy(false);
                }
            });

            await draft.restore(async data => {
                Drafts.restorePdfForm(form, 'pp', data);
                if (isLecture) {
                    await renderLecture(data);
                } else {
                    renderResult(data, data.title, '');
                }
                lastOutput = data;
            }, form);
        }
    };
});
