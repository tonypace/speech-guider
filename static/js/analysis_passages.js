import { listen } from './capture_resources.js';

export const DEFAULT_DIAGNOSTIC_PASSAGES = [
    {
        id: 'quick_diagnostic',
        title: 'Quick sound check (about 10 seconds)',
        target_contrasts: ['/θ/', '/ð/', '/v/ vs /w/', '/r/ vs /l/', 'Word endings', 'ship / sheep, black / bed'],
        text: 'This Thursday, Ruth will drive the red van past six wet desks. The sheep left the ship near a black bed.',
    },
    {
        id: 'full_diagnostic',
        title: 'Long sound check',
        target_contrasts: ['/θ/', '/ð/', '/v/ vs /w/', '/r/ vs /l/', 'Word endings', 'ship / sheep, bat / bet'],
        text: 'Every Thursday morning, Ruth and Phil drive their silver van past the busy harbor. Phil loves fresh fruit, so he grabs six sweet peaches and three red apples at the market. A thick fog rolls over the water, making the paths wet and slick. Ruth checks her watch, smiles, and says, "They\'ll ship those crates before noon if we hurry." Then they bet a small bat can reach the big ship before the sheep cross.',
    },
    {
        id: 'dental_fricatives',
        title: 'TH sounds: think / this',
        target_contrasts: ['TH as in think', 'TH as in this'],
        text: 'Ruth thinks those three thick paths lead to the harbor, though they breathe better in the northern weather on Thursday.',
    },
    {
        id: 'labiodental_glide',
        title: 'V and W: vest / west',
        target_contrasts: ['/v/ vs /w/'],
        text: 'Phil drives a silver van over wet waves, while five visitors watch warm water swirl past the west harbor.',
    },
    {
        id: 'liquid_contrast',
        title: 'R and L: right / light',
        target_contrasts: ['R and L'],
        text: 'Right by the light, Ruth rolls red apples across fresh grass while Phil smiles and lifts a small silver glass.',
    },
    {
        id: 'final_clusters',
        title: 'Word endings: back / backs',
        target_contrasts: ['Word endings', '-ks / -ts / -st / -ths'],
        text: 'Phil grabs six crates, checks five desks and wet masks, and walks past the slick paths before work.',
    },
    {
        id: 'vowel_pairs',
        title: 'Vowels: ship / sheep and bat / bet',
        target_contrasts: ['ship / sheep', 'bat / bet'],
        text: 'They bet a small bat can reach the big ship before the sheep cross; please sit in this seat and let the bad bed rest.',
    },
    {
        id: 'g2_block_a_codas',
        title: 'Practice A: word endings /k, p, t/',
        target_contrasts: ['Word endings /k, p, t/', 'walk, work, trip'],
        text: 'I walk to work as it\'s only a short trip. He took a short cab ride back.',
    },
    {
        id: 'g2_block_b_dentals_sibilants',
        title: 'Practice B: TH, S and SH',
        target_contrasts: ['TH (/θ, ð/)', 'S / SH (/s, ʃ/)'],
        text: 'Think about this thing. She sees six thin trees.',
    },
    {
        id: 'g2_block_c_labiodentals',
        title: 'Practice C: F, V and W',
        target_contrasts: ['/f, v/ vs /w/'],
        text: 'Five very warm vests.',
    },
    {
        id: 'g2_block_d_diphthongs_rhythm',
        title: 'Practice D: vowels, R, L and rhythm',
        target_contrasts: ['/r/ vs /l/', 'Vowels and rhythm'],
        text: 'Wait right here until the cold rain clears.',
    },
];

function _renderPassageBadges(recorder, contrasts = []) {
    if (!recorder.passageBadges) return;
    recorder.passageBadges.replaceChildren();
    contrasts.forEach((label) => {
        const chip = document.createElement('span');
        chip.className = 'rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-xs sm:text-sm text-blue-700 font-medium';
        chip.textContent = label;
        recorder.passageBadges.appendChild(chip);
    });
}

