/** Ordered batch selection shared by the course and personal PDF forms. */
define([], function() {
    const stringKeys = ['unsupportedsource', 'pdfbatchcount', 'pdfbatchsize', 'pdfbatchhelp'];

    function title(filenames) {
        return Array.from(filenames.map(name => name.replace(/\.pdf$/i, '').trim()).filter(Boolean).join(' + '))
            .slice(0, 255).join('');
    }

    function bind(input, config, strings, titleField) {
        const maxFiles = config.maxFiles || 1;
        const maxBytes = config.maxFileBytes || 50 * 1024 * 1024;
        const maxMB = Math.floor(maxBytes / (1024 * 1024));
        const hint = document.createElement('div');
        hint.className = 'form-text';
        hint.id = input.id + '-help';
        hint.textContent = strings.pdfbatchhelp
            .replace('{$a->files}', maxFiles)
            .replace('{$a->mb}', maxMB)
            .replace('{$a->pages}', config.maxPages || 100);
        input.setAttribute('aria-label', strings.uploadnewpdf);
        input.setAttribute('aria-describedby', hint.id);

        const list = document.createElement('ol');
        list.className = 'mt-2 mb-0 small';
        list.hidden = true;
        input.after(hint, list);
        let suggestedTitle = '';
        input.addEventListener('change', () => {
            const names = Array.from(input.files, file => file.name);
            list.replaceChildren(...names.map(name => {
                const item = document.createElement('li');
                item.textContent = name;
                return item;
            }));
            list.hidden = !names.length;
            if (titleField && (!titleField.value.trim() || titleField.value === suggestedTitle)) {
                suggestedTitle = title(names);
                titleField.value = suggestedTitle;
            }
        });

        return function read() {
            const files = Array.from(input.files);
            if (!files.length || files.some(file => !/\.pdf$/i.test(file.name))) {
                throw new Error(strings.unsupportedsource);
            }
            if (files.length > maxFiles) {
                throw new Error(strings.pdfbatchcount.replace('{$a}', maxFiles));
            }
            if (files.some(file => !file.size) || files.reduce((total, file) => total + file.size, 0) > maxBytes) {
                throw new Error(strings.pdfbatchsize.replace('{$a}', maxMB));
            }
            return files;
        };
    }

    function append(formData, files) {
        formData.append('filecount', String(files.length));
        const field = files.length === 1 ? 'source' : 'source[]';
        files.forEach(file => formData.append(field, file));
    }

    return {stringKeys, bind, title, append};
});
