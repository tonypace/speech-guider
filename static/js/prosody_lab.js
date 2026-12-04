import { loadHistory, storeRecord, getRoleId, setRoleId, createDesktopHistoryStorage, formatRecordingLabel } from './prosody_history.js';
import { measureSpeech } from './comparison_timing.js';
import { listen, releaseCapture } from './capture_resources.js';
import { getSettings, microphoneError, openMicrophone } from './microphone.js';
import { convertAudioToWav, encodePcmWav } from './audio_conversion.js';
import { escapeHtml } from './ipa_tooltips.js';
import {
    getPhraseById,
    setCustomPhrase,
    recordMatchesPhrase,
    alignRecordPairToTetherItems,
    buildFlowPerformerTrails,
    renderVocAlignTetherDiagnosticSVG,
    renderFlowMatrixTrainerSVG,
    updateFlowMatrixFrame,
    ProsodyAudioPlayer,
} from './prosody_rhythm_views.js';

function formatStressContrastLabel(value) {
    if (value === null || value === undefined || Number.isNaN(Number(value))) {
        return '—';
    }
    const num = Number(value);
    if (num < 0.28) return 'Flat';
    if (num < 0.52) return 'Moderate';
    return 'Strong';
}

function formatMetricValue(value, suffix = '') {
    if (value === null || value === undefined || Number.isNaN(value)) {
        return '—';
    }
    if (typeof value === 'number') {
        return `${value.toFixed(value >= 100 ? 0 : 2)}${suffix}`;
    }
    return `${value}${suffix}`;
}

class ProsodyLabRecorder {
    constructor(options = {}) {
        this.mediaRecorder = null;
        this.audioChunks = [];
        this.isRecording = false;
        this.startTime = null;
        this.timerInterval = null;
        this.recordingTimeout = null;
        this.audioContext = null;
        this.analyser = null;
        this.dataArray = null;
        this.animationId = null;
        this.maxDuration = 30;
        this.location = options.location || window.location;
        this.historyStorage = window.__SPEECH_GUIDER_DESKTOP__
            ? createDesktopHistoryStorage(window.__DESKTOP_HISTORY__)
            : undefined;
        this.phraseId = 'prepared';
        this.profileKey = 'recorded_take';
        this.activeRhythmTab = 'review';
        this.audioMode = 'real_tts';
        this.performer = 'recorded_take';
        this.flowPlaying = false;
        this.flowStartMs = 0;
        this.flowBeat = 0.0;
        this.flowResponseBar = false;
        this.flowAnimationId = null;
        this.previewAnimationId = null;
        this.flowSessionId = 0;
        this.flowAutoRecording = false;
        this.flowPreviewMode = null;
        this.flowAnalyzing = false;
        this.flowPhase = 'idle';
        this.flowCountdownDots = 0;
        this.flowBannerMessage = '';
        this.flowBannerIsError = false;
        this.pendingAnalysisSource = 'user';
        this.pendingStayInLiveFlow = false;
        this.playheadRafId = null;
        this.playbackRequestId = 0;
        this.audioPlayer = new ProsodyAudioPlayer();
        this.latestRecordedBlobUrl = null;
        this.latestRecordedBlob = null;
        this.recordedBlobsById = new Map();
        this.referenceTtsCache = {};
        this.stream = null;
        this.visualizerSource = null;
        this.eventListeners = [];
        this.eventsBound = false;
        this.destroyed = false;
        this.initPromise = null;
        this.permissionRequestId = 0;
        this.isStartingRecording = false;
        this.cancelOnStop = false;

        this.initElements();
        this.updateCustomSentenceBarVisibility();
        this.bindEvents();
        const initialHistory = this.loadHistory();
        this.renderFromStorage();
        if (initialHistory.length === 0) {
            this.renderFeedback({});
        }
    }

    initElements() {
        this.recordBtn = document.getElementById('prosody-record-btn');
        this.recTimer = document.getElementById('prosody-rec-timer');
        this.waveformCanvas = document.getElementById('prosody-waveform');
        this.statusEl = document.getElementById('prosody-status');
        this.feedbackEl = document.getElementById('prosody-feedback');
        this.historyEl = document.getElementById('prosody-history');
        this.currentSummaryEl = document.getElementById('prosody-current-summary');
        this.currentLabelEl = document.getElementById('prosody-current-label');
        this.tetherStageEl = document.getElementById('prosody-tether-stage');
        this.flowStageEl = document.getElementById('prosody-flow-stage');
        this.reviewTabBtnEl = document.getElementById('prosody-view-tab-review');
        this.liveTabBtnEl = document.getElementById('prosody-view-tab-live');
        this.reviewPanelEl = document.getElementById('prosody-panel-review');
        this.livePanelEl = document.getElementById('prosody-panel-live');
        this.phraseSelectEl = document.getElementById('prosody-phrase-select');
        this.audioModeSelectEl = document.getElementById('prosody-audio-mode-select');
        this.customSentenceBarEl = document.getElementById('prosody-custom-sentence-bar');
        this.customTextEl = document.getElementById('prosody-custom-text');
        this.customGenerateBtnEl = document.getElementById('prosody-custom-generate-btn');
        this.profileSelectEl = document.getElementById('prosody-profile-select');
        this.normSliderEl = document.getElementById('prosody-norm-slider');
        this.normValueEl = document.getElementById('prosody-norm-value');
        this.normFactor = this.normSliderEl ? Number(this.normSliderEl.value) / 100 : 1.0;
        this.latestRecordedSpeech = null;
        this.playRefBtnEl = document.getElementById('prosody-play-ref-btn');
        this.playLearnerBtnEl = document.getElementById('prosody-play-learner-btn');
        this.stopAudioBtnEl = document.getElementById('prosody-stop-audio-btn');
        this.performerSelectEl = document.getElementById('prosody-performer-select');
        this.flowListenBtnEl = document.getElementById('prosody-flow-listen-btn');
        this.flowPlayBtnEl = document.getElementById('prosody-flow-play-btn');
        this.flowBar2BtnEl = document.getElementById('prosody-flow-bar2-btn');
        this.sendToReviewBtnEl = document.getElementById('prosody-send-to-review-btn');
        this.flowBannerEl = document.getElementById('prosody-flow-banner');
        this.hotkeyHintEl = document.getElementById('prosody-hotkey-hint');

        if (this.phraseSelectEl?.value) this.phraseId = this.phraseSelectEl.value;
        if (this.audioModeSelectEl?.value) this.audioMode = this.audioModeSelectEl.value;
        if (this.profileSelectEl?.value) this.profileKey = this.profileSelectEl.value;
        if (this.performerSelectEl?.value) this.performer = this.performerSelectEl.value;
        if (this.hotkeyHintEl && (window.__SPEECH_GUIDER_TAURI__ || window.__TAURI__)) {
            this.hotkeyHintEl.textContent = 'or press Tab';
        }

        if (this.waveformCanvas) {
            this.canvas = this.waveformCanvas;
            this.canvasCtx = this.canvas.getContext('2d');
        }
    }

    usesHoldRecording() {
        return getSettings().remote_record_mode === 'hold';
    }

    toggleRecording() {
        if (this.isRecording || this.isStartingRecording) {
            this.stopRecording();
        } else {
            this.startRecording();
        }
    }

    _syncRecordButtonLabel() {
        const btnText = this.recordBtn?.querySelector('.btn-text');
        if (!btnText || this.isRecording) return;
        btnText.textContent = this.usesHoldRecording() ? 'Hold to Record' : 'Press to Record';
    }

    bindEvents() {
        if (this.eventsBound || this.destroyed) return;
        this.eventsBound = true;
        listen(this, window, 'beforeunload', () => this.destroy());
        this._syncRecordButtonLabel();

        let heldKey = null;
        let heldPointer = false;
        const releaseHold = () => {
            if (!heldKey && !heldPointer) return;
            heldKey = null;
            heldPointer = false;
            if (this.isRecording || this.isStartingRecording) this.stopRecording();
        };
        listen(this, window, 'blur', releaseHold);
        listen(this, window, 'keyup', (event) => {
            if (event.key === heldKey) releaseHold();
        });
        listen(this, window, 'speechguider:settingschange', (event) => {
            if (event.detail.previous?.remote_record_mode !== event.detail.next?.remote_record_mode) {
                releaseHold();
                this._syncRecordButtonLabel();
            }
        });

        // F5 key listener (disabled in Tauri mode - Tauri uses Tab instead)
        if (!window.__SPEECH_GUIDER_TAURI__ && !window.__TAURI__) {
            listen(this, document, 'keydown', (event) => {
                if (event.key === 'F5' && window.currentTab === 'prosody' && !event.repeat) {
                    event.preventDefault();
                    if (this.usesHoldRecording()) {
                        heldKey = event.key;
                        this.startRecording();
                    } else {
                        this.toggleRecording();
                    }
                }
            });
        }

        if (this.recordBtn) {
            listen(this, this.recordBtn, 'click', () => {
                if (!this.usesHoldRecording()) this.toggleRecording();
            });
            listen(this, this.recordBtn, 'pointerdown', (event) => {
                if (event.button !== 0 || !this.usesHoldRecording()) return;
                event.preventDefault();
                heldPointer = true;
                this.startRecording();
            });
            listen(this, window, 'pointerup', () => {
                if (heldPointer) releaseHold();
            });
            listen(this, window, 'pointercancel', () => {
                if (heldPointer) releaseHold();
            });
            listen(this, this.recordBtn, 'keydown', (event) => {
                if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
                    event.preventDefault();
                    if (this.usesHoldRecording()) {
                        heldKey = event.key;
                        this.startRecording();
                    } else {
                        this.toggleRecording();
                    }
                }
            });
        }

