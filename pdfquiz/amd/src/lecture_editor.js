/** Edit a generated lecture before publishing it. */
define([], function() {
    const stringKeys = [
        'summary', 'segment', 'segmentsummary', 'titlefield', 'explanation',
        'lectureexercises', 'lectureexerciseexpected', 'lectureexercisesolution', 'lecturequiz',
        'lectureeditbutton', 'lectureeditapply', 'lectureeditcancel', 'lectureeditapplied',
        'lectureeditmainpoints', 'lectureedittext', 'lectureedittakeaways', 'lectureeditexamples',
        'lectureeditinstruction', 'lectureeditquestion', 'lectureeditoption', 'lectureeditcorrectanswer',
        'lectureeditselectanswer', 'lectureeditrequired', 'lectureedituniqueoptions',
        'lectureeditoptionfeedback', 'lectureeditoptionreason',
    ];

    function refreshEditedAssessment(meta, segments) {
        if (!meta) return meta;
        const questions = segments.flatMap(section => section.quiz || []);
        const edited = questions.filter(q => q.quality?.tier === 'edited_unverified').length;
        if (!edited) return meta;

        const legacy = !meta.blueprint_slots?.length;
        const planned = new Map((meta.blueprint_slots || []).map(slot => [slot.slot, slot]));
        const bySlot = new Map();
        questions.forEach((q, index) => {
            if (!q.requested_slot && !q.requested_bloom_level && !q.requested_skill_id) return;
            const slot = q.requested_slot || index + 1;
            if (legacy && !planned.has(slot)) {
                planned.set(slot, {slot, bloom_level: q.requested_bloom_level || '', skill_id: q.requested_skill_id || ''});
            }
            if (!bySlot.has(slot)) bySlot.set(slot, q);
        });
        let matched = 0;
        let mismatched = 0;
        const unmet = [];
        for (const [slot, target] of planned) {
            const q = bySlot.get(slot);
            const bloom = q?.bloom_level || '';
            const skill = q?.skill_id || '';
            const mismatch = q && ((target.bloom_level && target.bloom_level !== bloom) || (target.skill_id && target.skill_id !== skill));
            if (mismatch) mismatched++;
            if (q && !mismatch && q.quality?.tier === 'ai_verified' && q.quality.passed) {
                matched++;
                continue;
            }
            const reason = !q ? 'missing_question' : mismatch ? 'label_mismatch'
                : q.quality?.tier !== 'ai_verified' ? 'unverified' : 'not_passed';
            unmet.push({slot, requested_bloom: target.bloom_level, requested_skill: target.skill_id,
                actual_bloom: bloom, actual_skill: skill, reason});
        }
        const anyReviewed = questions.some(q => q.quality?.tier === 'ai_verified');
        return {
            ...meta,
            quality_check_enabled: meta.quality_check_enabled ?? ['ai_verified', 'ai_unavailable', 'edited_unverified'].includes(meta.quality_gate),
            quality_gate: !anyReviewed && meta.quality_gate === 'ai_verified' ? 'edited_unverified' : meta.quality_gate,
            manually_edited: true,
            edited_questions: edited,
            quality_summary: {...meta.quality_summary, passed: questions.filter(q => q.quality?.passed).length},
            blueprint_slots: [...planned.values()],
            blueprint_coverage: {requested_total: planned.size, matched_target: matched, mismatched_target: mismatched,
                unmet_count: unmet.length, unmet_targets: unmet.slice(0, 10)},
        };
    }

    function add(parent, tag, className = '', text = '') {
        const element = document.createElement(tag);
        element.className = className;
        if (text) {
            element.textContent = text;
        }
        parent.append(element);
        return element;
    }

    function field(parent, label, value, rows = 0, required = false) {
        const wrapper = add(parent, 'label', 'd-block mb-3 fw-semibold', label);
        const input = add(wrapper, rows ? 'textarea' : 'input', 'form-control mt-1 fw-normal');
        if (rows) {
            input.rows = rows;
        } else {
            input.type = 'text';
        }
        input.value = typeof value === 'string' ? value : '';
        input.required = required;
        return input;
    }

    function listField(parent, label, values, required) {
        const current = Array.isArray(values) ? values.join('\n') : '';
        const input = field(parent, label, current, 3, required);
        return () => input.value.split('\n').map(line => line.trim()).filter(Boolean);
    }

    function group(parent, title) {
        const panel = add(parent, 'details', 'border rounded p-3 mb-3');
        add(panel, 'summary', 'fw-semibold', title);
        return add(panel, 'div', 'mt-3');
    }

    function editEntries(parent, title, entries, fields) {
        if (!Array.isArray(entries) || !entries.length) {
            return () => [];
        }
        const panel = group(parent, title);
        const read = entries.map((entry, index) => {
            const row = add(panel, 'fieldset', 'mb-3');
            add(row, 'legend', 'h6', title + ' ' + (index + 1));
            const inputs = fields.map(([key, label, rows, required]) => [
                key, field(row, label, entry[key], rows, required),
            ]);
            return () => ({
                ...entry,
                ...Object.fromEntries(inputs.map(([key, input]) => [key, input.value.trim()])),
            });
        });
        return () => read.map(entry => entry());
    }

    function editQuestions(parent, questions, strings) {
        if (!Array.isArray(questions) || !questions.length) {
            return () => [];
        }
        const panel = group(parent, strings.lecturequiz);
        const letters = ['A', 'B', 'C', 'D'];
        const read = questions.map((question, index) => {
            const row = add(panel, 'fieldset', 'mb-3');
            add(row, 'legend', 'h6', strings.lectureeditquestion + ' ' + (index + 1));
            const prompt = field(row, strings.lectureeditquestion, question.question, 2, true);
            const options = letters.map((letter, i) => field(
                row, strings.lectureeditoption.replace('{$a}', letter), question.options?.[i], 0, true,
            ));
            const correctLabel = add(row, 'label', 'd-block mb-3 fw-semibold', strings.lectureeditcorrectanswer);
            const correct = add(correctLabel, 'select', 'form-select mt-1 fw-normal');
            correct.setAttribute('aria-label', strings.lectureeditcorrectanswer);
            correct.required = true;
            const placeholder = add(correct, 'option', '', strings.lectureeditselectanswer);
            placeholder.value = '';
            letters.forEach((letter, i) => {
                const option = add(correct, 'option', '', letter);
                option.value = String(i);
            });
            const answer = typeof question.correct_answer === 'string' ? question.correct_answer.trim() : null;
            const selected = options.findIndex(input => input.value.trim() === answer);
            correct.value = selected < 0 ? '' : String(selected);
            const explanation = field(row, strings.explanation, question.explanation, 3);
            const feedback = group(row, strings.lectureeditoptionfeedback);
            const originalReasons = letters.map((_, i) => String(question.option_explanations?.[i] || '').trim());
            const reasons = letters.map((letter, i) => field(
                feedback, strings.lectureeditoptionreason.replace('{$a}', letter), originalReasons[i], 2,
            ));
            return () => {
                const answers = options.map(input => input.value.trim());
                const duplicate = answers.findIndex((value, i) => answers.indexOf(value) !== i);
                if (duplicate >= 0) {
                    options[duplicate].setCustomValidity(strings.lectureedituniqueoptions);
                }
                const questionText = prompt.value.trim();
                const correctAnswer = answers[Number(correct.value)];
                const changed = questionText !== String(question.question ?? '').trim() || correctAnswer !== answer ||
                    answers.some((value, i) => value !== String(question.options?.[i] ?? '').trim());
                const optionExplanations = reasons.map((input, i) => {
                    const reason = input.value.trim();
                    return changed && reason === originalReasons[i] ? '' : reason;
                });
                const qualityChanged = changed || explanation.value.trim() !== String(question.explanation ?? '').trim() ||
                    optionExplanations.some((reason, i) => reason !== originalReasons[i]);
                const quality = qualityChanged && question.quality ? {
                    tier: 'edited_unverified', passed: false, previous_tier: question.quality.previous_tier || question.quality.tier,
                } : question.quality;
                return {...question, question: questionText, options: answers, correct_answer: correctAnswer,
                    explanation: explanation.value.trim(), option_explanations: optionExplanations,
                    ...(quality ? {quality} : {})};
            };
        });
        return () => read.map(question => question());
    }

    return {
        stringKeys,
        open: (root, content, strings, onApply, onCancel, {requireLectureFields = false} = {}) => {
            const form = document.createElement('form');
            form.className = 'card card-body mb-3';
            const heading = add(form, 'h5', 'mb-3', strings.lectureeditbutton);
            heading.tabIndex = -1;

            const originalSummary = content.summary || {};
            const summary = group(form, strings.summary);
            const summaryText = field(summary, strings.summary, originalSummary.short_summary, 4, requireLectureFields);
            const summaryPoints = listField(summary, strings.lectureeditmainpoints, originalSummary.main_points, requireLectureFields);

            const readSections = (content.segments || []).map((section, index) => {
                const lesson = section.lesson || {};
                const panel = group(form, lesson.title || strings.segment + ' ' + (index + 1));
                panel.parentElement.open = index === 0;
                const title = field(panel, strings.titlefield, lesson.title || strings.segment + ' ' + (index + 1), 0, true);
                const sectionSummary = requireLectureFields
                    ? field(panel, strings.segmentsummary, section.segment_summary, 3, true)
                    : null;
                const text = field(panel, strings.lectureedittext, lesson.teaching_text || section.segment_summary, 10, true);
                const takeaways = listField(panel, strings.lectureedittakeaways, lesson.key_takeaways, requireLectureFields);
                const examples = editEntries(panel, strings.lectureeditexamples, lesson.examples, [
                    ['title', strings.titlefield],
                    ['explanation', strings.explanation, 4],
                ]);
                const exercises = editEntries(panel, strings.lectureexercises, section.exercises, [
                    ['instruction', strings.lectureeditinstruction, 3, true],
                    ['expected_answer', strings.lectureexerciseexpected, 2, requireLectureFields],
                    ['solution', strings.lectureexercisesolution, 4, requireLectureFields],
                ]);
                const questions = editQuestions(panel, section.quiz, strings);
                return () => ({
                    ...section,
                    segment_summary: (sectionSummary || text).value.trim(),
                    lesson: {
                        ...lesson, title: title.value.trim(), teaching_text: text.value.trim(),
                        key_takeaways: takeaways(), examples: examples(),
                    },
                    exercises: exercises(),
                    ...(Array.isArray(section.quiz) ? {quiz: questions()} : {}),
                });
            });

            const actions = add(form, 'div', 'd-flex flex-wrap gap-2');
            const apply = add(actions, 'button', 'btn btn-primary', strings.lectureeditapply);
            apply.type = 'submit';
            const cancel = add(actions, 'button', 'btn btn-outline-secondary', strings.lectureeditcancel);
            cancel.type = 'button';
            cancel.addEventListener('click', onCancel);

            form.addEventListener('invalid', event => {
                for (let panel = event.target.closest('details'); panel; panel = panel.parentElement.closest('details')) {
                    panel.open = true;
                }
            }, true);
            form.addEventListener('input', () => {
                form.querySelectorAll('input, textarea').forEach(input => input.setCustomValidity(''));
            });
            form.addEventListener('submit', event => {
                event.preventDefault();
                form.querySelectorAll('input[required], textarea[required]').forEach(input => {
                    if (!input.value.trim()) {
                        input.setCustomValidity(strings.lectureeditrequired);
                    }
                });
                const segments = readSections.map(read => read());
                if (form.reportValidity()) {
                    onApply({
                        ...content,
                        ...(content.assessment_meta ? {assessment_meta: refreshEditedAssessment(content.assessment_meta, segments)} : {}),
                        summary: {
                            ...originalSummary, short_summary: summaryText.value.trim(), main_points: summaryPoints(),
                        },
                        segments,
                    });
                }
            });
            root.replaceChildren(form);
            heading.focus();
        },
    };
});
