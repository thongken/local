/** Display and save answers to lecture review questions. */
define(['core/str', 'core/ajax'], function(Str, Ajax) {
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
                // A refresh during the request can retry the selection in this tab and session.
                const value = {choice, token: String(performance.timeOrigin) + '-' + ++nextPending};
                try {
                    sessionStorage.setItem(key, JSON.stringify(value));
                } catch {
                    // The server can save the answer even when browser storage is unavailable.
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
                        // Storage may be disabled in this browsing context.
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

    function questionControl(question, labels, tracking, slot) {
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
        const retry = element('button', 'btn btn-link btn-sm', labels.practiceretry);
        retry.type = 'button';
        retry.hidden = true;
        let saveQueue = Promise.resolve();
        let selection = saved;
        let change = 0;

        function showFeedback(index) {
            const correct = index === correctIndex;
            const feedback = element('div', 'alert py-2 mb-0 ' + (correct ? 'alert-success' : 'alert-danger'));
            feedback.append(element('p', 'fw-semibold mb-1', correct ? labels.practicecorrect : labels.practiceincorrect));
            if (!correct) {
                feedback.append(element('p', 'mb-1', labels.practiceselected.replace('{$a}', () => options[index])));
            }
            feedback.append(element('p', 'mb-0', labels.practiceanswer.replace('{$a}', () => options[correctIndex])));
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
            saveStatus.textContent = labels.practicesaving;
            retry.hidden = true;
            // Preserve the order of changes to this question even if the connection is slow.
            saveQueue = saveQueue.then(async () => {
                const url = await tracking.save(slot, index);
                tracking.retire(slot, staged);
                if (url && group.isConnected && window.location.href !== url) {
                    window.history.replaceState(window.history.state, '', url);
                }
                if (sequence === change) {
                    saveStatus.textContent = labels.practicesaved;
                }
            }).catch(error => {
                if (sequence === change) {
                    saveStatus.textContent = error?.message || labels.practicesaveerror;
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
                    saveStatus.textContent = labels.practicesaved;
                }
            }
        }
        return group;
    }

    async function renderer(options = {}) {
        const texts = await labels();
        const tracking = tracker(options, texts);
        return (question, slot) => questionControl(question, texts, tracking, slot);
    }

    async function enhance(root = document, settings = {}) {
        const questions = root.querySelectorAll('.local-pdfquiz-lecture-cards ol > li');
        if (!questions.length) {
            return;
        }
        const render = await renderer(settings);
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
                // Before the card template, one paragraph held both the answer and its explanation.
                const prefix = values.filter(option => option && answer.startsWith(option + ' — '))
                    .sort((first, second) => second.length - first.length)[0];
                if (prefix) {
                    explanation = answer.slice(prefix.length + 3);
                    answer = prefix;
                }
            }
            const control = render({
                question: prompt.textContent,
                options: values,
                correct_answer: answer,
                explanation,
                option_explanations: options.map(option => option.dataset.practiceFeedback),
            }, slot);
            if (control) {
                question.replaceChildren(control);
            }
        }
    }

    async function addReportLink(root, url) {
        const link = element('a', 'btn btn-outline-primary mb-3', (await labels()).practiceprogress);
        link.href = url;
        root.prepend(link);
    }

    return {enhance, renderer, addReportLink};
});
