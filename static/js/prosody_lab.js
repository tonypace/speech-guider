import { convertAudioToWav } from './audio_conversion.js';
import { BaseAudioRecorder } from './base_recorder.js';
import { listen, releaseCapture } from './capture_resources.js';
import { bindRecordControls } from './mic_capture.js';
import {
    computeSpeechEndSec,
    generateCustomSentenceReference,
    getRecordingAudioEntry,
    getReferenceTts,
    measureWavSpeech,
    pruneRecordedBlobs,
    sendProsodyAnalysis,
} from './prosody_analysis_client.js';
import { FlowLoopController } from './prosody_flow_controller.js';
import { createDesktopHistoryStorage, getRoleId, loadHistory, setRoleId, storeRecord } from './prosody_history.js';
import {
    renderCurrent,
    renderFeedback,
    renderFlowMatrixStage,
    renderHistory,
    renderRhythmViews,
    setRhythmTab,
    updateLiveFlowControls,
} from './prosody_lab_view.js';
import {
    auditionTimingTrack,
    buildBotPerformerSequence,
    listenToFlowModel,
    previewBar2Response,
    startTetherPlayheadSweep,
    stopAllAudio,
} from './prosody_playback_controller.js';
import { ProsodyAudioPlayer, getPhraseById, recordMatchesPhrase } from './prosody_rhythm_views.js';

const ELEMENT_IDS = [
    ['recordBtn', 'prosody-record-btn'],
    ['recTimer', 'prosody-rec-timer'],
    ['waveformCanvas', 'prosody-waveform'],
    ['statusEl', 'prosody-status'],
    ['feedbackEl', 'prosody-feedback'],
    ['historyEl', 'prosody-history'],
    ['currentSummaryEl', 'prosody-current-summary'],
    ['currentLabelEl', 'prosody-current-label'],
    ['tetherStageEl', 'prosody-tether-stage'],
    ['flowStageEl', 'prosody-flow-stage'],
    ['reviewTabBtnEl', 'prosody-view-tab-review'],
    ['liveTabBtnEl', 'prosody-view-tab-live'],
    ['reviewPanelEl', 'prosody-panel-review'],
    ['livePanelEl', 'prosody-panel-live'],
    ['phraseSelectEl', 'prosody-phrase-select'],
    ['audioModeSelectEl', 'prosody-audio-mode-select'],
    ['customSentenceBarEl', 'prosody-custom-sentence-bar'],
    ['customTextEl', 'prosody-custom-text'],
    ['customGenerateBtnEl', 'prosody-custom-generate-btn'],
    ['profileSelectEl', 'prosody-profile-select'],
    ['normSliderEl', 'prosody-norm-slider'],
    ['normValueEl', 'prosody-norm-value'],
    ['playRefBtnEl', 'prosody-play-ref-btn'],
    ['playLearnerBtnEl', 'prosody-play-learner-btn'],
    ['stopAudioBtnEl', 'prosody-stop-audio-btn'],
    ['performerSelectEl', 'prosody-performer-select'],
    ['flowListenBtnEl', 'prosody-flow-listen-btn'],
    ['flowPlayBtnEl', 'prosody-flow-play-btn'],
    ['flowBar2BtnEl', 'prosody-flow-bar2-btn'],
    ['sendToReviewBtnEl', 'prosody-send-to-review-btn'],
    ['flowBannerEl', 'prosody-flow-banner'],
    ['hotkeyHintEl', 'prosody-hotkey-hint'],
];

const PERFORMER_TO_PROFILE = {
    bot_native: 'native_expressive',
    bot_choppy: 'syllable_timed_choppy',
    bot_dysfluent: 'dysfluent_hesitation',
};

