/** Display and save answers to lecture/quiz practice questions + Live Competency Profile + 1-Click Adaptive Quiz. */
define(['core/str', 'core/ajax', 'local_pdfquiz/assessment_ui'], function(Str, Ajax, AssessmentUI) {
    const stringKeys = [
        'practicecorrect', 'practiceincorrect', 'practiceselected', 'practiceanswer', 'practiceprogress',
        'practicesaving', 'practicesaved', 'practicesaveerror', 'practiceretry', 'practiceinvalidanswer',
    ];
    let strings;
    let nextGroup = 0;
    let nextPending = 0;

    function compact(value) {
        return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
    }

    function element(tag, className, text) {
        const node = document.createElement(tag);
        node.className = className;
        if (text) {
            node.textContent = text;
        }
        return node;
    }

    function labels() {
        strings ??= Str.get_strings(stringKeys.map(key => ({key, component: 'local_pdfquiz'})))
            .then(values => Object.fromEntries(stringKeys.map((key, index) => [key, values[index]])));
        return strings;
    }

    function request(args) {
        return Ajax.call([{methodname: 'local_pdfquiz_lecture_practice', args}])[0];
    }

    function tracker({progress, source, saveDraft}, texts) {
        if (!progress && !saveDraft) {
            return null;
        }
        const slots = data => new Map(data.questions.map(question => [question.slot, question]));
        const initial = progress ? slots(progress) : null;
        const session = window.M?.cfg?.sesskey;
        const storageKey = slot => session && initial?.has(slot)
            ? ['lecture-practice', session, progress.source, progress.itemid, initial.get(slot).key].join(':')
            : '';
        let setup;
        return {
            choice: slot => initial?.get(slot)?.choice ?? -1,
            canSave: slot => initial ? initial.has(slot) : typeof slot === 'string',
            pending: slot => {
                const key = storageKey(slot);
                if (!key) {
                    return null;
                }
                try {
                    const value = JSON.parse(sessionStorage.getItem(key));
                    return Number.isInteger(value?.choice) && value.choice >= 0 ? value : null;
                } catch {
                    return null;
                }
            },
            stage: (slot, choice) => {
                const key = storageKey(slot);
                if (!key) {
                    return null;
                }
                const value = {choice, token: String(performance.timeOrigin) + '-' + ++nextPending};
                try {
                    sessionStorage.setItem(key, JSON.stringify(value));
                } catch {
                    // Server persistence still works when browser storage is unavailable.
                }
                return value;
            },
            retire: (slot, value) => {
                if (value) {
                    try {
                        const key = storageKey(slot);
                        if (sessionStorage.getItem(key) === JSON.stringify(value)) {
                            sessionStorage.removeItem(key);
                        }
                    } catch {
                        // Ignore disabled storage.
                    }
                }
            },
            save: async (slot, choice) => {
                setup ??= progress
                    ? Promise.resolve({id: progress.itemid, questions: initial})
                    : saveDraft().then(async ({id, url}) => ({
                        id, url, questions: slots(await request({source, itemid: id})),
                    })).catch(error => {
                        setup = null;
                        throw error;
                    });
                const {id, url, questions} = await setup;
                const question = questions.get(slot);
                if (!question) {
                    throw new Error(texts.practiceinvalidanswer);
                }
                await request({source: progress?.source ?? source, itemid: id, key: question.key, choice});
                return url;
            },
        };
    }

    function createSessionTracker() {
        const items = [];
        const listeners = new Set();
        return {
            register(entry) {
                items.push(entry);
                listeners.forEach(fn => fn());
            },
            update(entry, selected) {
                entry.selected = selected;
                listeners.forEach(fn => fn());
            },
            snapshot() {
                return AssessmentUI.computeProfile(items);
            },
            onChange(fn) {
                listeners.add(fn);
                return () => listeners.delete(fn);
            },
            count() {
                return items.length;
            },
        };
    }

    function questionControl(question, texts, tracking, slot, session) {
        if (!Array.isArray(question.options) || question.options.length < 2) {
            return null;
        }
        const options = question.options.map(compact);
        const answer = compact(question.correct_answer);
        let correctIndex = options.indexOf(answer);
        if (correctIndex < 0 && /^[A-D]$/i.test(answer)) {
            correctIndex = answer.toUpperCase().charCodeAt(0) - 65;
        }
        if (!compact(question.question) || correctIndex < 0 || correctIndex >= options.length || options.some(option => !option) ||
                new Set(options).size !== options.length) {
            return null;
        }

        const group = element('fieldset', 'mb-3');
        const badgesHtml = AssessmentUI.renderQuestionBadgesHtml(question);
        if (badgesHtml) {
            const badgeWrap = document.createElement('div');
            badgeWrap.innerHTML = badgesHtml;
            group.append(badgeWrap);
        }
        group.append(element('legend', 'fs-6 fw-semibold mb-2', compact(question.question)));
        const name = 'local-pdfquiz-practice-' + ++nextGroup;
        const status = element('div', 'mt-2');
        status.setAttribute('role', 'status');
        status.setAttribute('aria-atomic', 'true');
        const explanation = compact(question.explanation);
        const reasons = Array.isArray(question.option_explanations) ? question.option_explanations : [];
        const tracked = tracking?.canSave(slot);
        const pending = tracked ? tracking.pending(slot) : null;
        const saved = pending?.choice ?? (tracked ? tracking.choice(slot) : -1);
        const saveStatus = element('span', 'form-text');
        saveStatus.setAttribute('role', 'status');
        const retry = element('button', 'btn btn-link btn-sm', texts.practiceretry);
        retry.type = 'button';
        retry.hidden = true;
        let saveQueue = Promise.resolve();
        let selection = saved;
        let change = 0;

        const sessionEntry = {
            bloom_level: question.bloom_level || '',
            skill_id: question.skill_id || '',
            quality_tier: question.quality?.tier || '',
            quality_passed: question.quality ? Boolean(question.quality.passed) : null,
            correctIndex,
            selected: saved >= 0 && saved < options.length ? saved : -1,
        };
        session?.register(sessionEntry);

        function showFeedback(index) {
            const correct = index === correctIndex;
            const feedback = element('div', 'alert py-2 mb-0 ' + (correct ? 'alert-success' : 'alert-danger'));
            feedback.append(element('p', 'fw-semibold mb-1', correct ? texts.practicecorrect : texts.practiceincorrect));
            if (!correct) {
                feedback.append(element('p', 'mb-1', texts.practiceselected.replace('{$a}', () => options[index])));
            }
            feedback.append(element('p', 'mb-0', texts.practiceanswer.replace('{$a}', () => options[correctIndex])));
            const reason = compact(reasons[index]);
            if (reason) {
                feedback.append(element('p', 'mt-1 mb-0', reason));
            }
            if (explanation && explanation !== reason) {
                feedback.append(element('p', 'mt-1 mb-0', explanation));
            }
            status.replaceChildren(feedback);
        }

        function saveChoice(index, staged = tracking.stage(slot, index)) {
            const sequence = ++change;
            saveStatus.textContent = texts.practicesaving;
            retry.hidden = true;
            saveQueue = saveQueue.then(async () => {
                const url = await tracking.save(slot, index);
                tracking.retire(slot, staged);
                if (url && group.isConnected && window.location.href !== url) {
                    window.history.replaceState(window.history.state, '', url);
                }
                if (sequence === change) {
                    saveStatus.textContent = texts.practicesaved;
                }
            }).catch(error => {
                if (sequence === change) {
                    saveStatus.textContent = error?.message || texts.practicesaveerror;
                    retry.hidden = false;
                }
            });
        }
        retry.addEventListener('click', () => saveChoice(selection));

        options.forEach((option, index) => {
            const row = element('div', 'form-check mb-1');
            const input = element('input', 'form-check-input');
            input.type = 'radio';
            input.name = name;
            input.value = String(index);
            input.id = name + '-' + index;
            input.checked = saved === index;
            const label = element('label', 'form-check-label', option);
            label.htmlFor = input.id;
            input.addEventListener('change', () => {
                selection = index;
                showFeedback(index);
                session?.update(sessionEntry, index);
                if (tracked) {
                    saveChoice(index);
                }
            });
            row.append(input, label);
            group.append(row);
        });
        group.append(status);
        if (tracked) {
            const persistence = element('div', 'mt-1');
            persistence.append(saveStatus, retry);
            group.append(persistence);
            if (saved >= 0 && saved < options.length) {
                showFeedback(saved);
                if (pending) {
                    saveChoice(saved, pending);
                } else {
                    saveStatus.textContent = texts.practicesaved;
                }
            }
        }
        return group;
    }

    function renderAdaptiveQuizPanel(container, data, texts) {
        const questions = Array.isArray(data.questions) ? data.questions : [];
        const adaptiveSession = createSessionTracker();
        const headerHtml = `
            <div class="alert alert-info py-2 mb-3">
                <div class="fw-semibold mb-1">🎯 Bộ đề ôn tập cá nhân hóa đã sẵn sàng (${questions.length} câu · ${AssessmentUI.escapeHtml(data.processing_time_seconds || 0)}s)</div>
                ${data.study_tip ? `<div class="small">${AssessmentUI.escapeHtml(data.study_tip)}</div>` : ''}
            </div>
            ${AssessmentUI.renderSummaryHtml({assessment_meta: data.assessment_meta})}
        `;
        container.innerHTML = headerHtml;
        const scoreBar = element('div', 'alert alert-secondary py-2 mb-3 small');
        const updateScore = () => {
            const snap = adaptiveSession.snapshot();
            scoreBar.textContent = snap.answered
                ? `Kết quả luyện tập cá nhân hóa: đã làm ${snap.answered}/${snap.total} câu · Đúng ${snap.correct} câu (${snap.accuracy}%).`
                : `Hãy chọn đáp án cho ${snap.total} câu hỏi mục tiêu bên dưới để kiểm tra tiến bộ.`;
        };
        container.append(scoreBar);
        const list = element('div', 'pq-adaptive-list');
        questions.forEach((q, idx) => {
            const card = element('div', 'card mb-2');
            const body = element('div', 'card-body py-3');
            const ctrl = questionControl(q, texts, null, 'adaptive-' + idx, adaptiveSession);
            if (ctrl) {
                body.append(ctrl);
                card.append(body);
                list.append(card);
            }
        });
        container.append(list);
        adaptiveSession.onChange(updateScore);
        updateScore();
    }

    async function mountCompetencyPanel(host, session, adaptiveCfg) {
        if (!host || !session || !session.count()) {
            return;
        }
        const texts = await labels();
        let panel = host.querySelector('.pq-competency-panel');
        if (!panel) {
            panel = element('section', 'card mt-4 border-primary pq-competency-panel');
            host.append(panel);
        }

        const renderPanel = () => {
            const snap = session.snapshot();
            const bloomRows = snap.blooms.filter(b => b.total > 0).map(b => {
                const pct = b.accuracy !== null ? b.accuracy : 0;
                const cls = b.accuracy === null ? 'bg-secondary' : (b.accuracy >= 75 ? 'bg-success' : (b.accuracy >= 50 ? 'bg-warning' : 'bg-danger'));
                const lowNote = b.answered > 0 && b.insufficientEvidence ? ' · ít dữ liệu' : '';
                const label = b.answered > 0 ? `${b.correct}/${b.answered} đúng (${b.accuracy}%${lowNote})` : `0/${b.total} câu`;
                return `<div class="mb-2">
                    <div class="d-flex justify-content-between small mb-1">
                        <span class="badge pq-badge-bloom pq-bloom-${b.id}">${AssessmentUI.escapeHtml(b.code + ' · ' + b.labelVi)}</span>
                        <span class="text-muted">${AssessmentUI.escapeHtml(label)}</span>
                    </div>
                    <div class="progress" style="height:7px"><div class="progress-bar ${cls}" style="width:${pct}%"></div></div>
                </div>`;
            }).join('');

            const skillRows = snap.skills.filter(s => s.total > 0).map(s => {
                const pct = s.accuracy !== null ? s.accuracy : 0;
                const cls = s.accuracy === null ? 'bg-secondary' : (s.accuracy >= 75 ? 'bg-success' : (s.accuracy >= 50 ? 'bg-warning' : 'bg-danger'));
                const lowNote = s.answered > 0 && s.insufficientEvidence ? ' · ít dữ liệu' : '';
                const label = s.answered > 0 ? `${s.correct}/${s.answered} đúng (${s.accuracy}%${lowNote})` : `0/${s.total} câu`;
                return `<div class="mb-2">
                    <div class="d-flex justify-content-between small mb-1">
                        <span class="badge pq-badge-skill">${AssessmentUI.escapeHtml(s.id + ' · ' + s.labelVi)}</span>
                        <span class="text-muted">${AssessmentUI.escapeHtml(label)}</span>
                    </div>
                    <div class="progress" style="height:7px"><div class="progress-bar ${cls}" style="width:${pct}%"></div></div>
                </div>`;
            }).join('');

            const weakBadges = snap.weakSkills.map(sid => {
                const sk = AssessmentUI.SKILL_BY_ID[sid];
                const st = snap.skills.find(x => x.id === sid);
                const low = st && st.insufficientEvidence ? ' · ít dữ liệu' : '';
                const frac = st && st.answered > 0 ? ` (${st.correct}/${st.answered}${low})` : '';
                return `<span class="badge bg-danger-subtle text-danger border border-danger-subtle me-1 mb-1">${AssessmentUI.escapeHtml(sid + (sk ? ' · ' + sk.labelVi : '') + frac)}</span>`;
            }).join('');

            let diagText = 'Hãy trả lời các câu hỏi ở trên để hệ thống tổng hợp tỷ lệ đúng theo 09 nhóm kỹ năng / 06 bậc Bloom và gợi ý bộ đề ôn cá nhân hóa.';
            if (snap.answered > 0) {
                const onlyLowDataWeak = snap.weakSkills.length > 0 && snap.weakSkills.every(sid => {
                    const st = snap.skills.find(x => x.id === sid);
                    return st && st.insufficientEvidence;
                });
                const summaryPrefix = snap.eligibleAnswered > 0
                    ? `Kết quả trên tập câu đủ điều kiện: đúng ${snap.eligibleCorrect}/${snap.eligibleAnswered} câu (${snap.accuracy}%)${snap.excludedCount > 0 ? ` · ${snap.excludedCount} câu chưa tính` : ''}. `
                    : `Đã trả lời ${snap.answered}/${snap.total} câu (chưa có câu đủ điều kiện thống kê kỹ năng). `;
                diagText = summaryPrefix
                    + (snap.weakSkills.length
                        ? (onlyLowDataWeak
                            ? 'Gợi ý ôn dựa trên câu vừa trả lời sai — còn ít dữ liệu; bạn có thể bấm nút bên dưới để luyện thêm.'
                            : 'Các nhóm kỹ năng có tỷ lệ đúng thấp (<70%) được gợi ý ôn tập bên dưới — bấm nút để sinh bộ câu hỏi luyện tập mục tiêu.')
                        : (snap.eligibleAnswered > 0
                            ? 'Tỷ lệ đúng hiện tại khá tốt (lưu ý: kết quả trên ít câu chỉ mang tính gợi ý ôn tập). Có thể bấm tạo đề nâng cao để luyện thêm.'
                            : 'Cần các câu đã qua rà soát hợp lệ để tổng hợp theo nhóm kỹ năng.'));
            }
            const untaggedNote = snap.untagged > 0
                ? `<div class="small text-muted mb-1">Ghi chú: Có ${snap.untagged} câu hỏi cũ chưa gắn nhãn kỹ năng/Bloom (không tính vào thống kê kỹ năng).</div>`
                : '';
            const excludedNote = snap.excludedCount > 0
                ? `<div class="small text-warning-emphasis mb-1">⚠ Có ${snap.excludedCount} câu không đủ điều kiện (không đạt rà soát AI, dịch vụ gián đoạn hoặc vừa sửa thủ công) nên được tách riêng khỏi thống kê kỹ năng & gợi ý Adaptive.</div>`
                : '';
            const provisionalNote = snap.statsProvisional && snap.total > 0
                ? `<div class="small text-muted mb-2">Lưu ý: Bộ câu hỏi này được tạo ở chế độ không bật rà soát AI nên tỷ lệ theo kỹ năng chỉ mang tính tham khảo tạm thời cho tự luyện.</div>`
                : '';

            const badgeSummary = snap.eligibleAnswered > 0
                ? `${snap.eligibleCorrect}/${snap.eligibleAnswered} đủ điều kiện (${snap.accuracy}%)${snap.excludedCount > 0 ? ` · ${snap.excludedCount} chưa tính` : ''}`
                : (snap.answered > 0 ? `${snap.answered}/${snap.total} đã làm · chưa đủ ĐK` : `0/${snap.total} câu`);

            const existingAdaptive = panel.querySelector('.pq-adaptive-output');
            panel.innerHTML = `
                <div class="card-body">
                    <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
                        <h3 class="h5 mb-0">📊 Kết quả theo kỹ năng & Gợi ý ôn tập (09 nhóm kỹ năng theo 06 bậc Bloom)</h3>
                        <span class="badge ${snap.accuracy !== null && snap.accuracy >= 75 ? 'bg-success' : 'bg-primary'} fs-6">
                            ${AssessmentUI.escapeHtml(badgeSummary)}
                        </span>
                    </div>
                    <p class="small text-muted mb-2">${AssessmentUI.escapeHtml(diagText)}</p>
                    ${untaggedNote}${excludedNote}${provisionalNote}
                    ${(bloomRows || skillRows) ? `
                        <div class="row g-3 mb-2">
                            ${bloomRows ? `<div class="col-md-6"><h4 class="h6 mb-2">Tổng hợp theo 06 bậc Bloom</h4>${bloomRows}</div>` : ''}
                            ${skillRows ? `<div class="col-md-6"><h4 class="h6 mb-2">Chi tiết theo 09 nhóm kỹ năng (S1–S9)</h4>${skillRows}</div>` : ''}
                        </div>
                        <p class="small text-muted mb-3">Lưu ý: Tỷ lệ theo bậc Bloom là tổng hợp phân cấp từ các nhóm kỹ năng tương ứng; câu hỏi trắc nghiệm bậc B6 (Sáng tạo) cung cấp bằng chứng gián tiếp phục vụ gợi ý ôn tập.</p>
                    ` : ''}
                    ${weakBadges ? `<div class="mb-3"><span class="small fw-semibold me-2">Gợi ý ưu tiên ôn tập:</span>${weakBadges}</div>` : ''}
                    ${adaptiveCfg ? `
                        <div class="d-flex flex-wrap align-items-center gap-2 pt-2 border-top">
                            <label class="small fw-semibold mb-0" for="pq-adaptive-count">Số câu ôn:</label>
                            <select id="pq-adaptive-count" class="form-select form-select-sm" style="width:auto">
                                <option value="3">3 câu</option>
                                <option value="5" selected>5 câu</option>
                                <option value="8">8 câu</option>
                            </select>
                            <button type="button" class="btn btn-primary btn-sm pq-adaptive-btn">
                                🎯 Tạo đề ôn cá nhân hóa theo điểm yếu
                            </button>
                            <span class="small text-muted pq-adaptive-status"></span>
                        </div>
                    ` : ''}
                    <div class="pq-adaptive-output mt-3"></div>
                </div>
            `;
            if (existingAdaptive && existingAdaptive.childNodes.length) {
                panel.querySelector('.pq-adaptive-output').replaceWith(existingAdaptive);
            }

            const btn = panel.querySelector('.pq-adaptive-btn');
            if (btn && adaptiveCfg) {
                btn.addEventListener('click', async () => {
                    const countSel = panel.querySelector('#pq-adaptive-count');
                    const statusSpan = panel.querySelector('.pq-adaptive-status');
                    const outputDiv = panel.querySelector('.pq-adaptive-output');
                    const cur = session.snapshot();
                    btn.disabled = true;
                    statusSpan.textContent = 'Đang tạo bộ câu hỏi cá nhân hóa và kiểm định chất lượng AI…';
                    try {
                        const fd = new FormData();
                        fd.append('sesskey', adaptiveCfg.sesskey);
                        fd.append('source', adaptiveCfg.source);
                        fd.append('itemid', String(adaptiveCfg.itemid));
                        fd.append('questioncount', String(countSel ? countSel.value : 5));
                        if (cur.weakSkills.length) {
                            fd.append('weak_skills', cur.weakSkills.join(','));
                        }
                        if (cur.weakBlooms.length) {
                            fd.append('weak_blooms', cur.weakBlooms.join(','));
                        }
                        // Reuse browser-stored Gemini key if user configured one for Audio/Record or PDF.
                        const browserKey = window.localStorage?.getItem('local_pdfquiz_gemini_key')
                            || window.localStorage?.getItem('ml_gemini_key') || '';
                        if (browserKey) {
                            fd.append('apikey', browserKey);
                        }
                        const resp = await fetch(adaptiveCfg.url, {
                            method: 'POST',
                            credentials: 'same-origin',
                            body: fd,
                        });
                        const data = await resp.json();
                        if (!resp.ok || data.error || data.exception) {
                            throw new Error(data.error || data.message || ('HTTP ' + resp.status));
                        }
                        statusSpan.textContent = '';
                        renderAdaptiveQuizPanel(outputDiv, data, texts);
                        outputDiv.scrollIntoView({behavior: 'smooth', block: 'nearest'});
                    } catch (err) {
                        statusSpan.textContent = '';
                        outputDiv.innerHTML = `<div class="alert alert-danger py-2">${AssessmentUI.escapeHtml(err?.message || 'Không tạo được đề ôn cá nhân hóa.')}</div>`;
                    } finally {
                        btn.disabled = false;
                    }
                });
            }
        };

        session.onChange(renderPanel);
        renderPanel();
    }

    const sessionByProgress = new WeakMap();

    async function renderer(options = {}) {
        const texts = await labels();
        const tracking = tracker(options, texts);
        const session = createSessionTracker();
        if (options.progress) {
            sessionByProgress.set(options.progress, session);
        }
        return (question, slot) => questionControl(question, texts, tracking, slot, session);
    }

    async function mountProfile(host, options = {}) {
        const session = options.progress ? sessionByProgress.get(options.progress) : null;
        if (session) {
            await mountCompetencyPanel(host, session, options.adaptive || null);
        }
    }

    async function enhance(root = document, settings = {}) {
        const questions = root.querySelectorAll('.local-pdfquiz-lecture-cards ol > li, .pq-practice-quiz-list > .pq-quiz-item');
        if (!questions.length) {
            return;
        }
        const texts = await labels();
        const tracking = tracker(settings, texts);
        const session = createSessionTracker();
        let position = 0;
        for (const question of questions) {
            const prompt = question.querySelector(':scope > p');
            const options = Array.from(question.querySelectorAll(':scope > ul > li'));
            const answerParagraphs = question.querySelectorAll(':scope > details > p');
            if (!prompt || !question.querySelector(':scope > ul > li:nth-of-type(2)') || !answerParagraphs.length) {
                continue;
            }
            const slot = settings.progress?.source === 'course' ? String(position) : question.dataset.practiceSlot;
            position++;
            const values = options.map(option => compact(option.textContent));
            let answer = compact(answerParagraphs[0].textContent);
            let explanation = answerParagraphs[1]?.textContent;
            if (answerParagraphs.length === 1 && !values.includes(answer)) {
                const prefix = values.filter(option => option && answer.startsWith(option + ' — '))
                    .sort((first, second) => second.length - first.length)[0];
                if (prefix) {
                    explanation = answer.slice(prefix.length + 3);
                    answer = prefix;
                }
            }
            const quality = question.dataset.qualityScore ? {
                score: Number(question.dataset.qualityScore),
                passed: question.dataset.qualityPassed === '1',
                tier: question.dataset.qualityTier || 'rule_checked',
                checks: {},
                issues: [],
                repaired: false,
            } : null;
            const control = questionControl({
                question: prompt.textContent,
                options: values,
                correct_answer: answer,
                explanation,
                option_explanations: options.map(option => option.dataset.practiceFeedback),
                bloom_level: question.dataset.bloom || '',
                skill_id: question.dataset.skill || '',
                quality,
            }, texts, tracking, slot, session);
            if (control) {
                question.replaceChildren(control);
            }
        }
        if (session.count() > 0 && (settings.adaptive || settings.showProfile !== false)) {
            const panelHost = root.querySelector('.local-pdfquiz-lecture-cards') || root;
            await mountCompetencyPanel(panelHost, session, settings.adaptive || null);
        }
    }

    async function addReportLink(root, url) {
        const link = element('a', 'btn btn-outline-primary mb-3', (await labels()).practiceprogress);
        link.href = url;
        root.prepend(link);
    }

    return {enhance, renderer, mountProfile, addReportLink};
});
