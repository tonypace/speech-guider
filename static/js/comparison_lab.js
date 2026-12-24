/**
 * Comparison Lab - UI module for side-by-side articulatory comparison.
 */

import { listen } from './capture_resources.js';
import {
    processStudentRecording,
    releaseStudentMic,
    startStudentRecording,
    stopStudentRecording,
} from './comparison_recording.js';
import {
    buildComparisonTelemetrySnapshot,
    formatComparisonTime,
    showReferenceStatus,
    showStudentStatus,
    updateComparisonUIState,
    updateDurationMatching,
    updateLoopDisplay,
    updateRecordButton,
    updateSpeedBadge,
} from './comparison_ui.js';
import { clearStopWatchdog } from './mic_capture.js';
import { createDisplayTrace } from './parity_display_trace.js';
import { SSLComparisonController } from './ssl_comparison_controller.js';
import { DEFAULT_STATE, SvgArticulatoryRenderer } from './svg_articulatory_renderer.js';

function _parseValidationDetail(detail) {
    if (!Array.isArray(detail)) return '';
    return detail.map((issue) => issue?.msg).filter((msg) => typeof msg === 'string').join(' ');
}

async function _parseReferenceError(response) {
    const { detail } = await response.json().catch(() => null) || {};
    const validationMsg = _parseValidationDetail(detail);
    if (validationMsg) return new Error(validationMsg);
    if (typeof detail === 'string') return new Error(detail);
    return new Error(
        response.status === 503
            ? 'Analysis worker is busy. Wait for the current request to finish, then retry.'
            : `Reference generation failed: ${response.status}`,
    );
}

function _buildReferenceMeta(text, data) {
    return {
        target_text: text,
        cached: Boolean(data.cached),
        reference_source: data.reference_source || (data.cached ? 'cached_tts' : 'tts_omnivoice'),
        center_samples: Array.isArray(data.center_samples) ? data.center_samples : null,
        parity_stream_id: data.parity_stream_id || null,
        parity_trace_summary: data.parity_trace_summary || null,
        parity_trace_unavailable_reason: data.parity_trace_unavailable_reason || null,
    };
}

class ComparisonLab {
    constructor() {
        this.controller = null;
        this.refRenderer = null;
        this.studentRenderer = null;
        this.currentTargetText = '';
        this.referenceLoaded = false;
        this.studentLoaded = false;
        this.isRecording = false;
        this.isStartingRecording = false;
        this.isStopping = false;
        this.isAnalyzingRecording = false;
        this.cancelOnStop = false;
        this.stopWatchdogTimer = null;
        this._unwatchTracks = null;
        this.studentRequestController = null;
        this.mediaRecorder = null;
        this.recordedChunks = [];
        this.destroyed = false;
        this.eventListeners = [];
        this.stream = null;
        this.initialized = false;
        this.pendingRequestController = null;
        this.currentRequestId = 0;
        this.studentRequestId = 0;
        this.permissionRequestId = 0;
        this.refDisplayTrace = null;
        this.studentDisplayTrace = null;
        this.lastReferenceMeta = null;
        this.lastStudentMeta = null;
        this.lastReferenceResult = null;
        this.lastStudentResult = null;
        this.lastRefFrameIdx = -1;
        this.lastStudentFrameIdx = -1;

        this.handleTextInput = this.handleTextInput.bind(this);
        this.generateReference = this.generateReference.bind(this);
        this.handleScrub = this.handleScrub.bind(this);
        this.handlePlayPause = this.handlePlayPause.bind(this);
        this.handleSpeedChange = this.handleSpeedChange.bind(this);
        this.handleLoopToggle = this.handleLoopToggle.bind(this);
        this.handleLinkToggle = this.handleLinkToggle.bind(this);
        this.startRecording = this.startRecording.bind(this);
        this.stopRecording = this.stopRecording.bind(this);
        this.onReferenceFrame = this.onReferenceFrame.bind(this);
        this.onStudentFrame = this.onStudentFrame.bind(this);
        this.onPlayStateChange = this.onPlayStateChange.bind(this);
    }

    init() {
        if (this.initialized || this.destroyed) return;
        this.initialized = true;
        this.setupController();
        this.setupEventListeners();
        this.initRenderers();
        this.updateSpeedBadge(this.controller?.playbackSpeed ?? 0.5);
        this.updateUIState();
    }

