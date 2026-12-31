/** Display and save answers to lecture/quiz practice questions + Live Competency Profile + 1-Click Adaptive Quiz. */
define(['core/str', 'core/ajax', 'local_pdfquiz/assessment_ui'], function(Str, Ajax, AssessmentUI) {
    const stringKeys = [
        'practicecorrect', 'practiceincorrect', 'practiceselected', 'practiceanswer', 'practiceprogress',
        'practicesaving', 'practicesaved', 'practicesaveerror', 'practiceretry', 'practiceinvalidanswer',
        'practiceprofiletitle', 'practiceprofiledone', 'practiceprofilecorrect', 'practiceprofilenotdone',
        'practiceprofilefew', 'practiceprofilebloom', 'practiceprofileskills', 'practiceprofileweak',
        'practiceprofilestart', 'practiceprofilegeneral', 'practiceprofilereference',
        'practiceadaptiveheading', 'practiceadaptivescore', 'practiceadaptivekey', 'practiceadaptivekeyoptional',
        'practiceadaptivecount', 'practiceadaptivegenerate', 'practiceadaptiveregeneration',
        'practiceadaptiveloading', 'practiceadaptiveerror',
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

    function questionControl(question, texts, tracking, slot, session, showBadges = true) {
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
        const badgesHtml = showBadges ? AssessmentUI.renderQuestionBadgesHtml(question) : '';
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


    function practiceText(texts, key, values) {
        return texts[key].replace(/\{(\w+)\}/g, (token, name) => values[name] ?? token);
    }

    function renderAdaptiveQuizPanel(container, data, texts) {
        const questions = Array.isArray(data.questions) ? data.questions : [];
        const adaptiveSession = createSessionTracker();
        const list = element('div', 'pq-adaptive-list');
        questions.forEach((question, index) => {
            const control = questionControl(question, texts, null, 'adaptive-' + index, adaptiveSession, false);
            if (control) {
                const card = element('div', 'border rounded px-3 pt-3 mb-2');
                card.append(control);
                list.append(card);
            }
        });

        const heading = element('h4', 'h6 mb-2', texts.practiceadaptiveheading);
        const score = element('p', 'small text-muted mb-2');
        score.setAttribute('role', 'status');
        const updateScore = () => {
            const snap = adaptiveSession.snapshot();
            score.textContent = practiceText(texts, snap.answered ? 'practiceadaptivescore' : 'practiceprofiledone', {
                done: snap.answered, total: snap.total, correct: snap.correct,
            });
        };
        const tip = compact(data.study_tip);
        container.replaceChildren(heading);
        if (tip) {
            container.append(element('p', 'small mb-2', tip));
        }
        container.append(score, list);
        adaptiveSession.onChange(updateScore);
        updateScore();
    }

    function profileRows(title, rows, texts, isBloom = false) {
        const groups = rows.filter(row => row.total > 0);
        if (!groups.length) {
            return null;
        }
        const section = element('div', 'col-12 col-md-6');
        section.append(element('h4', 'h6 mb-2', title));
        const list = element('dl', 'small mb-0');
        for (const row of groups) {
            const item = element('div', 'd-flex justify-content-between gap-2 py-1 border-bottom');
            const label = element('dt', 'd-flex align-items-start gap-2 fw-normal');
            const code = element('span', 'badge rounded-2 flex-shrink-0 pq-profile-code', isBloom ? row.code : row.id);
            label.append(code, element('span', '', row.labelVi));
            const value = row.answered
                ? practiceText(texts, 'practiceprofilecorrect', {correct: row.correct, done: row.answered})
                : texts.practiceprofilenotdone;
            const result = element('dd', 'mb-0 text-muted text-end pq-profile-result', value);
            if (row.answered && row.insufficientEvidence) {
                result.append(element('span', 'd-block', texts.practiceprofilefew));
            }
            item.append(label, result);
            list.append(item);
        }
        section.append(list);
        return section;
    }

    function renderProfile(stats, summary, session, texts) {
        const snap = session.snapshot();
        summary.textContent = practiceText(texts, 'practiceprofiledone', {done: snap.answered, total: snap.total});
        const weak = snap.weakSkills.map(id => AssessmentUI.SKILL_BY_ID[id]?.labelVi).filter(Boolean);
        const hint = weak.length
            ? practiceText(texts, 'practiceprofileweak', {skills: weak.join(', ')})
            : texts[snap.answered ? 'practiceprofilegeneral' : 'practiceprofilestart'];
        const group = element('div', 'row g-3 mb-2');
        const bloom = profileRows(texts.practiceprofilebloom, snap.blooms, texts, true);
        const skills = profileRows(texts.practiceprofileskills, snap.skills, texts);
        if (bloom) {
            group.append(bloom);
        }
        if (skills) {
            group.append(skills);
        }
        stats.replaceChildren(element('p', 'small text-muted mb-2', hint));
        if (bloom || skills) {
            stats.append(group);
        }
        if (snap.answered && snap.statsProvisional) {
            stats.append(element('p', 'small text-muted mb-2', texts.practiceprofilereference));
        }
    }

    function adaptiveForm(container, session, cfg, texts) {
        const form = element('form', 'border-top pt-3 mt-3');
        form.setAttribute('autocomplete', 'off');
        const id = 'pq-adaptive-' + ++nextGroup;
        const rows = element('div', 'row g-2 align-items-end');
        let keyInput;
        if (cfg.allowUserKey) {
            const keyGroup = element('div', 'col-12 col-sm-7');
            const keyLabel = element('label', 'form-label mb-1', texts.practiceadaptivekey);
            keyLabel.htmlFor = id + '-key';
            keyInput = element('input', 'form-control form-control-sm');
            keyInput.type = 'password';
            keyInput.id = keyLabel.htmlFor;
            keyInput.autocomplete = 'new-password';
            keyInput.spellcheck = false;
            keyGroup.append(keyLabel, keyInput);
            rows.append(keyGroup);
        }

        const countGroup = element('div', 'col-auto');
        const countLabel = element('label', 'form-label mb-1', texts.practiceadaptivecount);
        countLabel.htmlFor = id + '-count';
        const countInput = element('select', 'form-select form-select-sm');
        countInput.id = countLabel.htmlFor;
        for (const count of [3, 5, 8]) {
            const option = element('option', '', String(count));
            option.value = String(count);
            countInput.append(option);
        }
        countInput.value = '5';
        countGroup.append(countLabel, countInput);
        const action = element('div', 'col-auto');
        const button = element('button', 'btn btn-primary btn-sm', texts.practiceadaptivegenerate);
        button.type = 'submit';
        action.append(button);
        rows.append(countGroup, action);
        form.append(rows);
        if (keyInput && cfg.hasSystemKey) {
            const help = element('p', 'form-text mb-0', texts.practiceadaptivekeyoptional);
            help.id = id + '-key-help';
            keyInput.setAttribute('aria-describedby', help.id);
            form.append(help);
        }

        const status = element('p', 'small text-muted mb-0 mt-2');
        status.hidden = true;
        status.setAttribute('role', 'status');
        const error = element('div', 'alert alert-danger py-2 mt-2 mb-0');
        error.hidden = true;
        error.setAttribute('role', 'alert');
        const output = element('div', 'pq-adaptive-output mt-3');
        output.hidden = true;
        form.append(status, error);
        container.append(form, output);
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (button.disabled) {
                return;
            }
            const current = session.snapshot();
            const data = new FormData();
            data.append('sesskey', cfg.sesskey);
            data.append('source', cfg.source);
            data.append('itemid', String(cfg.itemid));
            data.append('questioncount', countInput.value);
            data.append('weak_skills', current.weakSkills.join(','));
            data.append('weak_blooms', current.weakBlooms.join(','));
            const apiKey = keyInput?.value.trim();
            if (apiKey) {
                data.append('apikey', apiKey);
            }

            button.disabled = true;
            error.hidden = true;
            status.textContent = texts.practiceadaptiveloading;
            status.hidden = false;
            try {
                const response = await fetch(cfg.url, {method: 'POST', credentials: 'same-origin', body: data});
                const result = await response.json();
                if (!response.ok || result.error || result.exception || !Array.isArray(result.questions) || !result.questions.length) {
                    throw new Error(result.message || (typeof result.error === 'string' ? result.error : '') ||
                        texts.practiceadaptiveerror);
                }
                renderAdaptiveQuizPanel(output, result, texts);
                button.textContent = texts.practiceadaptiveregeneration;
                output.hidden = false;
                output.scrollIntoView({behavior: 'smooth', block: 'nearest'});
            } catch (exception) {
                error.textContent = exception instanceof SyntaxError ? texts.practiceadaptiveerror :
                    (exception?.message || texts.practiceadaptiveerror);
                error.hidden = false;
            } finally {
                status.hidden = true;
                button.disabled = false;
            }
        });
    }

    async function mountCompetencyPanel(host, session, adaptiveCfg) {
        if (!host || !session || !session.count() || host.querySelector('.pq-competency-panel')) {
            return;
        }
        const texts = await labels();
        const panel = element('section', 'card mt-4 pq-competency-panel');
        const body = element('div', 'card-body');
        const header = element('div', 'card-header pq-profile-header d-flex justify-content-between align-items-center flex-wrap gap-2');
        const summary = element('span', 'small fw-semibold rounded-pill pq-profile-counter pq-profile-result');
        header.append(element('h3', 'h5 mb-0', texts.practiceprofiletitle), summary);
        const stats = element('div', 'pq-profile-stats');
        body.append(stats);
        if (adaptiveCfg) {
            adaptiveForm(body, session, adaptiveCfg, texts);
        }
        panel.append(header, body);
        host.append(panel);
        const update = () => renderProfile(stats, summary, session, texts);
        session.onChange(update);
        update();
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
