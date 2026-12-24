import { DEFAULT_STATE, SvgArticulatoryRenderer } from './svg_articulatory_renderer.js';
import { getSettings } from './microphone.js';
import { createDisplayTrace } from './r5_display_trace.js';
import { AnalysisReferencePlayer } from './analysis_reference_player.js';

/** Inspect estimated tract states on the recording's sample clock. */
export function showAnalysisTrajectory(container, trajectory, blob, options = {}) {
    const frames = trajectory?.frames;
    const rate = trajectory?.frame_rate;
    if (!container || !frames?.length || !(rate > 0)) return () => {};
    let contactEnabled = false;
    const isR6 = options?.modelVersion === 'r6';
    const isR5 = options?.modelVersion === 'r5';
    const parityStreamId = typeof options?.parityStreamId === 'string' && options.parityStreamId
        ? options.parityStreamId
        : null;
    const parityCaptureEnabled = Boolean(options?.parityCaptureEnabled && parityStreamId);
    const displayTrace = parityCaptureEnabled
        ? createDisplayTrace({ streamId: parityStreamId, view: 'Analysis', side: 'student', maxFrames: 3000 })
        : null;
    const subtitle = isR6
        ? 'R6 audio-based estimate, not measured tongue contact or clinical scoring.'
        : isR5
            ? 'R5 audio-based estimate, not measured tongue contact or clinical scoring.'
            : `Audio-based estimate${getSettings().contact_enabled ? ' (tongue contact enhanced)' : ''}, not measured tongue contact or pronunciation scoring.`;
    const section = document.createElement('section');
    const review = Boolean(options.review);
    section.className = review ? 'analysis-estimate-panel' : 'bg-white rounded-lg shadow-md p-6 mb-6 min-h-[calc(100vh-8rem)] flex flex-col';
    section.innerHTML = `<div class="analysis-estimate-title flex flex-wrap items-baseline justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-xl font-semibold text-gray-800">Articulatory estimate</h3>
                <span data-focus-badge class="hidden inline-flex items-center rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-medium text-indigo-800"></span>
            </div>
            <p class="text-xs text-gray-500">${subtitle}</p>
        </div>
        <div class="mt-3 flex flex-wrap items-center gap-3" data-playback>
            <audio ${review ? 'hidden' : 'controls'} preload="${review ? 'auto' : 'metadata'}" class="max-w-full"></audio>
            ${review ? '<button type="button" data-review-play>Play synced</button><span>Hear</span><button type="button" data-review-voice="you" aria-pressed="true">You</button><button type="button" data-review-voice="reference" aria-pressed="false" disabled>Reference</button><button type="button" data-review-voice="silent" aria-pressed="false">Animation only</button>' : ''}
            <label class="text-base text-gray-700">Playback speed
                <select class="rounded border px-2 py-1 text-base">
                    <option value="0.3">0.3×</option>
                    <option value="0.5" selected>0.5×</option>
                    <option value="0.75">0.75×</option>
                    <option value="1">1×</option>
                    <option value="1.25">1.25×</option>
                    <option value="1.5">1.5×</option>
                    <option value="2">2×</option>
                </select>
            </label>
            <span data-speed-badge class="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-sm font-medium text-amber-800">Slow Motion (0.5x)</span>
            <button type="button" role="switch" data-exaggeration-toggle aria-checked="${contactEnabled}" class="inline-flex items-center rounded-full border px-3 py-1 text-sm font-medium transition"></button>
            ${!review && parityCaptureEnabled ? '<button type="button" data-parity-sweep class="inline-flex items-center rounded border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-sm font-medium text-indigo-800 hover:bg-indigo-100 transition">Capture all exact frames (parity)</button><span data-parity-status class="text-sm text-indigo-700 font-mono"></span>' : ''}
        </div>
        <div class="analysis-frame-area mt-4 flex-1 flex flex-col justify-center w-full max-w-3xl mx-auto">
            ${review ? '<div class="analysis-mouths"><figure><h3>You</h3>' : ''}
            <button type="button" data-tract aria-label="Play or pause analysis animation" class="block p-0 w-full max-w-[62vh] aspect-square shrink-0 mx-auto"></button>
            ${review ? '<figcaption data-review-heard>Your audio-based estimate</figcaption></figure><figure><h3>Reference</h3><button type="button" data-reference-tract aria-label="Play or pause both synchronized animations"></button><figcaption data-review-target>Select a highlighted syllable</figcaption></figure><p data-review-moment>Click a marked word to compare here</p><p data-review-cue>Two mouths, one timeline. Choose which voice to hear.</p><p class="analysis-animation-legend">Glow = estimated contact. Dashed stream = narrow airflow.</p></div>' : ''}
            <label class="analysis-frame-slider block mt-3 text-base text-gray-700">${review ? 'Playback position' : 'Inspect frame'} <input type="range" min="0" step="1" value="0" class="block w-full mt-1"></label>
            <output class="analysis-frame-output text-sm text-gray-600 mt-1"></output>
        </div>
        ${review ? '<p data-review-context class="analysis-context-text"></p><p data-review-status class="analysis-reference-status" role="status"></p>' : ''}`;
    if (review) container.append(section);
    else container.prepend(section);
    const renderer = new SvgArticulatoryRenderer(section.querySelector('[data-tract]'), {
        prefix: 'analysis-estimate',
        contactExaggeration: {
            enabled: contactEnabled,
            showContactHighlight: contactEnabled,
        },
    });
    renderer.mount();
    if (!review) section.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    const slider = section.querySelector('input');
    slider.max = String(frames.length - 1);
    const audio = section.querySelector('audio');
    const speed = section.querySelector('select');
    const speedBadge = section.querySelector('[data-speed-badge]');
    const focusBadge = section.querySelector('[data-focus-badge]');
    const exaggerationToggle = section.querySelector('[data-exaggeration-toggle]');
    const paritySweepBtn = section.querySelector('[data-parity-sweep]');
    const parityStatusEl = section.querySelector('[data-parity-status]');
    let referenceReview = null;
    let currentBoundedIndex = 0;
    let lastRenderedIndex = -1;

    const updateExaggerationToggle = () => {
        if (!exaggerationToggle) return;
        exaggerationToggle.setAttribute('aria-checked', String(contactEnabled));
        exaggerationToggle.textContent = `Contact exaggeration: ${contactEnabled ? 'ON' : 'OFF'}`;
        exaggerationToggle.className = contactEnabled
            ? 'inline-flex items-center rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-sm font-medium text-emerald-800 hover:bg-emerald-100 transition'
            : 'inline-flex items-center rounded-full border border-gray-300 bg-gray-100 px-3 py-1 text-sm font-medium text-gray-700 hover:bg-gray-200 transition';
    };
    updateExaggerationToggle();

    const updateParityStatus = () => {
        if (!parityStatusEl || !displayTrace) return;
        const dropped = displayTrace.droppedCount();
        parityStatusEl.textContent = dropped > 0
            ? `Parity: ${displayTrace.count()} frames (${dropped} dropped)`
            : `Parity: ${displayTrace.count()}/${frames.length} frames`;
    };

    const updateSpeedBadge = (rateValue) => {
        if (!speedBadge) return;
        if (rateValue < 1) {
            speedBadge.textContent = `Slow Motion (${rateValue}x)`;
            speedBadge.className = 'inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-sm font-medium text-amber-800';
        } else if (rateValue === 1) {
            speedBadge.textContent = 'Normal (1.0x)';
            speedBadge.className = 'inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-sm font-medium text-emerald-800';
        } else {
            speedBadge.textContent = `Fast (${rateValue}x)`;
            speedBadge.className = 'inline-flex items-center rounded-full bg-blue-100 px-2.5 py-0.5 text-sm font-medium text-blue-800';
        }
    };
    const url = blob ? URL.createObjectURL(blob) : null;
    const tract = section.querySelector('[data-tract]');
    tract.disabled = !url;
    tract.onclick = () => {
        if (referenceReview) { referenceReview.toggle(); return; }
        if (audio.paused || audio.ended) {
            void audio.play().catch((error) => console.warn('Analysis playback failed:', error));
        } else {
            audio.pause();
        }
    };
    if (url) {
        audio.src = url;
        const setSpeed = () => {
            const rateValue = Number(speed.value);
            audio.defaultPlaybackRate = rateValue;
            audio.playbackRate = rateValue;
            updateSpeedBadge(rateValue);
        };
        speed.onchange = setSpeed;
        setSpeed();
    } else {
        section.querySelector('[data-playback]').hidden = true;
    }
    const resolveCenterSample = (frameIdx) => (
        Array.isArray(trajectory.center_samples) && Number.isSafeInteger(trajectory.center_samples[frameIdx])
            ? trajectory.center_samples[frameIdx]
            : frameIdx * 320 + 160
    );
    const render = (index, renderOpts = {}) => {
        const bounded = Math.min(frames.length - 1, Math.max(0, index));
        if (
            bounded === lastRenderedIndex
            && !renderOpts.force
            && !Number.isFinite(renderOpts.audioTimeOverride)
        ) {
            return;
        }
        lastRenderedIndex = bounded;
        currentBoundedIndex = bounded;
        const rawFrame = frames[bounded];
        const frameTimeS = Number.isFinite(renderOpts.audioTimeOverride)
            ? renderOpts.audioTimeOverride
            : bounded / rate;
        renderer.setState(rawFrame, {
            timeS: frameTimeS,
            resetGlow: Boolean(renderOpts.resetGlow),
        });
        slider.value = String(bounded);
        section.querySelector('output').textContent = `${(bounded / rate).toFixed(3)} s · frame ${bounded + 1}/${frames.length}`;
        if (displayTrace) {
            const center = resolveCenterSample(bounded);
            const audioTimeS = Number.isFinite(renderOpts.audioTimeOverride)
                ? renderOpts.audioTimeOverride
                : (url && Number.isFinite(audio.currentTime) ? (referenceReview?.currentTime() ?? audio.currentTime) : bounded / rate);
            const playbackRate = Number.isFinite(audio.playbackRate) && audio.playbackRate > 0
                ? audio.playbackRate
                : (Number(speed.value) || 1);
            displayTrace.record({
                renderer,
                input: { ...DEFAULT_STATE, ...rawFrame },
                audioTimeS,
                playbackRate,
                selection: {
                    left_center_sample: center,
                    right_center_sample: center,
                    alpha: 0,
                },
            });
            updateParityStatus();
        }
    };

    const setContactExaggerationEnabled = (nextEnabled) => {
        contactEnabled = Boolean(nextEnabled);
        renderer.setContactExaggeration({
            enabled: contactEnabled,
            showContactHighlight: contactEnabled,
        });
        referenceReview?.renderer.setContactExaggeration(renderer.contactExaggeration);
        referenceReview?.displayTrace?.reset();
        updateExaggerationToggle();
        displayTrace?.reset();
        lastRenderedIndex = -1;
        render(currentBoundedIndex, { force: true });
    };
    exaggerationToggle?.addEventListener('click', () => {
        setContactExaggerationEnabled(!contactEnabled);
    });

    const sweepExactCenters = () => {
        if (!displayTrace) return 0;
        displayTrace.reset();
        lastRenderedIndex = -1;
        const savedIndex = currentBoundedIndex;
        for (let idx = 0; idx < frames.length; idx += 1) {
            const center = resolveCenterSample(idx);
            render(idx, { audioTimeOverride: center / 16000, force: true });
        }
        renderer.setState(frames[savedIndex], { timeS: savedIndex / rate, resetGlow: true });
        lastRenderedIndex = savedIndex;
        currentBoundedIndex = savedIndex;
        slider.value = String(savedIndex);
        section.querySelector('output').textContent = `${(savedIndex / rate).toFixed(3)} s · frame ${savedIndex + 1}/${frames.length}`;
        return displayTrace.count();
    };
    paritySweepBtn?.addEventListener('click', () => {
        sweepExactCenters();
    });
    let animation = null;
    const tick = () => {
        render(Math.floor(audio.currentTime * rate));
        if (!audio.paused && !audio.ended) animation = requestAnimationFrame(tick);
    };
    if (!review) {
        audio.onplay = () => { cancelAnimationFrame(animation); tick(); };
        audio.onpause = () => cancelAnimationFrame(animation);
    }
    if (!review) audio.onended = () => {
        cancelAnimationFrame(animation);
        render(Math.floor(audio.currentTime * rate));
    };
    if (!review) audio.onseeked = () => render(Math.floor(audio.currentTime * rate));
    const onTabChange = (event) => {
        if (event.detail !== 'analysis') {
            referenceReview?.reset();
            audio.pause();
            cancelAnimationFrame(animation);
        }
    };
    window.addEventListener('speechguider:tabchange', onTabChange);
    slider.oninput = () => {
        if (referenceReview?.pending) return;
        const index = Math.floor((referenceReview?.clampTime(Number(slider.value) / rate) ?? Number(slider.value) / rate) * rate);
        render(index);
        if (url) {
            try {
                if (referenceReview) referenceReview.seek(index / rate);
                else audio.currentTime = index / rate;
            } catch {
                // Ignore seek attempts before audio metadata loads.
            }
        }
    };
    render(0, { force: true, resetGlow: true });
    if (review) {
        referenceReview = new AnalysisReferencePlayer(section, audio, speed, {
            targetText: options.targetText,
            studentBlob: blob,
            studentUrl: url,
            alignment: options.alignment,
            contactExaggeration: renderer.contactExaggeration,
            onTime: options.onTime,
            onFrame: time => render(Math.floor(time * rate)),
        });
    }

    const dispose = () => {
        referenceReview?.destroy();
        displayTrace?.stop();
        window.removeEventListener('speechguider:tabchange', onTabChange);
        cancelAnimationFrame(animation);
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        tract.onclick = null;
        if (url) URL.revokeObjectURL(url);
        renderer.destroy();
        section.remove();
    };

    dispose.getContactExaggeration = () => ({ ...renderer.contactExaggeration });
    dispose.getPlaybackRate = () => Number(speed.value) || 1;
    dispose.getDisplayTrace = () => displayTrace;
    dispose.getReferenceTrace = () => referenceReview?.displayTrace || null;
    dispose.getReferenceData = () => {
        if (!referenceReview?.referenceData) return null;
        const data = { ...referenceReview.referenceData };
        delete data.audioBuffer;
        return data;
    };
    dispose.pause = () => {
        referenceReview?.reset();
        audio.pause();
        cancelAnimationFrame(animation);
    };
    dispose.setContactExaggerationEnabled = setContactExaggerationEnabled;
    dispose.sweepExactCenters = sweepExactCenters;
    dispose.playContext = (...args) => referenceReview?.playContext(...args);
    dispose.resetPlayback = () => {
        lastRenderedIndex = -1;
        if (referenceReview) referenceReview.reset();
        else { audio.pause(); audio.currentTime = 0; render(0, { force: true, resetGlow: true }); }
    };
    dispose.getComparisonSnapshot = () => referenceReview ? {
        playback_engine: 'native_mono',
        playback_time: referenceReview.currentTime(),
        paused: audio.paused,
        pending: referenceReview.pending,
        media_ready_state: audio.readyState,
        cache_contexts: referenceReview.clips.size,
        audible_voice: referenceReview.voice,
        reference_source: referenceReview.referenceData?.reference_source || null,
        context_start: referenceReview.context?.start ?? null,
        context_end: referenceReview.context?.end ?? null,
        matched_landmarks: referenceReview.anchors?.length || 0,
        landmarks: referenceReview.anchors,
        context: referenceReview.context,
    } : null;

    dispose.seekTo = (startTime, endTime = null, label = '') => {
        void endTime; // Preserve (startTime, endTime, label) call signature without showing timestamps.
        lastRenderedIndex = -1;
        referenceReview?.reset();
        const safeStart = Math.max(0, Number(startTime) || 0);
        const frameIndex = Math.round(safeStart * rate);
        render(frameIndex, { force: true, resetGlow: true });
        if (url) {
            try {
                if (referenceReview) referenceReview.seek(safeStart);
                else audio.currentTime = safeStart;
            } catch {
                // Ignore seek attempts before audio metadata loads.
            }
        }
        if (focusBadge) {
            if (label) {
                focusBadge.textContent = `Viewing "${label}"`;
                focusBadge.classList.remove('hidden');
            } else {
                focusBadge.classList.add('hidden');
            }
        }
        (review ? container : section).scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    };

    return dispose;
}
