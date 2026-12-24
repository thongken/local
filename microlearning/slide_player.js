(function () {
    'use strict';

    function extractAudioUrl(item) {
        var direct = item.getAttribute('data-audio-src') || '';
        if (direct) {
            return direct;
        }
        var source = item.querySelector('audio.ml-slide-audio source');
        if (source && source.getAttribute('src')) {
            return source.getAttribute('src');
        }
        var audio = item.querySelector('audio.ml-slide-audio');
        return audio ? (audio.getAttribute('src') || '') : '';
    }

    function initDeck(deck) {
        if (!deck || deck.getAttribute('data-ml-initialized') === '1') {
            return;
        }
        var items = Array.prototype.slice.call(deck.querySelectorAll('.ml-slide-item'));
        if (!items.length) {
            return;
        }
        deck.setAttribute('data-ml-initialized', '1');
        deck.classList.add('ml-deck-enhanced');

        var total = items.length;
        var current = 0;
        var playbackRate = 1.0;
        var listened = {};
        var blobUrls = {};
        var fetchPromises = {};
        var loadSeq = 0;

        var labelPlay = deck.getAttribute('data-label-play') || 'Nghe bài giảng slide này';
        var labelPause = deck.getAttribute('data-label-pause') || 'Tạm dừng';
        var labelPrev = deck.getAttribute('data-label-prev') || 'Slide trước';
        var labelNext = deck.getAttribute('data-label-next') || 'Slide tiếp theo';
        var labelAuto = deck.getAttribute('data-label-autoadvance') || 'Tự động chuyển sang slide tiếp theo khi nghe xong';
        var labelFinished = deck.getAttribute('data-label-finished') || 'Đã nghe xong slide này. Bấm "Slide tiếp theo" để tiếp tục.';
        var labelSlideOf = deck.getAttribute('data-label-slideof') || 'Slide {current} / {total}';
        var labelSpeed = deck.getAttribute('data-label-speed') || 'Tốc độ';

        // Extract per-slide audio URLs and remove individual <audio> elements so Safari
        // only ever maintains ONE active media element regardless of slide count.
        var slideUrls = [];
        var noAudioText = '';
        items.forEach(function (item) {
            slideUrls.push(extractAudioUrl(item));
            var fallbackNoAudio = item.querySelector('.ml-slide-no-audio');
            if (!noAudioText && fallbackNoAudio && fallbackNoAudio.textContent) {
                noAudioText = fallbackNoAudio.textContent.trim();
            }
            var oldBox = item.querySelector('.ml-slide-audio-box');
            if (oldBox) {
                var oldAudio = oldBox.querySelector('audio');
                if (oldAudio) {
                    try {
                        oldAudio.pause();
                        oldAudio.removeAttribute('src');
                        var srcs = oldAudio.querySelectorAll('source');
                        for (var s = 0; s < srcs.length; s++) {
                            srcs[s].removeAttribute('src');
                        }
                        oldAudio.load();
                    } catch (e) {}
                }
                oldBox.parentNode.removeChild(oldBox);
            }
        });
        if (!noAudioText) {
            noAudioText = 'Slide này không có lời giảng âm thanh.';
        }

        // Top bar showing active slide counter and title.
        var topbar = document.createElement('div');
        topbar.className = 'ml-deck-topbar';
        var counterEl = document.createElement('span');
        counterEl.className = 'ml-deck-counter';
        var titleEl = document.createElement('span');
        titleEl.className = 'ml-deck-active-title';
        topbar.appendChild(counterEl);
        topbar.appendChild(titleEl);
        deck.insertBefore(topbar, items[0]);

        // Single shared audio bar placed directly below the slide stage.
        var audioBar = document.createElement('div');
        audioBar.className = 'ml-slide-audio-box ml-deck-shared-audio';

        var playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'ml-slide-play-btn';
        playBtn.textContent = '\u25B6 ' + labelPlay;

        var sharedAudio = document.createElement('audio');
        sharedAudio.className = 'nomediaplugin ml-slide-audio';
        sharedAudio.controls = true;
        sharedAudio.preload = 'auto';
        sharedAudio.setAttribute('playsinline', '');
        if (!deck.querySelector('.ml-deck-download')) {
            sharedAudio.setAttribute('controlsList', 'nodownload');
        }

        var speedWrap = document.createElement('label');
        speedWrap.className = 'ml-slide-speed-wrap';
        var speedText = document.createElement('span');
        speedText.textContent = labelSpeed + ':';
        var speedSelect = document.createElement('select');
        speedSelect.className = 'ml-slide-speed-select';
        ['0.85', '1', '1.25', '1.5'].forEach(function (val) {
            var opt = document.createElement('option');
            opt.value = val;
            opt.textContent = val + 'x';
            if (val === '1') {
                opt.selected = true;
            }
            speedSelect.appendChild(opt);
        });
        speedWrap.appendChild(speedText);
        speedWrap.appendChild(speedSelect);

        var noAudioEl = document.createElement('p');
        noAudioEl.className = 'ml-slide-no-audio';
        noAudioEl.textContent = noAudioText;
        noAudioEl.style.display = 'none';

        var banner = document.createElement('div');
        banner.className = 'ml-slide-finished-banner';
        banner.textContent = labelFinished;

        var errorBanner = document.createElement('div');
        errorBanner.className = 'ml-slide-error-banner';
        errorBanner.style.display = 'none';

        audioBar.appendChild(playBtn);
        audioBar.appendChild(sharedAudio);
        audioBar.appendChild(speedWrap);
        audioBar.appendChild(noAudioEl);
        audioBar.appendChild(banner);
        audioBar.appendChild(errorBanner);

        // Bottom navigation & options bar.
        var controls = document.createElement('div');
        controls.className = 'ml-deck-controls';

        var navRow = document.createElement('div');
        navRow.className = 'ml-deck-nav-row';

        var prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'ml-deck-nav-btn';
        prevBtn.textContent = '\u25C0 ' + labelPrev;

        var pillsWrap = document.createElement('div');
        pillsWrap.className = 'ml-deck-pills';
        var pills = items.map(function (item, idx) {
            var pill = document.createElement('button');
            pill.type = 'button';
            pill.className = 'ml-deck-pill';
            pill.textContent = String(idx + 1);
            pill.title = item.getAttribute('data-slide-title') || ('Slide ' + (idx + 1));
            pill.addEventListener('click', function () {
                goTo(idx, false);
            });
            pillsWrap.appendChild(pill);
            return pill;
        });

        var nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'ml-deck-nav-btn';
        nextBtn.textContent = labelNext + ' \u25B6';

        navRow.appendChild(prevBtn);
        navRow.appendChild(pillsWrap);
        navRow.appendChild(nextBtn);

        var optionsRow = document.createElement('div');
        optionsRow.className = 'ml-deck-options-row';

        var autoLabel = document.createElement('label');
        autoLabel.className = 'ml-deck-autoadvance';
        var autoCheckbox = document.createElement('input');
        autoCheckbox.type = 'checkbox';
        autoCheckbox.checked = false;
        var autoText = document.createElement('span');
        autoText.textContent = labelAuto;
        autoLabel.appendChild(autoCheckbox);
        autoLabel.appendChild(autoText);
        optionsRow.appendChild(autoLabel);

        controls.appendChild(navRow);
        controls.appendChild(optionsRow);

        var downloadBlock = deck.querySelector('.ml-deck-download');
        if (downloadBlock) {
            deck.insertBefore(audioBar, downloadBlock);
            deck.insertBefore(controls, downloadBlock);
        } else {
            deck.appendChild(audioBar);
            deck.appendChild(controls);
        }

        function setPlayingUi(isPlaying) {
            playBtn.classList.toggle('is-playing', isPlaying);
            playBtn.textContent = (isPlaying ? '\u23F8 ' + labelPause : '\u25B6 ' + labelPlay);
        }

        function showError(msg) {
            if (!msg) {
                errorBanner.style.display = 'none';
                errorBanner.textContent = '';
            } else {
                errorBanner.textContent = msg;
                errorBanner.style.display = 'block';
            }
        }

        // Fetch slide WAV via same-origin HTTP 200 and serve from a local Blob URL.
        // This avoids Safari AVFoundation HTTP 206 byte-range stalls on Moodle pluginfile.php.
        function ensureBlobUrl(idx) {
            if (blobUrls[idx]) {
                return Promise.resolve(blobUrls[idx]);
            }
            if (fetchPromises[idx]) {
                return fetchPromises[idx];
            }
            var rawUrl = slideUrls[idx];
            if (!rawUrl) {
                return Promise.resolve('');
            }
            fetchPromises[idx] = window.fetch(rawUrl, { credentials: 'same-origin' })
                .then(function (resp) {
                    if (!resp.ok) {
                        throw new Error('HTTP ' + resp.status);
                    }
                    return resp.arrayBuffer();
                })
                .then(function (buffer) {
                    if (!buffer || buffer.byteLength <= 44) {
                        throw new Error('Empty WAV');
                    }
                    var blob = new Blob([buffer], { type: 'audio/wav' });
                    blobUrls[idx] = URL.createObjectURL(blob);
                    delete fetchPromises[idx];
                    return blobUrls[idx];
                })
                .catch(function (err) {
                    delete fetchPromises[idx];
                    // Fallback to direct URL if fetch/Blob fails.
                    if (window.console && console.warn) {
                        console.warn('Microlearning blob audio fallback:', err);
                    }
                    return rawUrl;
                });
            return fetchPromises[idx];
        }

        function tryPlay() {
            if (!slideUrls[current]) {
                return;
            }
            showError('');
            if (!sharedAudio.getAttribute('src')) {
                var targetIdx = current;
                var targetSeq = loadSeq;
                ensureBlobUrl(targetIdx).then(function (resolvedUrl) {
                    if (targetIdx !== current || targetSeq !== loadSeq || !resolvedUrl) {
                        return;
                    }
                    sharedAudio.src = resolvedUrl;
                    sharedAudio.playbackRate = playbackRate;
                    sharedAudio.load();
                    tryPlay();
                });
                return;
            }
            sharedAudio.playbackRate = playbackRate;
            var promise = sharedAudio.play();
            if (promise && typeof promise.catch === 'function') {
                promise.catch(function (err) {
                    setPlayingUi(false);
                    var detail = err && (err.name || err.message)
                        ? (' (' + (err.name || '') + (err.message ? ': ' + err.message : '') + ')')
                        : '';
                    showError('Chưa phát được âm thanh' + detail + '. Hãy bấm lại nút phát.');
                });
            }
        }

        playBtn.addEventListener('click', function () {
            if (sharedAudio.paused) {
                tryPlay();
            } else {
                sharedAudio.pause();
            }
        });

        speedSelect.addEventListener('change', function () {
            playbackRate = parseFloat(speedSelect.value) || 1.0;
            sharedAudio.playbackRate = playbackRate;
        });

        sharedAudio.addEventListener('play', function () {
            sharedAudio.playbackRate = playbackRate;
            setPlayingUi(true);
            banner.classList.remove('is-visible');
            nextBtn.classList.remove('ml-next-highlight');
            showError('');
        });

        sharedAudio.addEventListener('pause', function () {
            setPlayingUi(false);
        });

        sharedAudio.addEventListener('error', function () {
            setPlayingUi(false);
            if (slideUrls[current]) {
                var code = sharedAudio.error ? sharedAudio.error.code : 0;
                showError('Không thể tải âm thanh slide này (MediaError ' + code + '). Hãy tải lại trang hoặc thử trình duyệt khác.');
            }
        });

        sharedAudio.addEventListener('ended', function () {
            setPlayingUi(false);
            listened[current] = true;
            updatePills();
            if (autoCheckbox.checked && current + 1 < total) {
                goTo(current + 1, true);
            } else if (current + 1 < total) {
                banner.classList.add('is-visible');
                nextBtn.classList.add('ml-next-highlight');
            }
        });

        function updatePills() {
            pills.forEach(function (pill, idx) {
                pill.classList.toggle('is-active', idx === current);
                pill.classList.toggle('is-done', !!listened[idx]);
                pill.textContent = listened[idx] ? ((idx + 1) + ' \u2713') : String(idx + 1);
            });
        }

        function loadSlideAudio(idx, autoplay) {
            loadSeq += 1;
            var mySeq = loadSeq;
            var url = slideUrls[idx];

            sharedAudio.pause();
            setPlayingUi(false);
            banner.classList.remove('is-visible');
            nextBtn.classList.remove('ml-next-highlight');
            showError('');

            if (url) {
                playBtn.style.display = '';
                sharedAudio.style.display = '';
                speedWrap.style.display = '';
                noAudioEl.style.display = 'none';

                if (blobUrls[idx]) {
                    sharedAudio.src = blobUrls[idx];
                    sharedAudio.playbackRate = playbackRate;
                    sharedAudio.load();
                    if (autoplay) {
                        tryPlay();
                    }
                    return;
                }

                sharedAudio.removeAttribute('src');
                playBtn.disabled = true;
                ensureBlobUrl(idx).then(function (resolvedUrl) {
                    if (mySeq !== loadSeq || idx !== current) {
                        return;
                    }
                    playBtn.disabled = false;
                    if (!resolvedUrl) {
                        return;
                    }
                    sharedAudio.src = resolvedUrl;
                    sharedAudio.playbackRate = playbackRate;
                    sharedAudio.load();
                    if (autoplay) {
                        tryPlay();
                    }
                });
            } else {
                sharedAudio.removeAttribute('src');
                try {
                    sharedAudio.load();
                } catch (e) {}
                playBtn.disabled = false;
                playBtn.style.display = 'none';
                sharedAudio.style.display = 'none';
                speedWrap.style.display = 'none';
                noAudioEl.style.display = '';
            }
        }

        function goTo(index, autoplay) {
            if (index < 0 || index >= total) {
                return;
            }
            items[current].classList.remove('is-active');
            current = index;
            items[current].classList.add('is-active');

            counterEl.textContent = labelSlideOf
                .replace('{current}', String(current + 1))
                .replace('{total}', String(total));
            titleEl.textContent = items[current].getAttribute('data-slide-title') || '';

            prevBtn.disabled = current === 0;
            nextBtn.disabled = current >= total - 1;
            updatePills();
            loadSlideAudio(current, autoplay);
        }

        prevBtn.addEventListener('click', function () {
            goTo(current - 1, false);
        });
        nextBtn.addEventListener('click', function () {
            goTo(current + 1, false);
        });

        document.addEventListener('keydown', function (ev) {
            var tag = ev.target && ev.target.tagName ? ev.target.tagName.toLowerCase() : '';
            if (tag === 'input' || tag === 'textarea' || tag === 'select' || (ev.target && ev.target.isContentEditable)) {
                return;
            }
            if (ev.key === 'ArrowRight' && current + 1 < total) {
                goTo(current + 1, false);
            } else if (ev.key === 'ArrowLeft' && current > 0) {
                goTo(current - 1, false);
            }
        });

        window.addEventListener('beforeunload', function () {
            Object.keys(blobUrls).forEach(function (k) {
                try {
                    URL.revokeObjectURL(blobUrls[k]);
                } catch (e) {}
            });
        });

        goTo(0, false);
    }

    function boot() {
        var decks = document.querySelectorAll('.local-microlearning-slide-deck');
        for (var i = 0; i < decks.length; i++) {
            initDeck(decks[i]);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
