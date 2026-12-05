(function () {
    'use strict';

    function postBatch(endpoint, sesskey, indices, customPrompt, finish, currentScripts) {
        var body = new URLSearchParams();
        body.set('sesskey', sesskey);
        body.set('action', 'aibatch');
        body.set('indices', indices.join(','));
        body.set('prompt', customPrompt || '');
        if (finish) {
            body.set('finish', '1');
        }
        if (currentScripts) {
            body.set('scriptsjson', JSON.stringify(currentScripts));
        }
        return window.fetch(endpoint, {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                'Accept': 'application/json',
            },
            body: body.toString(),
        }).then(function (resp) {
            return resp.json().then(function (data) {
                if (!resp.ok || !data || !data.ok) {
                    throw new Error((data && data.error) ? data.error : ('HTTP ' + resp.status));
                }
                return data;
            });
        });
    }

    function initUploadFormProgress() {
        var marker = document.getElementById('ml-upload-progress-config');
        if (!marker) {
            return;
        }
        var form = document.querySelector('form.mform');
        if (!form) {
            return;
        }
        var stepText = marker.getAttribute('data-step-text') || 'Đang trích xuất tài liệu và tạo ảnh slide...';
        var waitHint = marker.getAttribute('data-wait-hint') || 'Quá trình này mất vài giây tùy số trang tài liệu. Vui lòng không đóng trình duyệt.';

        form.addEventListener('submit', function () {
            if (form.getAttribute('data-ml-submitting') === '1') {
                return;
            }
            // Only show banner when form is valid in browser validation.
            if (typeof form.checkValidity === 'function' && !form.checkValidity()) {
                return;
            }
            form.setAttribute('data-ml-submitting', '1');
            var banner = document.getElementById('ml-upload-progress-banner');
            if (!banner) {
                banner = document.createElement('div');
                banner.id = 'ml-upload-progress-banner';
                banner.className = 'alert alert-info d-flex align-items-center gap-3 my-3';
                banner.innerHTML =
                    '<div class="spinner-border spinner-border-sm text-primary flex-shrink-0" role="status" aria-hidden="true"></div>' +
                    '<div><div class="fw-semibold" id="ml-upload-progress-title"></div>' +
                    '<div class="small text-muted" id="ml-upload-progress-hint"></div></div>';
                form.parentNode.insertBefore(banner, form);
            }
            var t = document.getElementById('ml-upload-progress-title');
            var h = document.getElementById('ml-upload-progress-hint');
            if (t) {
                t.textContent = stepText;
            }
            if (h) {
                h.textContent = waitHint;
            }
            var submitBtn = form.querySelector('input[type="submit"], button[type="submit"]');
            if (submitBtn) {
                submitBtn.disabled = true;
            }
        });
    }

    function initInitialAiProgress() {
        var box = document.getElementById('ml-ai-draft-progress');
        if (!box) {
            return;
        }
        var endpoint = box.getAttribute('data-endpoint') || '';
        var sesskey = box.getAttribute('data-sesskey') || '';
        var total = parseInt(box.getAttribute('data-total') || '0', 10);
        var batchSize = parseInt(box.getAttribute('data-batch-size') || '5', 10) || 5;
        var redirectUrl = box.getAttribute('data-redirect') || window.location.href;
        var tplRange = box.getAttribute('data-tpl-range') || 'AI đang biên tập lời giảng — Slide {from}–{to} / {total} ({pct}%)';
        var tplDone = box.getAttribute('data-tpl-done') || 'Hoàn tất biên tập! Đang mở trang duyệt kịch bản...';
        var tplCancelled = box.getAttribute('data-tpl-cancelled') || 'Đã hủy biên tập tự động. Đang mở bản nháp hiện có...';

        var bar = document.getElementById('ml-ai-draft-bar');
        var statusEl = document.getElementById('ml-ai-draft-status');
        var errorEl = document.getElementById('ml-ai-draft-error');
        var cancelBtn = document.getElementById('ml-ai-draft-cancel');
        var openDraftBtn = document.getElementById('ml-ai-draft-open');
        var cancelled = false;

        function setBar(pct, text) {
            var clamped = Math.max(0, Math.min(100, Math.round(pct)));
            if (bar) {
                bar.style.width = clamped + '%';
                bar.setAttribute('aria-valuenow', String(clamped));
                bar.textContent = clamped + '%';
            }
            if (statusEl && text) {
                statusEl.textContent = text;
            }
        }

        function finishCancel() {
            var body = new URLSearchParams();
            body.set('sesskey', sesskey);
            body.set('action', 'aicancel');
            window.fetch(endpoint, {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
                body: body.toString(),
            }).finally(function () {
                window.location.replace(redirectUrl);
            });
        }

        if (cancelBtn) {
            cancelBtn.addEventListener('click', function () {
                cancelled = true;
                cancelBtn.disabled = true;
                setBar(parseInt((bar && bar.getAttribute('aria-valuenow')) || '0', 10), tplCancelled);
                finishCancel();
            });
        }

        var cursor = 0;
        function runNext() {
            if (cancelled) {
                return;
            }
            if (cursor >= total) {
                setBar(100, tplDone);
                window.setTimeout(function () {
                    window.location.replace(redirectUrl);
                }, 400);
                return;
            }
            var end = Math.min(total, cursor + batchSize);
            var indices = [];
            for (var i = cursor; i < end; i++) {
                indices.push(i);
            }
            var pctBefore = Math.round((cursor / Math.max(total, 1)) * 100);
            var msg = tplRange
                .replace('{from}', String(cursor + 1))
                .replace('{to}', String(end))
                .replace('{total}', String(total))
                .replace('{pct}', String(pctBefore));
            setBar(Math.max(5, pctBefore), msg);

            var isLast = end >= total;
            postBatch(endpoint, sesskey, indices, '', isLast, null)
                .then(function () {
                    if (cancelled) {
                        return;
                    }
                    cursor = end;
                    var pctAfter = Math.round((cursor / Math.max(total, 1)) * 100);
                    setBar(pctAfter, isLast ? tplDone : msg);
                    runNext();
                })
                .catch(function (err) {
                    if (cancelled) {
                        return;
                    }
                    if (errorEl) {
                        errorEl.textContent = (err && err.message) ? err.message : 'AI request failed.';
                        errorEl.classList.remove('d-none');
                    }
                    if (openDraftBtn) {
                        openDraftBtn.classList.remove('d-none');
                    }
                    if (cancelBtn) {
                        cancelBtn.disabled = false;
                    }
                });
        }

        if (total > 0) {
            runNext();
        } else {
            finishCancel();
        }
    }

    function initReviewToolbar() {
        var toolbar = document.getElementById('ml-reprompt-toolbar');
        var cards = Array.prototype.slice.call(document.querySelectorAll('.ml-review-slide-card'));
        if (!cards.length) {
            return;
        }

        var totalCharsEl = document.getElementById('ml-review-total-summary');
        var totalTpl = totalCharsEl ? (totalCharsEl.getAttribute('data-tpl') || '') : '';

        function refreshCharCounts() {
            var totalChars = 0;
            cards.forEach(function (card) {
                var ta = card.querySelector('.ml-slide-script-input');
                var counter = card.querySelector('.ml-slide-charcount');
                var len = ta ? ta.value.length : 0;
                totalChars += len;
                if (counter) {
                    var tpl = counter.getAttribute('data-tpl') || '{chars}';
                    counter.textContent = tpl.replace('{chars}', String(len));
                }
            });
            if (totalCharsEl && totalTpl) {
                totalCharsEl.textContent = totalTpl
                    .replace('{slides}', String(cards.length))
                    .replace('{chars}', String(totalChars));
            }
        }

        cards.forEach(function (card) {
            var ta = card.querySelector('.ml-slide-script-input');
            if (ta) {
                ta.addEventListener('input', refreshCharCounts);
            }
        });

        if (!toolbar) {
            return;
        }

        var endpoint = toolbar.getAttribute('data-endpoint') || '';
        var sesskey = toolbar.getAttribute('data-sesskey') || '';
        var batchSize = parseInt(toolbar.getAttribute('data-batch-size') || '5', 10) || 5;
        var tplRange = toolbar.getAttribute('data-tpl-range') || 'Đang viết lại {done}/{total} slide ({pct}%)...';
        var tplDone = toolbar.getAttribute('data-tpl-done') || 'Đã viết lại xong {total} slide!';
        var tplNoSelection = toolbar.getAttribute('data-tpl-noselection') || 'Hãy tích chọn ít nhất 1 slide để viết lại.';
        var tplNoPrompt = toolbar.getAttribute('data-tpl-noprompt') || 'Hãy nhập yêu cầu chỉnh sửa cho AI (hoặc bấm 1 gợi ý nhanh).';

        var promptInput = document.getElementById('ml-reprompt-input');
        var btnSelected = document.getElementById('ml-reprompt-selected-btn');
        var btnAll = document.getElementById('ml-reprompt-all-btn');
        var btnSelectAll = document.getElementById('ml-select-all-slides');
        var btnClearAll = document.getElementById('ml-clear-all-slides');
        var selectedBadge = document.getElementById('ml-selected-count');
        var progWrap = document.getElementById('ml-reprompt-progress-wrap');
        var progBar = document.getElementById('ml-reprompt-bar');
        var progStatus = document.getElementById('ml-reprompt-status');
        var progCancel = document.getElementById('ml-reprompt-cancel');
        var progAlert = document.getElementById('ml-reprompt-alert');

        var checkboxes = Array.prototype.slice.call(document.querySelectorAll('.ml-slide-select-cb'));
        var busy = false;
        var cancelled = false;

        function getSelectedIndices() {
            var out = [];
            checkboxes.forEach(function (cb) {
                if (cb.checked) {
                    out.push(parseInt(cb.value, 10));
                }
            });
            return out;
        }

        function updateSelectionUi() {
            var count = getSelectedIndices().length;
            if (selectedBadge) {
                selectedBadge.textContent = String(count);
            }
            if (btnSelected && !busy) {
                btnSelected.disabled = count === 0;
            }
        }

        checkboxes.forEach(function (cb) {
            cb.addEventListener('change', updateSelectionUi);
        });
        if (btnSelectAll) {
            btnSelectAll.addEventListener('click', function () {
                checkboxes.forEach(function (cb) { cb.checked = true; });
                updateSelectionUi();
            });
        }
        if (btnClearAll) {
            btnClearAll.addEventListener('click', function () {
                checkboxes.forEach(function (cb) { cb.checked = false; });
                updateSelectionUi();
            });
        }

        var chips = Array.prototype.slice.call(toolbar.querySelectorAll('.ml-prompt-chip'));
        chips.forEach(function (chip) {
            chip.addEventListener('click', function () {
                if (!promptInput) {
                    return;
                }
                promptInput.value = chip.getAttribute('data-prompt') || chip.textContent.trim();
                promptInput.focus();
            });
        });

        function showAlert(msg, kind) {
            if (!progAlert) {
                return;
            }
            if (!msg) {
                progAlert.className = 'alert d-none mt-2 mb-0 py-2 small';
                progAlert.textContent = '';
                return;
            }
            progAlert.className = 'alert alert-' + (kind || 'warning') + ' mt-2 mb-0 py-2 small';
            progAlert.textContent = msg;
        }

        function setBusy(state) {
            busy = state;
            if (btnAll) { btnAll.disabled = state; }
            if (btnSelected) { btnSelected.disabled = state || getSelectedIndices().length === 0; }
            if (promptInput) { promptInput.disabled = state; }
            if (progWrap) { progWrap.classList.toggle('d-none', !state); }
        }

        function applyUpdates(updated) {
            Object.keys(updated || {}).forEach(function (key) {
                var idx = parseInt(key, 10);
                var data = updated[key];
                var card = document.querySelector('.ml-review-slide-card[data-slide-index="' + idx + '"]');
                if (!card || !data) {
                    return;
                }
                var scriptInput = card.querySelector('.ml-slide-script-input');
                if (scriptInput && typeof data.script === 'string') {
                    scriptInput.value = data.script;
                }
                var titleInput = card.querySelector('.ml-slide-title-input');
                if (titleInput && typeof data.title === 'string' && data.title) {
                    titleInput.value = data.title;
                }
                var pointsInput = card.querySelector('.ml-slide-points-input');
                if (pointsInput && Array.isArray(data.card_points) && data.card_points.length) {
                    pointsInput.value = data.card_points.join('\n');
                }
                var warnBadge = card.querySelector('.ml-slide-review-badge');
                if (warnBadge) {
                    warnBadge.classList.toggle('d-none', !data.needs_review);
                }
                card.classList.toggle('border-warning', !!data.needs_review);
            });
            refreshCharCounts();
        }

        function collectCurrentScripts(indices) {
            var map = {};
            indices.forEach(function (idx) {
                var card = document.querySelector('.ml-review-slide-card[data-slide-index="' + idx + '"]');
                var ta = card ? card.querySelector('.ml-slide-script-input') : null;
                if (ta) {
                    map[String(idx)] = ta.value;
                }
            });
            return map;
        }

        function runReprompt(indices) {
            var prompt = promptInput ? promptInput.value.trim() : '';
            if (!prompt) {
                showAlert(tplNoPrompt, 'warning');
                if (promptInput) { promptInput.focus(); }
                return;
            }
            if (!indices.length) {
                showAlert(tplNoSelection, 'warning');
                return;
            }

            showAlert('');
            cancelled = false;
            setBusy(true);

            var done = 0;
            var totalTarget = indices.length;

            function step() {
                if (cancelled) {
                    setBusy(false);
                    showAlert('Đã hủy viết lại. Các slide đã xử lý trước đó vẫn được giữ nguyên.', 'info');
                    return;
                }
                if (done >= totalTarget) {
                    setBusy(false);
                    showAlert(tplDone.replace('{total}', String(totalTarget)), 'success');
                    return;
                }
                var slice = indices.slice(done, done + batchSize);
                var pct = Math.round((done / totalTarget) * 100);
                if (progBar) {
                    var visual = Math.max(8, pct);
                    progBar.style.width = visual + '%';
                    progBar.textContent = visual + '%';
                }
                if (progStatus) {
                    progStatus.textContent = tplRange
                        .replace('{done}', String(done))
                        .replace('{total}', String(totalTarget))
                        .replace('{pct}', String(pct));
                }

                postBatch(endpoint, sesskey, slice, prompt, false, collectCurrentScripts(slice))
                    .then(function (res) {
                        applyUpdates(res.updated || {});
                        done += slice.length;
                        if (progBar) {
                            var pctAfter = Math.round((done / totalTarget) * 100);
                            progBar.style.width = pctAfter + '%';
                            progBar.textContent = pctAfter + '%';
                        }
                        step();
                    })
                    .catch(function (err) {
                        setBusy(false);
                        showAlert((err && err.message) ? err.message : 'AI rewrite failed.', 'danger');
                    });
            }

            step();
        }

        if (progCancel) {
            progCancel.addEventListener('click', function () {
                cancelled = true;
                progCancel.disabled = true;
            });
        }
        if (btnSelected) {
            btnSelected.addEventListener('click', function () {
                if (progCancel) { progCancel.disabled = false; }
                runReprompt(getSelectedIndices());
            });
        }
        if (btnAll) {
            btnAll.addEventListener('click', function () {
                if (progCancel) { progCancel.disabled = false; }
                var all = cards.map(function (c) { return parseInt(c.getAttribute('data-slide-index'), 10); });
                runReprompt(all);
            });
        }

        updateSelectionUi();
    }

    function boot() {
        initUploadFormProgress();
        initInitialAiProgress();
        initReviewToolbar();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