function _selectAutoPassage(recorder) {
    recorder.passageSelect.value = 'auto';
    if (recorder.targetTextInput) {
        recorder.targetTextInput.placeholder = 'Speak any practice passage — Speech Guider will detect it automatically.';
        if (recorder.targetTextInput.value !== '') {
            recorder.targetTextInput.value = '';
            recorder.targetTextInput.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }
    _renderPassageBadges(recorder, []);
}

function _focusRecorderPanel(recorder) {
    const panel = document.getElementById('analysis-input-panel');
    if (panel) panel.open = true;
    (panel || recorder.targetTextInput)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    recorder.recordBtn?.focus?.({ preventScroll: true });
}

function _syncPassageInputValue(input, text) {
    if (!input || input.value === text) return;
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
}

function _applySelectedPassage(recorder, found, { clearResults = false, focusRecorder = false } = {}) {
    recorder.passageSelect.value = found.id;
    _syncPassageInputValue(recorder.targetTextInput, found.text);
    _renderPassageBadges(recorder, found.target_contrasts || []);
    if (clearResults) {
        recorder.disposeTrajectory?.();
        recorder.disposeTrajectory = null;
        document.getElementById('feedback-container')?.replaceChildren();
        recorder.targetTextInput?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    } else if (focusRecorder) {
        _focusRecorderPanel(recorder);
    }
}

function _syncPassageFromTargetText(recorder) {
    const current = recorder.targetTextInput.value.trim();
    if (!current && recorder.passageSelect.value === 'auto') {
        _renderPassageBadges(recorder, []);
        return;
    }
    const matched = recorder.passages.find((p) => p.text.trim() === current);
    if (matched) {
        recorder.passageSelect.value = matched.id;
        recorder.targetTextInput.placeholder = 'Enter the sentence to practice...';
        _renderPassageBadges(recorder, matched.target_contrasts || []);
    } else {
        recorder.passageSelect.value = 'custom';
        _renderPassageBadges(recorder, []);
    }
}

function _loadRemotePassages(recorder) {
    if (typeof fetch !== 'function') return;
    Promise.resolve(fetch('/api/diagnostic-passages'))
        .then((resp) => (resp?.ok ? resp.json() : null))
        .then((data) => {
            if (recorder.destroyed || !Array.isArray(data?.passages) || data.passages.length === 0) return;
            const drills = Array.isArray(data.classroom_drills) ? data.classroom_drills : [];
            recorder.passages = [...data.passages, ...drills];
            const active = recorder.passages.find((p) => p.id === recorder.passageSelect.value);
            if (active) _renderPassageBadges(recorder, active.target_contrasts || []);
        })
        .catch(() => {
            // Keep inline default passages when running offline or in unit tests.
        });
}

export function bindDiagnosticPassages(recorder) {
    if (!recorder.passageSelect) return;

    recorder.selectDiagnosticPassage = (passageId, options = {}) => {
        if (passageId === 'auto') {
            _selectAutoPassage(recorder);
            return;
        }
        if (recorder.targetTextInput) {
            recorder.targetTextInput.placeholder = 'Enter the sentence to practice...';
        }
        const found = recorder.passages.find((p) => p.id === passageId);
        if (!found) {
            _renderPassageBadges(recorder, []);
            return;
        }
        _applySelectedPassage(recorder, found, options);
    };

    listen(recorder, recorder.passageSelect, 'change', (event) => {
        recorder.selectDiagnosticPassage(event.target.value);
    });
    if (recorder.targetTextInput) {
        listen(recorder, recorder.targetTextInput, 'input', () => _syncPassageFromTargetText(recorder));
    }
    _loadRemotePassages(recorder);
}

function _playReferenceResponse(recorder, data) {
    const mime = data.audio_format === 'wav' ? 'audio/wav' : 'audio/ogg';
    recorder.refAudioEl.src = `data:${mime};base64,${data.audio_base64}`;
    delete recorder.playRefBtn.dataset.loading;
    recorder.playRefBtn.textContent = '■ Stop Reference';
    return recorder.refAudioEl.play();
}

function _createFetchAbortState() {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 60000) : null;
    return { controller, timer };
}

