/** Choose how to create a native Moodle Quiz, preserving the original destination. */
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
            if (kind === 'lecture') {
                const strings = await Str.get_strings([
                    {key: 'lecturechoose', component: 'local_pdfquiz'},
                    {key: 'lecturechoosehelp', component: 'local_pdfquiz'},
                    {key: 'lecturemanual', component: 'local_pdfquiz'},
                    {key: 'lecturemanualhelp', component: 'local_pdfquiz'},
                    {key: 'lecturepdf', component: 'local_pdfquiz'},
                    {key: 'lecturepdfhelp', component: 'local_pdfquiz'},
                    {key: 'lectureaudio', component: 'local_microlearning'},
                    {key: 'lectureaudiohelp', component: 'local_microlearning'},
                    {key: 'lecturerecord', component: 'local_microlearning'},
                    {key: 'lecturerecordhelp', component: 'local_microlearning'},
                ]);
                const pdfUrl = new URL(Config.wwwroot + '/local/pdfquiz/lecture.php');
                pdfUrl.searchParams.set('courseid', courseid);
                if (original.searchParams.has('sectionid')) {
                    pdfUrl.searchParams.set('sectionid', original.searchParams.get('sectionid'));
                } else {
                    pdfUrl.searchParams.set('section', original.searchParams.get('section') || '0');
                }
                pdfUrl.searchParams.set('beforemod', original.searchParams.get('beforemod') || '0');
                const audioUrl = new URL(Config.wwwroot + '/local/microlearning/quiz.php');
                audioUrl.searchParams.set('courseid', courseid);
                audioUrl.searchParams.set('kind', 'audio');
                audioUrl.searchParams.set('output', 'lecture');
                audioUrl.searchParams.set('section', original.searchParams.get('section') || '0');
                audioUrl.searchParams.set('beforemod', original.searchParams.get('beforemod') || '0');
                const recordUrl = new URL(audioUrl.href);
                recordUrl.searchParams.set('kind', 'record');
                const choices = [
                    {label: strings[2], description: strings[3], url: original.href},
                    {label: strings[4], description: strings[5], url: pdfUrl.href},
                    {label: strings[6], description: strings[7], url: audioUrl.href},
                    {label: strings[8], description: strings[9], url: recordUrl.href},
                ];
                const body = await Templates.render('local_microlearning/quizchooser', {help: strings[1], choices});
                const modal = await Modal.create({title: strings[0], body, large: true, removeOnClose: true});
                activityModal.getRoot().one(ModalEvents.hidden, () => modal.show());
                activityModal.hide();
                return;
            }
            const modes = ['manual', 'audio', 'record', 'pdf'];
            const ids = ['quizchoose', 'quizchoosehelp', 'quizmanual', 'quizmanualhelp',
                'quizdocument', 'quizdocumenthelp', 'quizrecord', 'quizrecordhelp'];
            const strings = await Str.get_strings([
                ...ids.map(key => ({key, component: 'local_microlearning'})),
                {key: 'quizpdf', component: 'local_pdfquiz'},
                {key: 'quizpdfhelp', component: 'local_pdfquiz'},
            ]);
            const choices = modes.map((mode, index) => {
                const path = mode === 'pdf' ? '/local/pdfquiz/quiz.php' : '/local/microlearning/quiz.php';
                const url = new URL(Config.wwwroot + path);
                url.searchParams.set('courseid', courseid);
                if (original.searchParams.has('sectionid')) {
                    url.searchParams.set('sectionid', original.searchParams.get('sectionid'));
                } else {
                    url.searchParams.set('section', original.searchParams.get('section') || '0');
                }
                url.searchParams.set('beforemod', original.searchParams.get('beforemod') || '0');
                if (mode === 'audio' || mode === 'record') {
                    url.searchParams.set('kind', mode);
                }
                return {
                    label: strings[2 + index * 2],
                    description: strings[3 + index * 2],
                    url: mode === 'manual' ? original.href : url.href,
                };
            });
            const body = await Templates.render('local_microlearning/quizchooser', {help: strings[1], choices});
            const modal = await Modal.create({title: strings[0], body, large: true, removeOnClose: true});
            // Let the original activity chooser close completely, so there is only one modal/focus trap.
            activityModal.getRoot().one(ModalEvents.hidden, () => modal.show());
            activityModal.hide();
        }
    };
});