    initRenderers() {
        const reference = document.getElementById('comparison-ref-animation');
        const student = document.getElementById('comparison-student-animation');
        const contactExaggeration = { enabled: false, showContactHighlight: false };
        if (reference) this.refRenderer = new SvgArticulatoryRenderer(reference, { prefix: 'comparison-reference', contactExaggeration });
        if (student) this.studentRenderer = new SvgArticulatoryRenderer(student, { prefix: 'comparison-student', contactExaggeration });
    }

    _updateScrubBar(type, scrubId, timeId, time) {
        const scrubBar = document.getElementById(scrubId);
        if (scrubBar && this.controller) {
            const duration = this.controller.getDuration(type);
            scrubBar.value = duration > 0 ? (time / duration) * 100 : 0;
        }
        const timeDisplay = document.getElementById(timeId);
        if (timeDisplay) timeDisplay.textContent = this.formatTime(time);
    }

    updateReferenceScrub(time) { this._updateScrubBar('reference', 'comparison-ref-scrub', 'comparison-ref-time', time); }
    updateStudentScrub(time) { this._updateScrubBar('student', 'comparison-student-scrub', 'comparison-student-time', time); }

    setupController() {
        this.controller = new SSLComparisonController({
            onReferenceFrame: this.onReferenceFrame,
            onStudentFrame: this.onStudentFrame,
            onPlayStateChange: this.onPlayStateChange,
            onPlaybackError: (type) => {
                if (type === 'reference') this.showReferenceStatus('error', 'Reference audio could not play.');
                else this.showStudentStatus('error', 'Recording audio could not play.');
            },
            defaultSpeed: 0.5,
            linkedPlayheads: true,
        });
    }

    setupEventListeners() {
        listen(this, window, 'beforeunload', () => this.destroy());
        listen(this, window, 'speechguider:settingschange', () => this.updateUIState());
        this._bindTextAndFullscreenEvents();
        this._bindPlaybackControlEvents();
    }

    _listenById(id, eventName, handler) {
        const el = document.getElementById(id);
        if (el) listen(this, el, eventName, handler);
        return el;
    }

    _bindTextAndFullscreenEvents() {
        this._listenById('comparison-target-text', 'input', this.handleTextInput);
        this._listenById('comparison-reference-form', 'submit', (event) => {
            event.preventDefault();
            const generate = document.getElementById('comparison-generate');
            if (generate && !generate.disabled && this.currentTargetText) {
                void this.generateReference(this.currentTargetText);
            }
        });
        const fullscreen = this._listenById('comparison-fullscreen', 'click', () => this.toggleFullscreen());
        if (!fullscreen) return;
        listen(this, document, 'fullscreenchange', () => { if (!document.fullscreenElement) this.setExpanded(false); });
        listen(this, document, 'keydown', (event) => {
            if (event.key === 'Escape' && fullscreen.getAttribute('aria-pressed') === 'true') this.exitFullscreen();
        });
    }

    _bindPlaybackControlEvents() {
        this._listenById('comparison-ref-scrub', 'input', (e) => this.handleScrub('reference', e.target.value));
        this._listenById('comparison-student-scrub', 'input', (e) => this.handleScrub('student', e.target.value));
        this._listenById('comparison-ref-play', 'click', () => this.handlePlayPause('reference'));
        this._listenById('comparison-student-play', 'click', () => this.handlePlayPause('student'));
        this._listenById('comparison-ref-animation', 'click', () => this.handlePlayPause('reference'));
        this._listenById('comparison-student-animation', 'click', () => this.handlePlayPause('student'));
        this._listenById('comparison-speed', 'change', this.handleSpeedChange);
        this._listenById('comparison-loop', 'change', this.handleLoopToggle);
        this._listenById('comparison-link', 'change', this.handleLinkToggle);
        const matchToggle = this._listenById('comparison-match-duration', 'change', () => {
            this.controller.setDurationMatching(matchToggle.checked);
            this.updateDurationMatching();
        });
        this._listenById('comparison-record-btn', 'click', () => {
            if (this.isRecording) this.stopRecording();
            else this.startRecording();
        });
        this._listenById('comparison-loop-in', 'click', () => this.setLoopIn());
        this._listenById('comparison-loop-out', 'click', () => this.setLoopOut());
    }

    handleTextInput(event) {
        const text = event.target.value.trim();
        if (text === this.currentTargetText) return;
        this.clear();
        this.currentTargetText = text;
        this.showReferenceStatus(text ? 'idle' : 'empty');
        this.showStudentStatus('idle');
        this.updateUIState();
    }

