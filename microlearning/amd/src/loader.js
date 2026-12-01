define(['require', 'core/ajax', 'core/str'], function (localRequire, ajax, Str) {
    async function loadLectureEditor() {
        const editor = await new Promise((resolve, reject) => {
            localRequire(['local_pdfquiz/lecture_editor'], resolve, reject);
        });
        const keys = [...editor.stringKeys, 'savelecture'];
        const values = await Str.get_strings(keys.map(key => ({key, component: 'local_pdfquiz'})));
        return {editor, strings: Object.fromEntries(keys.map((key, index) => [key, values[index]]))};
    }

    return {
        init: function (opts) {
            window.__mlCoreAjax = ajax;
            var root = document.querySelector('[data-kind="' + opts.kind + '"]');
            if (!root) {
                return;
            }
            var entry = opts.kind === 'narrationaudio' ? 'narrationaudio.js' : (opts.courseid ? 'coursequiz.js' : 'app.js');
            const editor = opts.courseid && opts.outputType === 'lecture' ? loadLectureEditor() : null;
            Promise.all([import(opts.distUrl + entry + '?v=' + opts.rev), editor]).then(function ([mod, lectureEditor]) {
                mod.init(root, opts, lectureEditor);
            }).catch(function (e) {
                root.textContent = opts.strings?.loaderror || 'Khong nap duoc ung dung (' + entry + '): ' +
                    (e && e.message ? e.message : e);
            });
        }
    };
});
