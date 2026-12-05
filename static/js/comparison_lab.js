/**
 * Comparison Lab - UI module for side-by-side articulatory comparison
 *
 * Manages:
 * - Explicit reference generation for the target sentence
 * - Side-by-side animation containers
 * - Timeline controls: play/pause, scrub, speed, loop
 * - Student recording integration
 */

import { convertAudioToWav, encodePcmWav } from './audio_conversion.js';
import { hasLiveAudioTrack, listen, watchStreamTracks } from './capture_resources.js';
import { clearStopWatchdog, safeStopMediaRecorder } from './mic_capture.js';
import { getSettings, microphoneError, openMicrophone } from './microphone.js';
import { createDisplayTrace } from './r5_display_trace.js';
import { SSLComparisonController } from './ssl_comparison_controller.js';
import { DEFAULT_STATE, SvgArticulatoryRenderer } from './svg_articulatory_renderer.js';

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

        // Pending request tracking
        this.pendingRequestController = null;
        this.currentRequestId = 0; // Incremental ID to detect stale requests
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

        // Bind methods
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

    /**
   * Initialize the Comparison Lab
   */
    init() {
        if (this.initialized || this.destroyed) return;
        this.initialized = true;
        this.setupController();
        this.setupEventListeners();
        this.initRenderers();
        this.updateSpeedBadge(this.controller?.playbackSpeed ?? 0.5);
        this.updateUIState();
    }

    /**
   * Initialize SVG articulatory renderers for comparison lab
   */
    initRenderers() {
        const reference = document.getElementById('comparison-ref-animation');
        const student = document.getElementById('comparison-student-animation');
        const contactEnabled = false;
        const contactExaggeration = {
            enabled: contactEnabled,
            showContactHighlight: contactEnabled,
        };
        if (reference) {
            this.refRenderer = new SvgArticulatoryRenderer(reference, {
                prefix: 'comparison-reference',
                contactExaggeration,
            });
        }
        if (student) {
            this.studentRenderer = new SvgArticulatoryRenderer(student, {
                prefix: 'comparison-student',
                contactExaggeration,
            });
        }
    }

    /**
   * Update reference scrub bar and time display
   */
    updateReferenceScrub(time) {
        const scrubBar = document.getElementById('comparison-ref-scrub');
        if (scrubBar && this.controller) {
            const duration = this.controller.getDuration('reference');
            scrubBar.value = duration > 0 ? (time / duration) * 100 : 0;
        }

        const timeDisplay = document.getElementById('comparison-ref-time');
        if (timeDisplay) {
            timeDisplay.textContent = this.formatTime(time);
        }
    }

    /**
   * Update student scrub bar and time display
   */
    updateStudentScrub(time) {
        const scrubBar = document.getElementById('comparison-student-scrub');
        if (scrubBar && this.controller) {
            const duration = this.controller.getDuration('student');
            scrubBar.value = duration > 0 ? (time / duration) * 100 : 0;
        }

        const timeDisplay = document.getElementById('comparison-student-time');
        if (timeDisplay) {
            timeDisplay.textContent = this.formatTime(time);
        }
    }

    /**
   * Setup the SSL comparison controller
   */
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

    /**
   * Setup event listeners for UI elements
   */
    setupEventListeners() {
        listen(this, window, 'beforeunload', () => this.destroy());
        listen(this, window, 'speechguider:settingschange', ({ detail: { previous, next } }) => {
            const hinterKeys = [
                'contact_enabled',
                'lip_enabled',
                'calibrate_enabled',
                'labiodental_enabled',
                'dental_enabled',
                'silence_mode',
            ];
            if (hinterKeys.some((key) => previous[key] !== next[key])) {
                const text = this.currentTargetText;
                this.clear();
                this.currentTargetText = text;
                this.showReferenceStatus(text ? 'idle' : 'empty');
                this.showStudentStatus('idle');
            }
            this.updateUIState();
        });
        const textInput = document.getElementById('comparison-target-text');
        if (textInput) {
            listen(this, textInput, 'input', this.handleTextInput);
        }
        const form = document.getElementById('comparison-reference-form');
        if (form) {
            listen(this, form, 'submit', (event) => {
                event.preventDefault();
                const generate = document.getElementById('comparison-generate');
                if (generate && !generate.disabled && this.currentTargetText) {
                    void this.generateReference(this.currentTargetText);
                }
            });
        }
        const fullscreen = document.getElementById('comparison-fullscreen');
        if (fullscreen) {
            listen(this, fullscreen, 'click', () => this.toggleFullscreen());
            listen(this, document, 'fullscreenchange', () => {
                if (!document.fullscreenElement) this.setExpanded(false);
            });
            listen(this, document, 'keydown', (event) => {
                if (event.key === 'Escape' && fullscreen.getAttribute('aria-pressed') === 'true') {
                    this.exitFullscreen();
                }
            });
        }

        // Scrub bars
        const refScrub = document.getElementById('comparison-ref-scrub');
        const studentScrub = document.getElementById('comparison-student-scrub');
        if (refScrub) {
            listen(this, refScrub, 'input', (e) => this.handleScrub('reference', e.target.value));
        }
        if (studentScrub) {
            listen(this, studentScrub, 'input', (e) => this.handleScrub('student', e.target.value));
        }

        // Play/pause buttons
        const refPlayBtn = document.getElementById('comparison-ref-play');
        const studentPlayBtn = document.getElementById('comparison-student-play');
        if (refPlayBtn) {
            listen(this, refPlayBtn, 'click', () => this.handlePlayPause('reference'));
        }
        if (studentPlayBtn) {
            listen(this, studentPlayBtn, 'click', () => this.handlePlayPause('student'));
        }
        for (const [id, track] of [['comparison-ref-animation', 'reference'], ['comparison-student-animation', 'student']]) {
            const surface = document.getElementById(id);
            if (surface) listen(this, surface, 'click', () => this.handlePlayPause(track));
        }

        // Speed selector
        const speedSelect = document.getElementById('comparison-speed');
        if (speedSelect) {
            listen(this, speedSelect, 'change', this.handleSpeedChange);
        }

        // Loop toggle
        const loopToggle = document.getElementById('comparison-loop');
        if (loopToggle) {
            listen(this, loopToggle, 'change', this.handleLoopToggle);
        }

        // Link playheads toggle
        const linkToggle = document.getElementById('comparison-link');
        if (linkToggle) {
            listen(this, linkToggle, 'change', this.handleLinkToggle);
        }

        const matchToggle = document.getElementById('comparison-match-duration');
        if (matchToggle) {
            listen(this, matchToggle, 'change', () => {
                this.controller.setDurationMatching(matchToggle.checked);
                this.updateDurationMatching();
            });
        }

        // Record button
        const recordBtn = document.getElementById('comparison-record-btn');
        if (recordBtn) {
            listen(this, recordBtn, 'click', () => {
                if (this.isRecording) {
                    this.stopRecording();
                } else {
                    this.startRecording();
                }
            });
        }

        // Loop markers
        const loopInBtn = document.getElementById('comparison-loop-in');
        const loopOutBtn = document.getElementById('comparison-loop-out');
        if (loopInBtn) {
            listen(this, loopInBtn, 'click', () => this.setLoopIn());
        }
        if (loopOutBtn) {
            listen(this, loopOutBtn, 'click', () => this.setLoopOut());
        }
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
        if (button) {
            button.textContent = expanded ? 'Exit full screen' : 'Full screen';
            button.setAttribute('aria-pressed', String(expanded));
        }
    }

    async toggleFullscreen() {
        const panel = document.getElementById('tab-panel-comparison');
        if (!panel) return;
        if (panel.classList.contains('comparison-expanded')) {
            this.exitFullscreen();
            return;
        }
        this.setExpanded(true);
        try {
            if (document.fullscreenEnabled) await panel.requestFullscreen();
        } catch {
            // The expanded view also works in webviews without native fullscreen.
        }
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

    /**
   * Generate reference audio and animation
   */
    async generateReference(text, generation = ++this.currentRequestId) {
    // Increment request ID to track staleness
        const requestId = generation;

        const requestController = new AbortController();
        this.pendingRequestController = requestController;
        this.showReferenceStatus('preparing');
        this.updateUIState();

        try {
            const captureParity = true;
            const response = await fetch('/api/reference-animation', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    target_text: text,
                    tts_provider: 'omnivoice',
                    capture_parity: captureParity,
                }),
                signal: requestController.signal,
            });

            if (!response.ok) {
                const { detail } = await response.json().catch(() => null) || {};
                if (Array.isArray(detail)) {
                    const messages = detail.map(issue => issue?.msg).filter(message => typeof message === 'string');
                    if (messages.length) throw new Error(messages.join(' '));
                }
                throw new Error(typeof detail === 'string' ? detail : (
                    response.status === 503
                        ? 'Analysis worker is busy. Wait for the current request to finish, then retry.'
                        : `Reference generation failed: ${response.status}`
                ));
            }

            const data = await response.json();

            // Check if this is a stale response (user changed text while we were generating)
            if (requestId !== this.currentRequestId) {
                console.log('[ComparisonLab] Ignoring stale response for:', text);
                return;
            }

            // Check if text still matches what we expected
            if (this.currentTargetText !== text) {
                console.log('[ComparisonLab] Text changed during generation, ignoring result for:', text);
                return;
            }

            this.refDisplayTrace?.stop();
            this.lastRefFrameIdx = -1;
            this.refDisplayTrace = captureParity && data.parity_stream_id
                ? createDisplayTrace({
                    streamId: data.parity_stream_id,
                    view: 'Comparison',
                    side: 'reference',
                    maxFrames: 3000,
                })
                : null;
            this.lastReferenceMeta = {
                target_text: text,
                cached: Boolean(data.cached),
                reference_source: data.reference_source || (data.cached ? 'cached_tts' : 'tts_omnivoice'),
                center_samples: Array.isArray(data.center_samples) ? data.center_samples : null,
                parity_stream_id: data.parity_stream_id || null,
                parity_trace_summary: data.parity_trace_summary || null,
                parity_trace_unavailable_reason: data.parity_trace_unavailable_reason || null,
            };
            this.lastReferenceResult = data;

            // Load into controller
            const loaded = await this.controller.loadReference(data.frames, data.audio_base64, () => requestId === this.currentRequestId);
            if (loaded === false || requestId !== this.currentRequestId) return;

            this.referenceLoaded = true;
            this.showReferenceStatus(data.cached ? 'cached' : 'ready');
            this.updateUIState();

            // If we also have student data, auto-start comparison
            if (this.studentLoaded) {
                this.syncPlayheads();
            }
        } catch (error) {
            if (error.name === 'AbortError') {
                console.log('[ComparisonLab] Request cancelled for:', text);
                // Don't show error for cancelled requests
                return;
            }

            // Log detailed error info
            console.error('[ComparisonLab] Reference generation FAILED for:', text);
            console.error('[ComparisonLab] Error type:', error.name);
            console.error('[ComparisonLab] Error message:', error.message);
            console.error('[ComparisonLab] Request ID:', requestId, 'Current ID:', this.currentRequestId);

            // Only show error if this is still the current request
            if (requestId === this.currentRequestId) {
                this.showReferenceStatus('error', error.message);
            }
        } finally {
            // Only clear if this is our request
            if (requestId === this.currentRequestId) {
                this.pendingRequestController = null;
                this.updateUIState();
            }
        }
    }

    /**
   * Show reference preparation status
   */
    showReferenceStatus(status, errorMessage = null) {
        const statusEl = document.getElementById('comparison-ref-status');
        if (!statusEl) return;

        const statusMap = {
            empty: { text: 'Enter text to generate a reference.', class: 'text-gray-500' },
            idle: { text: 'Ready to generate a reference.', class: 'text-gray-500' },
            preparing: { text: 'Preparing reference...', class: 'text-amber-600' },
            ready: { text: 'Reference ready', class: 'text-green-600' },
            cached: { text: 'Reference ready (cached)', class: 'text-green-600' },
            error: { text: errorMessage ? `Error: ${errorMessage}` : 'Reference generation failed', class: 'text-red-600' },
        };

        const info = statusMap[status] || statusMap.error;
        statusEl.textContent = info.text;
        statusEl.className = `text-sm ${info.class}`;
    }

    /**
   * Handle scrub bar input
   */
    handleScrub(type, value) {
        if (!this.controller) return;

        const duration = this.controller.getDuration(type);
        const time = (value / 100) * duration;
        this.controller.setTime(type, time);
    }

    /**
   * Handle play/pause button
   */
    handlePlayPause(type) {
        if (!this.controller) return;
        if (this.controller.linkedPlayheads) {
            this.controller.pause(type === 'reference' ? 'student' : 'reference');
        }
        this.controller.togglePlay(type);
    }

    async loadStudentSliceAndReference(targetText, slicedFrames, slicedWavBlob) {
        if (this.destroyed) return;
        this.init();
        const text = String(targetText || '').trim();
        if (!text) return;

        const textInput = document.getElementById('comparison-target-text');
        if (textInput) {
            textInput.value = text;
        }
        this.clear();
        this.currentTargetText = text;
        const generation = this.currentRequestId;
        const isCurrent = () => !this.destroyed && generation === this.currentRequestId;
        this.lastStudentAudioBlob = slicedWavBlob || null;
        const referenceRequest = this.generateReference(text, generation);

        if (Array.isArray(slicedFrames) && slicedFrames.length > 0 && slicedWavBlob && this.controller) {
            const loaded = await this.controller.loadStudent(slicedFrames, slicedWavBlob, isCurrent);
            if (loaded && isCurrent()) {
                this.studentLoaded = true;
                this.showStudentStatus('ready', `Loaded student slice for "${text}"`);
                this.updateStudentScrub(0);
                if (this.referenceLoaded) this.syncPlayheads();
            }
        }
        if (isCurrent()) this.updateUIState();
        await referenceRequest;
    }

    /**
   * Handle speed change
   */
    handleSpeedChange(event) {
        if (!this.controller) return;
        const speed = parseFloat(event.target.value);
        this.controller.setSpeed(speed);
        this.updateSpeedBadge(this.controller.playbackSpeed);
    }

    /**
   * Update visible playback speed mode badge
   */
    updateSpeedBadge(speed) {
        const badge = document.getElementById('comparison-speed-badge');
        if (!badge) return;
        const rate = Number(speed);
        if (rate < 1) {
            badge.textContent = `Slow Motion (${rate}x)`;
            badge.className = 'inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800';
        } else if (rate === 1) {
            badge.textContent = 'Normal (1.0x)';
            badge.className = 'inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800';
        } else {
            badge.textContent = `Fast (${rate}x)`;
            badge.className = 'inline-flex items-center rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-800';
        }
    }

    /**
   * Handle loop toggle
   */
    handleLoopToggle(event) {
        if (!this.controller) return;
        const enabled = event.target.checked;
        if (enabled) {
            const currentLoop = this.controller.loopRegion || { start: 0, end: 0 };
            const refDuration = this.controller.getDuration('reference') || this.controller.getDuration('student') || 0;
            const start = currentLoop.start || 0;
            const end = currentLoop.end > start ? currentLoop.end : refDuration * 0.5;
            this.controller.setLoopRegion(start, end, true);
        } else {
            this.controller.setLoopRegion(0, 0, false);
        }
        this.updateLoopDisplay();
    }

    /**
   * Set loop in point to current position
   */
    setLoopIn() {
        if (!this.controller) return;
        const currentLoop = this.controller.loopRegion;
        const duration = this.controller.getDuration('reference') || this.controller.getDuration('student') || 0;
        const start = this.controller.referenceTime;
        const end = currentLoop.end > start ? currentLoop.end : Math.max(start, duration);
        this.controller.setLoopRegion(
            start,
            end,
            currentLoop.enabled
        );
        this.updateLoopDisplay();
    }

    /**
   * Set loop out point to current position
   */
    setLoopOut() {
        if (!this.controller) return;
        const currentLoop = this.controller.loopRegion;
        this.controller.setLoopRegion(
            currentLoop.start,
            this.controller.referenceTime,
            currentLoop.enabled
        );
        this.updateLoopDisplay();
    }

    /**
   * Update active loop bounds display and button state
   */
    updateLoopDisplay() {
        const rangeEl = document.getElementById('comparison-loop-range');
        const loopInBtn = document.getElementById('comparison-loop-in');
        const loopOutBtn = document.getElementById('comparison-loop-out');
        const loop = this.controller?.loopRegion || { start: 0, end: 0, enabled: false };
        const hasBounds = loop.enabled || loop.start > 0 || loop.end > 0;

        if (rangeEl) {
            rangeEl.textContent = hasBounds
                ? `${this.formatTime(loop.start)} – ${this.formatTime(loop.end)}${loop.enabled ? ' (Active)' : ''}`
                : '';
        }
        if (loopInBtn) {
            loopInBtn.classList.toggle('bg-blue-100', hasBounds);
            loopInBtn.classList.toggle('text-blue-700', hasBounds);
            loopInBtn.classList.toggle('bg-gray-200', !hasBounds);
        }
        if (loopOutBtn) {
            loopOutBtn.classList.toggle('bg-blue-100', hasBounds);
            loopOutBtn.classList.toggle('text-blue-700', hasBounds);
            loopOutBtn.classList.toggle('bg-gray-200', !hasBounds);
        }
    }

    /**
   * Handle link playheads toggle
   */
    handleLinkToggle(event) {
        if (!this.controller) return;
        this.controller.setLinkedPlayheads(event.target.checked);
    }

    _resolveCenterSample(meta, frameIdx) {
        const centers = meta?.center_samples;
        if (Array.isArray(centers) && Number.isSafeInteger(centers[frameIdx])) {
            return centers[frameIdx];
        }
        return Math.max(0, Math.trunc(frameIdx)) * 320 + 160;
    }

    /**
   * Callback when reference frame updates
   */
    onReferenceFrame(frame, time, frameIdx = 0) {
        const audioTimeS = Math.max(0, Number(time) || 0);
        this.refRenderer?.setState(frame, { timeS: audioTimeS });
        if (this.refDisplayTrace && frame && frameIdx !== this.lastRefFrameIdx) {
            this.lastRefFrameIdx = frameIdx;
            const center = this._resolveCenterSample(this.lastReferenceMeta, frameIdx);
            const playbackRate = Number(this.controller?.playbackSpeed) || 1;
            this.refDisplayTrace.record({
                renderer: this.refRenderer,
                input: { ...DEFAULT_STATE, ...frame },
                audioTimeS,
                playbackRate,
                selection: { left_center_sample: center, right_center_sample: center, alpha: 0 },
            });
        }
        this.updateReferenceScrub(time);
    }

    /**
   * Callback when student frame updates
   */
    onStudentFrame(frame, time, frameIdx = 0) {
        const audioTimeS = Math.max(0, Number(time) || 0);
        this.studentRenderer?.setState(frame, { timeS: audioTimeS });
        if (this.studentDisplayTrace && frame && frameIdx !== this.lastStudentFrameIdx) {
            this.lastStudentFrameIdx = frameIdx;
            const center = this._resolveCenterSample(this.lastStudentMeta, frameIdx);
            const playbackRate = (Number(this.controller?.playbackSpeed) || 1) * (Number(this.controller?.getTimingRate?.('student')) || 1);
            this.studentDisplayTrace.record({
                renderer: this.studentRenderer,
                input: { ...DEFAULT_STATE, ...frame },
                audioTimeS,
                playbackRate,
                selection: { left_center_sample: center, right_center_sample: center, alpha: 0 },
            });
        }
        this.updateStudentScrub(time);
    }

    /**
   * Callback when play state changes
   */
    onPlayStateChange(refPlaying, studentPlaying) {
        const refBtn = document.getElementById('comparison-ref-play');
        const studentBtn = document.getElementById('comparison-student-play');

        if (refBtn) {
            refBtn.textContent = refPlaying ? '⏸' : '▶';
            refBtn.setAttribute('aria-label', refPlaying ? 'Pause reference' : 'Play reference');
            refBtn.classList.toggle('bg-amber-500', refPlaying);
            refBtn.classList.toggle('bg-blue-500', !refPlaying);
        }

        if (studentBtn) {
            studentBtn.textContent = studentPlaying ? '⏸' : '▶';
            studentBtn.setAttribute('aria-label', studentPlaying ? 'Pause your recording' : 'Play your recording');
            studentBtn.classList.toggle('bg-amber-500', studentPlaying);
            studentBtn.classList.toggle('bg-blue-500', !studentPlaying);
        }
    }

    /**
   * Start recording student audio
   */
    async startRecording() {
        if (this.destroyed || this.isRecording || this.isStartingRecording || this.isStopping || this.isAnalyzingRecording) return;
        this.isStartingRecording = true;
        this.updateUIState();
        const permission = ++this.permissionRequestId;
        try {
            const stream = await openMicrophone();
            if (this.destroyed || permission !== this.permissionRequestId || !this.isStartingRecording || this.isRecording) {
                stream.getTracks().forEach((track) => track.stop());
                return;
            }
            if (!hasLiveAudioTrack(stream)) {
                stream.getTracks().forEach((track) => track.stop());
                throw new Error('Microphone stream has no live audio track.');
            }
            this.isStartingRecording = false;
            this.controller?.pause('reference');
            this.controller?.pause('student');
            this.clearParityTraces('student');
            this._unwatchTracks?.();
            this.stream = stream;
            this._unwatchTracks = watchStreamTracks(stream, () => {
                if (this.destroyed || this.stream !== stream) return;
                const wasRecording = this.isRecording;
                this.isRecording = false;
                this.isStopping = false;
                clearStopWatchdog(this);
                this._releaseStudentMic();
                this.updateRecordButton();
                this.updateUIState();
                if (wasRecording) {
                    this.showStudentStatus('error', 'Microphone disconnected during recording.');
                }
            });
            this.mediaRecorder = new MediaRecorder(stream);
            this.recordedChunks = [];
            this.cancelOnStop = false;

            this.mediaRecorder.ondataavailable = (event) => {
                if (event.data.size > 0) {
                    this.recordedChunks.push(event.data);
                }
            };

            this.mediaRecorder.onerror = (event) => {
                if (this.destroyed) return;
                console.error('[ComparisonLab] MediaRecorder error:', event?.error || event);
                this.isRecording = false;
                this.isStopping = false;
                this.cancelOnStop = false;
                this.isAnalyzingRecording = false;
                this.recordedChunks = [];
                clearStopWatchdog(this);
                this._releaseStudentMic();
                this.updateRecordButton();
                this.showStudentStatus('error', 'Recording failed due to a microphone error.');
                this.updateUIState();
            };

            this.mediaRecorder.onstop = () => {
                clearStopWatchdog(this);
                const chunks = this.recordedChunks;
                const shouldCancel = this.cancelOnStop;
                this.recordedChunks = [];
                this.isStopping = false;
                this.cancelOnStop = false;
                this._releaseStudentMic();
                this.updateRecordButton();
                if (shouldCancel || this.destroyed) {
                    this.isAnalyzingRecording = false;
                    this.updateUIState();
                    return;
                }
                void this.processRecording(chunks);
            };

            this.mediaRecorder.start(100);
            this.isRecording = true;
            this.updateRecordButton();
            this.updateUIState();
            this.showStudentStatus('recording');
        } catch (error) {
            if (permission !== this.permissionRequestId) return;
            this.isStartingRecording = false;
            this.isRecording = false;
            this._releaseStudentMic();
            if (this.destroyed) return;
            console.error('[ComparisonLab] Recording error:', error);
            this.showStudentStatus('error', microphoneError(error));
            this.updateUIState();
        }
    }

    _releaseStudentMic() {
        this._unwatchTracks?.();
        this._unwatchTracks = null;
        this.stream?.getTracks().forEach((track) => track.stop());
        this.stream = null;
    }

    cancelRecording() {
        this.cancelOnStop = true;
        this.stopRecording({ cancel: true });
    }

    /**
   * Stop recording
   */
    stopRecording({ cancel = false } = {}) {
        if (cancel) this.cancelOnStop = true;
        this.permissionRequestId++;
        this.isStartingRecording = false;
        if (!this.isRecording || this.isStopping) {
            this.updateUIState();
            return;
        }
        this.isRecording = false;
        this.updateRecordButton();

        if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
            this.isStopping = true;
            if (!this.cancelOnStop) this.isAnalyzingRecording = true;
            safeStopMediaRecorder(this, this.mediaRecorder, {
                onTimeout: () => {
                    if (!this.isStopping || this.destroyed) return;
                    this.isStopping = false;
                    const chunks = this.recordedChunks;
                    const shouldCancel = this.cancelOnStop;
                    this.recordedChunks = [];
                    this.cancelOnStop = false;
                    this._releaseStudentMic();
                    if (!shouldCancel && chunks.length > 0) {
                        void this.processRecording(chunks);
                    } else {
                        this.isAnalyzingRecording = false;
                        if (!shouldCancel) {
                            this.showStudentStatus('error', 'Recording did not finalize cleanly.');
                        } else {
                            this.showStudentStatus('idle');
                        }
                        this.updateUIState();
                    }
                },
                onError: (error) => {
                    this.isStopping = false;
                    this.isAnalyzingRecording = false;
                    this.cancelOnStop = false;
                    this.recordedChunks = [];
                    this._releaseStudentMic();
                    console.error('[ComparisonLab] Failed to stop recording:', error);
                    this.showStudentStatus('error', 'Failed to finalize recording.');
                },
            });
        }
        this.updateUIState();
    }

    /**
   * Process recorded audio
   */
    async processRecording(chunks = this.recordedChunks) {
        const audioChunks = Array.isArray(chunks) ? chunks : [];
        if (this.destroyed) return;
        if (audioChunks.length === 0) {
            this.isAnalyzingRecording = false;
            this.showStudentStatus('error', 'No audio was captured.');
            this.updateUIState();
            return;
        }
        const blob = new Blob(audioChunks, { type: this.mediaRecorder?.mimeType || audioChunks[0]?.type });
        this.studentRequestController?.abort();
        const generation = ++this.studentRequestId;
        const targetText = this.currentTargetText;
        const isCurrent = () => !this.destroyed && generation === this.studentRequestId;
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        this.studentRequestController = controller;
        const fetchTimer = controller ? setTimeout(() => controller.abort(), 120000) : null;
        this.isAnalyzingRecording = true;
        this.updateUIState();

        try {
            this.showStudentStatus('analyzing');
            // The packaged backend can analyze these recordings without ffmpeg.
            const wav = await convertAudioToWav(blob, 16000, (audio, length) => encodePcmWav(audio, length, true));
            if (!isCurrent()) return;
            this.lastStudentAudioBlob = wav;
            const captureParity = true;
            const formData = new FormData();
            formData.append('audio', wav, 'recording.wav');
            formData.append('target_text', targetText);
            formData.append('capture_parity', String(captureParity));
            formData.append('view', 'Comparison');
            formData.append('side', 'student');

            const response = await fetch('/api/analyze', {
                method: 'POST',
                body: formData,
                ...(controller ? { signal: controller.signal } : {}),
            });

            const data = await response.json().catch(() => null);
            if (!response.ok) {
                const detail = data?.error || data?.detail || `HTTP ${response.status}`;
                throw new Error(`Analysis failed: ${detail}`);
            }
            if (!isCurrent()) return;
            if (!data?.ssl_trajectory?.frames?.length) {
                throw new Error(data?.ssl_warning || data?.error || 'No mouth movement was returned. Try recording again.');
            }
            this.studentDisplayTrace?.stop();
            this.lastStudentFrameIdx = -1;
            this.studentDisplayTrace = captureParity && data.parity_stream_id
                ? createDisplayTrace({
                    streamId: data.parity_stream_id,
                    view: 'Comparison',
                    side: 'student',
                    maxFrames: 3000,
                })
                : null;
            this.lastStudentMeta = {
                integration_meta: data.integration_meta || null,
                audio_quality: data.audio_quality || null,
                telemetry: data.telemetry || null,
                center_samples: Array.isArray(data.ssl_trajectory?.center_samples)
                    ? data.ssl_trajectory.center_samples
                    : null,
                parity_stream_id: data.parity_stream_id || null,
                parity_trace_summary: data.parity_trace_summary || null,
                parity_trace_unavailable_reason: data.parity_trace_unavailable_reason || null,
            };
            this.lastStudentResult = data;
            const loaded = await this.controller.loadStudent(data.ssl_trajectory.frames, wav, isCurrent);
            if (!loaded || !isCurrent()) return;
            this.studentLoaded = true;
            this.showStudentStatus('ready');
        } catch (error) {
            if (error?.name === 'AbortError' || !isCurrent()) return;
            console.error('[ComparisonLab] Analysis error:', error);
            this.showStudentStatus('error', error.message);
        } finally {
            if (fetchTimer !== null) clearTimeout(fetchTimer);
            if (this.studentRequestController === controller) {
                this.studentRequestController = null;
            }
            if (isCurrent()) {
                this.isAnalyzingRecording = false;
                this.updateUIState();
            }
        }
    }

    /**
   * Show student analysis status
   */
    showStudentStatus(status, errorMessage = '') {
        const statusEl = document.getElementById('comparison-student-status');
        if (!statusEl) return;

        const statusMap = {
            idle: { text: '', class: 'text-gray-500' },
            recording: { text: 'Recording. Click Stop when finished.', class: 'text-amber-600' },
            analyzing: { text: 'Analyzing pronunciation...', class: 'text-amber-600' },
            ready: { text: 'Student recording ready', class: 'text-green-600' },
            error: { text: errorMessage || 'Analysis failed', class: 'text-red-600' },
        };

        const info = statusMap[status] || statusMap.error;
        statusEl.textContent = info.text;
        statusEl.className = `text-sm ${info.class}`;
    }

    /**
   * Update record button UI
   */
    updateRecordButton() {
        const btn = document.getElementById('comparison-record-btn');
        if (!btn) return;

        if (this.isRecording) {
            btn.textContent = '⏹ Stop';
            btn.classList.remove('bg-red-500');
            btn.classList.add('bg-amber-500');
        } else {
            btn.textContent = '🔴 Record';
            btn.classList.remove('bg-amber-500');
            btn.classList.add('bg-red-500');
        }
    }

    /**
   * Sync playheads when both tracks loaded
   */
    syncPlayheads() {
        if (!this.controller) return;
        // Sync student to reference position
        const refDuration = this.controller.getDuration('reference');
        const studentDuration = this.controller.getDuration('student');
        if (refDuration > 0 && studentDuration > 0) {
            this.controller.setTime('student', 0);
            this.controller.setTime('reference', 0);
        }
    }

    /**
   * Update UI state based on loaded data
   */
    updateUIState() {
        const hasRef = this.referenceLoaded;
        const hasStudent = this.studentLoaded;
        const busy = Boolean(this.pendingRequestController || this.isStartingRecording || this.isAnalyzingRecording);
        const lockInput = busy || this.isRecording;
        const target = document.getElementById('comparison-target-text');
        const textLimit = Number(target?.dataset.textLimit);
        // Python counts Unicode code points, while JavaScript string length counts UTF-16 units.
        const textTooLong = Array.from(this.currentTargetText).length > textLimit;
        const generate = document.getElementById('comparison-generate');
        if (target) {
            target.disabled = lockInput;
            target.setAttribute('aria-invalid', String(textTooLong));
        }
        if (generate) generate.disabled = lockInput || !this.currentTargetText || textTooLong;
        if (textTooLong) this.showReferenceStatus('error', `Shorten the target text to ${textLimit} characters or fewer.`);
        this.updateDurationMatching(lockInput);

        // Enable/disable controls
        const controls = [
            'comparison-ref-play',
            'comparison-student-play',
            'comparison-ref-scrub',
            'comparison-student-scrub',
            'comparison-speed',
            'comparison-loop',
            'comparison-loop-in',
            'comparison-loop-out',
            'comparison-link',
        ];

        controls.forEach((id) => {
            const el = document.getElementById(id);
            if (el) {
                const canUse = (id.includes('ref') && hasRef) ||
                       (id.includes('student') && hasStudent) ||
                       (!id.includes('ref') && !id.includes('student') && (hasRef || hasStudent));
                el.disabled = !canUse || this.isRecording || this.isStartingRecording;
            }
        });
        this.updateLoopDisplay();
        for (const [id, loaded] of [['comparison-ref-animation', hasRef], ['comparison-student-animation', hasStudent]]) {
            const surface = document.getElementById(id);
            if (surface) surface.disabled = !loaded || lockInput;
        }

        // Record button needs reference
        const recordBtn = document.getElementById('comparison-record-btn');
        if (recordBtn) {
            const microphoneDisabled = getSettings().microphone_enabled === false;
            recordBtn.disabled = busy || !hasRef || microphoneDisabled;
            recordBtn.title = microphoneDisabled ? 'Microphone is off in Settings' : '';
        }
    }

    updateDurationMatching(busy = false) {
        const toggle = document.getElementById('comparison-match-duration');
        if (!toggle) return;
        const status = document.getElementById('comparison-match-status');
        const hasBoth = this.referenceLoaded && this.studentLoaded;
        const rate = hasBoth ? this.controller.getMatchRate() : null;
        toggle.disabled = busy || rate === null;
        toggle.checked = this.controller.durationMatching;
        if (!status) return;
        if (!hasBoth) status.textContent = 'Record the full target text to match durations.';
        else if (rate === null) {
            const refSpeech = this.controller.tracks?.reference?.speech;
            const stuSpeech = this.controller.tracks?.student?.speech;
            const minSpan = Math.min(refSpeech?.span ?? 0, stuSpeech?.span ?? 0);
            status.textContent = (!refSpeech || !stuSpeech || minSpan < 0.35)
                ? 'Clip is too short (< 0.35 s of speech) for timing match; record a slightly longer phrase.'
                : 'Timing match unavailable. Check that the whole sentence was recorded at a similar pace.';
        } else if (toggle.checked) {
            status.textContent = `Recording plays at ${Math.round(rate * 100)}% of its original pace before the Speed setting.`;
        } else {
            status.textContent = 'Turn on after confirming you recorded all the words.';
        }
    }

    /**
   * Format seconds to MM:SS.ms
   */
    formatTime(seconds) {
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        const ms = Math.floor((seconds % 1) * 100);
        return `${mins}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(2, '0')}`;
    }

    /**
   * Clear all data
   */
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

    clearParityTraces(side = null) {
        const hadStream = Boolean(
            ((!side || side === 'reference') && this.lastReferenceMeta?.parity_stream_id) ||
            ((!side || side === 'student') && this.lastStudentMeta?.parity_stream_id),
        );
        if (!side || side === 'reference') {
            this.refDisplayTrace?.stop();
            this.refDisplayTrace = null;
            this.lastReferenceMeta = null;
            this.lastReferenceResult = null;
        }
        if (!side || side === 'student') {
            this.studentDisplayTrace?.stop();
            this.studentDisplayTrace = null;
            this.lastStudentMeta = null;
            this.lastStudentResult = null;
        }
        if (hadStream && typeof fetch === 'function') {
            void Promise.resolve(fetch('/api/parity-trace/clear', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ view: 'Comparison', side }),
            })).catch(() => {});
        }
    }

    getTelemetrySnapshot() {
        const refEx = this.refRenderer?.contactExaggeration ? { ...this.refRenderer.contactExaggeration } : null;
        const studentEx = this.studentRenderer?.contactExaggeration ? { ...this.studentRenderer.contactExaggeration } : null;
        const playbackRate = Number(this.controller?.playbackSpeed) || 1;
        const parityStreams = [];
        const unavailableReasons = [];
        if (this.lastReferenceMeta?.parity_stream_id) {
            parityStreams.push({
                stream_id: this.lastReferenceMeta.parity_stream_id,
                view: 'Comparison',
                side: 'reference',
                summary: this.lastReferenceMeta.parity_trace_summary,
                displayTrace: this.refDisplayTrace,
                displayMeta: {
                    playback_rate: playbackRate,
                    contact_exaggeration: refEx,
                    reference_source: this.lastReferenceMeta.reference_source,
                },
            });
        } else if (this.lastReferenceMeta?.parity_trace_unavailable_reason) {
            unavailableReasons.push(`Reference: ${this.lastReferenceMeta.parity_trace_unavailable_reason}`);
        }
        if (this.lastStudentMeta?.parity_stream_id) {
            parityStreams.push({
                stream_id: this.lastStudentMeta.parity_stream_id,
                view: 'Comparison',
                side: 'student',
                summary: this.lastStudentMeta.parity_trace_summary,
                displayTrace: this.studentDisplayTrace,
                displayMeta: {
                    playback_rate: playbackRate,
                    contact_exaggeration: studentEx,
                    reference_source: this.lastReferenceMeta?.reference_source || null,
                },
            });
        } else if (this.lastStudentMeta?.parity_trace_unavailable_reason) {
            unavailableReasons.push(`Student: ${this.lastStudentMeta.parity_trace_unavailable_reason}`);
        }
        return {
            contact_exaggeration: studentEx || refEx,
            reference_contact_exaggeration: refEx,
            student_contact_exaggeration: studentEx,
            playback_rate: playbackRate,
            linked_playheads: Boolean(this.controller?.linkedPlayheads),
            duration_matching: Boolean(this.controller?.durationMatching),
            reference_source: this.lastReferenceMeta?.reference_source || null,
            reference_cached: this.lastReferenceMeta ? Boolean(this.lastReferenceMeta.cached) : null,
            audio_quality: this.lastStudentMeta?.audio_quality || null,
            integration_meta: this.lastStudentMeta?.integration_meta || null,
            parityStreams,
            parityUnavailableReason: unavailableReasons.join(' ') || null,
        };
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
            if (renderer) {
                renderer.destroy();
                renderer.container.textContent = text;
            }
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

// Export for module usage
export { ComparisonLab };

// Create global instance and attach to window
window.ComparisonLab = ComparisonLab;
window.comparisonLab = null;

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('tab-panel-comparison')) {
        window.comparisonLab?.destroy?.();
        window.comparisonLab = new ComparisonLab();
        window.comparisonLab.init();
    }
});
