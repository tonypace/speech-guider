import { encodePcmWav } from './audio_conversion.js';
import { hasLiveAudioTrack, releaseCapture, watchStreamTracks } from './capture_resources.js';
import { clearStopWatchdog, drawWaveformFrame, safeStopMediaRecorder } from './mic_capture.js';
import { getSettings, microphoneError, openMicrophone } from './microphone.js';

/**
 * Shared microphone capture, MediaRecorder lifecycle, timer, and waveform base class
 * for IntercomRecorder and ProsodyLabRecorder.
 */
export class BaseAudioRecorder {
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
        this.canvas = null;
        this.canvasCtx = null;
        this.maxDuration = options.maxDuration ?? 60;
        this.animationId = null;
        this.location = options.location || window.location;
        this.stream = null;
        this.visualizerSource = null;
        this.eventListeners = [];
        this.eventsBound = false;
        this.destroyed = false;
        this.initPromise = null;
        this.permissionRequestId = 0;
        this.isInitializing = false;
        this.isStartingRecording = false;
        this.isStopping = false;
        this.cancelOnStop = false;
        this.stopWatchdogTimer = null;
        this._startToken = 0;
        this._unwatchTracks = null;
        this.analysisRequestId = 0;
        this.analysisController = null;
        this.tabName = options.tabName || '';
        this.visualizerSampleRate = options.visualizerSampleRate || null;
        this.requireActiveTabOnStart = Boolean(options.requireActiveTabOnStart);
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

    async init() {
        if (this.destroyed) return;
        if (this.stream && this.mediaRecorder && hasLiveAudioTrack(this.stream)) return;
        if (this.initPromise) return this.initPromise;
        const promise = (async () => {
            try {
                await this._initialize();
            } finally {
                if (this.initPromise === promise) this.initPromise = null;
            }
        })();
        this.initPromise = promise;
        return promise;
    }

    _checkMicrophoneEnvironment() {
        if (this.recordBtn) this.recordBtn.disabled = getSettings().microphone_enabled === false;
        if (getSettings().microphone_enabled === false) {
            this._onMicDisabled();
            return false;
        }
        this._beforeMicCheck?.();
        if (!navigator.mediaDevices?.getUserMedia) {
            this._onMicUnsupported();
            return false;
        }
        const isLocalhost = this.location.hostname === 'localhost' || this.location.hostname === '127.0.0.1';
        const isHttps = this.location.protocol === 'https:';
        if (!isHttps && !isLocalhost) {
            this._onMicInsecure();
            return false;
        }
        return true;
    }

    async _initialize() {
        const requestId = ++this.permissionRequestId;
        this.isInitializing = true;
        try {
            if (!this._checkMicrophoneEnvironment()) return;
            const stream = await openMicrophone();
            if (this.destroyed || requestId !== this.permissionRequestId) {
                stream.getTracks().forEach((track) => track.stop());
                return;
            }
            this.setupRecorder(stream);
            this.setupVisualizer(stream);
            this._onMicReady();
        } catch (error) {
            if (this.destroyed || requestId !== this.permissionRequestId) return;
            releaseCapture(this);
            this.mediaRecorder = null;
            this._onMicError(error);
        } finally {
            this.isInitializing = false;
            if (!this.destroyed) this.initPromise = null;
        }
    }

    cancelRecording() {
        this.cancelOnStop = true;
        this._startToken += 1;
        this.stopRecording();
    }

    async resetInput() {
        if (this.destroyed) return;
        this.cancelRecording();
        const pending = this.initPromise;
        this.permissionRequestId += 1;
        releaseCapture(this);
        this.mediaRecorder = null;
        this.isStopping = false;
        clearStopWatchdog(this);
        await pending;
        if (this.initPromise === pending) this.initPromise = null;
        if (!this.tabName || window.currentTab === this.tabName) await this.init();
    }