function _handleRefPlaybackError(recorder, err, isStale) {
    if (err?.name === 'AbortError' || isStale()) return;
    console.error('Reference playback failed:', err);
    recorder.stopReferencePlayback();
    recorder.showAlert('Reference playback unavailable for this text.');
}

async function _fetchAndPlayReference(recorder, text) {
    recorder.disposeTrajectory?.pause?.();
    const requestId = ++recorder.referencePlaybackRequestId;
    recorder._referenceFetchController?.abort();
    const { controller, timer: fetchTimer } = _createFetchAbortState();
    recorder._referenceFetchController = controller;
    recorder.playRefBtn.dataset.loading = 'true';
    recorder.playRefBtn.textContent = 'Cancel loading';
    const isStale = () => recorder.destroyed || requestId !== recorder.referencePlaybackRequestId;
    const init = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target_text: text, tts_provider: 'omnivoice' }),
        ...(controller ? { signal: controller.signal } : {}),
    };
    try {
        const resp = await fetch('/api/reference-animation', init);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        if (!isStale()) await _playReferenceResponse(recorder, data);
    } catch (err) {
        _handleRefPlaybackError(recorder, err, isStale);
    } finally {
        if (fetchTimer !== null) clearTimeout(fetchTimer);
        if (recorder._referenceFetchController === controller) recorder._referenceFetchController = null;
    }
}

export function bindReferencePlayback(recorder) {
    if (!recorder.playRefBtn || !recorder.refAudioEl) return;
    const stopRef = () => recorder.stopReferencePlayback();
    listen(recorder, recorder.refAudioEl, 'ended', stopRef);
    if (recorder.targetTextInput) listen(recorder, recorder.targetTextInput, 'input', stopRef);
    listen(recorder, window, 'speechguider:tabchange', (event) => {
        if (event.detail !== 'analysis') stopRef();
    });
    listen(recorder, recorder.playRefBtn, 'click', async () => {
        if (recorder.playRefBtn.dataset.loading === 'true' || !recorder.refAudioEl.paused) {
            stopRef();
            return;
        }
        const text = recorder.targetTextInput?.value?.trim() || '';
        if (!text) return;
        await _fetchAndPlayReference(recorder, text);
    });
}

export function stopReferencePlayback(recorder) {
    recorder.referencePlaybackRequestId++;
    recorder._referenceFetchController?.abort();
    recorder._referenceFetchController = null;
    if (recorder.refAudioEl) {
        recorder.refAudioEl.pause();
        try { recorder.refAudioEl.currentTime = 0; }
        catch { /* WebKit may not have audio metadata yet. */ }
    }
    if (recorder.playRefBtn) {
        delete recorder.playRefBtn.dataset.loading;
        recorder.playRefBtn.textContent = '▶ Play Reference';
        recorder.playRefBtn.disabled = false;
    }
}

function _insertFallbackBanner(recorder, id, className, populate) {
    const msgDiv = document.createElement('div');
    msgDiv.className = className;
    populate(msgDiv);
    if (recorder.recorderContainer && !document.getElementById(id)) {
        msgDiv.id = id;
        recorder.recorderContainer.parentNode.insertBefore(msgDiv, recorder.recorderContainer);
    }
    if (recorder.fileUploadSection) {
        recorder.fileUploadSection.style.display = 'block';
    }
}