        if (this.reviewTabBtnEl) {
            listen(this, this.reviewTabBtnEl, 'click', () => {
                this.setRhythmTab('review');
            });
        }
        if (this.liveTabBtnEl) {
            listen(this, this.liveTabBtnEl, 'click', () => {
                this.setRhythmTab('live');
            });
        }
        if (this.phraseSelectEl) {
            listen(this, this.phraseSelectEl, 'change', () => {
                this.stopAllAudio();
                this.stopFlowLoop();
                this.phraseId = this.phraseSelectEl.value || 'prepared';
                this.flowBeat = 0.0;
                this.flowResponseBar = false;
                this.flowPhase = 'idle';
                this.flowCountdownDots = 0;
                this.flowAnalyzing = false;
                this.flowBannerMessage = '';
                this.flowBannerIsError = false;
                this.updateCustomSentenceBarVisibility();
                const phrase = getPhraseById(this.phraseId);
                if (this.customTextEl && this.phraseId !== 'custom') {
                    this.customTextEl.value = phrase.title.replace(/\.\.\./g, ',').replace(/-/g, '');
                }
                if (this.phraseId === 'custom' && phrase.id !== 'custom') {
                    this.setStatus('Enter a sentence above and click Generate Reference (TTS).');
                }
                this.renderFromStorage();
            });
        }
        if (this.audioModeSelectEl) {
            listen(this, this.audioModeSelectEl, 'change', () => {
                this.stopAllAudio();
                this.stopFlowLoop();
                this.audioMode = this.audioModeSelectEl.value || 'real_tts';
            });
        }
        if (this.customGenerateBtnEl) {
            listen(this, this.customGenerateBtnEl, 'click', () => {
                void this.generateCustomSentenceReference();
            });
        }
        if (this.profileSelectEl) {
            listen(this, this.profileSelectEl, 'change', () => {
                this.profileKey = this.profileSelectEl.value || 'dysfluent_hesitation';
                this.renderRhythmViews(this.loadHistory());
            });
        }
        if (this.normSliderEl) {
            listen(this, this.normSliderEl, 'input', () => {
                const pct = Math.max(0, Math.min(100, Number(this.normSliderEl.value) || 0));
                this.normFactor = pct / 100;
                if (this.normValueEl) this.normValueEl.textContent = `${pct}%`;
                this.renderRhythmViews(this.loadHistory());
            });
        }
        if (this.playRefBtnEl) {
            listen(this, this.playRefBtnEl, 'click', () => {
                void this.auditionTimingTrack('reference');
            });
        }
        if (this.playLearnerBtnEl) {
            listen(this, this.playLearnerBtnEl, 'click', () => {
                void this.auditionTimingTrack('learner');
            });
        }
        if (this.stopAudioBtnEl) {
            listen(this, this.stopAudioBtnEl, 'click', () => {
                this.stopAllAudio();
            });
        }
        if (this.performerSelectEl) {
            listen(this, this.performerSelectEl, 'change', () => {
                this.stopFlowLoop();
                this.stopAllAudio();
                this.performer = this.performerSelectEl.value || 'recorded_take';
                this.flowPhase = 'idle';
                this.flowCountdownDots = 0;
                this.flowBannerMessage = '';
                this.flowBannerIsError = false;
                const history = this.loadHistory();
                this.renderRhythmViews(history);
                this.updateLiveFlowControls(history);
            });
        }
        if (this.flowListenBtnEl) {
            listen(this, this.flowListenBtnEl, 'click', () => {
                void this.listenToFlowModel();
            });
        }
        if (this.flowPlayBtnEl) {
            listen(this, this.flowPlayBtnEl, 'click', () => {
                this.toggleFlowLoop();
            });
        }
        if (this.flowBar2BtnEl) {
            listen(this, this.flowBar2BtnEl, 'click', () => {
                void this.previewBar2Response();
            });
        }
        if (this.sendToReviewBtnEl) {
            listen(this, this.sendToReviewBtnEl, 'click', () => {
                this.stopFlowLoop();
                this.stopAllAudio();
                if (this.performer === 'bot_native') {
                    this.profileKey = 'native_expressive';
                } else if (this.performer === 'bot_choppy') {
                    this.profileKey = 'syllable_timed_choppy';
                } else if (this.performer === 'bot_dysfluent') {
                    this.profileKey = 'dysfluent_hesitation';
                } else {
                    this.profileKey = 'recorded_take';
                }
                if (this.profileSelectEl) {
                    this.profileSelectEl.value = this.profileKey;
                }
                const history = this.loadHistory();
                this.setRhythmTab('review');
                this.renderCurrent(this.getStudentRecord(history));
                this.renderRhythmViews(history);
            });
        }
    }

    updateCustomSentenceBarVisibility() {
        if (this.customSentenceBarEl) {
            this.customSentenceBarEl.classList.toggle('hidden', this.phraseId !== 'custom');
        }
    }

    async init() {
        if (this.destroyed) return;
        if (this.stream && this.mediaRecorder) return;
        if (this.initPromise) return this.initPromise;
        this.initPromise = this._initialize();
        return this.initPromise;
    }

    async _initialize() {
        if (this.recordBtn) this.recordBtn.disabled = getSettings().microphone_enabled === false;
        if (getSettings().microphone_enabled === false) {
            this.setStatus('Microphone is off in Settings.', true);
            this.initPromise = null;
            return;
        }
        if (!navigator.mediaDevices?.getUserMedia) {
            this.setStatus('Microphone recording is not supported in this browser.', true);
            this.initPromise = null;
            return;
        }
        const isLocalhost = this.location.hostname === 'localhost' || this.location.hostname === '127.0.0.1';
        const isHttps = this.location.protocol === 'https:';
        if (!isHttps && !isLocalhost) {
            this.setStatus('Microphone access requires HTTPS or localhost.', true);
            this.initPromise = null;
            return;
        }

        const requestId = ++this.permissionRequestId;
        this.isStartingRecording = true;
        try {
            const stream = await openMicrophone();
            this.isStartingRecording = false;
            if (this.destroyed || requestId !== this.permissionRequestId) {
                stream.getTracks().forEach((track) => track.stop());
                return;
            }
            this.setupRecorder(stream);
            this.setupVisualizer(stream);
            this.setStatus('Ready to record a short sample.');
            this.renderFromStorage();
        } catch (error) {
            this.isStartingRecording = false;
            if (this.destroyed || requestId !== this.permissionRequestId) return;
            releaseCapture(this);
            this.mediaRecorder = null;
            this.setStatus(microphoneError(error), true);
        } finally {
            if (!this.destroyed) this.initPromise = null;
        }
    }

    async resetInput() {
        if (this.destroyed) return;
        this.stopRecording();
        const pending = this.initPromise;
        this.permissionRequestId += 1;
        releaseCapture(this);
        this.mediaRecorder = null;
        await pending;
        if (this.initPromise === pending) this.initPromise = null;
        if (window.currentTab === 'prosody') await this.init();
    }

    destroy() {
        if (this.destroyed) return;
        this.destroyed = true;
        this.permissionRequestId += 1;
        this.flowSessionId += 1;
        this.isStartingRecording = false;
        this.cancelOnStop = true;
        this.flowAutoRecording = false;
        this.isRecording = false;
        this.stopAllAudio();
        this.stopFlowLoop();
        this.audioPlayer?.destroy();
        if (typeof URL?.revokeObjectURL === 'function') {
            const revoked = new Set();
            for (const entry of this.recordedBlobsById.values()) {
                if (entry?.url && !revoked.has(entry.url)) {
                    URL.revokeObjectURL(entry.url);
                    revoked.add(entry.url);
                }
            }
            if (this.latestRecordedBlobUrl && !revoked.has(this.latestRecordedBlobUrl)) {
                URL.revokeObjectURL(this.latestRecordedBlobUrl);
            }
        }
        this.recordedBlobsById.clear();
        this.latestRecordedBlobUrl = null;
        clearInterval(this.timerInterval);
        clearTimeout(this.recordingTimeout);
        if (this.animationId) cancelAnimationFrame(this.animationId);
        this.animationId = null;
        if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') this.mediaRecorder.stop();
        this.eventListeners.forEach(([target, type, handler, options]) => target.removeEventListener(type, handler, options));
        this.eventListeners = [];
        releaseCapture(this);
        this.mediaRecorder = null;
        this.audioChunks = [];
        this.recordBtn?.classList.remove('recording');
    }

    setupRecorder(stream) {
        this.stream = stream;
        this.mediaRecorder = new MediaRecorder(stream);
        this.mediaRecorder.ondataavailable = (event) => {
            if (event.data.size > 0) {
                this.audioChunks.push(event.data);
            }
        };
        this.mediaRecorder.onstop = () => {
            const shouldCancel = this.cancelOnStop;
            const source = this.pendingAnalysisSource || 'user';
            const stayInLiveFlow = Boolean(this.pendingStayInLiveFlow);
            this.cancelOnStop = false;
            this.flowAutoRecording = false;
            this.pendingAnalysisSource = 'user';
            this.pendingStayInLiveFlow = false;
            if (!shouldCancel && !this.destroyed) {
                void this.sendForAnalysis({ source, stayInLiveFlow });
            }
        };
    }

    setupVisualizer(stream) {
        this.audioContext = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 44100 });
        const source = this.audioContext.createMediaStreamSource(stream);
        this.visualizerSource = source;
        this.analyser = this.audioContext.createAnalyser();
        this.analyser.fftSize = 256;
        source.connect(this.analyser);
        this.dataArray = new Uint8Array(this.analyser.frequencyBinCount);
    }

    setStatus(message, isError = false) {
        if (!this.statusEl) return;
        this.statusEl.textContent = message;
        this.statusEl.className = `text-xs ${isError ? 'text-red-600' : 'text-gray-600'}`;
    }

    startRecording() {
        if (this.destroyed || this.isStartingRecording || this.isRecording || !this.mediaRecorder || window.currentTab !== 'prosody') return;

        this.stopFlowLoop();
        this.stopAllAudio();
        this.pendingAnalysisSource = 'user';
        this.pendingStayInLiveFlow = this.activeRhythmTab === 'live';
        this.flowAutoRecording = false;
        this.flowAnalyzing = false;
        this.flowPhase = 'idle';
        this.flowCountdownDots = 0;
        this.flowBannerMessage = '';
        this.flowBannerIsError = false;
        this.cancelOnStop = false;
        this.isRecording = true;
        this.audioChunks = [];
        this.setStatus(this.usesHoldRecording() ? 'Recording... release to analyze.' : 'Recording... press again to analyze.');
        this.mediaRecorder.start(100);
        this._startRecordingIndicators(this.usesHoldRecording() ? 'Release to Stop' : 'Stop Recording');

        this.recordingTimeout = setTimeout(() => {
            if (this.isRecording) {
                this.stopRecording();
            }
        }, this.maxDuration * 1000);
    }

    stopRecording() {
        if (this.destroyed) return;
        if (!this.isRecording) {
            if (this.isStartingRecording) {
                this.permissionRequestId += 1;
                this.isStartingRecording = false;
                this._syncRecordButtonLabel();
                this.setStatus('Recording cancelled.');
            }
            return;
        }

        this.isRecording = false;
        this._stopRecordingIndicators();

        if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
            this.setStatus('Analyzing recording...');
            this.mediaRecorder.stop();
        }
    }

    drawWaveform() {
        if (!this.isRecording || !this.analyser || !this.canvas || !this.canvasCtx || !this.dataArray) return;

        this.animationId = requestAnimationFrame(() => this.drawWaveform());
        this.analyser.getByteTimeDomainData(this.dataArray);

        this.canvasCtx.fillStyle = 'rgb(240, 240, 240)';
        this.canvasCtx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        this.canvasCtx.lineWidth = 2;
        this.canvasCtx.strokeStyle = 'rgb(220, 38, 38)';
        this.canvasCtx.beginPath();

        const sliceWidth = this.canvas.width / this.dataArray.length;
        let x = 0;
        for (let index = 0; index < this.dataArray.length; index += 1) {
            const y = (this.dataArray[index] / 128.0) * (this.canvas.height / 2);
            if (index === 0) {
                this.canvasCtx.moveTo(x, y);
            } else {
                this.canvasCtx.lineTo(x, y);
            }
            x += sliceWidth;
        }
        this.canvasCtx.lineTo(this.canvas.width, this.canvas.height / 2);
        this.canvasCtx.stroke();
    }

    async _measureWavSpeech(wavBlob) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx || !wavBlob?.arrayBuffer) return null;
        let ctx;
        try {
            ctx = new AudioCtx();
            const buffer = await ctx.decodeAudioData(await wavBlob.arrayBuffer());
            return measureSpeech(buffer);
        } catch {
            return null;
        } finally {
            void ctx?.close?.().catch(() => {});
        }
    }

    _pruneRecordedBlobs(history) {
        const activeIds = new Set((history || []).map((item) => item.recording_id));
        for (const [id, entry] of this.recordedBlobsById.entries()) {
            if (!activeIds.has(id)) {
                if (entry?.url && entry.url !== this.latestRecordedBlobUrl && typeof URL?.revokeObjectURL === 'function') {
                    URL.revokeObjectURL(entry.url);
                }
                this.recordedBlobsById.delete(id);
            }
        }
    }

    _getRecordingAudioEntry(recordingId) {
        if (recordingId && this.recordedBlobsById.has(recordingId)) {
            return this.recordedBlobsById.get(recordingId);
        }
        const history = this.loadHistory();
        const latestId = history[0]?.recording_id;
        if ((!recordingId || recordingId === latestId) && this.latestRecordedBlobUrl) {
            return {
                blob: this.latestRecordedBlob,
                url: this.latestRecordedBlobUrl,
                speech: this.latestRecordedSpeech,
            };
        }
        return null;
    }

    async sendForAnalysis({ source = 'user', stayInLiveFlow = false } = {}) {
        if (!this.audioChunks.length) {
            this.setStatus('No audio recorded.', true);
            return;
        }

        const targetPhraseId = this.phraseId;
        const targetPhraseTitle = getPhraseById(targetPhraseId)?.title || '';
        this.flowAnalyzing = true;
        this.flowPhase = 'analyzing';
        this.flowBannerMessage = '';
        this.flowBannerIsError = false;
        if (stayInLiveFlow) {
            this.updateLiveFlowControls();
        }

        try {
            const wavBlob = await this.convertToWav(new Blob(this.audioChunks, { type: this.mediaRecorder?.mimeType || this.audioChunks[0]?.type }));
            if (this.destroyed) return;
            const speech = await this._measureWavSpeech(wavBlob);
            if (this.destroyed) return;
            const prevUrl = this.latestRecordedBlobUrl;
            const prevStored = Array.from(this.recordedBlobsById.values()).some((entry) => entry?.url === prevUrl);
            if (prevUrl && !prevStored && typeof URL?.revokeObjectURL === 'function') {
                URL.revokeObjectURL(prevUrl);
            }
            const blobUrl = typeof URL?.createObjectURL === 'function' ? URL.createObjectURL(wavBlob) : null;
            this.latestRecordedBlob = wavBlob;
            this.latestRecordedSpeech = speech;
            this.latestRecordedBlobUrl = blobUrl;

            const formData = new FormData();
            formData.append('audio', wavBlob, 'prosody-recording.wav');

            const response = await fetch('/api/prosody-lab/analyze', { method: 'POST', body: formData });
            if (!response.ok) {
                const payload = await response.json().catch(() => null);
                throw new Error(payload?.detail || payload?.error || `HTTP ${response.status}: ${response.statusText}`);
            }

            const result = await response.json();
            if (this.destroyed) {
                if (blobUrl && typeof URL?.revokeObjectURL === 'function') URL.revokeObjectURL(blobUrl);
                return;
            }
            if (result?.recording_id && blobUrl) {
                this.recordedBlobsById.set(result.recording_id, { blob: wavBlob, url: blobUrl, speech });
            }
            this.profileKey = 'recorded_take';
            if (this.profileSelectEl) {
                this.profileSelectEl.value = 'recorded_take';
            }
            this.performer = 'recorded_take';
            if (this.performerSelectEl) {
                this.performerSelectEl.value = 'recorded_take';
            }
            await this.storeRecord({
                ...result,
                phrase_id: targetPhraseId,
                phrase_text: targetPhraseTitle,
                source,
            });
            if (result?.recording_id) {
                setRoleId('student', result.recording_id, this.historyStorage);
                await this.historyStorage?.flush();
            }
            this.flowAnalyzing = false;
            this.flowPhase = 'idle';
            const sylCount = Number(result?.summary?.syllable_count || 0);
            if (sylCount === 0) {
                this.flowBannerMessage = 'No speech detected — try speaking during Bar 2 or holding Record while talking.';
                this.flowBannerIsError = true;
            }
            this._pruneRecordedBlobs(this.loadHistory());
            if (stayInLiveFlow) {
                this.flowResponseBar = true;
                this.flowBeat = 0.0;
            }
            this.renderFromStorage(result.recording_id);
            if (sylCount === 0) {
                this.setStatus('No speech detected in recording. Speak clearly and try again.', true);
            } else {
                this.setStatus(stayInLiveFlow ? 'Bar 2 captured and aligned to Ghost Trail.' : 'Analysis complete.');
            }
        } catch (error) {
            console.error('Prosody Lab analysis failed:', error);
            this.flowAnalyzing = false;
            this.flowPhase = 'error';
            this.flowBannerMessage = `Analysis failed: ${error.message}`;
            this.flowBannerIsError = true;
            this.renderFlowMatrixStage(this.loadHistory());
            this.updateLiveFlowControls();
            this.setStatus(`Analysis failed: ${error.message}`, true);
        } finally {
            if (this.recTimer) {
                this.recTimer.textContent = '00:00';
            }
        }
    }

    _computeSpeechEndSec(analysis) {
        const durSec = Number(analysis?.summary?.duration_seconds) || null;
        const details = Array.isArray(analysis?.syllable_details) ? analysis.syllable_details : [];
        if (details.length > 0) {
            const last = details[details.length - 1];
            const end = Number(last?.p_center_time ?? last?.nucleus_time ?? 0) + Number(last?.vowel_duration || 0.14) + 0.08;
            if (Number.isFinite(end) && end > 0.3) {
                const bounded = durSec ? Math.min(durSec, end) : end;
                return Number(Math.max(0.6, bounded).toFixed(3));
            }
        }
        return durSec;
    }

    async generateCustomSentenceReference() {
        const rawText = (this.customTextEl?.value || '').trim();
        if (!rawText) {
            this.setStatus('Enter a custom sentence first.', true);
            return;
        }
        if (this.customGenerateBtnEl) {
            this.customGenerateBtnEl.disabled = true;
            this.customGenerateBtnEl.textContent = 'Generating...';
        }
        this.setStatus('Synthesizing reference & P-centers...');
        try {
            const response = await fetch('/api/prosody-lab/reference', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ target_text: rawText }),
            });
            if (!response.ok) {
                const payload = await response.json().catch(() => null);
                throw new Error(payload?.detail || payload?.error || `HTTP ${response.status}: ${response.statusText}`);
            }
            const data = await response.json();
            if (this.destroyed) return;
            this.stopAllAudio();
            this.stopFlowLoop();
            setCustomPhrase({
                ...data.phrase,
                audioBase64: data.audio_base64,
                mimeType: data.mime_type || 'audio/wav',
            });
            this.referenceTtsCache.custom = {
                audioBase64: data.audio_base64,
                mimeType: data.mime_type || 'audio/wav',
                durationSec: data.analysis?.summary?.duration_seconds || null,
                speechEndSec: this._computeSpeechEndSec(data.analysis),
            };
            this.phraseId = 'custom';
            if (this.phraseSelectEl) {
                this.phraseSelectEl.value = 'custom';
            }
            this.flowBeat = 0.0;
            this.flowResponseBar = false;
            this.flowPhase = 'idle';
            this.flowCountdownDots = 0;
            this.flowAnalyzing = false;
            this.flowBannerMessage = '';
            this.flowBannerIsError = false;
            this.updateCustomSentenceBarVisibility();
            this.renderFromStorage();
            this.setStatus(`Reference ready (${data.phrase?.syllables?.length || 0} syllables).`);
        } catch (error) {
            console.error('Custom reference synthesis failed:', error);
            this.setStatus(`Reference failed: ${error.message}`, true);
        } finally {
            if (this.customGenerateBtnEl) {
                this.customGenerateBtnEl.disabled = false;
                this.customGenerateBtnEl.textContent = 'Generate Reference (TTS)';
            }
        }
    }

    async getReferenceTts(phraseId, isCurrent = () => !this.destroyed) {
        const phrase = getPhraseById(phraseId);
        let tts = phrase.audioBase64
            ? {
                audioBase64: phrase.audioBase64,
                mimeType: phrase.mimeType || 'audio/wav',
                durationSec: this.referenceTtsCache[phraseId]?.durationSec || null,
                speechEndSec: this.referenceTtsCache[phraseId]?.speechEndSec || null,
            }
            : this.referenceTtsCache[phraseId];
        if (tts?.audioBase64) return tts;
        try {
            const cleanSentence = phrase.title.replace(/\.\.\./g, ',').replace(/-/g, '');
            const resp = await fetch('/api/prosody-lab/reference', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ target_text: cleanSentence }),
            });
            if (!resp.ok) return null;
            const payload = await resp.json();
            if (!isCurrent()) return null;
            tts = {
                audioBase64: payload.audio_base64,
                mimeType: payload.mime_type || 'audio/wav',
                durationSec: payload.analysis?.summary?.duration_seconds || null,
                speechEndSec: this._computeSpeechEndSec(payload.analysis),
            };
            this.referenceTtsCache[phraseId] = tts;
            return tts;
        } catch {
            return null;
        }
    }

    async auditionTimingTrack(which = 'reference') {
        if (this.destroyed) return;
        this.stopFlowLoop();
        this.stopAllAudio();
        const requestId = this.playbackRequestId;
        const phraseId = this.phraseId;
        const isCurrent = () => !this.destroyed && requestId === this.playbackRequestId;
        const history = this.loadHistory();
        const teacherRecord = this.getTeacherRecord(history);
        const studentRecord = this.getStudentRecord(history);
        const aligned = alignRecordPairToTetherItems(teacherRecord, studentRecord, this.phraseId, this.profileKey);
        const phrase = aligned.phrase;
        const bpm = phrase.bpm || 88;
        const defaultDurationMs = Math.round((60 / bpm) * 4.4 * 1000);

        if (this.audioMode === 'real_tts') {
            if (which === 'reference') {
                const teacherAudio = teacherRecord ? this._getRecordingAudioEntry(teacherRecord.recording_id) : null;
                if (teacherAudio?.url) {
                    const speech = teacherAudio.speech;
                    const estDurMs = Math.round(Math.max(0.4, speech?.span || Number(teacherRecord.summary?.duration_seconds) || 2.0) * 1000);
                    this.audioPlayer.playBlobUrl(teacherAudio.url, {
                        playbackRate: 1.0,
                        trimStart: speech?.start ?? 0,
                        trimEnd: speech?.end ?? null,
                        onStart: (dur) => {
                            if (isCurrent()) this.startTetherPlayheadSweep((dur ? dur * 1000 : estDurMs), { maxBeat: 4.0 });
                        },
                    });
                    this.startTetherPlayheadSweep(estDurMs, { maxBeat: 4.0 });
                    return;
                }
                const tts = await this.getReferenceTts(phraseId, isCurrent);
                if (!isCurrent()) return;
                if (tts?.audioBase64) {
                    const estDurMs = Math.round((tts.durationSec || (defaultDurationMs / 1000)) * 1000);
                    this.audioPlayer.playBase64Audio(tts.audioBase64, tts.mimeType, {
                        onStart: (dur) => {
                            if (isCurrent()) this.startTetherPlayheadSweep((dur ? dur * 1000 : estDurMs), { maxBeat: 4.0 });
                        },
                    });
                    this.startTetherPlayheadSweep(estDurMs, { maxBeat: 4.0 });
                } else {
                    const seqMs = this.audioPlayer.playSyllableSequence(aligned.natSyls, bpm, false) || defaultDurationMs;
                    this.startTetherPlayheadSweep(seqMs);
                }
                return;
            }

            // Learner audition in real_tts mode
            if (this.profileKey !== 'recorded_take') {
                const seqMs = this.audioPlayer.playSyllableSequence(aligned.lrnSyls, bpm, false, { normFactor: this.normFactor }) || defaultDurationMs;
                this.startTetherPlayheadSweep(seqMs);
                return;
            }

            const studentAudio = this._getRecordingAudioEntry(studentRecord?.recording_id);
            if (!studentAudio?.url) {
                this.setStatus(
                    studentRecord
                        ? 'Audio for older saved takes is not kept across reloads. Record a new take to replay.'
                        : 'Record a take first to play your voice.',
                    !studentRecord,
                );
                return;
            }
            const speech = studentAudio.speech;
            const cachedRefDur = this.referenceTtsCache[phraseId]?.durationSec;
            const teacherDur = teacherRecord?.summary?.duration_seconds;
            const refDur = Math.max(0.4, Number(teacherDur || cachedRefDur) || (60 / bpm) * 4.0);
            const stuDur = Math.max(0.4, speech?.span || Number(studentRecord?.summary?.duration_seconds) || refDur);
            const matchRate = Math.max(0.5, Math.min(2.0, stuDur / refDur));
            const playbackRate = 1 + (matchRate - 1) * (this.normFactor ?? 1.0);
            const estDurMs = Math.round((stuDur / playbackRate) * 1000);
            this.audioPlayer.playBlobUrl(studentAudio.url, {
                playbackRate,
                trimStart: speech?.start ?? 0,
                trimEnd: speech?.end ?? null,
                onStart: (dur) => {
                    if (isCurrent()) this.startTetherPlayheadSweep((dur ? dur * 1000 : estDurMs), { maxBeat: 4.0 });
                },
            });
            this.startTetherPlayheadSweep(estDurMs, { maxBeat: 4.0 });
            return;
        }

        // synth_beats mode
        if (which === 'learner' && this.profileKey === 'recorded_take' && aligned.lrnSyls.length === 0) {
            this.setStatus('Record a take first to play your timing.');
            return;
        }
        const syls = which === 'reference' ? aligned.natSyls : aligned.lrnSyls;
        const seqMs = this.audioPlayer.playSyllableSequence(syls, bpm, true, {
            normFactor: which === 'learner' ? this.normFactor : 1.0,
        }) || defaultDurationMs;
        this.startTetherPlayheadSweep(seqMs);
    }

    startTetherPlayheadSweep(durationMs, { maxBeat = 4.65 } = {}) {
        if (this.playheadRafId) {
            cancelAnimationFrame(this.playheadRafId);
            this.playheadRafId = null;
        }
        const playheadEl = document.getElementById('prosody-tether-playhead');
        if (!playheadEl) return;

        const targetX = 48 + (Math.max(0.5, Math.min(4.65, maxBeat)) / 4.65) * (928 - 48);
        playheadEl.style.opacity = '1';
        const startMs = performance.now();
        const step = (now) => {
            const frac = Math.min(1, Math.max(0, (now - startMs) / Math.max(400, durationMs)));
            const x = 48 + frac * (targetX - 48);
            playheadEl.setAttribute('transform', `translate(${x.toFixed(1)}, 0)`);
            if (frac < 1 && !this.destroyed) {
                this.playheadRafId = requestAnimationFrame(step);
            } else {
                playheadEl.style.opacity = '0';
                this.playheadRafId = null;
            }
        };
        this.playheadRafId = requestAnimationFrame(step);
    }

    stopAllAudio() {
        this.playbackRequestId += 1;
        this.flowPreviewMode = null;
        this.flowCountdownDots = 0;
        this.audioPlayer.stop();
        if (this.playheadRafId) {
            cancelAnimationFrame(this.playheadRafId);
            this.playheadRafId = null;
        }
        if (this.previewAnimationId) {
            cancelAnimationFrame(this.previewAnimationId);
            this.previewAnimationId = null;
        }
        const playheadEl = document.getElementById('prosody-tether-playhead');
        if (playheadEl) {
            playheadEl.style.opacity = '0';
        }
        if (this.flowPhase === 'listen_model' || this.flowPhase === 'preview_bar2' || this.flowPhase === 'count_in') {
            this.flowPhase = 'idle';
            this.updateLiveFlowControls();
        }
    }

    async convertToWav(audioBlob) {
        return convertAudioToWav(audioBlob, 44100, (buffer, length) => this.bufferToWave(buffer, length));
    }

    bufferToWave(buffer, length) {
        return encodePcmWav(buffer, length);
    }

    async storeRecord(record) {
        storeRecord(record, this.historyStorage);
        await this.historyStorage?.flush();
    }

    loadHistory() {
        return loadHistory(this.historyStorage);
    }

    getTeacherId() {
        return getRoleId('teacher', this.historyStorage);
    }

    getStudentId() {
        return getRoleId('student', this.historyStorage);
    }

    getTeacherRecord(history = [], { matchPhrase = true } = {}) {
        const teacherId = this.getTeacherId();
        const rec = teacherId ? (history.find((item) => item.recording_id === teacherId) || null) : null;
        if (!rec) return null;
        if (matchPhrase && !recordMatchesPhrase(rec, this.phraseId, getPhraseById(this.phraseId)?.title || '')) {
            return null;
        }
        return rec;
    }

    getStudentRecord(history = [], { matchPhrase = true } = {}) {
        const studentId = this.getStudentId();
        if (!matchPhrase) {
            return (studentId && history.find((item) => item.recording_id === studentId)) || history[0] || null;
        }
        const phraseTitle = getPhraseById(this.phraseId)?.title || '';
        const assigned = studentId ? history.find((item) => item.recording_id === studentId) : null;
        if (assigned && recordMatchesPhrase(assigned, this.phraseId, phraseTitle)) {
            return assigned;
        }
        return history.find((item) => recordMatchesPhrase(item, this.phraseId, phraseTitle)) || null;
    }

    async setRole(role, recordingId) {
        try {
            const history = this.loadHistory();
            if (role === 'teacher' && this.getTeacherId() === recordingId) {
                setRoleId('teacher', '', this.historyStorage);
                this.setStatus('Reference reset to selected phrase.');
            } else {
                setRoleId(role, recordingId, this.historyStorage);
                if (role === 'student') {
                    const selected = history.find((item) => item.recording_id === recordingId);
                    if (selected?.phrase_id && selected.phrase_id !== this.phraseId) {
                        const targetPhraseId = selected.phrase_id;
                        const canSwitch = targetPhraseId === 'custom'
                            ? Boolean(
                                getPhraseById('custom').id === 'custom' &&
                                recordMatchesPhrase(selected, 'custom', getPhraseById('custom').title),
                            )
                            : (!this.phraseSelectEl || Array.from(this.phraseSelectEl.options || []).some((o) => o.value === targetPhraseId));
                        if (canSwitch) {
                            this.stopAllAudio();
                            this.stopFlowLoop();
                            this.phraseId = targetPhraseId;
                            if (this.phraseSelectEl) {
                                this.phraseSelectEl.value = targetPhraseId;
                            }
                            this.flowBeat = 0.0;
                            this.flowResponseBar = false;
                            this.flowPhase = 'idle';
                            this.flowAnalyzing = false;
                            this.flowBannerMessage = '';
                            this.flowBannerIsError = false;
                            this.updateCustomSentenceBarVisibility();
                        }
                    }
                }
            }
            this.renderFromStorage();
            await this.historyStorage?.flush();
        } catch (error) {
            this.setStatus(error.message, true);
        }
    }

    renderFromStorage(currentId = '') {
        const history = this.loadHistory();
        const phraseTitle = getPhraseById(this.phraseId)?.title || '';
        const byId = currentId ? history.find((item) => item.recording_id === currentId) : null;
        const currentRecord = (byId && recordMatchesPhrase(byId, this.phraseId, phraseTitle))
            ? byId
            : this.getStudentRecord(history);
        this.renderCurrent(currentRecord);
        this.renderHistory(history);
        this.renderRhythmViews(history);
        this.updateLiveFlowControls(history);
    }

    renderCurrent(record) {
        if (this.currentLabelEl) {
            const phraseTitle = getPhraseById(this.phraseId)?.title || '';
            this.currentLabelEl.textContent = record
                ? formatRecordingLabel(record, phraseTitle, 1)
                : 'No recording for this phrase yet';
        }

        const summary = record?.summary || {};
        if (this.currentSummaryEl) {
            this.currentSummaryEl.innerHTML = [
                ['Syllables', summary.syllable_count],
                ['Pauses', summary.pause_count],
                ['Rhythm balance', formatMetricValue(summary.rhythm_balance)],
                ['Vocalic nPVI', Number.isFinite(summary.npvi) ? summary.npvi.toFixed(1) : '—'],
                ['Mean note', summary.mean_note],
                ['Melody range', formatMetricValue(summary.pitch_range_st, ' st')],
                ['Stress contrast', formatStressContrastLabel(summary.stress_contrast)],
                ['Mean F0', formatMetricValue(summary.mean_f0_hz, ' Hz')],
                ['Rate', formatMetricValue(summary.speech_rate, ' syll/s')],
                ['Rhythm nPVI', formatMetricValue(summary.npvi)],
            ]
                .map(([label, value]) => `
          <div class="rounded-lg border border-gray-200 bg-white px-3 py-2">
            <div class="text-xs uppercase tracking-wide text-gray-500">${escapeHtml(label)}</div>
            <div class="text-sm font-semibold text-gray-800">${escapeHtml(value === undefined || value === null ? '—' : value)}</div>
          </div>`)
                .join('');
        }

        this.renderFeedback(record || {});
    }

    renderFeedback(record) {
        if (!this.feedbackEl) return;

        const summary = record?.summary || {};
        const phrase = getPhraseById(this.phraseId);
        this.feedbackEl.innerHTML = `
      <p><strong>Phrase focus:</strong> ${escapeHtml(phrase.teacherNote || phrase.title)}</p>
      <p><strong>Syllables:</strong> ${escapeHtml(summary.syllable_count ?? '—')} acoustic P-center nuclei</p>
      <p><strong>Stress &amp; melody:</strong> ${escapeHtml(formatStressContrastLabel(summary.stress_contrast))} stress contrast · ${escapeHtml(formatMetricValue(summary.pitch_range_st, ' st'))} pitch range (nPVI: ${escapeHtml(formatMetricValue(summary.npvi))})</p>
      <p><strong>Pauses:</strong> ${escapeHtml(summary.pause_count ?? '—')} detected spans</p>
      <p><strong>Rhythm balance:</strong> ${escapeHtml(formatMetricValue(summary.rhythm_balance))}</p>
      <p><strong>Speaking rate:</strong> ${escapeHtml(formatMetricValue(summary.speech_rate, ' syll/s'))} (Articulation: ${escapeHtml(formatMetricValue(summary.articulation_rate, ' syll/s'))})</p>
      <p><strong>Mean speaking note:</strong> ${escapeHtml(summary.mean_note ?? '—')} (${escapeHtml(formatMetricValue(summary.mean_f0_hz, ' Hz'))})</p>
    `;
    }

    renderHistory(history) {
        if (!this.historyEl) return;

        if (history.length === 0) {
            this.historyEl.innerHTML = '<p class="text-sm text-gray-500">No recordings yet.</p>';
            return;
        }

        const teacherId = this.getTeacherId();
        const studentId = this.getStudentId();

        this.historyEl.innerHTML = history
            .map((record, index) => {
                const isTeacher = record.recording_id === teacherId;
                const isStudent = record.recording_id === studentId;
                const createdAt = record.created_at ? new Date(record.created_at).toLocaleTimeString() : 'Just now';
                const recordingId = escapeHtml(record.recording_id || '');
                const label = formatRecordingLabel(
                    record,
                    getPhraseById(record.phrase_id || this.phraseId)?.title || '',
                    history.length - index,
                );
                return `
          <div class="rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
            <div class="flex items-start justify-between gap-3">
              <div>
                <div class="font-medium text-gray-800">${escapeHtml(label)}</div>
                <div class="text-xs text-gray-500">${escapeHtml(createdAt)}</div>
                <div class="mt-2 text-sm text-gray-700">
                  <span class="mr-3">Syllables: ${escapeHtml(record.summary?.syllable_count ?? '—')}</span>
                  <span class="mr-3">Pauses: ${escapeHtml(record.summary?.pause_count ?? '—')}</span>
                  <span>Balance: ${escapeHtml(formatMetricValue(record.summary?.rhythm_balance))}</span>
                </div>
              </div>
              <div class="flex flex-col gap-2 text-xs">
                <button type="button" class="${isTeacher ? 'rounded bg-blue-600 px-3 py-1 font-medium text-white hover:bg-blue-700' : 'rounded border border-blue-600 bg-white px-3 py-1 font-medium text-blue-700 hover:bg-blue-50'}" data-role="teacher" data-recording-id="${recordingId}">
                  ${isTeacher ? '✓ Teacher sample (clear)' : 'Use as teacher'}
                </button>
                <button type="button" class="${isStudent ? 'rounded bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-700' : 'rounded border border-emerald-600 bg-white px-3 py-1 font-medium text-emerald-700 hover:bg-emerald-50'}" data-role="student" data-recording-id="${recordingId}">
                  ${isStudent ? '✓ Active student take' : 'Select as student'}
                </button>
              </div>
            </div>
          </div>`;
            })
            .join('');

        this.historyEl.querySelectorAll('button[data-role]').forEach((button) => {
            button.addEventListener('click', () => {
                this.setRole(button.getAttribute('data-role') || '', button.getAttribute('data-recording-id') || '');
            });
        });
    }

    setRhythmTab(tab) {
        this.activeRhythmTab = tab === 'live' ? 'live' : 'review';
        const isReview = this.activeRhythmTab === 'review';
        if (this.reviewPanelEl) this.reviewPanelEl.classList.toggle('hidden', !isReview);
        if (this.livePanelEl) this.livePanelEl.classList.toggle('hidden', isReview);
        if (this.reviewTabBtnEl) {
            this.reviewTabBtnEl.setAttribute('aria-selected', String(isReview));
            this.reviewTabBtnEl.className = isReview
                ? 'rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm'
                : 'rounded-md bg-gray-100 px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-200';
        }
        if (this.liveTabBtnEl) {
            this.liveTabBtnEl.setAttribute('aria-selected', String(!isReview));
            this.liveTabBtnEl.className = !isReview
                ? 'rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm'
                : 'rounded-md bg-gray-100 px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-200';
        }
        if (isReview && this.flowPlaying) {
            this.stopFlowLoop();
        }
        this.updateLiveFlowControls();
    }

    renderRhythmViews(history = []) {
        const teacherRecord = this.getTeacherRecord(history);
        const studentRecord = this.getStudentRecord(history);

        if (this.tetherStageEl) {
            this.tetherStageEl.innerHTML = renderVocAlignTetherDiagnosticSVG({
                phraseId: this.phraseId,
                profileKey: this.profileKey,
                teacherRecord,
                studentRecord,
                normFactor: this.normFactor,
            });
        }
        this.renderFlowMatrixStage(history);
    }

    renderFlowMatrixStage(history = []) {
        if (!this.flowStageEl) return;
        const studentRecord = this.getStudentRecord(history);
        this.flowStageEl.innerHTML = renderFlowMatrixTrainerSVG({
            phraseId: this.phraseId,
            beat: this.flowBeat,
            isResponseBar: this.flowResponseBar,
            performer: this.performer,
            liveRecord: studentRecord,
            isAutoRecording: this.flowAutoRecording,
            isAnalyzing: this.flowAnalyzing,
            countdownDots: this.flowCountdownDots,
        });
    }

    _buildBotPerformerSequence(phrase, performer) {
        const trails = buildFlowPerformerTrails(phrase, performer, null);
        return trails.map((t, idx) => ({
            index: idx,
            beat: t.perfBeat,
            rawBeat: t.perfBeat,
            normBeat: t.perfBeat,
            dur: t.perfDur,
            pitchST: t.pitchST,
            isGhost: t.isGhost,
            isMissing: t.isMissing,
        }));
    }

    _startRecordingIndicators(btnLabel = 'Recording...') {
        this.startTime = Date.now();
        if (this.recordBtn) {
            this.recordBtn.classList.add('recording');
            const btnText = this.recordBtn.querySelector('.btn-text');
            if (btnText) btnText.textContent = btnLabel;
        }
        clearInterval(this.timerInterval);
        this.drawWaveform();
        this.timerInterval = setInterval(() => {
            const elapsed = Date.now() - this.startTime;
            const seconds = Math.floor(elapsed / 1000);
            const minutes = Math.floor(seconds / 60);
            if (this.recTimer) {
                this.recTimer.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
            }
        }, 100);
    }

    _stopRecordingIndicators({ resetTimer = false } = {}) {
        clearInterval(this.timerInterval);
        clearTimeout(this.recordingTimeout);
        if (this.recordBtn) {
            this.recordBtn.classList.remove('recording');
            this._syncRecordButtonLabel();
        }
        if (this.animationId) {
            cancelAnimationFrame(this.animationId);
            this.animationId = null;
        }
        if (resetTimer && this.recTimer) {
            this.recTimer.textContent = '00:00';
        }
    }

    async listenToFlowModel() {
        if (this.destroyed) return;
        if (this.flowPreviewMode === 'model') {
            this.stopAllAudio();
            return;
        }
        this.stopFlowLoop();
        this.stopAllAudio();
        const requestId = this.playbackRequestId;
        const phraseId = this.phraseId;
        const isCurrent = () => !this.destroyed && requestId === this.playbackRequestId;

        const history = this.loadHistory();
        const teacherRecord = this.getTeacherRecord(history);
        const phrase = getPhraseById(phraseId);
        const bpm = phrase.bpm || 88;
        const defaultDurMs = Math.round((60 / bpm) * 4.0 * 1000);

        this.flowPreviewMode = 'model';
        this.flowPhase = 'listen_model';
        this.flowCountdownDots = 0;
        this.flowResponseBar = false;
        this.flowBeat = 0.0;
        this.flowBannerMessage = '';
        this.flowBannerIsError = false;
        this.renderFlowMatrixStage(history);
        this.updateLiveFlowControls(history);
        this.setStatus('Playing exemplar model (Bar 1)...');

        const finishModel = () => {
            if (!isCurrent()) return;
            if (this.flowPreviewMode === 'model') this.flowPreviewMode = null;
            if (this.flowPhase === 'listen_model') this.flowPhase = 'idle';
            if (this.previewAnimationId) {
                cancelAnimationFrame(this.previewAnimationId);
                this.previewAnimationId = null;
            }
            this.updateLiveFlowControls(this.loadHistory());
            this.setStatus('Model finished. Click Listen & Speak (2-Bar) when ready to record.');
        };

        const animateBar1 = (targetDurMs) => {
            const startMs = performance.now();
            const step = (now) => {
                if (!isCurrent() || this.flowPlaying) return;
                const frac = Math.min(1, Math.max(0, (now - startMs) / Math.max(400, targetDurMs)));
                this.flowBeat = frac * 3.98;
                updateFlowMatrixFrame(this.flowStageEl, {
                    phraseId: this.phraseId,
                    beat: this.flowBeat,
                    isResponseBar: false,
                    performer: this.performer,
                    isAutoRecording: false,
                    isAnalyzing: false,
                    hasCapturedTake: this.performer === 'recorded_take' && Boolean(this.getStudentRecord(this.loadHistory())),
                });
                if (frac < 1) {
                    this.previewAnimationId = requestAnimationFrame(step);
                } else {
                    this.previewAnimationId = null;
                }
            };
            if (this.previewAnimationId) cancelAnimationFrame(this.previewAnimationId);
            this.previewAnimationId = requestAnimationFrame(step);
        };

        if (this.audioMode === 'real_tts') {
            const teacherAudio = teacherRecord ? this._getRecordingAudioEntry(teacherRecord.recording_id) : null;
            if (teacherAudio?.url) {
                const speech = teacherAudio.speech;
                const estDurMs = Math.round(Math.max(0.4, speech?.span || Number(teacherRecord?.summary?.duration_seconds) || (defaultDurMs / 1000)) * 1000);
                this.audioPlayer.playBlobUrl(teacherAudio.url, {
                    playbackRate: 1.0,
                    trimStart: speech?.start ?? 0,
                    trimEnd: speech?.end ?? null,
                    onStart: (dur) => {
                        if (isCurrent() && dur) animateBar1(dur * 1000);
                    },
                    onEnd: finishModel,
                });
                animateBar1(estDurMs);
                return;
            }

            const tts = await this.getReferenceTts(phraseId, isCurrent);
            if (!isCurrent()) return;
            if (tts?.audioBase64) {
                const activeSec = tts.speechEndSec || tts.durationSec || (defaultDurMs / 1000);
                const estDurMs = Math.round(activeSec * 1000);
                this.audioPlayer.playBase64Audio(tts.audioBase64, tts.mimeType, {
                    onStart: (dur) => {
                        if (!isCurrent()) return;
                        const effectiveSec = (dur && tts.speechEndSec) ? Math.min(dur, tts.speechEndSec) : (dur || activeSec);
                        animateBar1(effectiveSec * 1000);
                    },
                    onEnd: finishModel,
                });
                animateBar1(estDurMs);
            } else {
                const seqMs = this.audioPlayer.playSyllableSequence(phrase.syllables, bpm, false, { onEnd: finishModel }) || defaultDurMs;
                animateBar1(seqMs);
            }
            return;
        }

        const seqMs = this.audioPlayer.playSyllableSequence(phrase.syllables, bpm, true, { onEnd: finishModel }) || defaultDurMs;
        animateBar1(seqMs);
    }

    toggleFlowLoop() {
        if (this.flowPlaying) {
            this.stopFlowLoop();
        } else {
            void this.startFlowLoop();
        }
    }

    async startFlowLoop() {
        if (this.flowPlaying || this.destroyed) return;
        this.stopAllAudio();
        const sessionId = ++this.flowSessionId;
        this.flowPlaying = true;
        this.lastLoopBarIndex = -1;
        this.lastStageKey = '';
        this.flowAutoRecording = false;
        this.flowCountdownDots = 0;
        this.flowAnalyzing = false;
        this.flowPhase = 'preparing';
        this.flowBannerMessage = '';
        this.flowBannerIsError = false;
        this.updateLiveFlowControls();
        const isCurrent = () => this.flowPlaying && !this.destroyed && sessionId === this.flowSessionId;

        let tts = null;
        if (this.audioMode === 'real_tts') {
            this.setStatus('Preparing reference voice...');
            tts = await this.getReferenceTts(this.phraseId, isCurrent);
            if (!isCurrent()) return;
        }

        if (this.performer === 'recorded_take' && !this.mediaRecorder) {
            await this.init();
            if (!isCurrent()) return;
            if (!this.mediaRecorder) {
                this.flowBannerMessage = 'Microphone unavailable — visual guide running without auto-recording.';
                this.flowBannerIsError = true;
                this.setStatus('Microphone unavailable — running visual guide without auto-recording.', true);
            }
        }

        const phrase = getPhraseById(this.phraseId);
        const bpm = phrase.bpm || 88;
        const ttsSpeechSec = tts?.speechEndSec || tts?.durationSec;
        const bar1SpeechMs = this.audioMode === 'real_tts' && ttsSpeechSec
            ? Math.round(Math.max(1400, Math.min(8000, ttsSpeechSec * 1000)))
            : Math.round((60 / bpm) * 4.0 * 1000);
        const ttsFullMs = this.audioMode === 'real_tts' && tts?.durationSec
            ? Math.round(tts.durationSec * 1000)
            : bar1SpeechMs;
        const bar1TotalMs = this.audioMode === 'real_tts' && tts?.speechEndSec
            ? Math.max(bar1SpeechMs + 120, Math.min(ttsFullMs, bar1SpeechMs + 320))
            : bar1SpeechMs;
        const beatDurMs = bar1SpeechMs / 4.0;
        const dotStepMs = Math.round(Math.max(580, Math.min(780, bar1TotalMs / 4.0)));
        const countInDurMs = dotStepMs * 3;
        const countdownStartMs = Math.max(Math.round(bar1TotalMs * 0.20), bar1TotalMs - countInDurMs);
        const bar2StartMs = Math.max(bar1TotalMs, countdownStartMs + countInDurMs);
        const bar2DurMs = Math.max(bar1TotalMs + 350, 2200);
        const firstText = phrase.syllables?.[0]?.text || 'phrase';
        const cachedHistory = this.loadHistory();
        const hasCapturedTake = this.performer === 'recorded_take' && Boolean(this.getStudentRecord(cachedHistory));
        let bar1Started = false;
        this.flowStartMs = performance.now();

        const step = (now) => {
            if (!isCurrent()) return;
            const elapsedMs = Math.max(0, now - this.flowStartMs);
            const includeBeats = this.audioMode === 'synth_beats';

            if (this.performer === 'recorded_take') {
                if (elapsedMs >= bar2StartMs + bar2DurMs) {
                    if (this.flowAutoRecording && this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
                        this.stopFlowLoop({ keepRecording: true });
                        this._stopRecordingIndicators();
                        this.isRecording = false;
                        this.flowAutoRecording = false;
                        this.flowCountdownDots = 0;
                        this.flowAnalyzing = true;
                        this.flowPhase = 'analyzing';
                        this.flowResponseBar = true;
                        this.flowBeat = 0.0;
                        this.pendingAnalysisSource = 'auto';
                        this.pendingStayInLiveFlow = true;
                        this.renderFlowMatrixStage(cachedHistory);
                        this.updateLiveFlowControls(cachedHistory);
                        this.setStatus('Analyzing Bar 2 recording...');
                        this.mediaRecorder.stop();
                    } else {
                        this.stopFlowLoop();
                        this.setStatus('2-bar cycle complete.');
                    }
                    return;
                }

                let stageKey;
                if (elapsedMs < bar2StartMs) {
                    this.flowResponseBar = false;
                    this.flowAutoRecording = false;
                    this.flowBeat = Math.min(3.99, (elapsedMs / bar1SpeechMs) * 4.0);
                    const dots = elapsedMs >= countdownStartMs
                        ? Math.min(3, Math.floor((elapsedMs - countdownStartMs) / dotStepMs) + 1)
                        : 0;
                    this.flowCountdownDots = dots;
                    stageKey = dots > 0 ? `bar1_cd_${dots}` : 'bar1';
                } else {
                    stageKey = 'bar2';
                    this.flowResponseBar = true;
                    this.flowCountdownDots = 0;
                    this.flowBeat = ((elapsedMs - bar2StartMs) / bar2DurMs) * 4.0;
                }

                if (stageKey !== this.lastStageKey) {
                    this.lastStageKey = stageKey;
                    if (stageKey !== 'bar2') {
                        if (!bar1Started) {
                            bar1Started = true;
                            if (this.audioMode === 'real_tts' && tts?.audioBase64) {
                                this.audioPlayer.playBase64Audio(tts.audioBase64, tts.mimeType);
                            } else {
                                this.audioPlayer.playSyllableSequence(phrase.syllables, bpm, includeBeats);
                            }
                        }
                        if (this.flowCountdownDots === 0) {
                            this.flowPhase = 'bar1_listen';
                            this.setStatus('Bar 1: Listen to model...');
                        } else {
                            this.flowPhase = 'count_in';
                            if (includeBeats) {
                                const dotIdx = Math.max(0, this.flowCountdownDots - 1);
                                const ctx = this.audioPlayer._ensureCtx();
                                if (ctx) {
                                    this.audioPlayer.scheduleBeatClick(dotIdx, ctx.currentTime + 0.01);
                                }
                            }
                            this.setStatus(`Get ready to say "${firstText}" (${Math.max(1, 4 - this.flowCountdownDots)})...`);
                        }
                    } else {
                        this.audioPlayer.stop();
                        if (this.mediaRecorder && this.mediaRecorder.state === 'inactive') {
                            this.flowAutoRecording = true;
                            this.flowPhase = 'bar2_record';
                            this.isRecording = true;
                            this.audioChunks = [];
                            this.cancelOnStop = false;
                            this.pendingAnalysisSource = 'auto';
                            this.pendingStayInLiveFlow = true;
                            this.mediaRecorder.start(100);
                            this._startRecordingIndicators('Auto-Recording…');
                            this.setStatus('Bar 2: Speak now — auto-recording...');
                        } else {
                            this.flowPhase = 'preview_bar2';
                            if (includeBeats) {
                                for (let b = 0; b < 4; b += 1) {
                                    const ctx = this.audioPlayer._ensureCtx();
                                    if (ctx) {
                                        this.audioPlayer.scheduleBeatClick(b, ctx.currentTime + 0.02 + b * (60 / bpm));
                                    }
                                }
                            }
                        }
                    }
                    this.renderFlowMatrixStage(cachedHistory);
                    this.updateLiveFlowControls(cachedHistory);
                } else {
                    const updated = updateFlowMatrixFrame(this.flowStageEl, {
                        phraseId: this.phraseId,
                        beat: this.flowBeat,
                        isResponseBar: this.flowResponseBar,
                        performer: this.performer,
                        isAutoRecording: this.flowAutoRecording,
                        isAnalyzing: this.flowAnalyzing,
                        hasCapturedTake,
                        countdownDots: this.flowCountdownDots,
                    });
                    if (!updated) this.renderFlowMatrixStage(cachedHistory);
                }

                this.flowAnimationId = requestAnimationFrame(step);
                return;
            }

            // Demo performer continuous 2-bar loop
            const totalBeats = elapsedMs / beatDurMs;
            const barIdx = Math.floor(totalBeats / 4.0);
            const elapsedBeats = totalBeats % 8.0;
            this.flowResponseBar = elapsedBeats >= 4.0;
            this.flowBeat = elapsedBeats % 4.0;
            this.flowCountdownDots = 0;

            if (barIdx !== this.lastLoopBarIndex) {
                this.lastLoopBarIndex = barIdx;
                if (!this.flowResponseBar) {
                    this.flowAutoRecording = false;
                    this.flowPhase = 'bar1_listen';
                    if (this.audioMode === 'real_tts' && tts?.audioBase64) {
                        this.audioPlayer.playBase64Audio(tts.audioBase64, tts.mimeType);
                    } else {
                        this.audioPlayer.playSyllableSequence(phrase.syllables, bpm, includeBeats);
                    }
                    this.setStatus('Bar 1: Model Call...');
                } else {
                    this.flowPhase = 'preview_bar2';
                    const botSyls = this._buildBotPerformerSequence(phrase, this.performer);
                    this.audioPlayer.playSyllableSequence(botSyls, bpm, includeBeats);
                    this.setStatus('Bar 2: Playing demo response...');
                }
                this.renderFlowMatrixStage(cachedHistory);
                this.updateLiveFlowControls(cachedHistory);
            } else {
                const updated = updateFlowMatrixFrame(this.flowStageEl, {
                    phraseId: this.phraseId,
                    beat: this.flowBeat,
                    isResponseBar: this.flowResponseBar,
                    performer: this.performer,
                    isAutoRecording: false,
                    isAnalyzing: false,
                    hasCapturedTake: false,
                    countdownDots: 0,
                });
                if (!updated) this.renderFlowMatrixStage(cachedHistory);
            }

            this.flowAnimationId = requestAnimationFrame(step);
        };
        this.flowAnimationId = requestAnimationFrame(step);
    }

    async previewBar2Response() {
        if (this.destroyed) return;
        if (this.flowPreviewMode === 'bar2') {
            this.stopAllAudio();
            return;
        }
        this.stopFlowLoop();
        this.stopAllAudio();
        const requestId = this.playbackRequestId;
        const isCurrent = () => !this.destroyed && requestId === this.playbackRequestId;

        const history = this.loadHistory();
        const studentRecord = this.getStudentRecord(history);
        const phrase = getPhraseById(this.phraseId);
        const bpm = phrase.bpm || 88;
        let durMs = Math.round((60 / bpm) * 4.0 * 1000);

        const finishBar2 = () => {
            if (!isCurrent()) return;
            if (this.flowPreviewMode === 'bar2') this.flowPreviewMode = null;
            if (this.flowPhase === 'preview_bar2') this.flowPhase = 'idle';
            if (this.previewAnimationId) {
                cancelAnimationFrame(this.previewAnimationId);
                this.previewAnimationId = null;
            }
            this.updateLiveFlowControls(this.loadHistory());
        };

        const animateBar2 = (targetDurMs, hasCapturedTake = false) => {
            const startMs = performance.now();
            const step = (now) => {
                if (!isCurrent() || this.flowPlaying) return;
                const frac = Math.min(1, Math.max(0, (now - startMs) / Math.max(400, targetDurMs)));
                this.flowBeat = frac * 3.98;
                updateFlowMatrixFrame(this.flowStageEl, {
                    phraseId: this.phraseId,
                    beat: this.flowBeat,
                    isResponseBar: true,
                    performer: this.performer,
                    isAutoRecording: false,
                    isAnalyzing: false,
                    hasCapturedTake,
                });
                if (frac < 1) {
                    this.previewAnimationId = requestAnimationFrame(step);
                } else {
                    this.previewAnimationId = null;
                    if (this.performer !== 'recorded_take') {
                        finishBar2();
                    }
                }
            };
            if (this.previewAnimationId) cancelAnimationFrame(this.previewAnimationId);
            this.previewAnimationId = requestAnimationFrame(step);
        };

        if (this.performer === 'recorded_take') {
            const studentAudio = this._getRecordingAudioEntry(studentRecord?.recording_id);
            if (!studentAudio?.url) {
                const msg = studentRecord
                    ? 'Audio for older saved takes is not kept across reloads. Click Listen & Speak (2-Bar) or Hold to Record again.'
                    : 'No recording for this phrase yet — click Listen & Speak (2-Bar) or Hold to Record first.';
                this.flowBannerMessage = msg;
                this.flowBannerIsError = !studentRecord;
                this.setStatus(msg, !studentRecord);
                this.updateLiveFlowControls(history);
                return;
            }
            this.flowPreviewMode = 'bar2';
            this.flowPhase = 'preview_bar2';
            this.flowResponseBar = true;
            this.flowBeat = 0.0;
            this.flowBannerMessage = '';
            this.flowBannerIsError = false;
            this.renderFlowMatrixStage(history);
            this.updateLiveFlowControls(history);
            this.setStatus('Playing your Bar 2 take...');

            const speech = studentAudio.speech;
            durMs = Math.round(Math.max(0.4, speech?.span || Number(studentRecord?.summary?.duration_seconds) || (durMs / 1000)) * 1000);
            this.audioPlayer.playBlobUrl(studentAudio.url, {
                playbackRate: 1.0,
                trimStart: speech?.start ?? 0,
                trimEnd: speech?.end ?? null,
                onStart: (actualDur) => {
                    if (isCurrent() && actualDur) animateBar2(actualDur * 1000, true);
                },
                onEnd: finishBar2,
            });
            animateBar2(durMs, true);
            return;
        }

        this.flowPreviewMode = 'bar2';
        this.flowPhase = 'preview_bar2';
        this.flowResponseBar = true;
        this.flowBeat = 0.0;
        this.flowBannerMessage = '';
        this.flowBannerIsError = false;
        this.renderFlowMatrixStage(history);
        this.updateLiveFlowControls(history);
        const botSyls = this._buildBotPerformerSequence(phrase, this.performer);
        const includeBeats = this.audioMode === 'synth_beats';
        const seqMs = this.audioPlayer.playSyllableSequence(botSyls, bpm, includeBeats, { onEnd: finishBar2 }) || durMs;
        animateBar2(seqMs, false);
    }

    stopFlowLoop({ keepRecording = false } = {}) {
        this.flowSessionId += 1;
        this.flowPlaying = false;
        this.flowCountdownDots = 0;
        if (this.flowAnimationId) {
            cancelAnimationFrame(this.flowAnimationId);
            this.flowAnimationId = null;
        }
        if (this.previewAnimationId) {
            cancelAnimationFrame(this.previewAnimationId);
            this.previewAnimationId = null;
        }
        if (!keepRecording && this.flowAutoRecording) {
            this.cancelOnStop = true;
            this.isRecording = false;
            this.flowAutoRecording = false;
            this._stopRecordingIndicators({ resetTimer: true });
            if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
                this.mediaRecorder.stop();
            }
        } else if (!keepRecording) {
            this.flowAutoRecording = false;
        }
        this.audioPlayer.stop();
        if (!keepRecording && this.flowPhase !== 'listen_model' && this.flowPhase !== 'preview_bar2') {
            this.flowPhase = 'idle';
        } else if (keepRecording) {
            this.flowPhase = 'analyzing';
        }
        this.updateLiveFlowControls();
    }

    updateLiveFlowControls(history = this.loadHistory()) {
        const studentRecord = this.getStudentRecord(history);
        const isLiveMic = this.performer === 'recorded_take';
        const hasAudio = Boolean(studentRecord && this._getRecordingAudioEntry(studentRecord.recording_id)?.url);

        if (this.flowListenBtnEl) {
            this.flowListenBtnEl.textContent = this.flowPreviewMode === 'model' ? '■ Stop Model' : '🔊 Listen to Model';
        }
        if (this.flowPlayBtnEl) {
            if (this.flowPlaying) {
                this.flowPlayBtnEl.textContent = '■ Stop';
            } else {
                this.flowPlayBtnEl.textContent = isLiveMic ? '▶ Listen & Speak (2-Bar)' : '▶ Start 2-Bar Loop';
            }
        }
        if (this.flowBar2BtnEl) {
            if (isLiveMic) {
                const isPreviewing = this.flowPreviewMode === 'bar2';
                const disabled = !hasAudio && !isPreviewing;
                this.flowBar2BtnEl.disabled = disabled;
                this.flowBar2BtnEl.textContent = isPreviewing ? '■ Stop Take' : '▶ Play My Take';
                this.flowBar2BtnEl.classList.toggle('opacity-50', disabled);
                this.flowBar2BtnEl.classList.toggle('cursor-not-allowed', disabled);
                this.flowBar2BtnEl.title = disabled
                    ? (studentRecord
                        ? 'Audio for older saved takes is not kept across reloads.'
                        : 'Record a take first with Listen & Speak (2-Bar) or Hold to Record.')
                    : 'Play back your recorded Bar 2 take';
            } else {
                this.flowBar2BtnEl.disabled = false;
                this.flowBar2BtnEl.textContent = this.flowPreviewMode === 'bar2' ? '■ Stop Demo' : '▶ Play Demo Bar 2';
                this.flowBar2BtnEl.classList.remove('opacity-50', 'cursor-not-allowed');
                this.flowBar2BtnEl.title = 'Play only the selected demo performer Bar 2 response';
            }
        }
        if (this.sendToReviewBtnEl) {
            if (isLiveMic && studentRecord) {
                this.sendToReviewBtnEl.textContent = 'Review My Take in Timing Review →';
                this.sendToReviewBtnEl.className = 'rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition';
            } else if (isLiveMic) {
                this.sendToReviewBtnEl.textContent = 'Open Timing Review →';
                this.sendToReviewBtnEl.className = 'rounded-md bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-200 transition';
            } else {
                this.sendToReviewBtnEl.textContent = 'Review Demo in Timing Review →';
                this.sendToReviewBtnEl.className = 'rounded-md bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-200 transition';
            }
        }
        if (!this.flowBannerEl) return;

        let toneClass;
        let html;

        if (this.flowAutoRecording || this.flowPhase === 'bar2_record') {
            toneClass = 'border-red-300 bg-red-50 text-red-900';
            html = '<span class="inline-block w-2 h-2 rounded-full bg-red-600 animate-pulse mr-1.5 align-middle"></span><strong>Recording Bar 2 now — speak!</strong> Auto-stops when Bar 2 ends (no need to hold Record).';
        } else if (this.flowPhase === 'count_in' && this.flowCountdownDots > 0) {
            const phrase = getPhraseById(this.phraseId);
            const firstText = String(phrase.syllables?.[0]?.text || 'phrase');
            const dotsDisplay = [1, 2, 3]
                .map((idx) => (idx <= this.flowCountdownDots ? '●' : '○'))
                .join(' ');
            const rem = Math.max(1, 4 - this.flowCountdownDots);
            toneClass = 'border-amber-300 bg-amber-50 text-amber-900';
            html = `<strong>Listening — get ready to say &quot;${escapeHtml(firstText)}&quot;</strong> — <span class="font-mono text-amber-700">${dotsDisplay}</span> (${rem})`;
        } else if (this.flowAnalyzing || this.flowPhase === 'analyzing') {
            toneClass = 'border-amber-300 bg-amber-50 text-amber-900';
            html = '<strong>Recording captured — analyzing timing, stress, and melody…</strong>';
        } else if (this.flowPhase === 'listen_model') {
            toneClass = 'border-sky-200 bg-sky-50 text-sky-900';
            html = '<strong>Listening to exemplar (Bar 1)…</strong> Notice where the beat markers and stressed syllables land.';
        } else if (this.flowPhase === 'preparing' || this.flowPhase === 'bar1_listen') {
            toneClass = 'border-sky-200 bg-sky-50 text-sky-900';
            html = isLiveMic
                ? '<strong>Bar 1 — Listen to model…</strong> 3-dot countdown follows before Bar 2 auto-records.'
                : '<strong>Bar 1 — Model Call…</strong> Demo response follows in Bar 2.';
        } else if (this.flowPhase === 'preview_bar2') {
            toneClass = 'border-emerald-200 bg-emerald-50 text-emerald-900';
            html = isLiveMic
                ? '<strong>Playing your Bar 2 take…</strong> Watch how your captured syllables line up against the Ghost Trail.'
                : '<strong>Playing Demo Bar 2 response…</strong>';
        } else if (this.flowBannerMessage) {
            toneClass = this.flowBannerIsError
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-amber-200 bg-amber-50 text-amber-900';
            html = escapeHtml(this.flowBannerMessage);
        } else if (isLiveMic && studentRecord) {
            const phrase = getPhraseById(this.phraseId);
            const sum = studentRecord.summary || {};
            const matchedCount = buildFlowPerformerTrails(phrase, 'recorded_take', studentRecord).filter((t) => !t.isMissing).length;
            const stressLabel = formatStressContrastLabel(sum.stress_contrast);
            const npviText = formatMetricValue(sum.npvi);
            toneClass = 'border-emerald-200 bg-emerald-50 text-emerald-900';
            html = `<strong>✓ Take captured (${matchedCount}/${phrase.syllables.length} syllables aligned · Stress: ${escapeHtml(stressLabel)} · nPVI ${escapeHtml(npviText)}).</strong> ${hasAudio ? 'Click <strong>Play My Take</strong> to hear yourself, or ' : ''}click <strong>Review My Take in Timing Review →</strong> for the full comparison.`;
        } else if (isLiveMic) {
            toneClass = 'border-indigo-200 bg-indigo-50 text-indigo-900';
            html = '1. Click <strong>Listen to Model</strong> to hear the exemplar. 2. Click <strong>Listen &amp; Speak (2-Bar)</strong> — Bar 1 plays the model with an in-tempo 3-dot countdown, then Bar 2 auto-records seamlessly.';
        } else {
            toneClass = 'border-slate-200 bg-slate-50 text-slate-800';
            html = '<strong>Demo Performer Mode:</strong> Click <strong>Listen to Model</strong>, <strong>Start 2-Bar Loop</strong>, or <strong>Play Demo Bar 2</strong> to inspect how this timing pattern sounds.';
        }

        this.flowBannerEl.className = `rounded-lg border px-3.5 py-2.5 text-xs ${toneClass}`;
        this.flowBannerEl.innerHTML = html;
    }
}

function initializeProsodyLab() {
    const recordBtn = document.getElementById('prosody-record-btn');
    const recorderContainer = document.getElementById('prosody-recorder');
    if (!recordBtn || !recorderContainer) return;

    window.prosodyLabRecorder?.destroy?.();
    window.prosodyLabRecorder = new ProsodyLabRecorder();
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initializeProsodyLab);
    } else {
        initializeProsodyLab();
    }
}

if (typeof window !== 'undefined') {
    window.ProsodyLabRecorder = ProsodyLabRecorder;
}

export { ProsodyLabRecorder };