    _teardownCapture() {
        this.permissionRequestId += 1;
        this._startToken += 1;
        this.analysisRequestId += 1;
        this.analysisController?.abort();
        this.analysisController = null;
        this.isInitializing = false;
        this.isStartingRecording = false;
        this.isStopping = false;
        this.cancelOnStop = true;
        this.isRecording = false;
        clearStopWatchdog(this);
        clearInterval(this.timerInterval);
        clearTimeout(this.recordingTimeout);
        if (this.animationId) cancelAnimationFrame(this.animationId);
        this.animationId = null;
        if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
            try { this.mediaRecorder.stop(); } catch { /* Ignore invalid recorder state during teardown. */ }
        }
        this.eventListeners.forEach(([target, type, handler, options]) => target.removeEventListener(type, handler, options));
        this.eventListeners = [];
        releaseCapture(this);
        this.mediaRecorder = null;
        this.audioChunks = [];
        this.recordBtn?.classList.remove('recording');
    }

    setupRecorder(stream) {
        this._unwatchTracks?.();
        this.stream = stream;
        this._unwatchTracks = watchStreamTracks(stream, () => this._handleTrackEnded(stream));
        this.mediaRecorder = new MediaRecorder(stream);
        this.mediaRecorder.ondataavailable = (event) => {
            if (event.data.size > 0) this.audioChunks.push(event.data);
        };
        this.mediaRecorder.onerror = (event) => this._handleMediaRecorderError(event);
        this.mediaRecorder.onstop = () => this._handleMediaRecorderStop();
    }

    _handleTrackEnded(stream) {
        if (this.destroyed || this.stream !== stream) return;
        const wasRecording = this.isRecording;
        this.isRecording = false;
        this.isStopping = false;
        clearStopWatchdog(this);
        this._onTrackDisconnected(wasRecording);
    }

    _handleMediaRecorderError(event) {
        if (this.destroyed) return;
        this.isRecording = false;
        this.isStopping = false;
        this.cancelOnStop = false;
        this.audioChunks = [];
        clearStopWatchdog(this);
        this._onMediaRecorderError(event);
    }

    _handleMediaRecorderStop() {
        clearStopWatchdog(this);
        const chunks = this.audioChunks;
        const shouldCancel = this.cancelOnStop;
        this.audioChunks = [];
        this.isStopping = false;
        this.cancelOnStop = false;
        this._onMediaRecorderStop(chunks, shouldCancel);
    }

    setupVisualizer(stream) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this.audioContext = this.visualizerSampleRate
            ? new AudioCtx({ sampleRate: this.visualizerSampleRate })
            : new AudioCtx();
        const source = this.audioContext.createMediaStreamSource(stream);
        this.visualizerSource = source;
        this.analyser = this.audioContext.createAnalyser();
        this.analyser.fftSize = 256;
        source.connect(this.analyser);
        this.dataArray = new Uint8Array(this.analyser.frequencyBinCount);
    }

    _canStartOnCurrentTab() {
        return !this.requireActiveTabOnStart || window.currentTab === this.tabName;
    }

    _isBusy() {
        return this.destroyed || this.isStartingRecording || this.isRecording || this.isStopping;
    }

    _hasUsableStream() {
        return !this.stream || hasLiveAudioTrack(this.stream);
    }

    async _ensureReadyAndStart() {
        if (this._isBusy()) return;
        this.isStartingRecording = true;
        const startToken = ++this._startToken;
        if (!this._hasUsableStream()) {
            releaseCapture(this);
            this.mediaRecorder = null;
        }
        try {
            await this.init();
        } finally {
            if (!this.isStartingRecording || startToken !== this._startToken) {
                this.isStartingRecording = false;
            }
        }
        if (this.destroyed || !this.isStartingRecording || startToken !== this._startToken) return;
        this.isStartingRecording = false;
        if (this._canStartOnCurrentTab() && this.mediaRecorder && this._hasUsableStream()) {
            this.startRecording();
        }
    }

    _needsMicInit() {
        return !this.mediaRecorder || (this.stream && !hasLiveAudioTrack(this.stream));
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

    stopRecording() {
        if (this.destroyed) return;
        if (!this.isRecording) {
            if (this.isStartingRecording) {
                this.permissionRequestId += 1;
                this._startToken += 1;
                this.isStartingRecording = false;
                this._stopRecordingIndicators();
                this._onStopCancelledWhileStarting?.();
            }
            return;
        }
        if (this.isStopping) return;

        this._beforeStopRecording?.();
        this.isRecording = false;
        this._stopRecordingIndicators();

        if (!this.mediaRecorder || this.mediaRecorder.state === 'inactive') return;
        this.isStopping = true;
        this._onStopInitiated?.();
        safeStopMediaRecorder(this, this.mediaRecorder, {
            onTimeout: () => {
                if (!this.isStopping || this.destroyed) return;
                this.isStopping = false;
                const chunks = this.audioChunks;
                const shouldCancel = this.cancelOnStop;
                this.audioChunks = [];
                this.cancelOnStop = false;
                this._onStopTimeout(chunks, shouldCancel);
            },
            onError: (error) => {
                this.isStopping = false;
                this.cancelOnStop = false;
                this.audioChunks = [];
                this._onStopError(error);
            },
        });
    }

    drawWaveform() {
        if (!this.isRecording || !this.canvas || !this.canvasCtx || !this.analyser || !this.dataArray) return;
        this.animationId = requestAnimationFrame(() => this.drawWaveform());
        drawWaveformFrame(this);
    }

    bufferToWave(buffer, length) {
        return encodePcmWav(buffer, length);
    }

    _formatMicError(error) {
        return microphoneError(error);
    }

    // Default overridable hooks for subclasses.
    _onMicDisabled() {}
    _onMicUnsupported() {}
    _onMicInsecure() {}
    _onMicReady() {}
    _onMicError() {}
    _onTrackDisconnected() {}
    _onMediaRecorderError() {}
    _onMediaRecorderStop() {}
    _onStopTimeout() {}
    _onStopError() {}
}
