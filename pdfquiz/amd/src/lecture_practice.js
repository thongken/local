/** Offer feedback when a student selects an answer on a lecture card. */
define(['core/str'], function(Str) {
    const stringKeys = ['practicecorrect', 'practiceincorrect', 'practiceselected', 'practiceanswer'];
    let strings;
    let nextGroup = 0;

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

    function questionControl(question, labels) {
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

        options.forEach((option, index) => {
            const row = element('div', 'form-check mb-1');
            const input = element('input', 'form-check-input');
            input.type = 'radio';
            input.name = name;
            input.value = String(index);
            input.id = name + '-' + index;
            const label = element('label', 'form-check-label', option);
            label.htmlFor = input.id;
            input.addEventListener('change', () => {
                showFeedback(index);
            });
            row.append(input, label);
            group.append(row);
        });
        group.append(status);
        return group;
    }

    async function renderer() {
        const texts = await labels();
        return question => questionControl(question, texts);
    }

    async function enhance(root = document) {
        const questions = root.querySelectorAll('.local-pdfquiz-lecture-cards ol > li');
        if (!questions.length) {
            return;
        }
        const render = await renderer();
        for (const question of questions) {
            const prompt = question.querySelector(':scope > p');
            const options = Array.from(question.querySelectorAll(':scope > ul > li'));
            const answerParagraphs = question.querySelectorAll(':scope > details > p');
            if (!prompt || !question.querySelector(':scope > ul > li:nth-of-type(2)') || !answerParagraphs.length) {
                continue;
            }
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
            });
            if (control) {
                question.replaceChildren(control);
            }
        }
    }

    return {enhance, renderer};
});
