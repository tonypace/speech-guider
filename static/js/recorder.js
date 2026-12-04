import { showAnalysisTrajectory } from './analysis_trajectory.js';
import { listen, releaseCapture } from './capture_resources.js';
import { openAnalysisProgress } from './analysis_progress.js';
import { convertAudioToWav, encodePcmWav } from './audio_conversion.js';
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

export function isExact16kMonoPcm16Wav(arrayBuffer) {
    if (!(arrayBuffer instanceof ArrayBuffer) || arrayBuffer.byteLength < 44) return false;
    const view = new DataView(arrayBuffer);
    if (
        view.getUint32(0, false) !== 0x52494646 ||
        view.getUint32(8, false) !== 0x57415645
    ) {
        return false;
    }
    let offset = 12;
    let sawFmt = false;
    let sawData = false;
    while (offset + 8 <= arrayBuffer.byteLength) {
        const chunkId = view.getUint32(offset, false);
        const chunkSize = view.getUint32(offset + 4, true);
        const bodyOffset = offset + 8;
        if (bodyOffset + chunkSize > arrayBuffer.byteLength) return false;
        if (chunkId === 0x666d7420) {
            if (chunkSize < 16) return false;
            const audioFormat = view.getUint16(bodyOffset, true);
            const numChannels = view.getUint16(bodyOffset + 2, true);
            const sampleRate = view.getUint32(bodyOffset + 4, true);
            const bitsPerSample = view.getUint16(bodyOffset + 14, true);
            if (
                audioFormat !== 1 ||
                numChannels !== 1 ||
                sampleRate !== 16000 ||
                bitsPerSample !== 16
            ) {
                return false;
            }
            sawFmt = true;
        } else if (chunkId === 0x64617461 && chunkSize > 0) {
            sawData = true;
        }
        offset = bodyOffset + chunkSize + (chunkSize % 2);
    }
    return sawFmt && sawData;
}