    setExpanded(expanded) {
        document.getElementById('tab-panel-comparison')?.classList.toggle('comparison-expanded', expanded);
        const button = document.getElementById('comparison-fullscreen');
        if (!button) return;
        button.textContent = expanded ? 'Exit full screen' : 'Full screen';
        button.setAttribute('aria-pressed', String(expanded));
    }

    async toggleFullscreen() {
        const panel = document.getElementById('tab-panel-comparison');
        if (!panel) return;
        if (panel.classList.contains('comparison-expanded')) { this.exitFullscreen(); return; }
        this.setExpanded(true);
        try {
            if (document.fullscreenEnabled) await panel.requestFullscreen();
        } catch { /* Expanded view also works without native fullscreen. */ }
    }

    exitFullscreen() {
        this.setExpanded(false);
        if (document.fullscreenElement?.id === 'tab-panel-comparison') {
            void document.exitFullscreen().catch(() => {});
        }
    }

    leave() {
        this.exitFullscreen();
        this.controller?.pause('reference');
        this.controller?.pause('student');
        this.cancelRecording();
    }

    async _applyReferenceData(text, data, requestId) {
        if (requestId !== this.currentRequestId || this.currentTargetText !== text) return;
        this.refDisplayTrace?.stop();
        this.lastRefFrameIdx = -1;
        this.refDisplayTrace = data.parity_stream_id
            ? createDisplayTrace({ streamId: data.parity_stream_id, view: 'Comparison', side: 'reference', maxFrames: 3000 })
            : null;
        this.lastReferenceMeta = _buildReferenceMeta(text, data);
        this.lastReferenceResult = data;
        const loaded = await this.controller.loadReference(data.frames, data.audio_base64, () => requestId === this.currentRequestId);
        if (loaded === false || requestId !== this.currentRequestId) return;
        this.referenceLoaded = true;
        this.showReferenceStatus(data.cached ? 'cached' : 'ready');
        this.updateUIState();
        if (this.studentLoaded) this.syncPlayheads();
    }

