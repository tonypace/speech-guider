import {
    DEFAULT_DIAGNOSTIC_PASSAGES,
    bindDiagnosticPassages,
    bindReferencePlayback,
    buildAnalysisTelemetry,
    showHttpsRequiredMessage,
    showNotSupportedMessage,
    showPermissionPrompt,
    stopReferencePlayback,
} from './analysis_passages.js';
import { openAnalysisProgress } from './analysis_progress.js';
import {
    buildDetectedPassageBanner,
    buildDiagnosticsSection,
    buildSyllableDiffSection,
    buildWeaknessSummarySection,
    resolveSyllablePhonemes,
} from './analysis_results_view.js';
import { showAnalysisTrajectory } from './analysis_trajectory.js';
import { convertAudioToWav, isExact16kMonoPcm16Wav } from './audio_conversion.js';
import { BaseAudioRecorder } from './base_recorder.js';
import { listen, releaseCapture } from './capture_resources.js';
import { bindRecordControls } from './mic_capture.js';

const RECORDER_ELEMENT_IDS = [
    ['recordBtn', 'record-btn'], ['recTimer', 'rec-timer'], ['waveformCanvas', 'waveform'],
    ['recorderContainer', 'recorder'], ['fileUploadSection', 'file-upload-section'],
    ['audioInput', 'audio'], ['uploadTriggerBtn', 'upload-audio-trigger-btn'],
    ['passageSelect', 'diagnostic-passage-select'], ['passageBadges', 'diagnostic-passage-badges'],
    ['targetTextInput', 'target_text'], ['playRefBtn', 'play-reference-btn'],
    ['refAudioEl', 'analysis-reference-audio'],
];

class IntercomRecorder extends BaseAudioRecorder {
    constructor(options = {}) {
        super({ location: options.location, maxDuration: 60, tabName: 'analysis' });
        this._referenceFetchController = null;
        this.passages = [...DEFAULT_DIAGNOSTIC_PASSAGES];
        this.lastAudioBlob = null;
        this.lastAnalysisResult = null;
        this.referencePlaybackRequestId = 0;
        this.initElements();
        this.bindEvents();
        this.initDiagnosticPassages();
        this.initReferencePlayback();
    }

    initElements() {
        for (const [prop, id] of RECORDER_ELEMENT_IDS) this[prop] = document.getElementById(id);
        if (this.waveformCanvas) {
            this.canvas = this.waveformCanvas;
            this.canvasCtx = this.canvas.getContext('2d');
        }
    }

    initDiagnosticPassages() { bindDiagnosticPassages(this); }
    initReferencePlayback() { bindReferencePlayback(this); }
    stopReferencePlayback() { stopReferencePlayback(this); }
    showPermissionPrompt(message, allowRetry = true) { showPermissionPrompt(this, message, allowRetry); }
    showNotSupportedMessage() { showNotSupportedMessage(this); }
    showHttpsRequiredMessage() { showHttpsRequiredMessage(this); }
    _resetRecordingUi(options = {}) { this._stopRecordingIndicators(options); }
    clearAlert() { document.getElementById('analysis-alert')?.remove(); }
    _clearFileInput() { if (this.audioInput) this.audioInput.value = ''; }

    bindEvents() {
        if (this.eventsBound || this.destroyed) return;
        this.eventsBound = true;
        listen(this, window, 'beforeunload', () => this.destroy());
        bindRecordControls(this, {
            recordBtn: this.recordBtn,
            tabName: 'analysis',
            usesHoldRecording: () => this.usesHoldRecording(),
            onStart: () => this.startRecording(),
            onReleaseHold: () => this.stopRecording(),
            onToggle: () => this.toggleRecording(),
            onModeChange: () => this._syncRecordButtonLabel(),
        });
        if (this.audioInput) {
            listen(this, this.audioInput, 'change', (e) => {
                const file = e.target.files?.[0];
                if (file) this.handleFileUpload(file);
            });
        }
        if (this.uploadTriggerBtn && this.audioInput) {
            listen(this, this.uploadTriggerBtn, 'click', () => this.audioInput.click());
        }
        const recordNew = document.getElementById('analysis-record-new');
        if (recordNew) listen(this, recordNew, 'click', () => this.prepareNewTake());
    }

