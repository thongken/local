/** Present the original flat PDF lecture markup as compact cards. */
define(['local_pdfquiz/lecture_practice'], function(Practice) {
    function isLessonTitle(node) {
        return node.nodeName === 'H4' && node.nextElementSibling?.nodeName === 'DIV';
    }

    function splitSections(root) {
        const sections = [];
        let nodes = [];
        for (const node of root.childNodes) {
            if (isLessonTitle(node) && nodes.length) {
                sections.push(nodes);
                nodes = [];
            }
            if (nodes.length || node.nodeType === Node.ELEMENT_NODE || node.textContent.trim()) {
                nodes.push(node);
            }
        }
        if (nodes.length) {
            sections.push(nodes);
        }
        return sections;
    }

    function addSection(nodes, readmore) {
        const card = document.createElement('article');
        card.className = 'card mb-3';
        const body = card.appendChild(document.createElement('div'));
        body.className = 'card-body';

        const title = nodes[0];
        if (!isLessonTitle(title)) {
            body.append(...nodes);
            return card;
        }
        const explanation = title.nextElementSibling;
        const divider = nodes.findIndex(node => node.nodeName === 'HR');
        const reading = (divider === -1 ? nodes : nodes.slice(0, divider))
            .filter(node => node.nodeType === Node.ELEMENT_NODE);
        // The old renderer placed the key points list after the last example and before the section divider.
        const points = reading.at(-1);
        const pointsLabel = reading.at(-2);
        const hasPoints = points?.nodeName === 'UL' && pointsLabel?.nodeName === 'H5';

        title.classList.add('h5', 'card-title');
        body.append(title);
        if (hasPoints) {
            pointsLabel.classList.add('h6');
            body.append(pointsLabel, points);
        } else {
            const text = [...explanation.textContent.replace(/\s+/g, ' ').trim()];
            if (text.length) {
                const excerpt = document.createElement('p');
                excerpt.textContent = text.slice(0, 210).join('') + (text.length > 210 ? '…' : '');
                body.append(excerpt);
            }
        }

        const details = body.appendChild(document.createElement('details'));
        const summary = details.appendChild(document.createElement('summary'));
        summary.textContent = readmore;
        const remainder = details.appendChild(document.createElement('div'));
        remainder.className = 'mt-2';
        for (const node of nodes) {
            if (node !== title && (!hasPoints || (node !== pointsLabel && node !== points))) {
                remainder.append(node);
            }
        }
        return card;
    }

    return {
        init: async ({readmore, selector, progress, report, adaptive}) => {
            const area = selector ? document.querySelector(selector) : document;
            if (!area) {
                return;
            }
            for (const root of area.querySelectorAll('.local-pdfquiz-lecture:not(.local-pdfquiz-lecture-cards)')) {
                const sections = splitSections(root);
                root.replaceChildren(...sections.map(nodes => addSection(nodes, readmore)));
                root.classList.add('local-pdfquiz-lecture-cards');
            }
            if (report) {
                await Practice.addReportLink(area, report);
            }
            await Practice.enhance(area, {progress, adaptive});
        },
    };
});