export function showPermissionPrompt(recorder, message = 'Microphone access needed for recording', allowRetry = true) {
    _insertFallbackBanner(
        recorder,
        'mic-permission-msg',
        'text-center p-4 bg-yellow-50 border border-yellow-200 rounded mb-4',
        (msgDiv) => {
            const detail = document.createElement('p');
            detail.className = 'text-yellow-800';
            detail.textContent = message;
            msgDiv.append(detail);
            if (allowRetry) {
                const retry = document.createElement('button');
                retry.type = 'button';
                retry.className = 'mt-3 bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700';
                retry.textContent = 'Retry microphone';
                retry.onclick = () => recorder.init();
                msgDiv.append(retry);
            }
        },
    );
}

export function showNotSupportedMessage(recorder) {
    _insertFallbackBanner(
        recorder,
        'browser-error-msg',
        'text-center p-4 bg-red-50 border border-red-200 rounded mb-4',
        (msgDiv) => {
            msgDiv.innerHTML = `
            <p class="text-red-800 mb-2">Your browser doesn't support microphone recording.</p>
            <p class="text-sm text-red-600">Please use the file upload option below.</p>
        `;
        },
    );
}

export function showHttpsRequiredMessage(recorder) {
    _insertFallbackBanner(
        recorder,
        'https-error-msg',
        'text-center p-4 bg-orange-50 border border-orange-200 rounded mb-4',
        (msgDiv) => {
            msgDiv.innerHTML = `
            <p class="text-orange-800 mb-2">HTTPS Required</p>
            <p class="text-sm text-orange-600">Microphone access requires HTTPS. Please use the file upload option below, or access via localhost.</p>
        `;
        },
    );
}

function _makeParityEntry(streamId, side, displayTrace, displayMeta, summary = undefined) {
    const entry = { stream_id: streamId, view: 'Analysis', side, displayTrace, displayMeta };
    if (summary !== undefined) entry.summary = summary;
    return entry;
}

function _studentParityMeta(playbackRate, contactExaggeration, comparison) {
    return {
        playback_rate: playbackRate,
        contact_exaggeration: contactExaggeration,
        reference_source: comparison?.reference_source ?? null,
    };
}

function _collectParityStreams(traj, res, ref, playbackRate, contactExaggeration, comparison) {
    const streams = [];
    if (ref?.parity_stream_id) {
        streams.push(_makeParityEntry(ref.parity_stream_id, 'reference', traj?.getReferenceTrace?.() ?? null, { reference_source: ref.reference_source }));
    }
    if (res?.parity_stream_id) {
        const meta = _studentParityMeta(playbackRate, contactExaggeration, comparison);
        streams.push(_makeParityEntry(res.parity_stream_id, 'student', traj?.getDisplayTrace?.() ?? null, meta, res.parity_trace_summary ?? null));
    }
    return streams;
}

function _readTrajectorySnapshot(traj) {
    if (!traj) {
        return {
            contactExaggeration: { enabled: false, showContactHighlight: false },
            playbackRate: 1.0,
            reference: null,
            comparison: null,
        };
    }
    return {
        contactExaggeration: traj.getContactExaggeration?.() ?? { enabled: false, showContactHighlight: false },
        playbackRate: traj.getPlaybackRate?.() ?? 1.0,
        reference: traj.getReferenceData?.() ?? null,
        comparison: traj.getComparisonSnapshot?.() ?? null,
    };
}

export function buildAnalysisTelemetry(recorder) {
    const res = recorder.lastAnalysisResult || null;
    const traj = recorder.disposeTrajectory;
    const { contactExaggeration, playbackRate, reference, comparison } = _readTrajectorySnapshot(traj);
    return {
        prompt_id: recorder.passageSelect?.value || 'custom',
        contact_exaggeration: contactExaggeration,
        playback_rate: playbackRate,
        comparison,
        reference,
        audio_quality: res?.audio_quality || null,
        parityStreams: _collectParityStreams(traj, res, reference, playbackRate, contactExaggeration, comparison),
        parityUnavailableReason: res?.parity_trace_unavailable_reason || null,
    };
}