const STATUS_BADGE_META = {
    needs_focus: {
        label: 'Try again',
        className: 'bg-rose-100 text-rose-800 border-rose-200',
    },
    watch: {
        label: 'Listen again',
        className: 'bg-amber-100 text-amber-800 border-amber-200',
    },
    clear: {
        label: 'No practice points',
        className: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    },
    not_tested: {
        label: 'Not checked',
        className: 'bg-gray-100 text-gray-600 border-gray-200',
    },
};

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
        this.isStartingRecording = false;
        this.cancelOnStop = false;
        this.passages = [...DEFAULT_DIAGNOSTIC_PASSAGES];
        this.lastAudioBlob = null;
        this.lastAnalysisResult = null;
        this._refAudioUrl = null;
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
            this.playRefBtn.dataset.loading = 'true';
            this.playRefBtn.textContent = 'Cancel loading';
            try {
                const resp = await fetch('/api/reference-animation', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ target_text: text, tts_provider: 'omnivoice' }),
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
                if (this.destroyed || requestId !== this.referencePlaybackRequestId) return;
                console.error('Reference playback failed:', err);
                stopRef();
                this.showAlert('Reference playback unavailable for this text.');
            }
        });
    }

    stopReferencePlayback() {
        this.referencePlaybackRequestId++;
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

        let heldKey = null;
        let heldPointer = false;
        const releaseHold = () => {
            if (!heldKey && !heldPointer) return;
            heldKey = null;
            heldPointer = false;
            this.stopRecording();
        };
        listen(this, window, 'blur', releaseHold);
        listen(this, window, 'speechguider:settingschange', (event) => {
            if (event.detail.previous.remote_record_mode !== event.detail.next.remote_record_mode) {
                releaseHold();
                const label = this.recordBtn?.querySelector('.btn-text');
                if (label && !this.isRecording) label.textContent = this.usesHoldRecording() ? 'Hold to Record' : 'Press to Record';
            }
        });
        listen(this, window, 'speechguider:tabchange', (event) => {
            if (event.detail !== 'analysis') releaseHold();
        });
        listen(this, window, 'keyup', (event) => {
            if (event.key === heldKey) releaseHold();
        });

        // F5 remains available in browsers without the desktop shortcut bridge.
        if (!window.__SPEECH_GUIDER_TAURI__ && !window.__TAURI__) {
            listen(this, document, 'keydown', (e) => {
                if (e.key === 'F5' && window.currentTab === 'analysis' && !e.repeat) {
                    e.preventDefault();
                    if (this.usesHoldRecording()) {
                        heldKey = e.key;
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
            listen(this, this.recordBtn, 'pointerdown', (e) => {
                if (e.button !== 0 || !this.usesHoldRecording()) return;
                e.preventDefault();
                heldPointer = true;
                this.startRecording();
            });
            listen(this, window, 'pointerup', () => {
                if (heldPointer) releaseHold();
            });
            listen(this, window, 'pointercancel', () => {
                if (heldPointer) releaseHold();
            });
            listen(this, this.recordBtn, 'keydown', (e) => {
                if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
                    e.preventDefault();
                    if (this.usesHoldRecording()) {
                        heldKey = e.key;
                        this.startRecording();
                    } else {
                        this.toggleRecording();
                    }
                }
            });
        }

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
        if (this.stream && this.mediaRecorder) return;
        if (this.initPromise) return this.initPromise;
        this.initPromise = this._initialize();
        return this.initPromise;
    }

    async _initialize() {
        if (this.recordBtn) this.recordBtn.disabled = getSettings().microphone_enabled === false;
        if (getSettings().microphone_enabled === false) {
            this.showPermissionPrompt('Microphone is off in Settings.', false);
            return;
        }
        document.getElementById('mic-permission-msg')?.remove();
        console.log('Initializing recorder...');
        console.log('Protocol:', this.location.protocol);
        console.log('Hostname:', this.location.hostname);
        console.log('navigator.mediaDevices:', navigator.mediaDevices);

        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            console.error('MediaDevices API not supported');
            console.log('Browser:', navigator.userAgent);
            this.showNotSupportedMessage();
            return;
        }

        const isLocalhost = this.location.hostname === 'localhost' || this.location.hostname === '127.0.0.1';
        const isHttps = this.location.protocol === 'https:';

        console.log('Is localhost:', isLocalhost);
        console.log('Is HTTPS:', isHttps);

        if (!isHttps && !isLocalhost) {
            console.error('HTTPS required for microphone access');
            this.showHttpsRequiredMessage();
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

            if (this.recorderContainer) {
                this.recorderContainer.style.display = 'block';
            }
            if (this.fileUploadSection) {
                this.fileUploadSection.style.display = 'none';
            }
        } catch (err) {
            this.isStartingRecording = false;
            if (this.destroyed || requestId !== this.permissionRequestId) return;
            releaseCapture(this);
            this.mediaRecorder = null;
            console.error('Microphone access denied:', err);
            this.showPermissionPrompt(microphoneError(err));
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
        if (window.currentTab === 'analysis') await this.init();
    }

    destroy() {
        this.disposeTrajectory?.();
        this.disposeTrajectory = null;
        if (this.destroyed) return;
        this.destroyed = true;
        this.stopReferencePlayback();
        this.permissionRequestId += 1;
        this.isStartingRecording = false;
        this.cancelOnStop = true;
        this.isRecording = false;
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
        this.stream = stream;
        this.mediaRecorder = new MediaRecorder(stream);

        this.mediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) {
                this.audioChunks.push(e.data);
            }
        };

        this.mediaRecorder.onstop = () => {
            if (this.cancelOnStop || this.destroyed) return;
            this.sendForAnalysis();
        };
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

    startRecording() {
        if (this.destroyed || this.isStartingRecording || this.isRecording || !this.mediaRecorder) return;

        this.disposeTrajectory?.pause?.();
        this.stopReferencePlayback();
        const inputPanel = document.getElementById('analysis-input-panel');
        if (inputPanel) inputPanel.open = true;
        this._clearServerParityTrace();
        this.isRecording = true;
        this.audioChunks = [];
        this.startTime = Date.now();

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

        this.mediaRecorder.start(100);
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
                this.isStartingRecording = false;
                if (this.recordBtn) {
                    this.recordBtn.classList.remove('recording');
                    const btnText = this.recordBtn.querySelector('.btn-text');
                    if (btnText) btnText.textContent = this.usesHoldRecording() ? 'Hold to Record' : 'Press to Record';
                }
            }
            return;
        }

        this.isRecording = false;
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

        if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
            this.mediaRecorder.stop();
        }
    }

    drawWaveform() {
        if (!this.isRecording || !this.canvas || !this.canvasCtx) return;

        this.animationId = requestAnimationFrame(() => this.drawWaveform());
        this.analyser.getByteTimeDomainData(this.dataArray);

        this.canvasCtx.fillStyle = 'rgb(240, 240, 240)';
        this.canvasCtx.fillRect(0, 0, this.canvas.width, this.canvas.height);

        this.canvasCtx.lineWidth = 2;
        this.canvasCtx.strokeStyle = 'rgb(220, 38, 38)';
        this.canvasCtx.beginPath();

        const sliceWidth = this.canvas.width * 1.0 / this.dataArray.length;
        let x = 0;

        for (let i = 0; i < this.dataArray.length; i++) {
            const v = this.dataArray[i] / 128.0;
            const y = v * this.canvas.height / 2;

            if (i === 0) {
                this.canvasCtx.moveTo(x, y);
            } else {
                this.canvasCtx.lineTo(x, y);
            }
            x += sliceWidth;
        }

        this.canvasCtx.lineTo(this.canvas.width, this.canvas.height / 2);
        this.canvasCtx.stroke();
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

    async sendForAnalysis() {
        if (this.destroyed || this.audioChunks.length === 0) {
            console.error('No audio recorded');
            return;
        }

        const audioBlob = new Blob(this.audioChunks, { type: this.mediaRecorder?.mimeType || this.audioChunks[0]?.type });

        try {
            const wavBlob = await this.convertToWav(audioBlob);
            if (!this.destroyed) await this.submitAudioBlob(wavBlob, 'recording.wav');
        } catch (error) {
            console.error('Audio conversion failed:', error);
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
        const targetTextInput = document.getElementById('target_text');
        const targetText = targetTextInput ? targetTextInput.value : '';
        const isAutoDetect = this.passageSelect?.value === 'auto';

        if (!isAutoDetect && !targetText.trim()) {
            this.showAlert('Please enter the target sentence first');
            return;
        }
        this.clearAlert();
        this.disposeTrajectory?.pause?.();
        this.stopReferencePlayback();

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
        const progressContainer = document.getElementById('progress-container');
        if (progressContainer) progressContainer.classList.remove('hidden');

        const progress = await openAnalysisProgress((update) => {
            const bar = document.getElementById('progress-bar');
            const text = document.getElementById('progress-text');
            if (bar) bar.style.width = `${Math.max(0, Math.min(1, update.progress)) * 100}%`;
            if (text) text.textContent = update.message;
        });
        if (progress) formData.append('job_id', progress.jobId);
        try {
            const response = await fetch('/api/analyze', {
                method: 'POST',
                body: formData,
            });

            if (!response.ok) {
                const payload = await response.json().catch(() => null);
                throw new Error(payload?.detail || payload?.error || `HTTP ${response.status}: ${response.statusText}`);
            }

            const result = await response.json();
            if (!this.destroyed) this.displayResults(result, wavBlob);
        } catch (error) {
            console.error('Analysis failed:', error);
            this.showAlert('Analysis failed: ' + error.message);
        } finally {
            if (progress) progress.close();
            if (progressContainer) progressContainer.classList.add('hidden');
            if (feedbackContainer) {
                feedbackContainer.removeAttribute('aria-busy');
                feedbackContainer.classList.remove('opacity-60');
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
        const rank = { clear: 0, yellow: 1, red: 2 };
        const higher = (a, b) => ((rank[b] || 0) > (rank[a] || 0) ? b : (rank[a] ? a : 'clear'));
        const targets = Array.isArray(syl.phonemes_target) ? syl.phonemes_target : [];
        const preds = Array.isArray(syl.phonemes_predicted) ? syl.phonemes_predicted : [];
        const sylStart = Number(syl.start_time);
        const sylEnd = Number(syl.end_time);
        const wordPhonemes = (wordObj.phonemes || []).filter(
            (p) => Number(p.start_time) >= sylStart - 0.015 && Number(p.end_time) <= sylEnd + 0.015,
        );
        const hasExplicitSev = Array.isArray(syl.phoneme_severities)
            && syl.phoneme_severities.length === targets.length;
        const hasWordPhones = wordPhonemes.length === targets.length && targets.length > 0;
        const fallbackSev = ['red', 'yellow'].includes(syl.severity) ? syl.severity : 'clear';
        const hasMismatchInFallback = fallbackSev !== 'clear'
            && targets.some((target, idx) => preds[idx] && preds[idx] !== target);

        return targets.map((target, idx) => {
            const wp = hasWordPhones ? wordPhonemes[idx] : null;
            let predicted = preds[idx] || wp?.predicted_phoneme || target;
            let severity = 'clear';
            if (hasExplicitSev) {
                severity = rank[syl.phoneme_severities[idx]] !== undefined
                    ? syl.phoneme_severities[idx]
                    : 'clear';
            } else if (wp) {
                if (rank[wp.severity] !== undefined) {
                    severity = wp.severity;
                } else if (wp.is_error) {
                    severity = 'red';
                } else if (
                    Number(wp.score) < -1.5
                    && wp.predicted_phoneme
                    && wp.predicted_phoneme !== wp.phoneme
                ) {
                    severity = 'yellow';
                }
            } else if (fallbackSev !== 'clear') {
                severity = !hasMismatchInFallback || (preds[idx] && preds[idx] !== target)
                    ? fallbackSev
                    : 'clear';
            }

            let startTime = wp && Number.isFinite(Number(wp.start_time)) ? Number(wp.start_time) : null;
            let endTime = wp && Number.isFinite(Number(wp.end_time)) ? Number(wp.end_time) : null;

            const errorIndex = (errors || []).findIndex((err) => {
                if (err.word_context !== wordObj.word || err.target_phoneme !== target) return false;
                const es = Number(err.start_time);
                const ee = Number(err.end_time);
                if (!Number.isFinite(es) || !Number.isFinite(ee)) return false;
                if (startTime !== null && endTime !== null) {
                    return Math.abs(es - startTime) <= 0.02 && Math.abs(ee - endTime) <= 0.02;
                }
                return es >= sylStart - 0.02 && ee <= sylEnd + 0.02;
            });

            if (errorIndex !== -1) {
                const matched = errors[errorIndex];
                const errSev = rank[matched.severity] !== undefined ? matched.severity : 'yellow';
                severity = higher(severity, errSev);
                if (matched.predicted_phoneme && predicted === target) {
                    predicted = matched.predicted_phoneme;
                }
                if (startTime === null && Number.isFinite(Number(matched.start_time))) {
                    startTime = Number(matched.start_time);
                }
                if (endTime === null && Number.isFinite(Number(matched.end_time))) {
                    endTime = Number(matched.end_time);
                }
            }

            return {
                target,
                predicted,
                severity,
                startTime,
                endTime,
                errorIndex,
            };
        });
    }

    _buildSyllableDiffSection(alignment, errors = [], detectedPassage = null) {
        if (!alignment?.words?.length) return null;

        const card = document.createElement('div');
        card.id = 'syllable-diff-card';
        card.className = 'analysis-speech-diff';

        const header = document.createElement('div');
        header.className = 'flex flex-wrap items-baseline justify-between gap-2 mb-3';
        const titleGroup = document.createElement('div');
        titleGroup.className = 'flex flex-wrap items-baseline gap-2';
        const title = document.createElement('h3');
        title.className = 'text-xl font-semibold text-gray-800';
        title.textContent = 'Speech Diff';
        titleGroup.appendChild(title);
        if (detectedPassage?.auto_applied && detectedPassage.title) {
            const autoBadge = document.createElement('span');
            autoBadge.className = 'rounded-full bg-emerald-100 border border-emerald-200 px-2.5 py-0.5 text-xs sm:text-sm font-medium text-emerald-800';
            autoBadge.textContent = `Auto-detected: ${detectedPassage.title}`;
            titleGroup.appendChild(autoBadge);
        }
        const report = document.createElement('button');
        report.type = 'button';
        report.dataset.devExportTab = 'analysis';
        report.className = 'analysis-report-button';
        report.textContent = 'Send to Developer…';
        const legend = document.createElement('div');
        legend.className = 'flex flex-wrap items-center gap-3 text-sm text-gray-700';
        legend.innerHTML = `
            <span class="inline-flex items-center gap-1"><span class="inline-block w-2.5 h-2.5 rounded-full bg-rose-400"></span> Try again</span>
            <span class="inline-flex items-center gap-1"><span class="inline-block w-2.5 h-2.5 rounded-full bg-amber-400"></span> Listen closely</span>
            <span class="inline-flex items-center gap-1"><span class="inline-block w-2.5 h-2.5 rounded-full bg-gray-300"></span> Clear / Not reached</span>
        `;
        header.append(titleGroup, report, legend);
        card.appendChild(header);

        const flow = document.createElement('div');
        flow.className = 'flex flex-wrap items-center gap-2 leading-relaxed';

        alignment.words.forEach((wordObj) => {
            if (wordObj.not_reached) {
                const unread = document.createElement('span');
                unread.className = 'rounded border border-dashed border-gray-200 bg-gray-50 px-2 py-1 text-sm text-gray-400 line-through';
                unread.textContent = wordObj.word;
                unread.title = 'Not reached in this recording';
                flow.appendChild(unread);
                return;
            }

            let syls;
            if (Array.isArray(wordObj.syllables) && wordObj.syllables.length > 0) {
                syls = wordObj.syllables;
            } else {
                const fallbackPhones = wordObj.phonemes || [];
                const fallbackSevs = fallbackPhones.map((p) => {
                    if (['red', 'yellow', 'clear'].includes(p.severity)) return p.severity;
                    if (p.is_error) return 'red';
                    if (Number(p.score) < -1.5 && p.predicted_phoneme && p.predicted_phoneme !== p.phoneme) {
                        return 'yellow';
                    }
                    return 'clear';
                });
                const fallbackSev = fallbackSevs.includes('red')
                    ? 'red'
                    : (fallbackSevs.includes('yellow') ? 'yellow' : 'clear');
                syls = [{
                    syllable_index: 0,
                    phonemes_target: fallbackPhones.map((p) => p.phoneme),
                    phonemes_predicted: fallbackPhones.map((p) => p.predicted_phoneme || p.phoneme),
                    phoneme_severities: fallbackSevs,
                    start_time: wordObj.start_time,
                    end_time: wordObj.end_time,
                    score: 0,
                    severity: fallbackSev,
                }];
            }

            const wordGroup = document.createElement('div');
            wordGroup.className = 'analysis-diff-word-group';

            const wordLabel = document.createElement('button');
            wordLabel.type = 'button';
            wordLabel.className = 'analysis-diff-word';
            wordLabel.textContent = wordObj.word;
            const primary = syls.find(syl => syl.severity === 'red')
                || syls.find(syl => syl.severity === 'yellow')
                || syls[0];
            wordLabel.dataset.severity = primary.severity || 'clear';
            wordLabel.dataset.syllableStart = wordObj.start_time;
            wordLabel.dataset.syllableEnd = wordObj.end_time;
            wordLabel.addEventListener('click', () => {
                void this.reviewSyllable(wordObj.word, primary.start_time, primary.end_time);
            });
            wordGroup.appendChild(wordLabel);
            const syllableGroup = document.createElement('div');
            syllableGroup.className = 'analysis-diff-syllables';
            wordGroup.appendChild(syllableGroup);

            syls.forEach((syl) => {
                const targetStr = (syl.phonemes_target || []).join('');
                const phonemeItems = this._resolveSyllablePhonemes(wordObj, syl, errors);
                let sev = 'clear';
                if (syl.severity === 'red' || phonemeItems.some((item) => item.severity === 'red')) {
                    sev = 'red';
                } else if (syl.severity === 'yellow' || phonemeItems.some((item) => item.severity === 'yellow')) {
                    sev = 'yellow';
                }

                let cls = 'analysis-diff-syllable px-1.5 py-1 text-xs font-mono transition rounded ';
                if (sev === 'red') {
                    cls += 'bg-gray-50 text-gray-500 border border-rose-200 hover:bg-rose-50/60';
                } else if (sev === 'yellow') {
                    cls += 'bg-gray-50 text-gray-500 border border-amber-200 hover:bg-amber-50/60';
                } else {
                    cls += 'bg-gray-50 text-gray-600 hover:bg-gray-100';
                }

                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = cls;
                btn.dataset.severity = sev;
                btn.dataset.syllableStart = syl.start_time;
                btn.dataset.syllableEnd = syl.end_time;

                btn.appendChild(document.createTextNode('/'));
                phonemeItems.forEach((item) => {
                    const span = document.createElement('span');
                    span.textContent = item.target;
                    span.dataset.phoneme = item.target;
                    span.dataset.phonemeSeverity = item.severity;
                    if (item.predicted) {
                        span.dataset.predicted = item.predicted;
                    }
                    if (item.startTime !== null && item.endTime !== null) {
                        span.dataset.phonemeStart = item.startTime;
                        span.dataset.phonemeEnd = item.endTime;
                    }
                    if (item.errorIndex !== -1) {
                        span.dataset.errorIndex = item.errorIndex;
                    }
                    if (item.severity === 'red') {
                        span.className = 'analysis-diff-phoneme bg-rose-200 text-rose-950 font-bold';
                        span.title = item.predicted === '<deleted>'
                            ? `/${item.target}/ — very quiet or dropped · click to jump to this sound`
                            : `Expected /${item.target}/ · heard closer to /${item.predicted}/ · click to jump to this sound`;
                    } else if (item.severity === 'yellow') {
                        span.className = 'analysis-diff-phoneme bg-amber-200 text-amber-950 font-bold';
                        span.title = item.predicted === '<deleted>'
                            ? `/${item.target}/ — quiet or soft ending · click to jump to this sound`
                            : `Expected /${item.target}/ · heard closer to /${item.predicted}/ · click to jump to this sound`;
                    } else {
                        span.className = 'analysis-diff-phoneme';
                        span.title = `/${item.target}/ — click to jump to this sound`;
                    }
                    btn.appendChild(span);
                });
                btn.appendChild(document.createTextNode('/'));

                const flaggedItems = phonemeItems.filter((item) => item.severity !== 'clear');
                btn.title = flaggedItems.length === 0
                    ? `/${targetStr}/ — click a sound to jump here in the animations`
                    : `Check ${flaggedItems.map((item) => (
                        item.predicted === '<deleted>'
                            ? `/${item.target}/ (quiet or dropped)`
                            : `/${item.target}/ -> /${item.predicted}/`
                    )).join(', ')} — click a sound to jump there in the animations`;

                btn.addEventListener('click', (event) => {
                    const clickedPhoneme = event.target?.closest?.('.analysis-diff-phoneme');
                    const hasSelectError = typeof window !== 'undefined' && typeof window.selectError === 'function';
                    if (clickedPhoneme) {
                        const phSev = clickedPhoneme.dataset.phonemeSeverity || 'clear';
                        const phTarget = clickedPhoneme.dataset.phoneme;
                        const phPred = clickedPhoneme.dataset.predicted;
                        const matchingErrIndex = clickedPhoneme.dataset.errorIndex !== undefined
                            ? Number(clickedPhoneme.dataset.errorIndex)
                            : -1;
                        const hasPhonemeSpan = Number.isFinite(Number(clickedPhoneme.dataset.phonemeStart))
                            && Number.isFinite(Number(clickedPhoneme.dataset.phonemeEnd));
                        const reviewStart = hasPhonemeSpan ? Number(clickedPhoneme.dataset.phonemeStart) : syl.start_time;
                        const reviewEnd = hasPhonemeSpan ? Number(clickedPhoneme.dataset.phonemeEnd) : syl.end_time;
                        const phonemeCue = phTarget ? {
                            target_phoneme: phTarget,
                            predicted_phoneme: phSev !== 'clear' && phPred && phPred !== phTarget ? phPred : null,
                            start_time: reviewStart,
                            end_time: reviewEnd,
                            is_error_moment: phSev !== 'clear',
                        } : null;

                        if (matchingErrIndex !== -1 && hasSelectError && this.disposeTrajectory?.getComparisonSnapshot?.()) {
                            window.selectError(matchingErrIndex, { seekToMoment: true });
                        } else {
                            if (matchingErrIndex !== -1 && hasSelectError) {
                                window.selectError(matchingErrIndex, { seekToMoment: true });
                            }
                            void this.reviewSyllable(wordObj.word, reviewStart, reviewEnd, {
                                seekToMoment: true,
                                phonemeCue,
                            });
                        }
                        return;
                    }

                    const matchingErrIndex = errors.findIndex(
                        (err) => err.word_context === wordObj.word
                            && Number(err.start_time) >= Number(syl.start_time) - 0.02
                            && Number(err.end_time) <= Number(syl.end_time) + 0.02,
                    );
                    if (matchingErrIndex !== -1 && hasSelectError && this.disposeTrajectory?.getComparisonSnapshot?.()) {
                        window.selectError(matchingErrIndex);
                    } else {
                        if (matchingErrIndex !== -1 && hasSelectError) {
                            window.selectError(matchingErrIndex);
                        }
                        void this.reviewSyllable(wordObj.word, syl.start_time, syl.end_time);
                    }
                });
                syllableGroup.appendChild(btn);
            });

            flow.appendChild(wordGroup);
        });

        card.appendChild(flow);
        return card;
    }

    _buildDetectedPassageBanner(detectedPassage) {
        if (!detectedPassage || detectedPassage.auto_applied || !this.lastAudioBlob) return null;
        const banner = document.createElement('div');
        banner.id = 'detected-passage-banner';
        banner.className = 'mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-base text-blue-900';

        const msg = document.createElement('span');
        msg.textContent = `Sounds like you read "${detectedPassage.title}".`;

        const actions = document.createElement('div');
        actions.className = 'flex flex-wrap items-center gap-2';

        const switchBtn = document.createElement('button');
        switchBtn.type = 'button';
        switchBtn.className = 'rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 transition';
        switchBtn.textContent = 'Switch & re-analyze';
        switchBtn.addEventListener('click', () => {
            this.selectDiagnosticPassage?.(detectedPassage.id);
            void this.submitAudioBlob(this.lastAudioBlob, 'recording.wav');
        });

        const dismissBtn = document.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'rounded border border-blue-300 bg-white px-3 py-1.5 text-sm font-medium text-blue-800 hover:bg-blue-100 transition';
        dismissBtn.textContent = 'Dismiss';
        dismissBtn.addEventListener('click', () => banner.remove());

        actions.append(switchBtn, dismissBtn);
        banner.append(msg, actions);
        return banner;
    }

    _buildWeaknessSummarySection(diagnostics) {
        const items = diagnostics?.weakness_summary;
        if (!Array.isArray(items) || items.length === 0) return null;

        const card = document.createElement('div');
        card.id = 'weakness-summary-card';
        card.className = 'bg-amber-50/70 border border-amber-200 rounded-lg p-5 mb-6';

        const title = document.createElement('h3');
        title.className = 'text-lg font-semibold text-amber-950 mb-2';
        title.textContent = 'Sounds to practise';
        card.appendChild(title);

        const list = document.createElement('ul');
        list.className = 'space-y-2';

        items.forEach((item) => {
            const li = document.createElement('li');
            li.className = 'flex flex-wrap items-center justify-between gap-2 rounded bg-white border border-amber-200/80 px-3 py-2 text-base';

            const textSpan = document.createElement('span');
            textSpan.className = 'text-gray-800';
            textSpan.textContent = item.summary_text;

            const actions = document.createElement('div');
            actions.className = 'flex flex-wrap items-center gap-2 shrink-0';

            if (item.sample_word) {
                const compareBtn = document.createElement('button');
                compareBtn.type = 'button';
                compareBtn.className = 'rounded border border-blue-300 bg-blue-50 px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-blue-100 transition';
                compareBtn.textContent = `Compare "${item.sample_word.word}" →`;
                compareBtn.addEventListener('click', () => {
                    void this.reviewSyllable(
                        item.sample_word.comparison_prompt || item.sample_word.word,
                        item.sample_word.start_time,
                        item.sample_word.end_time,
                    );
                });
                actions.appendChild(compareBtn);
            }

            const drillBtn = document.createElement('button');
            drillBtn.type = 'button';
            drillBtn.className = 'rounded bg-amber-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-700 transition';
            drillBtn.textContent = 'Try a practice sentence →';
            drillBtn.addEventListener('click', () => {
                this.selectDiagnosticPassage?.(item.drill_passage_id, { focusRecorder: true });
            });
            actions.appendChild(drillBtn);

            li.append(textSpan, actions);
            list.appendChild(li);
        });

        card.appendChild(list);
        return card;
    }

    _buildDiagnosticsSection(diagnostics) {
        if (!diagnostics || diagnostics.status !== 'available' || !Array.isArray(diagnostics.categories)) {
            return null;
        }
        const wrapper = document.createElement('div');
        wrapper.id = 'pronunciation-diagnostics-section';
        wrapper.className = 'bg-white rounded-lg shadow-md p-6 mb-6';

        const header = document.createElement('div');
        header.className = 'flex flex-wrap items-baseline justify-between gap-2 mb-4';
        const title = document.createElement('h3');
        title.className = 'text-xl font-semibold text-gray-800';
        title.textContent = 'Your sound check';
        const badgeCount = document.createElement('span');
        badgeCount.className = 'text-sm text-gray-600';
        badgeCount.textContent = `${diagnostics.flagged_count || 0} sound(s) to listen to again`;
        header.append(title, badgeCount);
        wrapper.appendChild(header);

        const grid = document.createElement('div');
        grid.id = 'pronunciation-diagnostics-grid';
        grid.className = 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4';

        diagnostics.categories.forEach((cat) => {
            const card = document.createElement('div');
            card.className = 'rounded-lg border border-gray-200 p-4 flex flex-col justify-between bg-slate-50/50';
            card.setAttribute('data-category-id', cat.id);

            const top = document.createElement('div');
            const cardHeader = document.createElement('div');
            cardHeader.className = 'flex items-start justify-between gap-2 mb-1';
            const catTitle = document.createElement('h4');
            catTitle.className = 'text-base font-semibold text-gray-800';
            catTitle.textContent = cat.title;

            const meta = STATUS_BADGE_META[cat.status] || STATUS_BADGE_META.not_tested;
            const statusBadge = document.createElement('span');
            statusBadge.className = `shrink-0 rounded-full border px-2.5 py-0.5 text-xs sm:text-sm font-medium ${meta.className}`;
            statusBadge.textContent = meta.label;
            cardHeader.append(catTitle, statusBadge);

            const contrastEl = document.createElement('div');
            contrastEl.className = 'text-sm font-mono text-blue-700 mb-2';
            contrastEl.textContent = cat.contrast;

            const summaryEl = document.createElement('p');
            summaryEl.className = 'text-sm text-gray-600 mb-3';
            summaryEl.textContent = cat.summary;

            top.append(cardHeader, contrastEl, summaryEl);
            if (cat.description) {
                const tip = document.createElement('p');
                tip.className = 'text-base text-gray-700 mb-3';
                tip.textContent = cat.description;
                top.appendChild(tip);
            }
            card.appendChild(top);

            if (Array.isArray(cat.flagged_words) && cat.flagged_words.length > 0) {
                const wordsContainer = document.createElement('div');
                wordsContainer.className = 'flex flex-wrap gap-1.5 pt-2 border-t border-gray-200';

                cat.flagged_words.forEach((item) => {
                    const chipGroup = document.createElement('div');
                    const chipBorder = item.severity === 'red'
                        ? 'border-rose-300 bg-rose-50/40'
                        : 'border-amber-300 bg-white';
                    chipGroup.className = `inline-flex items-center rounded border ${chipBorder} overflow-hidden text-sm`;

                    const seekBtn = document.createElement('button');
                    seekBtn.type = 'button';
                    seekBtn.className = 'px-2.5 py-1 font-medium text-gray-800 hover:bg-amber-50 transition';
                    seekBtn.textContent = `${item.word} (/${item.target_phoneme}/)`;
                    seekBtn.title = item.student_feedback || 'Listen to this word again.';
                    seekBtn.addEventListener('click', () => {
                        this.disposeTrajectory?.seekTo?.(item.start_time, item.end_time, item.word);
                        if (Number.isInteger(item.error_index)) {
                            window.selectError?.(item.error_index);
                        }
                    });

                    const compareBtn = document.createElement('button');
                    compareBtn.type = 'button';
                    compareBtn.className = 'px-2 py-1 border-l border-amber-200 text-blue-600 hover:bg-blue-50 font-medium transition';
                    compareBtn.textContent = 'Compare →';
                    compareBtn.title = `Compare your "${item.word}" with the reference here`;
                    compareBtn.addEventListener('click', () => {
                        void this.reviewSyllable(
                            item.comparison_prompt || item.word,
                            item.start_time,
                            item.end_time,
                        );
                    });

                    chipGroup.append(seekBtn, compareBtn);
                    wordsContainer.appendChild(chipGroup);
                });

                card.appendChild(wordsContainer);
            }

            grid.appendChild(card);
        });

        wrapper.appendChild(grid);

        if (diagnostics.disclaimer) {
            const disclaimer = document.createElement('p');
            disclaimer.className = 'mt-4 text-sm text-gray-600';
            disclaimer.textContent = diagnostics.disclaimer;
            wrapper.appendChild(disclaimer);
        }

        return wrapper;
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
            if (result.success || result.status === 'partial') {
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
            } else {
                const errorCard = document.createElement('div');
                errorCard.className = 'bg-red-50 border border-red-200 rounded-lg p-6';
                const errorText = document.createElement('p');
                errorText.className = 'text-red-700';
                errorText.textContent = result.error || 'Analysis failed';
                errorCard.appendChild(errorText);
                feedbackContainer.replaceChildren(errorCard);
            }
        }

        const modelVersion = result.integration_meta?.model_version || 'r4';
        const parityStreamId = result.parity_stream_id || null;
        const parityCaptureEnabled = Boolean(parityStreamId);
        const workspace = document.getElementById('analysis-review');
        this.disposeTrajectory = showAnalysisTrajectory(workspace || feedbackContainer, result.ssl_trajectory, blob, {
            review: Boolean(workspace),
            targetText: result.target_text || this.targetTextInput?.value || '',
            alignment: result.alignment,
            onTime: (time) => {
                workspace?.querySelectorAll('[data-syllable-start]').forEach(node => {
                    node.classList.toggle('analysis-now', time >= Number(node.dataset.syllableStart) && time < Number(node.dataset.syllableEnd));
                });
                workspace?.querySelectorAll('[data-phoneme-start]').forEach(node => {
                    const start = Number(node.dataset.phonemeStart);
                    const end = Number(node.dataset.phonemeEnd);
                    node.classList.toggle('analysis-phoneme-now', time >= start && time <= end);
                });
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

export { IntercomRecorder };

if (typeof window !== 'undefined') {
    window.IntercomRecorder = IntercomRecorder;
}