    async generateReference(text, generation = ++this.currentRequestId) {
        const requestId = generation;
        const requestController = new AbortController();
        this.pendingRequestController = requestController;
        this.showReferenceStatus('preparing');
        this.updateUIState();
        try {
            const response = await fetch('/api/reference-animation', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ target_text: text, tts_provider: 'omnivoice', capture_parity: true }),
                signal: requestController.signal,
            });
            if (!response.ok) throw await _parseReferenceError(response);
            await this._applyReferenceData(text, await response.json(), requestId);
        } catch (error) {
            if (error.name === 'AbortError') return;
            console.error('[ComparisonLab] Reference generation FAILED for:', text, error.message);
            if (requestId === this.currentRequestId) this.showReferenceStatus('error', error.message);
        } finally {
            if (requestId === this.currentRequestId) {
                this.pendingRequestController = null;
                this.updateUIState();
            }
        }
    }

    handleScrub(type, value) {
        if (!this.controller) return;
        this.controller.setTime(type, (value / 100) * this.controller.getDuration(type));
    }

    handlePlayPause(type) {
        if (!this.controller) return;
        if (this.controller.linkedPlayheads) {
            this.controller.pause(type === 'reference' ? 'student' : 'reference');
        }
        this.controller.togglePlay(type);
    }

    async _loadSlicedStudent(text, slicedFrames, slicedWavBlob, isCurrent) {
        if (!Array.isArray(slicedFrames) || !slicedFrames.length || !slicedWavBlob || !this.controller) return;
        const loaded = await this.controller.loadStudent(slicedFrames, slicedWavBlob, isCurrent);
        if (!loaded || !isCurrent()) return;
        this.studentLoaded = true;
        this.showStudentStatus('ready', `Loaded student slice for "${text}"`);
        this.updateStudentScrub(0);
        if (this.referenceLoaded) this.syncPlayheads();
    }

    async loadStudentSliceAndReference(targetText, slicedFrames, slicedWavBlob) {
        if (this.destroyed) return;
        this.init();
        const text = String(targetText || '').trim();
        if (!text) return;
        const textInput = document.getElementById('comparison-target-text');
        if (textInput) textInput.value = text;
        this.clear();
        this.currentTargetText = text;
        const generation = this.currentRequestId;
        const isCurrent = () => !this.destroyed && generation === this.currentRequestId;
        this.lastStudentAudioBlob = slicedWavBlob || null;
        const referenceRequest = this.generateReference(text, generation);
        await this._loadSlicedStudent(text, slicedFrames, slicedWavBlob, isCurrent);
        if (isCurrent()) this.updateUIState();
        await referenceRequest;
    }

    handleSpeedChange(event) {
        if (!this.controller) return;
        this.controller.setSpeed(parseFloat(event.target.value));
        this.updateSpeedBadge(this.controller.playbackSpeed);
    }

    handleLoopToggle(event) {
        if (!this.controller) return;
        if (event.target.checked) {
            const currentLoop = this.controller.loopRegion || { start: 0, end: 0 };
            const refDuration = this.controller.getDuration('reference') || this.controller.getDuration('student') || 0;
            const start = currentLoop.start || 0;
            this.controller.setLoopRegion(start, currentLoop.end > start ? currentLoop.end : refDuration * 0.5, true);
        } else {
            this.controller.setLoopRegion(0, 0, false);
        }
        this.updateLoopDisplay();
    }

    setLoopIn() {
        if (!this.controller) return;
        const currentLoop = this.controller.loopRegion;
        const duration = this.controller.getDuration('reference') || this.controller.getDuration('student') || 0;
        const start = this.controller.referenceTime;
        this.controller.setLoopRegion(start, currentLoop.end > start ? currentLoop.end : Math.max(start, duration), currentLoop.enabled);
        this.updateLoopDisplay();
    }

    setLoopOut() {
        if (!this.controller) return;
        const currentLoop = this.controller.loopRegion;
        this.controller.setLoopRegion(currentLoop.start, this.controller.referenceTime, currentLoop.enabled);
        this.updateLoopDisplay();
    }

    handleLinkToggle(event) { if (this.controller) this.controller.setLinkedPlayheads(event.target.checked); }

    _resolveCenterSample(meta, frameIdx) {
        const centers = meta?.center_samples;
        if (Array.isArray(centers) && Number.isSafeInteger(centers[frameIdx])) return centers[frameIdx];
        return Math.max(0, Math.trunc(frameIdx)) * 320 + 160;
    }

    _recordDisplayFrame(trace, renderer, meta, frame, audioTimeS, frameIdx, playbackRate) {
        const center = this._resolveCenterSample(meta, frameIdx);
        trace.record({
            renderer, input: { ...DEFAULT_STATE, ...frame }, audioTimeS, playbackRate,
            selection: { left_center_sample: center, right_center_sample: center, alpha: 0 },
        });
    }

    onReferenceFrame(frame, time, frameIdx = 0) {
        const audioTimeS = Math.max(0, Number(time) || 0);
        this.refRenderer?.setState(frame, { timeS: audioTimeS });
        if (this.refDisplayTrace && frame && frameIdx !== this.lastRefFrameIdx) {
            this.lastRefFrameIdx = frameIdx;
            this._recordDisplayFrame(this.refDisplayTrace, this.refRenderer, this.lastReferenceMeta, frame, audioTimeS, frameIdx, Number(this.controller?.playbackSpeed) || 1);
        }
        this.updateReferenceScrub(time);
    }

    onStudentFrame(frame, time, frameIdx = 0) {
        const audioTimeS = Math.max(0, Number(time) || 0);
        this.studentRenderer?.setState(frame, { timeS: audioTimeS });
        if (this.studentDisplayTrace && frame && frameIdx !== this.lastStudentFrameIdx) {
            this.lastStudentFrameIdx = frameIdx;
            const rate = (Number(this.controller?.playbackSpeed) || 1) * (Number(this.controller?.getTimingRate?.('student')) || 1);
            this._recordDisplayFrame(this.studentDisplayTrace, this.studentRenderer, this.lastStudentMeta, frame, audioTimeS, frameIdx, rate);
        }
        this.updateStudentScrub(time);
    }

    _updatePlayButton(id, playing, pauseLabel, playLabel) {
        const btn = document.getElementById(id);
        if (!btn) return;
        btn.textContent = playing ? '⏸' : '▶';
        btn.setAttribute('aria-label', playing ? pauseLabel : playLabel);
        btn.classList.toggle('bg-amber-500', playing);
        btn.classList.toggle('bg-blue-500', !playing);
    }

    onPlayStateChange(refPlaying, studentPlaying) {
        this._updatePlayButton('comparison-ref-play', refPlaying, 'Pause reference', 'Play reference');
        this._updatePlayButton('comparison-student-play', studentPlaying, 'Pause your recording', 'Play your recording');
    }

    startRecording() { return startStudentRecording(this); }
    _releaseStudentMic() { return releaseStudentMic(this); }
    cancelRecording() { this.cancelOnStop = true; this.stopRecording({ cancel: true }); }
    stopRecording(options) { return stopStudentRecording(this, options); }
    processRecording(chunks) { return processStudentRecording(this, chunks); }
    showReferenceStatus(status, errorMessage = null) { showReferenceStatus(status, errorMessage); }
    showStudentStatus(status, errorMessage = '') { showStudentStatus(status, errorMessage); }
    updateRecordButton() { updateRecordButton(this.isRecording); }
    updateSpeedBadge(speed) { updateSpeedBadge(speed); }
    updateLoopDisplay() { updateLoopDisplay(this.controller); }
    updateUIState() { updateComparisonUIState(this); }
    updateDurationMatching(busy = false) { updateDurationMatching(this, busy); }
    formatTime(seconds) { return formatComparisonTime(seconds); }
    getTelemetrySnapshot() { return buildComparisonTelemetrySnapshot(this); }

    syncPlayheads() {
        if (!this.controller) return;
        if (this.controller.getDuration('reference') > 0 && this.controller.getDuration('student') > 0) {
            this.controller.setTime('student', 0);
            this.controller.setTime('reference', 0);
        }
    }

    destroy() {
        if (this.destroyed) return;
        this.destroyed = true;
        this.permissionRequestId++;
        this.isStartingRecording = false;
        this.isStopping = false;
        this.cancelOnStop = true;
        clearStopWatchdog(this);
        this.clear();
        this.eventListeners.forEach(([target, type, handler, options]) => target.removeEventListener(type, handler, options));
        this.eventListeners = [];
        if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
            try { this.mediaRecorder.stop(); } catch { /* Ignore invalid state on destroy. */ }
        }
        this._releaseStudentMic();
        this.isRecording = false;
        this.controller?.destroy();
        this.exitFullscreen();
    }

    _resetTraceSide(side) {
        if (side === 'reference') {
            this.refDisplayTrace?.stop();
            this.refDisplayTrace = null;
            this.lastReferenceMeta = null;
            this.lastReferenceResult = null;
        } else {
            this.studentDisplayTrace?.stop();
            this.studentDisplayTrace = null;
            this.lastStudentMeta = null;
            this.lastStudentResult = null;
        }
    }

    _hasParityStreamForSide(side) {
        if (side === 'reference') return Boolean(this.lastReferenceMeta?.parity_stream_id);
        if (side === 'student') return Boolean(this.lastStudentMeta?.parity_stream_id);
        return this._hasParityStreamForSide('reference') || this._hasParityStreamForSide('student');
    }

    clearParityTraces(side = null) {
        const hadStream = this._hasParityStreamForSide(side);
        if (!side || side === 'reference') this._resetTraceSide('reference');
        if (!side || side === 'student') this._resetTraceSide('student');
        if (hadStream && typeof fetch === 'function') {
            void Promise.resolve(fetch('/api/parity-trace/clear', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ view: 'Comparison', side }),
            })).catch(() => {});
        }
    }

    clear() {
        this.currentRequestId++;
        this.studentRequestId++;
        this.pendingRequestController?.abort();
        this.pendingRequestController = null;
        this.studentRequestController?.abort();
        this.studentRequestController = null;
        this.cancelRecording();
        this.clearParityTraces();
        this.controller?.clear();
        for (const [renderer, text] of [[this.refRenderer, 'No reference loaded'], [this.studentRenderer, 'Record to compare']]) {
            if (renderer) { renderer.destroy(); renderer.container.textContent = text; }
        }
        this.updateReferenceScrub(0);
        this.updateStudentScrub(0);
        this.referenceLoaded = false;
        this.studentLoaded = false;
        this.isAnalyzingRecording = false;
        this.currentTargetText = '';
        this.updateUIState();
    }
}

export { ComparisonLab };
window.ComparisonLab = ComparisonLab;
window.comparisonLab = null;

document.addEventListener('DOMContentLoaded', () => {
    if (!document.getElementById('tab-panel-comparison')) return;
    window.comparisonLab?.destroy?.();
    window.comparisonLab = new ComparisonLab();
    window.comparisonLab.init();
});