    prepareNewTake() {
        if (this.isRecording || this.isStartingRecording) this.stopRecording();
        this.disposeTrajectory?.resetPlayback?.();
        this.stopReferencePlayback();
        const panel = document.getElementById('analysis-input-panel');
        if (panel) {
            panel.open = true;
            panel.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        }
        this.recordBtn?.focus({ preventScroll: true });
    }

    destroy() {
        this.disposeTrajectory?.();
        this.disposeTrajectory = null;
        if (this.destroyed) return;
        this.destroyed = true;
        this.stopReferencePlayback();
        this._teardownCapture();
    }

    _beforeMicCheck() {
        document.getElementById('mic-permission-msg')?.remove();
        console.log('Initializing recorder...');
    }

    _onMicDisabled() { this.showPermissionPrompt('Microphone is off in Settings.', false); }
    _onMicUnsupported() { console.error('MediaDevices API not supported'); this.showNotSupportedMessage(); }
    _onMicInsecure() { console.error('HTTPS required for microphone access'); this.showHttpsRequiredMessage(); }

    _onMicReady() {
        if (this.recorderContainer) this.recorderContainer.style.display = 'block';
        if (this.fileUploadSection) this.fileUploadSection.style.display = 'none';
    }

    _onMicError(err) {
        console.error('Microphone access denied:', err);
        this.showPermissionPrompt(this._formatMicError(err));
    }

    _releaseFailedCapture() {
        releaseCapture(this);
        this.mediaRecorder = null;
    }

    _onTrackDisconnected(wasRecording) {
        this._resetRecordingUi();
        this._releaseFailedCapture();
        if (wasRecording) this.showAlert('Microphone was disconnected during recording. Please reconnect and try again.');
    }

    _onMediaRecorderError(event) {
        console.error('MediaRecorder error:', event?.error || event);
        this._resetRecordingUi({ resetTimer: true });
        this._releaseFailedCapture();
        this.showAlert('Recording failed due to a microphone error. Please try again.');
    }

    _onMediaRecorderStop(chunks, shouldCancel) {
        if (!shouldCancel && !this.destroyed) void this.sendForAnalysis(chunks);
    }

    _onStopTimeout(chunks, shouldCancel) {
        this._releaseFailedCapture();
        if (!shouldCancel && chunks.length > 0) void this.sendForAnalysis(chunks);
        else if (!shouldCancel) {
            if (this.recTimer) this.recTimer.textContent = '00:00';
            this.showAlert('Recording did not finalize cleanly. Please try again.');
        }
    }

    _onStopError(err) {
        console.error('Failed to stop MediaRecorder:', err);
        this._releaseFailedCapture();
        if (this.recTimer) this.recTimer.textContent = '00:00';
        this.showAlert('Failed to finalize recording. Please try again.');
    }