class ProsodyLabRecorder extends BaseAudioRecorder {
    constructor(options = {}) {
        super({
            location: options.location,
            maxDuration: 30,
            tabName: 'prosody',
            visualizerSampleRate: 44100,
            requireActiveTabOnStart: true,
        });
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
        this.flowAnimationId = null;
        this.previewAnimationId = null;
        this.flowSessionId = 0;
        this.flowAutoRecording = false;
        this.flowPreviewMode = null;
        this.resetFlowState();
        this.pendingAnalysisSource = 'user';
        this.pendingStayInLiveFlow = false;
        this.playheadRafId = null;
        this.playbackRequestId = 0;
        this.audioPlayer = new ProsodyAudioPlayer();
        this.flowController = new FlowLoopController(this);
        this.latestRecordedBlobUrl = null;
        this.latestRecordedBlob = null;
        this.recordedBlobsById = new Map();
        this.referenceTtsCache = {};

        this.initElements();
        this.updateCustomSentenceBarVisibility();
        this.bindEvents();
        const initialHistory = this.loadHistory();
        this.renderFromStorage();
        if (initialHistory.length === 0) this.renderFeedback({});
    }

    initElements() {
        for (const [prop, id] of ELEMENT_IDS) this[prop] = document.getElementById(id);
        this.normFactor = this.normSliderEl ? Number(this.normSliderEl.value) / 100 : 1.0;
        this.latestRecordedSpeech = null;
        this._readInitialSelectValues();
        if (this.hotkeyHintEl && (window.__SPEECH_GUIDER_TAURI__ || window.__TAURI__)) {
            this.hotkeyHintEl.textContent = 'or press Tab';
        }
        if (this.waveformCanvas) {
            this.canvas = this.waveformCanvas;
            this.canvasCtx = this.canvas.getContext('2d');
        }
    }

    _readInitialSelectValues() {
        for (const [prop, selectProp] of [
            ['phraseId', 'phraseSelectEl'],
            ['audioMode', 'audioModeSelectEl'],
            ['profileKey', 'profileSelectEl'],
            ['performer', 'performerSelectEl'],
        ]) {
            const val = this[selectProp]?.value;
            if (val) this[prop] = val;
        }
    }

    bindEvents() {
        if (this.eventsBound || this.destroyed) return;
        this.eventsBound = true;
        listen(this, window, 'beforeunload', () => this.destroy());
        this._syncRecordButtonLabel();
        bindRecordControls(this, {
            recordBtn: this.recordBtn,
            tabName: 'prosody',
            usesHoldRecording: () => this.usesHoldRecording(),
            onStart: () => this.startRecording(),
            onReleaseHold: () => {
                if (this.isRecording || this.isStartingRecording) this.stopRecording();
            },
            onToggle: () => this.toggleRecording(),
            onModeChange: () => this._syncRecordButtonLabel(),
        });
        this._bindRhythmTabEvents();
        this._bindPhraseAndProfileEvents();
        this._bindFlowEvents();
    }

    _bindRhythmTabEvents() {
        if (this.reviewTabBtnEl) listen(this, this.reviewTabBtnEl, 'click', () => this.setRhythmTab('review'));
        if (this.liveTabBtnEl) listen(this, this.liveTabBtnEl, 'click', () => this.setRhythmTab('live'));
        if (this.playRefBtnEl) listen(this, this.playRefBtnEl, 'click', () => void this.auditionTimingTrack('reference'));
        if (this.playLearnerBtnEl) listen(this, this.playLearnerBtnEl, 'click', () => void this.auditionTimingTrack('learner'));
        if (this.stopAudioBtnEl) listen(this, this.stopAudioBtnEl, 'click', () => this.stopAllAudio());
    }

