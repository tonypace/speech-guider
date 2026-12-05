import {
    buildDetectedPassageBanner,
    buildDiagnosticsSection,
    buildSyllableDiffSection,
    buildWeaknessSummarySection,
    resolveSyllablePhonemes,
} from './analysis_results_view.js';
import { showAnalysisTrajectory } from './analysis_trajectory.js';
import { hasLiveAudioTrack, listen, releaseCapture, watchStreamTracks } from './capture_resources.js';
import {
    bindRecordControls,
    clearStopWatchdog,
    drawWaveformFrame,
    safeStopMediaRecorder,
} from './mic_capture.js';
import { openAnalysisProgress } from './analysis_progress.js';
import { convertAudioToWav, encodePcmWav, isExact16kMonoPcm16Wav } from './audio_conversion.js';
import { getSettings, microphoneError, openMicrophone } from './microphone.js';

const DEFAULT_DIAGNOSTIC_PASSAGES = [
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

/**
 * Intercom-style audio recorder with press-to-start / press-to-stop toggle support.
 */
class IntercomRecorder {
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
        this.maxDuration = 60; // 60 seconds max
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
        this.recordBtn = document.getElementById('record-btn');
        this.recTimer = document.getElementById('rec-timer');
        this.waveformCanvas = document.getElementById('waveform');
        this.recorderContainer = document.getElementById('recorder');
        this.fileUploadSection = document.getElementById('file-upload-section');
        this.audioInput = document.getElementById('audio');
        this.uploadTriggerBtn = document.getElementById('upload-audio-trigger-btn');
        this.passageSelect = document.getElementById('diagnostic-passage-select');
        this.passageBadges = document.getElementById('diagnostic-passage-badges');
        this.targetTextInput = document.getElementById('target_text');
        this.playRefBtn = document.getElementById('play-reference-btn');
        this.refAudioEl = document.getElementById('analysis-reference-audio');

        if (this.waveformCanvas) {
            this.canvas = this.waveformCanvas;
            this.canvasCtx = this.canvas.getContext('2d');
        }
    }

    initDiagnosticPassages() {
        if (!this.passageSelect) return;

        const renderBadges = (contrasts = []) => {
            if (!this.passageBadges) return;
            this.passageBadges.replaceChildren();
            contrasts.forEach((label) => {
                const chip = document.createElement('span');
                chip.className = 'rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-xs sm:text-sm text-blue-700 font-medium';
                chip.textContent = label;
                this.passageBadges.appendChild(chip);
            });
        };

        this.selectDiagnosticPassage = (passageId, { clearResults = false, focusRecorder = false } = {}) => {
            if (passageId === 'auto') {
                this.passageSelect.value = 'auto';
                if (this.targetTextInput) {
                    this.targetTextInput.placeholder = 'Speak any practice passage — Speech Guider will detect it automatically.';
                    if (this.targetTextInput.value !== '') {
                        this.targetTextInput.value = '';
                        this.targetTextInput.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                }
                renderBadges([]);
                return;
            }
            if (this.targetTextInput) {
                this.targetTextInput.placeholder = 'Enter the sentence to practice...';
            }
            const found = this.passages.find((p) => p.id === passageId);
            if (!found) {
                renderBadges([]);
                return;
            }
            this.passageSelect.value = found.id;
            if (this.targetTextInput && this.targetTextInput.value !== found.text) {
                this.targetTextInput.value = found.text;
                this.targetTextInput.dispatchEvent(new Event('input', { bubbles: true }));
            }
            renderBadges(found.target_contrasts || []);
            if (clearResults) {
                this.disposeTrajectory?.();
                this.disposeTrajectory = null;
                document.getElementById('feedback-container')?.replaceChildren();
                this.targetTextInput?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
            } else if (focusRecorder) {
                const panel = document.getElementById('analysis-input-panel');
                if (panel) panel.open = true;
                (panel || this.targetTextInput)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
                this.recordBtn?.focus?.({ preventScroll: true });
            }
        };

        listen(this, this.passageSelect, 'change', (event) => {
            this.selectDiagnosticPassage(event.target.value);
        });

        if (this.targetTextInput) {
            listen(this, this.targetTextInput, 'input', () => {
                const current = this.targetTextInput.value.trim();
                if (!current && this.passageSelect.value === 'auto') {
                    renderBadges([]);
                    return;
                }
                const matched = this.passages.find((p) => p.text.trim() === current);
                if (matched) {
                    this.passageSelect.value = matched.id;
                    this.targetTextInput.placeholder = 'Enter the sentence to practice...';
                    renderBadges(matched.target_contrasts || []);
                } else {
                    this.passageSelect.value = 'custom';
                    renderBadges([]);
                }
            });
        }

        if (typeof fetch === 'function') {
            Promise.resolve(fetch('/api/diagnostic-passages'))
                .then((resp) => (resp?.ok ? resp.json() : null))
                .then((data) => {
                    if (!this.destroyed && Array.isArray(data?.passages) && data.passages.length > 0) {
                        const drills = Array.isArray(data.classroom_drills) ? data.classroom_drills : [];
                        this.passages = [...data.passages, ...drills];
                        const active = this.passages.find((p) => p.id === this.passageSelect.value);
                        if (active) renderBadges(active.target_contrasts || []);
                    }
                })
                .catch(() => {
                    // Keep inline default passages when running offline or in unit tests.
                });
        }
    }

    initReferencePlayback() {
        if (!this.playRefBtn || !this.refAudioEl) return;

        const stopRef = () => this.stopReferencePlayback();

        listen(this, this.refAudioEl, 'ended', stopRef);
        if (this.targetTextInput) listen(this, this.targetTextInput, 'input', stopRef);
        listen(this, window, 'speechguider:tabchange', (event) => {
            if (event.detail !== 'analysis') stopRef();
        });

        listen(this, this.playRefBtn, 'click', async () => {
            if (this.playRefBtn.dataset.loading === 'true' || !this.refAudioEl.paused) {
                stopRef();
                return;
            }
            const text = this.targetTextInput?.value?.trim() || '';
            if (!text) return;
            this.disposeTrajectory?.pause?.();
            const requestId = ++this.referencePlaybackRequestId;
            this._referenceFetchController?.abort();
            const controller = typeof AbortController === 'function' ? new AbortController() : null;
            this._referenceFetchController = controller;
            const fetchTimer = controller ? setTimeout(() => controller.abort(), 60000) : null;
            this.playRefBtn.dataset.loading = 'true';
            this.playRefBtn.textContent = 'Cancel loading';
            try {
                const resp = await fetch('/api/reference-animation', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ target_text: text, tts_provider: 'omnivoice' }),
                    ...(controller ? { signal: controller.signal } : {}),
                });
                if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                const data = await resp.json();
                if (this.destroyed || requestId !== this.referencePlaybackRequestId) return;
                const mime = data.audio_format === 'wav' ? 'audio/wav' : 'audio/ogg';
                this.refAudioEl.src = `data:${mime};base64,${data.audio_base64}`;
                delete this.playRefBtn.dataset.loading;
                this.playRefBtn.textContent = '■ Stop Reference';
                await this.refAudioEl.play();
            } catch (err) {
                if (err?.name === 'AbortError' || this.destroyed || requestId !== this.referencePlaybackRequestId) return;
                console.error('Reference playback failed:', err);
                stopRef();
                this.showAlert('Reference playback unavailable for this text.');
            } finally {
                if (fetchTimer !== null) clearTimeout(fetchTimer);
                if (this._referenceFetchController === controller) {
                    this._referenceFetchController = null;
                }
            }
        });
    }

    stopReferencePlayback() {
        this.referencePlaybackRequestId++;
        this._referenceFetchController?.abort();
        this._referenceFetchController = null;
        if (this.refAudioEl) {
            this.refAudioEl.pause();
            try { this.refAudioEl.currentTime = 0; }
            catch { /* WebKit may not have audio metadata yet. */ }
        }
        if (this.playRefBtn) {
            delete this.playRefBtn.dataset.loading;
            this.playRefBtn.textContent = '▶ Play Reference';
            this.playRefBtn.disabled = false;
        }
    }

    toggleRecording() {
        if (this.isRecording) {
            this.stopRecording();
        } else {
            this.startRecording();
        }
    }

    usesHoldRecording() {
        return getSettings().remote_record_mode === 'hold';
    }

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
            onModeChange: () => {
                const label = this.recordBtn?.querySelector('.btn-text');
                if (label && !this.isRecording) {
                    label.textContent = this.usesHoldRecording() ? 'Hold to Record' : 'Press to Record';
                }
            },
        });

        // File upload input
        if (this.audioInput) {
            listen(this, this.audioInput, 'change', (e) => {
                const file = e.target.files && e.target.files[0];
                if (file) {
                    this.handleFileUpload(file);
                }
            });
        }
        if (this.uploadTriggerBtn && this.audioInput) {
            listen(this, this.uploadTriggerBtn, 'click', () => {
                this.audioInput.click();
            });
        }
        const recordNew = document.getElementById('analysis-record-new');
        if (recordNew) listen(this, recordNew, 'click', () => this.prepareNewTake());
    }

    prepareNewTake() {
        if (this.isRecording || this.isStartingRecording) {
            this.stopRecording();
        }
        this.disposeTrajectory?.resetPlayback?.();
        this.stopReferencePlayback();
        const panel = document.getElementById('analysis-input-panel');
        if (panel) {
            panel.open = true;
            panel.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        }
        this.recordBtn?.focus({ preventScroll: true });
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

    async _initialize() {
        const requestId = ++this.permissionRequestId;
        this.isInitializing = true;
        try {
            if (this.recordBtn) this.recordBtn.disabled = getSettings().microphone_enabled === false;
            if (getSettings().microphone_enabled === false) {
                this.showPermissionPrompt('Microphone is off in Settings.', false);
                return;
            }
            document.getElementById('mic-permission-msg')?.remove();
            console.log('Initializing recorder...');

            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                console.error('MediaDevices API not supported');
                this.showNotSupportedMessage();
                return;
            }

            const isLocalhost = this.location.hostname === 'localhost' || this.location.hostname === '127.0.0.1';
            const isHttps = this.location.protocol === 'https:';

            if (!isHttps && !isLocalhost) {
                console.error('HTTPS required for microphone access');
                this.showHttpsRequiredMessage();
                return;
            }

            const stream = await openMicrophone();
            if (this.destroyed || requestId !== this.permissionRequestId) {
                stream.getTracks().forEach((track) => track.stop());
                return;
            }
            this.setupRecorder(stream);
            this.setupVisualizer(stream);

            if (this.recorderContainer) {
                this.recorderContainer.style.display = 'block';
            }
            if (this.fileUploadSection) {
                this.fileUploadSection.style.display = 'none';
            }
        } catch (err) {
            if (this.destroyed || requestId !== this.permissionRequestId) return;
            releaseCapture(this);
            this.mediaRecorder = null;
            console.error('Microphone access denied:', err);
            this.showPermissionPrompt(microphoneError(err));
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
        if (window.currentTab === 'analysis') await this.init();
    }

    destroy() {
        this.disposeTrajectory?.();
        this.disposeTrajectory = null;
        if (this.destroyed) return;
        this.destroyed = true;
        this.stopReferencePlayback();
        this.analysisRequestId += 1;
        this.analysisController?.abort();
        this.analysisController = null;
        this.permissionRequestId += 1;
        this._startToken += 1;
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

    showPermissionPrompt(message = 'Microphone access needed for recording', allowRetry = true) {
        const msgDiv = document.createElement('div');
        msgDiv.id = 'mic-permission-msg';
        msgDiv.className = 'text-center p-4 bg-yellow-50 border border-yellow-200 rounded mb-4';
        const detail = document.createElement('p');
        detail.className = 'text-yellow-800';
        detail.textContent = message;
        msgDiv.append(detail);
        if (allowRetry) {
            const retry = document.createElement('button');
            retry.type = 'button';
            retry.className = 'mt-3 bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700';
            retry.textContent = 'Retry microphone';
            retry.onclick = () => this.init();
            msgDiv.append(retry);
        }

        if (this.recorderContainer && !document.getElementById('mic-permission-msg')) {
            this.recorderContainer.parentNode.insertBefore(msgDiv, this.recorderContainer);
        }

        if (this.fileUploadSection) {
            this.fileUploadSection.style.display = 'block';
        }
    }

    showNotSupportedMessage() {
        const msgDiv = document.createElement('div');
        msgDiv.className = 'text-center p-4 bg-red-50 border border-red-200 rounded mb-4';
        msgDiv.innerHTML = `
            <p class="text-red-800 mb-2">Your browser doesn't support microphone recording.</p>
            <p class="text-sm text-red-600">Please use the file upload option below.</p>
        `;

        if (this.recorderContainer && !document.getElementById('browser-error-msg')) {
            msgDiv.id = 'browser-error-msg';
            this.recorderContainer.parentNode.insertBefore(msgDiv, this.recorderContainer);
        }

        if (this.fileUploadSection) {
            this.fileUploadSection.style.display = 'block';
        }
    }

    showHttpsRequiredMessage() {
        const msgDiv = document.createElement('div');
        msgDiv.className = 'text-center p-4 bg-orange-50 border border-orange-200 rounded mb-4';
        msgDiv.innerHTML = `
            <p class="text-orange-800 mb-2">HTTPS Required</p>
            <p class="text-sm text-orange-600">Microphone access requires HTTPS. Please use the file upload option below, or access via localhost.</p>
        `;

        if (this.recorderContainer && !document.getElementById('https-error-msg')) {
            msgDiv.id = 'https-error-msg';
            this.recorderContainer.parentNode.insertBefore(msgDiv, this.recorderContainer);
        }

        if (this.fileUploadSection) {
            this.fileUploadSection.style.display = 'block';
        }
    }

    setupRecorder(stream) {
        this._unwatchTracks?.();
        this.stream = stream;
        this._unwatchTracks = watchStreamTracks(stream, () => {
            if (this.destroyed || this.stream !== stream) return;
            const wasRecording = this.isRecording;
            this.isRecording = false;
            this.isStopping = false;
            clearStopWatchdog(this);
            this._resetRecordingUi();
            releaseCapture(this);
            this.mediaRecorder = null;
            if (wasRecording) {
                this.showAlert('Microphone was disconnected during recording. Please reconnect and try again.');
            }
        });
        this.mediaRecorder = new MediaRecorder(stream);

        this.mediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) {
                this.audioChunks.push(e.data);
            }
        };

        this.mediaRecorder.onerror = (event) => {
            if (this.destroyed) return;
            console.error('MediaRecorder error:', event?.error || event);
            this.isRecording = false;
            this.isStopping = false;
            this.cancelOnStop = false;
            this.audioChunks = [];
            clearStopWatchdog(this);
            this._resetRecordingUi({ resetTimer: true });
            releaseCapture(this);
            this.mediaRecorder = null;
            this.showAlert('Recording failed due to a microphone error. Please try again.');
        };

        this.mediaRecorder.onstop = () => {
            clearStopWatchdog(this);
            const chunks = this.audioChunks;
            const shouldCancel = this.cancelOnStop;
            this.audioChunks = [];
            this.isStopping = false;
            this.cancelOnStop = false;
            if (shouldCancel || this.destroyed) return;
            void this.sendForAnalysis(chunks);
        };
    }

    _resetRecordingUi({ resetTimer = false } = {}) {
        clearInterval(this.timerInterval);
        clearTimeout(this.recordingTimeout);
        if (this.recordBtn) {
            this.recordBtn.classList.remove('recording');
            const btnText = this.recordBtn.querySelector('.btn-text');
            if (btnText) btnText.textContent = this.usesHoldRecording() ? 'Hold to Record' : 'Press to Record';
        }
        if (this.animationId) {
            cancelAnimationFrame(this.animationId);
            this.animationId = null;
        }
        if (resetTimer && this.recTimer) {
            this.recTimer.textContent = '00:00';
        }
    }

    setupVisualizer(stream) {
        this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
        const source = this.audioContext.createMediaStreamSource(stream);
        this.visualizerSource = source;
        this.analyser = this.audioContext.createAnalyser();
        this.analyser.fftSize = 256;
        source.connect(this.analyser);

        const bufferLength = this.analyser.frequencyBinCount;
        this.dataArray = new Uint8Array(bufferLength);
    }

    _clearServerParityTrace() {
        if (!this.lastAnalysisResult?.parity_stream_id || typeof fetch !== 'function') return;
        void Promise.resolve(fetch('/api/parity-trace/clear', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ view: 'Analysis', side: 'student' }),
        })).catch(() => {});
    }

    async _ensureReadyAndStart() {
        if (this.destroyed || this.isStartingRecording || this.isRecording || this.isStopping) return;
        this.isStartingRecording = true;
        const startToken = ++this._startToken;
        if (this.stream && !hasLiveAudioTrack(this.stream)) {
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
        if (this.mediaRecorder && (!this.stream || hasLiveAudioTrack(this.stream))) {
            this.startRecording();
        }
    }

    startRecording() {
        if (this.destroyed || this.isStartingRecording || this.isRecording || this.isStopping) return;
        if (!this.mediaRecorder || (this.stream && !hasLiveAudioTrack(this.stream))) {
            void this._ensureReadyAndStart();
            return;
        }

        this.disposeTrajectory?.pause?.();
        this.stopReferencePlayback();
        const inputPanel = document.getElementById('analysis-input-panel');
        if (inputPanel) inputPanel.open = true;
        this._clearServerParityTrace();
        this.cancelOnStop = false;
        this.audioChunks = [];
        this.startTime = Date.now();

        try {
            this.mediaRecorder.start(100);
        } catch (err) {
            console.error('Failed to start recording:', err);
            this.isRecording = false;
            this._resetRecordingUi({ resetTimer: true });
            releaseCapture(this);
            this.mediaRecorder = null;
            this.showAlert('Could not start recording. Reinitializing microphone...');
            void this.init();
            return;
        }

        this.isRecording = true;

        if (this.recordBtn) {
            this.recordBtn.classList.add('recording');
            const btnText = this.recordBtn.querySelector('.btn-text');
            if (btnText) btnText.textContent = this.usesHoldRecording() ? 'Release to Stop' : 'Stop Recording';
        }

        this.timerInterval = setInterval(() => {
            const elapsed = Date.now() - this.startTime;
            const seconds = Math.floor(elapsed / 1000);
            const minutes = Math.floor(seconds / 60);
            const display = `${minutes.toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
            if (this.recTimer) {
                this.recTimer.textContent = display;
            }
        }, 100);

        this.drawWaveform();

        this.recordingTimeout = setTimeout(() => {
            if (this.isRecording) {
                console.log('Max duration reached, stopping recording');
                this.stopRecording();
            }
        }, this.maxDuration * 1000);
    }

    stopRecording() {
        if (this.destroyed) return;
        if (!this.isRecording) {
            if (this.isStartingRecording) {
                this.permissionRequestId += 1;
                this._startToken += 1;
                this.isStartingRecording = false;
                this._resetRecordingUi();
            }
            return;
        }
        if (this.isStopping) return;

        this.isRecording = false;
        this._resetRecordingUi();

        if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
            this.isStopping = true;
            safeStopMediaRecorder(this, this.mediaRecorder, {
                onTimeout: () => {
                    if (!this.isStopping || this.destroyed) return;
                    this.isStopping = false;
                    const chunks = this.audioChunks;
                    const shouldCancel = this.cancelOnStop;
                    this.audioChunks = [];
                    this.cancelOnStop = false;
                    releaseCapture(this);
                    this.mediaRecorder = null;
                    if (!shouldCancel && chunks.length > 0) {
                        void this.sendForAnalysis(chunks);
                    } else if (!shouldCancel) {
                        if (this.recTimer) this.recTimer.textContent = '00:00';
                        this.showAlert('Recording did not finalize cleanly. Please try again.');
                    }
                },
                onError: (err) => {
                    this.isStopping = false;
                    this.cancelOnStop = false;
                    this.audioChunks = [];
                    console.error('Failed to stop MediaRecorder:', err);
                    releaseCapture(this);
                    this.mediaRecorder = null;
                    if (this.recTimer) this.recTimer.textContent = '00:00';
                    this.showAlert('Failed to finalize recording. Please try again.');
                },
            });
        }
    }

    drawWaveform() {
        if (!this.isRecording || !this.canvas || !this.canvasCtx) return;

        this.animationId = requestAnimationFrame(() => this.drawWaveform());
        drawWaveformFrame(this);
    }

    showAlert(message) {
        this.clearAlert();
        const alertEl = document.createElement('div');
        alertEl.id = 'analysis-alert';
        alertEl.setAttribute('role', 'alert');
        alertEl.className = 'mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700';
        alertEl.textContent = message;

        const feedbackContainer = document.getElementById('feedback-container');
        if (feedbackContainer) {
            feedbackContainer.prepend(alertEl);
        } else if (this.recorderContainer?.parentNode) {
            this.recorderContainer.parentNode.insertBefore(alertEl, this.recorderContainer);
        }
    }

    clearAlert() {
        document.getElementById('analysis-alert')?.remove();
    }

    async sendForAnalysis(chunks = this.audioChunks) {
        const audioChunks = Array.isArray(chunks) ? chunks : [];
        if (this.destroyed) return;
        if (audioChunks.length === 0) {
            if (this.recTimer) this.recTimer.textContent = '00:00';
            this.showAlert('No audio was captured — check your microphone and try again.');
            return;
        }

        const audioBlob = new Blob(audioChunks, { type: this.mediaRecorder?.mimeType || audioChunks[0]?.type });
        const progressContainer = document.getElementById('progress-container');
        const progressBar = document.getElementById('progress-bar');
        const progressText = document.getElementById('progress-text');
        if (progressContainer) progressContainer.classList.remove('hidden');
        if (progressBar) progressBar.style.width = '0%';
        if (progressText) progressText.textContent = 'Preparing audio...';

        try {
            const wavBlob = await this.convertToWav(audioBlob);
            if (!this.destroyed) {
                await this.submitAudioBlob(wavBlob, 'recording.wav');
            }
        } catch (error) {
            console.error('Audio conversion failed:', error);
            if (progressContainer) progressContainer.classList.add('hidden');
            if (!this.destroyed) {
                this.showAlert('Failed to process recorded audio: ' + error.message);
            }
        } finally {
            if (this.recTimer) {
                this.recTimer.textContent = '00:00';
            }
        }
    }

    async submitAudioBlob(wavBlob, filename) {
        if (this.destroyed) return;
        const targetTextInput = document.getElementById('target_text');
        const targetText = targetTextInput ? targetTextInput.value : '';
        const isAutoDetect = this.passageSelect?.value === 'auto';

        const progressContainer = document.getElementById('progress-container');
        if (!isAutoDetect && !targetText.trim()) {
            if (progressContainer) progressContainer.classList.add('hidden');
            this.showAlert('Please enter the target sentence first');
            return;
        }
        this.clearAlert();
        this.disposeTrajectory?.pause?.();
        this.stopReferencePlayback();

        this.analysisController?.abort();
        const requestId = ++this.analysisRequestId;
        const isCurrent = () => !this.destroyed && requestId === this.analysisRequestId;
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        this.analysisController = controller;
        const fetchTimer = controller ? setTimeout(() => controller.abort(), 120000) : null;

        const captureParity = true;
        const formData = new FormData();
        formData.append('audio', wavBlob, filename);
        formData.append('target_text', targetText);
        formData.append('auto_detect', String(isAutoDetect));
        formData.append('capture_parity', String(captureParity));
        formData.append('view', 'Analysis');
        formData.append('side', 'student');

        const feedbackContainer = document.getElementById('feedback-container');
        if (feedbackContainer) {
            feedbackContainer.setAttribute('aria-busy', 'true');
            feedbackContainer.classList.add('opacity-60', 'transition-opacity');
        }
        if (progressContainer) progressContainer.classList.remove('hidden');
        const bar = document.getElementById('progress-bar');
        const text = document.getElementById('progress-text');
        if (bar) bar.style.width = '0%';
        if (text) text.textContent = 'Uploading audio...';

        let progress = null;
        try {
            progress = await openAnalysisProgress((update) => {
                if (!isCurrent()) return;
                if (bar) bar.style.width = `${Math.max(0, Math.min(1, update.progress)) * 100}%`;
                if (text) text.textContent = update.message;
            });
            if (!isCurrent()) return;
            if (progress) formData.append('job_id', progress.jobId);
            const response = await fetch('/api/analyze', {
                method: 'POST',
                body: formData,
                ...(controller ? { signal: controller.signal } : {}),
            });

            if (!response.ok) {
                const payload = await response.json().catch(() => null);
                throw new Error(payload?.detail || payload?.error || `HTTP ${response.status}: ${response.statusText}`);
            }

            const result = await response.json();
            if (isCurrent()) this.displayResults(result, wavBlob);
        } catch (error) {
            if (error?.name === 'AbortError' || !isCurrent()) return;
            console.error('Analysis failed:', error);
            this.showAlert('Analysis failed: ' + error.message);
        } finally {
            if (fetchTimer !== null) clearTimeout(fetchTimer);
            if (this.analysisController === controller) {
                this.analysisController = null;
            }
            if (progress) progress.close();
            if (isCurrent() || this.destroyed) {
                if (progressContainer) progressContainer.classList.add('hidden');
                if (feedbackContainer) {
                    feedbackContainer.removeAttribute('aria-busy');
                    feedbackContainer.classList.remove('opacity-60');
                }
            }
        }
    }

    async handleFileUpload(file) {
        const targetTextInput = document.getElementById('target_text');
        const targetText = targetTextInput ? targetTextInput.value : '';
        const isAutoDetect = this.passageSelect?.value === 'auto';

        if (!isAutoDetect && !targetText.trim()) {
            this.showAlert('Please enter the target sentence first');
            this._clearFileInput();
            return;
        }

        try {
            let wavBlob = null;
            let uploadName = `${file.name.replace(/\.[^.]+$/, '') || 'upload'}.wav`;
            if (typeof file.arrayBuffer === 'function') {
                const rawBytes = await file.arrayBuffer();
                if (isExact16kMonoPcm16Wav(rawBytes)) {
                    wavBlob = file;
                    uploadName = file.name || uploadName;
                }
            }
            if (!wavBlob) {
                wavBlob = await this.convertToWav(file);
            }
            await this.submitAudioBlob(wavBlob, uploadName);
        } catch (error) {
            console.error('File upload failed:', error);
            this.showAlert('Failed to process audio file: ' + error.message);
        } finally {
            this._clearFileInput();
        }
    }

    _clearFileInput() {
        if (this.audioInput) {
            this.audioInput.value = '';
        }
    }

    async convertToWav(audioBlob) {
        return convertAudioToWav(audioBlob, 16000, (buffer, length) => this.bufferToWave(buffer, length));
    }

    bufferToWave(buffer, length) {
        return encodePcmWav(buffer, length);
    }

    async reviewSyllable(targetLabel, startTime, endTime, options = {}) {
        this.stopReferencePlayback();
        const cue = options?.phonemeCue || null;
        let matchedError;
        if (cue?.is_error_moment !== false) {
            const errors = this.lastAnalysisResult?.errors || [];
            if (cue?.target_phoneme) {
                matchedError = errors.find(item =>
                    item.target_phoneme === cue.target_phoneme
                    && item.start_time >= startTime - 0.02
                    && item.start_time < endTime,
                );
            }
            if (!matchedError) {
                matchedError = errors.find(item =>
                    item.start_time >= startTime - 0.02 && item.start_time < endTime,
                );
            }
        }
        const error = matchedError || cue || undefined;
        if (!this.disposeTrajectory?.playContext) {
            this.showAlert('Animation comparison is unavailable for this recording.');
            return;
        }
        if (options?.seekToMoment) {
            await this.disposeTrajectory.playContext(
                matchedError?.start_time ?? startTime,
                matchedError?.end_time ?? endTime,
                targetLabel,
                error,
                { seekToMoment: true },
            );
        } else {
            await this.disposeTrajectory.playContext(
                matchedError?.start_time ?? startTime,
                matchedError?.end_time ?? endTime,
                targetLabel,
                error,
            );
        }
    }

    _resolveSyllablePhonemes(wordObj, syl, errors = []) {
        return resolveSyllablePhonemes(wordObj, syl, errors);
    }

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
                if (Number.isInteger(item.error_index)) {
                    window.selectError?.(item.error_index);
                }
            },
            onCompareWord: (prompt, start, end) => void this.reviewSyllable(prompt, start, end),
        });
    }

    displayResults(result, blob = null) {
        if (!result.success && result.status !== 'partial') {
            this.showAlert(result.error || 'Analysis failed');
            return;
        }
        this.disposeTrajectory?.();
        this.disposeTrajectory = null;
        this.lastAudioBlob = blob;
        this.lastAnalysisResult = result;
        window.currentErrors = Array.isArray(result.errors) ? result.errors : [];

        if (result.detected_passage?.auto_applied) {
            if (result.detected_passage.id && this.passageSelect?.querySelector(`option[value="${result.detected_passage.id}"]`)) {
                this.selectDiagnosticPassage?.(result.detected_passage.id);
            } else if (this.targetTextInput && result.target_text) {
                this.targetTextInput.value = result.target_text;
                this.targetTextInput.dispatchEvent(new Event('input', { bubbles: true }));
            }
        }

        this.clearAlert();
        const feedbackContainer = document.getElementById('feedback-container');
        if (feedbackContainer) {
            feedbackContainer.innerHTML = `
                <div class="bg-white rounded-lg shadow-md p-6 mb-6">
                    <div class="prose max-w-none text-base">
                        ${result.feedback}
                    </div>
                </div>
            `;
            const diffEl = this._buildSyllableDiffSection(
                result.alignment,
                result.errors || [],
                result.detected_passage || null,
            );
            if (diffEl) {
                const workspace = document.createElement('div');
                workspace.id = 'analysis-review';
                workspace.className = 'analysis-review';
                workspace.appendChild(diffEl);
                feedbackContainer.prepend(workspace);
            }

            const bannerEl = this._buildDetectedPassageBanner(result.detected_passage || null);
            if (bannerEl) {
                feedbackContainer.prepend(bannerEl);
            }

            const weaknessEl = this._buildWeaknessSummarySection(result.pronunciation_diagnostics);
            if (weaknessEl) {
                feedbackContainer.appendChild(weaknessEl);
            }

            const diagnosticsEl = this._buildDiagnosticsSection(result.pronunciation_diagnostics);
            if (diagnosticsEl) {
                feedbackContainer.appendChild(diagnosticsEl);
            }

            if (result.status === 'partial') {
                const warning = document.createElement('p');
                warning.className = 'bg-red-50 text-red-700 p-4';
                warning.setAttribute('role', 'alert');
                warning.textContent = result.ssl_warning || result.message;
                feedbackContainer.prepend(warning);
            }
        }

        const modelVersion = result.integration_meta?.model_version || 'r4';
        const parityStreamId = result.parity_stream_id || null;
        const parityCaptureEnabled = Boolean(parityStreamId);
        const workspace = document.getElementById('analysis-review');
        const syllableSpans = workspace
            ? Array.from(workspace.querySelectorAll('[data-syllable-start]')).map((el) => ({
                el,
                start: Number(el.dataset.syllableStart),
                end: Number(el.dataset.syllableEnd),
            }))
            : [];
        const phonemeSpans = workspace
            ? Array.from(workspace.querySelectorAll('[data-phoneme-start]')).map((el) => ({
                el,
                start: Number(el.dataset.phonemeStart),
                end: Number(el.dataset.phonemeEnd),
            }))
            : [];
        this.disposeTrajectory = showAnalysisTrajectory(workspace || feedbackContainer, result.ssl_trajectory, blob, {
            review: Boolean(workspace),
            targetText: result.target_text || this.targetTextInput?.value || '',
            alignment: result.alignment,
            onTime: (time) => {
                for (let i = 0; i < syllableSpans.length; i += 1) {
                    const span = syllableSpans[i];
                    span.el.classList.toggle('analysis-now', time >= span.start && time < span.end);
                }
                for (let i = 0; i < phonemeSpans.length; i += 1) {
                    const span = phonemeSpans[i];
                    span.el.classList.toggle('analysis-phoneme-now', time >= span.start && time <= span.end);
                }
            },
            modelVersion,
            parityStreamId,
            parityCaptureEnabled,
        });

        const inputPanel = document.getElementById('analysis-input-panel');
        if (inputPanel && workspace) inputPanel.open = false;
        document.getElementById('analysis-dev-export')?.classList.toggle('hidden', Boolean(workspace));
        document.getElementById('analysis-record-new')?.classList.toggle('hidden', !workspace);
        // Scroll after the recording panel collapses and all report sections mount.
        requestAnimationFrame(() => {
            if (this.lastAnalysisResult === result && (!workspace || !inputPanel?.open)) {
                (workspace || feedbackContainer)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
            }
        });
    }

    getTelemetrySnapshot() {
        const res = this.lastAnalysisResult || null;
        const contactExaggeration = this.disposeTrajectory?.getContactExaggeration?.() || {
            enabled: false,
            showContactHighlight: false,
        };
        const playbackRate = this.disposeTrajectory?.getPlaybackRate?.() || 1.0;
        const displayTrace = this.disposeTrajectory?.getDisplayTrace?.() || null;
        const parityStreams = [];
        const reference = this.disposeTrajectory?.getReferenceData?.() || null;
        if (reference?.parity_stream_id) parityStreams.push({
            stream_id: reference.parity_stream_id, view: 'Analysis', side: 'reference',
            displayTrace: this.disposeTrajectory?.getReferenceTrace?.() || null,
            displayMeta: { reference_source: reference.reference_source },
        });
        if (res?.parity_stream_id) {
            parityStreams.push({
                stream_id: res.parity_stream_id,
                view: 'Analysis',
                side: 'student',
                summary: res.parity_trace_summary || null,
                displayTrace,
                displayMeta: {
                    playback_rate: playbackRate,
                    contact_exaggeration: contactExaggeration,
                    reference_source: this.disposeTrajectory?.getComparisonSnapshot?.()?.reference_source || null,
                },
            });
        }
        return {
            prompt_id: this.passageSelect?.value || 'custom',
            contact_exaggeration: contactExaggeration,
            playback_rate: playbackRate,
            comparison: this.disposeTrajectory?.getComparisonSnapshot?.() || null,
            reference,
            audio_quality: res?.audio_quality || null,
            parityStreams,
            parityUnavailableReason: res?.parity_trace_unavailable_reason || null,
        };
    }
}

if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('DOMContentLoaded', () => {
        const recordBtn = document.getElementById('record-btn');
        const recorderContainer = document.getElementById('recorder');

        if (!recordBtn || !recorderContainer) {
            return;
        }

        window.recorder?.destroy?.();
        window.recorder = new IntercomRecorder();
        recorderContainer.style.display = 'block';

        window.recorder.init().catch((err) => {
            console.error('Failed to initialize recorder:', err);
        });
    });
}

export { IntercomRecorder, isExact16kMonoPcm16Wav };

if (typeof window !== 'undefined') {
    window.IntercomRecorder = IntercomRecorder;
}
