/** Choose how to create a quiz or lecture, preserving the original destination. */
define(['core/modal', 'core/modal_events', 'core/templates', 'core/str', 'core/config'],
function(Modal, ModalEvents, Templates, Str, Config) {
    return {
        open: async function(originalUrl, activityModal, kind = 'quiz') {
            const original = new URL(originalUrl, window.location.href);
            const courseid = Number(original.searchParams.get('id'));
            if (!Number.isInteger(courseid) || courseid < 1) {
                window.location.href = originalUrl;
                return;
            }
            const lecture = kind === 'lecture';
            const primary = lecture ? 'local_pdfquiz' : 'local_microlearning';
            const options = [
                {mode: 'manual', component: primary, key: lecture ? 'lecturemanual' : 'quizmanual'},
                {mode: 'pdf', component: 'local_pdfquiz', key: lecture ? 'lecturepdf' : 'quizpdf'},
                {mode: 'audio', component: 'local_microlearning', key: lecture ? 'lectureaudio' : 'quizdocument'},
                {mode: 'record', component: 'local_microlearning', key: lecture ? 'lecturerecord' : 'quizrecord'},
            ];
            const title = lecture ? 'lecturechoose' : 'quizchoose';
            const strings = await Str.get_strings([
                {key: title, component: primary},
                {key: title + 'help', component: primary},
                ...options.flatMap(({key, component}) => [{key, component}, {key: key + 'help', component}]),
            ]);
            const sectionKey = original.searchParams.has('sectionid') ? 'sectionid' : 'section';
            const destination = mode => {
                if (mode === 'manual') {
                    return original.href;
                }
                const path = mode === 'pdf' ? '/local/pdfquiz/' + (lecture ? 'lecture' : 'quiz') + '.php' :
                    '/local/microlearning/quiz.php';
                const url = new URL(Config.wwwroot + path);
                url.searchParams.set('courseid', courseid);
                url.searchParams.set(sectionKey, original.searchParams.get(sectionKey) || '0');
                url.searchParams.set('beforemod', original.searchParams.get('beforemod') || '0');
                if (mode !== 'pdf') {
                    url.searchParams.set('kind', mode);
                    if (lecture) {
                        url.searchParams.set('output', 'lecture');
                    }
                }
                return url.href;
            };
            const choices = options.map(({mode}, index) => ({
                label: strings[2 + index * 2],
                description: strings[3 + index * 2],
                url: destination(mode),
            }));
            const body = await Templates.render('local_microlearning/quizchooser', {help: strings[1], choices});
            const modal = await Modal.create({title: strings[0], body, large: true, removeOnClose: true});
            // Let the original activity chooser close completely, so there is only one modal/focus trap.
            activityModal.getRoot().one(ModalEvents.hidden, () => modal.show());
            activityModal.hide();
        }
    };
});