    _bindPhraseAndProfileEvents() {
        if (this.phraseSelectEl) {
            listen(this, this.phraseSelectEl, 'change', () => this._handlePhraseChange());
        }
        if (this.audioModeSelectEl) {
            listen(this, this.audioModeSelectEl, 'change', () => {
                this.stopAllAudio();
                this.stopFlowLoop();
                this.audioMode = this.audioModeSelectEl.value || 'real_tts';
            });
        }
        if (this.customGenerateBtnEl) {
            listen(this, this.customGenerateBtnEl, 'click', () => void this.generateCustomSentenceReference());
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
    }

    _handlePhraseChange() {
        this.stopAllAudio();
        this.stopFlowLoop();
        this.phraseId = this.phraseSelectEl.value || 'prepared';
        this.resetFlowState();
        this.updateCustomSentenceBarVisibility();
        const phrase = getPhraseById(this.phraseId);
        if (this.customTextEl && this.phraseId !== 'custom') {
            this.customTextEl.value = phrase.title.replace(/\.\.\./g, ',').replace(/-/g, '');
        }
        if (this.phraseId === 'custom' && phrase.id !== 'custom') {
            this.setStatus('Enter a sentence above and click Generate Reference (TTS).');
        }
        this.renderFromStorage();
    }

    _bindFlowEvents() {
        if (this.performerSelectEl) {
            listen(this, this.performerSelectEl, 'change', () => {
                this.stopFlowLoop();
                this.stopAllAudio();
                this.performer = this.performerSelectEl.value || 'recorded_take';
                this.resetFlowState();
                const history = this.loadHistory();
                this.renderRhythmViews(history);
                this.updateLiveFlowControls(history);
            });
        }
        if (this.flowListenBtnEl) listen(this, this.flowListenBtnEl, 'click', () => void this.listenToFlowModel());
        if (this.flowPlayBtnEl) listen(this, this.flowPlayBtnEl, 'click', () => this.toggleFlowLoop());
        if (this.flowBar2BtnEl) listen(this, this.flowBar2BtnEl, 'click', () => void this.previewBar2Response());
        if (this.sendToReviewBtnEl) {
            listen(this, this.sendToReviewBtnEl, 'click', () => this._handleSendToReview());
        }
    }

    _handleSendToReview() {
        this.stopFlowLoop();
        this.stopAllAudio();
        this.profileKey = PERFORMER_TO_PROFILE[this.performer] || 'recorded_take';
        if (this.profileSelectEl) this.profileSelectEl.value = this.profileKey;
        const history = this.loadHistory();
        this.setRhythmTab('review');
        this.renderCurrent(this.getStudentRecord(history));
        this.renderRhythmViews(history);
    }

    updateCustomSentenceBarVisibility() {
        this.customSentenceBarEl?.classList.toggle('hidden', this.phraseId !== 'custom');
    }

    destroy() {
        if (this.destroyed) return;
        this.destroyed = true;
        this.flowSessionId += 1;
        this.flowAutoRecording = false;
        this.stopAllAudio();
        this.stopFlowLoop();
        this.audioPlayer?.destroy();
        this._revokeRecordedObjectUrls();
        this._teardownCapture();
    }

    _revokeRecordedObjectUrls() {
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
    }

    setStatus(message, isError = false) {
        if (!this.statusEl) return;
        this.statusEl.textContent = message;
        this.statusEl.className = `text-xs ${isError ? 'text-red-600' : 'text-gray-600'}`;
    }

    _onMicDisabled() { this.setStatus('Microphone is off in Settings.', true); }
    _onMicUnsupported() { this.setStatus('Microphone recording is not supported in this browser.', true); }
    _onMicInsecure() { this.setStatus('Microphone access requires HTTPS or localhost.', true); }

    _onMicReady() {
        this.setStatus('Ready to record a short sample.');
        this.renderFromStorage();
    }

    _onMicError(error) { this.setStatus(this._formatMicError(error), true); }

    _onTrackDisconnected(wasRecording) {
        this.flowAutoRecording = false;
        this._stopRecordingIndicators({ resetTimer: true });
        releaseCapture(this);
        this.mediaRecorder = null;
        if (wasRecording) this.setStatus('Microphone was disconnected during recording.', true);
    }

    _onMediaRecorderError(event) {
        console.error('Prosody Lab MediaRecorder error:', event?.error || event);
        this.flowAutoRecording = false;
        this._stopRecordingIndicators({ resetTimer: true });
        releaseCapture(this);
        this.mediaRecorder = null;
        this.setStatus('Recording failed due to a microphone error.', true);
    }

    _onMediaRecorderStop(chunks, shouldCancel) {
        const source = this.pendingAnalysisSource || 'user';
        const stayInLiveFlow = Boolean(this.pendingStayInLiveFlow);
        this.flowAutoRecording = false;
        this.pendingAnalysisSource = 'user';
        this.pendingStayInLiveFlow = false;
        if (!shouldCancel && !this.destroyed) {
            void this.sendForAnalysis({ source, stayInLiveFlow, chunks });
        }
    }

    startRecording() {
        if (this.destroyed || this.isStartingRecording || this.isRecording || this.isStopping || window.currentTab !== 'prosody') return;
        if (this._needsMicInit()) {
            void this._ensureReadyAndStart();
            return;
        }
        this.stopFlowLoop();
        this.stopAllAudio();
        this.pendingAnalysisSource = 'user';
        this.pendingStayInLiveFlow = this.activeRhythmTab === 'live';
        this.flowAutoRecording = false;
        this.resetFlowState();
        this.cancelOnStop = false;
        this.audioChunks = [];
        try {
            this.mediaRecorder.start(100);
        } catch (error) {
            console.error('Prosody Lab failed to start recording:', error);
            this.isRecording = false;
            this._stopRecordingIndicators({ resetTimer: true });
            releaseCapture(this);
            this.mediaRecorder = null;
            this.setStatus('Could not start recording. Reinitializing microphone...', true);
            void this.init();
            return;
        }
        this.isRecording = true;
        this.setStatus(this.usesHoldRecording() ? 'Recording... release to analyze.' : 'Recording... press again to analyze.');
        this._startRecordingIndicators(this.usesHoldRecording() ? 'Release to Stop' : 'Stop Recording');
        this.recordingTimeout = setTimeout(() => {
            if (this.isRecording) this.stopRecording();
        }, this.maxDuration * 1000);
    }

    resetFlowState(overrides = {}) {
        this.flowBeat = 0.0;
        this.flowResponseBar = false;
        this.flowPhase = 'idle';
        this.flowCountdownDots = 0;
        this.flowAnalyzing = false;
        this.flowBannerMessage = '';
        this.flowBannerIsError = false;
        Object.assign(this, overrides);
    }

    _onStopCancelledWhileStarting() { this.setStatus('Recording cancelled.'); }

    _beforeStopRecording() {
        if (this.flowAutoRecording || this.flowPlaying) {
            this.stopFlowLoop({ keepRecording: true });
        }
    }

    _onStopInitiated() {
        this.setStatus(this.cancelOnStop ? 'Recording cancelled.' : 'Analyzing recording...');
    }

    _onStopTimeout(chunks, shouldCancel) {
        const source = this.pendingAnalysisSource || 'user';
        const stayInLiveFlow = Boolean(this.pendingStayInLiveFlow);
        this.flowAutoRecording = false;
        releaseCapture(this);
        this.mediaRecorder = null;
        if (!shouldCancel && chunks.length > 0) {
            void this.sendForAnalysis({ source, stayInLiveFlow, chunks });
        } else if (!shouldCancel) {
            if (this.recTimer) this.recTimer.textContent = '00:00';
            this.setStatus('Recording did not finalize cleanly. Please try again.', true);
        }
    }

    _onStopError(error) {
        console.error('Prosody Lab failed to stop recording:', error);
        releaseCapture(this);
        this.mediaRecorder = null;
        if (this.recTimer) this.recTimer.textContent = '00:00';
        this.setStatus('Failed to finalize recording. Please try again.', true);
    }

    async _measureWavSpeech(wavBlob) { return measureWavSpeech(wavBlob); }
    _pruneRecordedBlobs(history) { return pruneRecordedBlobs(this, history); }
    _getRecordingAudioEntry(recordingId) { return getRecordingAudioEntry(this, recordingId); }
    async sendForAnalysis(options) { return sendProsodyAnalysis(this, options); }
    _computeSpeechEndSec(analysis) { return computeSpeechEndSec(analysis); }
    async generateCustomSentenceReference() { return generateCustomSentenceReference(this); }
    async getReferenceTts(phraseId, isCurrent) { return getReferenceTts(this, phraseId, isCurrent); }
    async auditionTimingTrack(which = 'reference') { return auditionTimingTrack(this, which); }
    startTetherPlayheadSweep(durationMs, options) { return startTetherPlayheadSweep(this, durationMs, options); }
    stopAllAudio() { return stopAllAudio(this); }
    _buildBotPerformerSequence(phrase, performer) { return buildBotPerformerSequence(phrase, performer); }
    async listenToFlowModel() { return listenToFlowModel(this); }
    async previewBar2Response() { return previewBar2Response(this); }

    async convertToWav(audioBlob) {
        return convertAudioToWav(audioBlob, 44100, (buffer, length) => this.bufferToWave(buffer, length));
    }

    async storeRecord(record) {
        storeRecord(record, this.historyStorage);
        await this.historyStorage?.flush();
    }

    loadHistory() { return loadHistory(this.historyStorage); }
    getTeacherId() { return getRoleId('teacher', this.historyStorage); }
    getStudentId() { return getRoleId('student', this.historyStorage); }

    getTeacherRecord(history = [], { matchPhrase = true } = {}) {
        const teacherId = this.getTeacherId();
        const rec = teacherId ? (history.find((item) => item.recording_id === teacherId) || null) : null;
        if (!rec) return null;
        if (matchPhrase && !recordMatchesPhrase(rec, this.phraseId, getPhraseById(this.phraseId)?.title || '')) {
            return null;
        }
        return rec;
    }

    _findById(history, id) {
        return id ? history.find((item) => item.recording_id === id) || null : null;
    }

    getStudentRecord(history = [], { matchPhrase = true } = {}) {
        const assigned = this._findById(history, this.getStudentId());
        if (!matchPhrase) return assigned || history[0] || null;
        const phraseTitle = getPhraseById(this.phraseId)?.title || '';
        const matches = (item) => recordMatchesPhrase(item, this.phraseId, phraseTitle);
        return (assigned && matches(assigned)) ? assigned : history.find(matches) || null;
    }

    _maybeSwitchPhraseForStudent(history, recordingId) {
        const selected = history.find((item) => item.recording_id === recordingId);
        const targetPhraseId = selected?.phrase_id;
        if (!targetPhraseId || targetPhraseId === this.phraseId) return;
        const customPhrase = getPhraseById('custom');
        const canSwitch = targetPhraseId === 'custom'
            ? Boolean(customPhrase.id === 'custom' && recordMatchesPhrase(selected, 'custom', customPhrase.title))
            : (!this.phraseSelectEl || Array.from(this.phraseSelectEl.options || []).some((o) => o.value === targetPhraseId));
        if (!canSwitch) return;
        this.stopAllAudio();
        this.stopFlowLoop();
        this.phraseId = targetPhraseId;
        if (this.phraseSelectEl) this.phraseSelectEl.value = targetPhraseId;
        this.resetFlowState();
        this.updateCustomSentenceBarVisibility();
    }

    async setRole(role, recordingId) {
        try {
            const history = this.loadHistory();
            if (role === 'teacher' && this.getTeacherId() === recordingId) {
                setRoleId('teacher', '', this.historyStorage);
                this.setStatus('Reference reset to selected phrase.');
            } else {
                setRoleId(role, recordingId, this.historyStorage);
                if (role === 'student') this._maybeSwitchPhraseForStudent(history, recordingId);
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

    renderCurrent(record) { return renderCurrent(this, record); }
    renderFeedback(record) { return renderFeedback(this, record); }
    renderHistory(history) { return renderHistory(this, history); }
    setRhythmTab(tab) { return setRhythmTab(this, tab); }
    renderRhythmViews(history = []) { return renderRhythmViews(this, history); }
    renderFlowMatrixStage(history = []) { return renderFlowMatrixStage(this, history); }
    updateLiveFlowControls(history) { return updateLiveFlowControls(this, history); }

    toggleFlowLoop() {
        if (this.flowPlaying) this.stopFlowLoop();
        else void this.startFlowLoop();
    }

    async startFlowLoop() { return this.flowController.startLoop(); }
    stopFlowLoop(options = {}) { this.flowController.stopLoop(options); }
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