    _clearServerParityTrace() {
        if (!this.lastAnalysisResult?.parity_stream_id || typeof fetch !== 'function') return;
        void Promise.resolve(fetch('/api/parity-trace/clear', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ view: 'Analysis', side: 'student' }),
        })).catch(() => {});
    }

    startRecording() {
        if (this._isBusy()) return;
        if (this._needsMicInit()) { void this._ensureReadyAndStart(); return; }
        this.disposeTrajectory?.pause?.();
        this.stopReferencePlayback();
        const inputPanel = document.getElementById('analysis-input-panel');
        if (inputPanel) inputPanel.open = true;
        this._clearServerParityTrace();
        this.cancelOnStop = false;
        this.audioChunks = [];
        try {
            this.mediaRecorder.start(100);
        } catch (err) {
            console.error('Failed to start recording:', err);
            this.isRecording = false;
            this._resetRecordingUi({ resetTimer: true });
            this._releaseFailedCapture();
            this.showAlert('Could not start recording. Reinitializing microphone...');
            void this.init();
            return;
        }
        this.isRecording = true;
        this._startRecordingIndicators(this.usesHoldRecording() ? 'Release to Stop' : 'Stop Recording');
        this.recordingTimeout = setTimeout(() => {
            if (this.isRecording) { console.log('Max duration reached, stopping recording'); this.stopRecording(); }
        }, this.maxDuration * 1000);
    }

    showAlert(message) {
        this.clearAlert();
        const alertEl = document.createElement('div');
        alertEl.id = 'analysis-alert';
        alertEl.setAttribute('role', 'alert');
        alertEl.className = 'mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700';
        alertEl.textContent = message;
        const container = document.getElementById('feedback-container');
        if (container) container.prepend(alertEl);
        else this.recorderContainer?.parentNode?.insertBefore(alertEl, this.recorderContainer);
    }

    _setProgress(textMessage, pct = 0) {
        const container = document.getElementById('progress-container');
        const bar = document.getElementById('progress-bar');
        const text = document.getElementById('progress-text');
        container?.classList.remove('hidden');
        if (bar) bar.style.width = `${Math.max(0, Math.min(1, pct)) * 100}%`;
        if (text) text.textContent = textMessage;
        return container;
    }

    _handleConvertError(error, progressContainer) {
        console.error('Audio conversion failed:', error);
        progressContainer?.classList.add('hidden');
        if (!this.destroyed) this.showAlert('Failed to process recorded audio: ' + error.message);
    }

    async sendForAnalysis(chunks = this.audioChunks) {
        const audioChunks = Array.isArray(chunks) ? chunks : [];
        if (this.destroyed) return;
        if (audioChunks.length === 0) {
            if (this.recTimer) this.recTimer.textContent = '00:00';
            this.showAlert('No audio was captured — check your microphone and try again.');
            return;
        }
        const mimeType = this.mediaRecorder?.mimeType || audioChunks[0]?.type;
        const progressContainer = this._setProgress('Preparing audio...', 0);
        try {
            const wavBlob = await this.convertToWav(new Blob(audioChunks, { type: mimeType }));
            if (!this.destroyed) await this.submitAudioBlob(wavBlob, 'recording.wav');
        } catch (error) {
            this._handleConvertError(error, progressContainer);
        } finally {
            if (this.recTimer) this.recTimer.textContent = '00:00';
        }
    }

    _setAnalysisBusyState(busy, feedbackContainer, progressContainer) {
        if (feedbackContainer) {
            feedbackContainer.classList.toggle('opacity-60', busy);
            if (busy) {
                feedbackContainer.setAttribute('aria-busy', 'true');
                feedbackContainer.classList.add('transition-opacity');
            } else {
                feedbackContainer.removeAttribute('aria-busy');
            }
        }
        if (!busy) progressContainer?.classList.add('hidden');
    }

    async _postAnalysisBlob(wavBlob, filename, targetText, isAutoDetect, controller, isCurrent) {
        const formData = new FormData();
        formData.append('audio', wavBlob, filename);
        formData.append('target_text', targetText);
        formData.append('auto_detect', String(isAutoDetect));
        formData.append('capture_parity', 'true');
        formData.append('view', 'Analysis');
        formData.append('side', 'student');

        const progress = await openAnalysisProgress((update) => {
            if (isCurrent()) this._setProgress(update.message, update.progress);
        });
        if (!isCurrent()) return { progress, result: null };
        if (progress) formData.append('job_id', progress.jobId);
        const init = { method: 'POST', body: formData, ...(controller ? { signal: controller.signal } : {}) };
        const response = await fetch('/api/analyze', init);
        if (!response.ok) {
            const payload = await response.json().catch(() => null);
            throw new Error(payload?.detail || payload?.error || `HTTP ${response.status}: ${response.statusText}`);
        }
        return { progress, result: await response.json() };
    }

    _beginAnalysisRequest() {
        this.clearAlert();
        this.disposeTrajectory?.pause?.();
        this.stopReferencePlayback();
        this.analysisController?.abort();
        const requestId = ++this.analysisRequestId;
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        this.analysisController = controller;
        const fetchTimer = controller ? setTimeout(() => controller.abort(), 120000) : null;
        return { controller, fetchTimer, isCurrent: () => !this.destroyed && requestId === this.analysisRequestId };
    }

    _finishAnalysisAttempt(controller, fetchTimer, progress, isCurrent, feedbackContainer, progressContainer) {
        if (fetchTimer !== null) clearTimeout(fetchTimer);
        if (this.analysisController === controller) this.analysisController = null;
        progress?.close();
        if (isCurrent() || this.destroyed) this._setAnalysisBusyState(false, feedbackContainer, progressContainer);
    }

    async submitAudioBlob(wavBlob, filename) {
        if (this.destroyed) return;
        const targetText = document.getElementById('target_text')?.value || '';
        const isAutoDetect = this.passageSelect?.value === 'auto';
        const progressContainer = document.getElementById('progress-container');
        if (!isAutoDetect && !targetText.trim()) {
            progressContainer?.classList.add('hidden');
            this.showAlert('Please enter the target sentence first');
            return;
        }
        const { controller, fetchTimer, isCurrent } = this._beginAnalysisRequest();
        const feedbackContainer = document.getElementById('feedback-container');
        this._setAnalysisBusyState(true, feedbackContainer, progressContainer);
        this._setProgress('Uploading audio...', 0);
        let progress = null;
        try {
            ({ progress } = await this._runAndDisplayAnalysis(wavBlob, filename, targetText, isAutoDetect, controller, isCurrent));
        } catch (error) {
            if (error?.name !== 'AbortError' && isCurrent()) {
                console.error('Analysis failed:', error);
                this.showAlert('Analysis failed: ' + error.message);
            }
        } finally {
            this._finishAnalysisAttempt(controller, fetchTimer, progress, isCurrent, feedbackContainer, progressContainer);
        }
    }

    async _runAndDisplayAnalysis(wavBlob, filename, targetText, isAutoDetect, controller, isCurrent) {
        const uploaded = await this._postAnalysisBlob(wavBlob, filename, targetText, isAutoDetect, controller, isCurrent);
        if (uploaded.result && isCurrent()) this.displayResults(uploaded.result, wavBlob);
        return uploaded;
    }

    async handleFileUpload(file) {
        const targetText = document.getElementById('target_text')?.value || '';
        const isAutoDetect = this.passageSelect?.value === 'auto';
        if (!isAutoDetect && !targetText.trim()) {
            this.showAlert('Please enter the target sentence first');
            this._clearFileInput();
            return;
        }
        try {
            let wavBlob = null;
            let uploadName = `${file.name.replace(/\.[^.]+$/, '') || 'upload'}.wav`;
            if (typeof file.arrayBuffer === 'function' && isExact16kMonoPcm16Wav(await file.arrayBuffer())) {
                wavBlob = file;
                uploadName = file.name || uploadName;
            }
            if (!wavBlob) wavBlob = await this.convertToWav(file);
            await this.submitAudioBlob(wavBlob, uploadName);
        } catch (error) {
            console.error('File upload failed:', error);
            this.showAlert('Failed to process audio file: ' + error.message);
        } finally {
            this._clearFileInput();
        }
    }

    async convertToWav(audioBlob) {
        return convertAudioToWav(audioBlob, 16000, (buffer, length) => this.bufferToWave(buffer, length));
    }

    _findMatchingError(cue, startTime, endTime) {
        if (cue?.is_error_moment === false) return undefined;
        const errors = this.lastAnalysisResult?.errors || [];
        const inWindow = (item) => item.start_time >= startTime - 0.02 && item.start_time < endTime;
        if (cue?.target_phoneme) {
            const exact = errors.find((item) => item.target_phoneme === cue.target_phoneme && inWindow(item));
            if (exact) return exact;
        }
        return errors.find(inWindow);
    }

    _buildContextArgs(startTime, endTime, targetLabel, options) {
        const cue = options?.phonemeCue || null;
        const matched = this._findMatchingError(cue, startTime, endTime);
        const args = [matched?.start_time ?? startTime, matched?.end_time ?? endTime, targetLabel, matched || cue || undefined];
        if (options?.seekToMoment) args.push({ seekToMoment: true });
        return args;
    }

    async reviewSyllable(targetLabel, startTime, endTime, options = {}) {
        this.stopReferencePlayback();
        const traj = this.disposeTrajectory;
        if (!traj?.playContext) {
            this.showAlert('Animation comparison is unavailable for this recording.');
            return;
        }
        await traj.playContext(...this._buildContextArgs(startTime, endTime, targetLabel, options));
    }

    _resolveSyllablePhonemes(wordObj, syl, errors = []) { return resolveSyllablePhonemes(wordObj, syl, errors); }

    _buildSyllableDiffSection(alignment, errors = [], detectedPassage = null) {
        return buildSyllableDiffSection(alignment, errors, detectedPassage, {
            onReviewSyllable: (label, start, end, opts) => this.reviewSyllable(label, start, end, opts),
            getComparisonSnapshot: () => this.disposeTrajectory?.getComparisonSnapshot?.(),
        });
    }

    _buildDetectedPassageBanner(detectedPassage) {
        return buildDetectedPassageBanner(detectedPassage, {
            hasAudioBlob: Boolean(this.lastAudioBlob),
            onSwitchAndReanalyze: (passage) => {
                this.selectDiagnosticPassage?.(passage.id);
                void this.submitAudioBlob(this.lastAudioBlob, 'recording.wav');
            },
        });
    }

    _buildWeaknessSummarySection(diagnostics) {
        return buildWeaknessSummarySection(diagnostics, {
            onCompareWord: (prompt, start, end) => void this.reviewSyllable(prompt, start, end),
            onSelectPassage: (id) => this.selectDiagnosticPassage?.(id, { focusRecorder: true }),
        });
    }

    _buildDiagnosticsSection(diagnostics) {
        return buildDiagnosticsSection(diagnostics, {
            onSeekWord: (item) => {
                this.disposeTrajectory?.seekTo?.(item.start_time, item.end_time, item.word);
                if (Number.isInteger(item.error_index)) window.selectError?.(item.error_index);
            },
            onCompareWord: (prompt, start, end) => void this.reviewSyllable(prompt, start, end),
        });
    }

    _renderFeedbackSections(feedbackContainer, result) {
        feedbackContainer.innerHTML = `<div class="bg-white rounded-lg shadow-md p-6 mb-6"><div class="prose max-w-none text-base">${result.feedback}</div></div>`;
        const diffEl = this._buildSyllableDiffSection(result.alignment, result.errors || [], result.detected_passage || null);
        if (diffEl) {
            const workspace = document.createElement('div');
            workspace.id = 'analysis-review';
            workspace.className = 'analysis-review';
            workspace.appendChild(diffEl);
            feedbackContainer.prepend(workspace);
        }
        const bannerEl = this._buildDetectedPassageBanner(result.detected_passage || null);
        if (bannerEl) feedbackContainer.prepend(bannerEl);
        const weaknessEl = this._buildWeaknessSummarySection(result.pronunciation_diagnostics);
        if (weaknessEl) feedbackContainer.appendChild(weaknessEl);
        const diagnosticsEl = this._buildDiagnosticsSection(result.pronunciation_diagnostics);
        if (diagnosticsEl) feedbackContainer.appendChild(diagnosticsEl);
        if (result.status === 'partial') {
            const warning = document.createElement('p');
            warning.className = 'bg-red-50 text-red-700 p-4';
            warning.setAttribute('role', 'alert');
            warning.textContent = result.ssl_warning || result.message;
            feedbackContainer.prepend(warning);
        }
    }

    _mountResultTrajectory(feedbackContainer, result, blob) {
        const workspace = document.getElementById('analysis-review');
        const mapSpans = (sel, sk, ek) => (workspace
            ? Array.from(workspace.querySelectorAll(sel)).map((el) => ({ el, start: Number(el.dataset[sk]), end: Number(el.dataset[ek]) }))
            : []);
        const syllableSpans = mapSpans('[data-syllable-start]', 'syllableStart', 'syllableEnd');
        const phonemeSpans = mapSpans('[data-phoneme-start]', 'phonemeStart', 'phonemeEnd');
        const parityStreamId = result.parity_stream_id || null;
        this.disposeTrajectory = showAnalysisTrajectory(workspace || feedbackContainer, result.ssl_trajectory, blob, {
            review: Boolean(workspace),
            targetText: result.target_text || this.targetTextInput?.value || '',
            alignment: result.alignment,
            onTime: (time) => {
                syllableSpans.forEach((s) => s.el.classList.toggle('analysis-now', time >= s.start && time < s.end));
                phonemeSpans.forEach((s) => s.el.classList.toggle('analysis-phoneme-now', time >= s.start && time <= s.end));
            },
            modelVersion: result.integration_meta?.model_version || 'r6',
            parityStreamId,
            parityCaptureEnabled: Boolean(parityStreamId),
        });
        return workspace;
    }

    _applyAutoDetectedPassage(detected, targetText) {
        if (!detected?.auto_applied) return;
        if (detected.id && this.passageSelect?.querySelector(`option[value="${detected.id}"]`)) {
            this.selectDiagnosticPassage?.(detected.id);
        } else if (this.targetTextInput && targetText) {
            this.targetTextInput.value = targetText;
            this.targetTextInput.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }

    displayResults(result, blob = null) {
        if (!result.success && result.status !== 'partial') { this.showAlert(result.error || 'Analysis failed'); return; }
        this.disposeTrajectory?.();
        this.disposeTrajectory = null;
        this.lastAudioBlob = blob;
        this.lastAnalysisResult = result;
        window.currentErrors = Array.isArray(result.errors) ? result.errors : [];
        this._applyAutoDetectedPassage(result.detected_passage, result.target_text);
        this.clearAlert();
        const feedbackContainer = document.getElementById('feedback-container');
        if (feedbackContainer) this._renderFeedbackSections(feedbackContainer, result);
        const workspace = this._mountResultTrajectory(feedbackContainer, result, blob);
        const inputPanel = document.getElementById('analysis-input-panel');
        if (inputPanel && workspace) inputPanel.open = false;
        document.getElementById('analysis-dev-export')?.classList.toggle('hidden', Boolean(workspace));
        document.getElementById('analysis-record-new')?.classList.toggle('hidden', !workspace);
        requestAnimationFrame(() => {
            if (this.lastAnalysisResult === result && (!workspace || !inputPanel?.open)) {
                (workspace || feedbackContainer)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
            }
        });
    }

    getTelemetrySnapshot() { return buildAnalysisTelemetry(this); }
}

if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('DOMContentLoaded', () => {
        const recordBtn = document.getElementById('record-btn');
        const recorderContainer = document.getElementById('recorder');
        if (!recordBtn || !recorderContainer) return;
        window.recorder?.destroy?.();
        window.recorder = new IntercomRecorder();
        recorderContainer.style.display = 'block';
        window.recorder.init().catch((err) => console.error('Failed to initialize recorder:', err));
    });
}

export { IntercomRecorder, isExact16kMonoPcm16Wav };
if (typeof window !== 'undefined') window.IntercomRecorder = IntercomRecorder;
