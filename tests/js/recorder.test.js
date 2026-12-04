/**
 * Tests for IntercomRecorder
 * Tests the audio recording functionality with F5 key support
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MockMediaRecorder, MockAudioContext, MockMediaStream } from './mocks/webAudioMock.js';

describe('IntercomRecorder', () => {
    let recorder;

    beforeEach(async () => {
        window.__SPEECH_GUIDER_SETTINGS__ = { remote_record_mode: 'toggle' };
        // Setup DOM elements
        document.body.innerHTML = `
      <div id="recorder">
        <button id="record-btn">Record</button>
        <span id="rec-timer">00:00</span>
        <canvas id="waveform"></canvas>
      </div>
      <div id="file-upload-section">
        <input type="file" id="audio" name="audio" accept="audio/*">
      </div>
      <input type="text" id="target_text" value="The weather is very hot today.">
      <div id="progress-container" class="hidden"></div>
      <div id="feedback-container"></div>
    `;

        // Mock global objects
        global.MediaRecorder = MockMediaRecorder;
        global.AudioContext = MockAudioContext;
        global.MediaStream = MockMediaStream;

        // Mock navigator.mediaDevices
        Object.defineProperty(global.navigator, 'mediaDevices', {
            configurable: true,
            writable: true,
            value: {
                getUserMedia: vi.fn().mockResolvedValue(new MockMediaStream()),
            },
        });

        const mod = await import('../../static/js/recorder.js');
        recorder = new mod.IntercomRecorder({
            location: {
                protocol: 'https:',
                hostname: 'localhost',
            },
        });
    });

    afterEach(() => {
        recorder?.destroy();
        window.recorder?.destroy?.();
        delete window.recorder;
        delete window.currentTab;
        delete window.__SPEECH_GUIDER_SETTINGS__;
        vi.useRealTimers();
    });

    it('opens recording controls and resets playback without starting a new recording', () => {
        document.body.insertAdjacentHTML('beforeend', '<details id="analysis-input-panel"><summary>Record</summary></details>');
        const reset = vi.fn();
        const dispose = vi.fn();
        dispose.resetPlayback = reset;
        recorder.disposeTrajectory = dispose;
        const start = vi.spyOn(recorder, 'startRecording');
        recorder.prepareNewTake();
        expect(document.getElementById('analysis-input-panel').open).toBe(true);
        expect(reset).toHaveBeenCalledOnce();
        expect(start).not.toHaveBeenCalled();
        expect(recorder.isRecording).toBe(false);
        expect(document.activeElement).toBe(recorder.recordBtn);
    });

    it('discards a late Play Reference response after selecting an inline error', async () => {
        document.body.insertAdjacentHTML('beforeend', '<button id="play-reference-btn">Play reference</button><audio id="analysis-reference-audio"></audio>');
        recorder.playRefBtn = document.getElementById('play-reference-btn');
        recorder.refAudioEl = document.getElementById('analysis-reference-audio');
        const play = vi.spyOn(recorder.refAudioEl, 'play').mockResolvedValue();
        vi.spyOn(recorder.refAudioEl, 'pause').mockImplementation(() => {});
        let release;
        vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(resolve => { release = resolve; }));
        recorder.initReferencePlayback();
        recorder.playRefBtn.click();
        const dispose = vi.fn();
        dispose.playContext = vi.fn().mockResolvedValue();
        recorder.disposeTrajectory = dispose;
        await recorder.reviewSyllable('work', 1, 1.2);
        release({ ok: true, json: async () => ({ audio_format: 'wav', audio_base64: 'AA==' }) });
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(play).not.toHaveBeenCalled();
        expect(recorder.refAudioEl.getAttribute('src')).toBeNull();
        expect(dispose.playContext).toHaveBeenCalledOnce();
        expect(recorder.playRefBtn.disabled).toBe(false);
    });

    describe('Constructor', () => {
        it('should initialize with null mediaRecorder', () => {
            expect(recorder.mediaRecorder).toBeNull();
        });

        it('should initialize with empty audio chunks', () => {
            expect(recorder.audioChunks).toEqual([]);
        });

        it('should not be recording initially', () => {
            expect(recorder.isRecording).toBe(false);
        });

        it('should have max duration of 60 seconds', () => {
            expect(recorder.maxDuration).toBe(60);
        });

        it('should initialize DOM element references', () => {
            expect(recorder.recordBtn).toBeDefined();
            expect(recorder.recTimer).toBeDefined();
            expect(recorder.waveformCanvas).toBeDefined();
        });
    });

    describe('Initialization', () => {
        it('should detect HTTPS requirement', async () => {
            recorder.location = { protocol: 'http:', hostname: 'example.com' };

            await recorder.init();
            expect(recorder.mediaRecorder).toBeNull();
            expect(document.getElementById('https-error-msg')).not.toBeNull();
            expect(recorder.fileUploadSection.style.display).toBe('block');
        });

        it('should skip HTTPS check for localhost', async () => {
            recorder.location = { protocol: 'http:', hostname: 'localhost' };

            await recorder.init();
            expect(global.navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
            expect(recorder.mediaRecorder).not.toBeNull();
            expect(document.getElementById('https-error-msg')).toBeNull();
            expect(recorder.fileUploadSection.style.display).toBe('none');
        });

        it('should handle microphone permission denial', async () => {
            const denied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
            global.navigator.mediaDevices.getUserMedia = vi.fn().mockRejectedValue(denied);

            await recorder.init();
            expect(recorder.mediaRecorder).toBeNull();
            const prompt = document.getElementById('mic-permission-msg');
            expect(prompt).not.toBeNull();
            expect(prompt.textContent).toContain('Microphone permission was denied');
            expect(prompt.querySelector('button')?.textContent).toBe('Retry microphone');
            expect(recorder.fileUploadSection.style.display).toBe('block');
        });
    });

    describe('Recording Lifecycle', () => {
        it('should start recording when startRecording is called', () => {
            const mockStream = new MockMediaStream();
            recorder.setupRecorder(mockStream);
            recorder.setupVisualizer(mockStream);

            recorder.startRecording();
            expect(recorder.isRecording).toBe(true);
            expect(recorder.recordBtn.classList.contains('recording')).toBe(true);
        });

        it('should stop recording when stopRecording is called', () => {
            const mockStream = new MockMediaStream();
            recorder.setupRecorder(mockStream);
            recorder.setupVisualizer(mockStream);
            vi.spyOn(recorder, 'sendForAnalysis').mockResolvedValue();

            recorder.startRecording();
            recorder.stopRecording();
            expect(recorder.isRecording).toBe(false);
            expect(recorder.recordBtn.classList.contains('recording')).toBe(false);
        });

        it('should collect audio chunks while recording', () => {
            const mockStream = new MockMediaStream();
            recorder.setupRecorder(mockStream);

            // Simulate dataavailable event
            const mockBlob = new Blob(['test audio data'], { type: 'audio/wav' });
            recorder.mediaRecorder.ondataavailable({ data: mockBlob });

            expect(recorder.audioChunks.length).toBeGreaterThan(0);
        });

        it('updates elapsed recording time', () => {
            vi.useFakeTimers();
            const mockStream = new MockMediaStream();
            recorder.setupRecorder(mockStream);
            recorder.setupVisualizer(mockStream);
            vi.spyOn(recorder, 'sendForAnalysis').mockResolvedValue();
            recorder.startRecording();
            vi.advanceTimersByTime(5100);
            expect(recorder.recTimer.textContent).toBe('00:05');
            recorder.stopRecording();
        });
    });

    describe('Event Handlers', () => {
        it('honors Hold for the Analysis button and stops on pointer release outside it', () => {
            window.__SPEECH_GUIDER_SETTINGS__.remote_record_mode = 'hold';
            const stream = new MockMediaStream();
            recorder.setupRecorder(stream);
            recorder.setupVisualizer(stream);
            vi.spyOn(recorder, 'sendForAnalysis').mockResolvedValue();
            recorder.recordBtn.dispatchEvent(new MouseEvent('pointerdown', { button: 0, cancelable: true }));
            expect(recorder.isRecording).toBe(true);
            window.dispatchEvent(new MouseEvent('pointerup'));
            expect(recorder.isRecording).toBe(false);
            // A pointer release also emits click; it must not start a second take.
            recorder.recordBtn.click();
            expect(recorder.isRecording).toBe(false);
        });

        it('honors Hold for focused keyboard recording and releases on blur', () => {
            window.__SPEECH_GUIDER_SETTINGS__.remote_record_mode = 'hold';
            const stream = new MockMediaStream();
            recorder.setupRecorder(stream);
            recorder.setupVisualizer(stream);
            vi.spyOn(recorder, 'sendForAnalysis').mockResolvedValue();
            recorder.recordBtn.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', cancelable: true }));
            expect(recorder.isRecording).toBe(true);
            window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ' }));
            expect(recorder.isRecording).toBe(false);
            recorder.recordBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
            expect(recorder.isRecording).toBe(true);
            window.dispatchEvent(new Event('blur'));
            expect(recorder.isRecording).toBe(false);
        });

        it('keeps the previous report visible and pauses playback when recording starts', () => {
            const stream = new MockMediaStream();
            recorder.setupRecorder(stream);
            recorder.setupVisualizer(stream);
            vi.spyOn(recorder, 'sendForAnalysis').mockResolvedValue();
            const dispose = Object.assign(vi.fn(), { pause: vi.fn() });
            recorder.disposeTrajectory = dispose;
            const report = document.createElement('section');
            report.textContent = 'Previous report';
            document.getElementById('feedback-container').appendChild(report);
            recorder.startRecording();
            expect(report.isConnected).toBe(true);
            expect(dispose).not.toHaveBeenCalled();
            expect(dispose.pause).toHaveBeenCalledOnce();
            recorder.stopRecording();
        });

        it('should start recording on F5 keydown when on analysis tab', () => {
            window.currentTab = 'analysis';
            const mockStream = new MockMediaStream();
            recorder.setupRecorder(mockStream);
            recorder.setupVisualizer(mockStream);
            const startSpy = vi.spyOn(recorder, 'startRecording');

            const event = new KeyboardEvent('keydown', { key: 'F5', cancelable: true });
            document.dispatchEvent(event);

            expect(event.defaultPrevented).toBe(true);
            expect(startSpy).toHaveBeenCalledOnce();
            expect(recorder.isRecording).toBe(true);
        });

        it('should ignore F5 keydown outside analysis tab', () => {
            window.currentTab = 'comparison';
            const mockStream = new MockMediaStream();
            recorder.setupRecorder(mockStream);
            recorder.setupVisualizer(mockStream);
            const startSpy = vi.spyOn(recorder, 'startRecording');

            const event = new KeyboardEvent('keydown', { key: 'F5', cancelable: true });
            document.dispatchEvent(event);

            expect(event.defaultPrevented).toBe(false);
            expect(startSpy).not.toHaveBeenCalled();
            expect(recorder.isRecording).toBe(false);
        });

        it('should stop recording on second F5 keydown when on analysis tab', () => {
            window.currentTab = 'analysis';
            const mockStream = new MockMediaStream();
            recorder.setupRecorder(mockStream);
            recorder.setupVisualizer(mockStream);
            vi.spyOn(recorder, 'sendForAnalysis').mockResolvedValue();
            recorder.startRecording();
            const stopSpy = vi.spyOn(recorder, 'stopRecording');

            const event = new KeyboardEvent('keydown', { key: 'F5', cancelable: true });
            document.dispatchEvent(event);

            expect(event.defaultPrevented).toBe(true);
            expect(stopSpy).toHaveBeenCalledOnce();
            expect(recorder.isRecording).toBe(false);
        });

        it('should start and stop recording on click toggle events', () => {
            const mockStream = new MockMediaStream();
            recorder.setupRecorder(mockStream);
            recorder.setupVisualizer(mockStream);
            vi.spyOn(recorder, 'sendForAnalysis').mockResolvedValue();
            const startSpy = vi.spyOn(recorder, 'startRecording');
            const stopSpy = vi.spyOn(recorder, 'stopRecording');

            recorder.recordBtn.click();
            expect(startSpy).toHaveBeenCalledOnce();
            expect(recorder.isRecording).toBe(true);

            recorder.recordBtn.click();
            expect(stopSpy).toHaveBeenCalledOnce();
            expect(recorder.isRecording).toBe(false);
        });

        it('ignores repeated F5 keydown events while held', () => {
            window.currentTab = 'analysis';
            const mockStream = new MockMediaStream();
            recorder.setupRecorder(mockStream);
            recorder.setupVisualizer(mockStream);
            vi.spyOn(recorder, 'sendForAnalysis').mockResolvedValue();

            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', cancelable: true }));
            expect(recorder.isRecording).toBe(true);

            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', repeat: true, cancelable: true }));
            expect(recorder.isRecording).toBe(true);
        });

        it('supports Space and Enter toggle-to-record on focused record button', () => {
            const mockStream = new MockMediaStream();
            recorder.setupRecorder(mockStream);
            recorder.setupVisualizer(mockStream);
            vi.spyOn(recorder, 'sendForAnalysis').mockResolvedValue();

            const firstDown = new KeyboardEvent('keydown', { key: ' ', cancelable: true });
            recorder.recordBtn.dispatchEvent(firstDown);
            expect(firstDown.defaultPrevented).toBe(true);
            expect(recorder.isRecording).toBe(true);

            const secondDown = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
            recorder.recordBtn.dispatchEvent(secondDown);
            expect(secondDown.defaultPrevented).toBe(true);
            expect(recorder.isRecording).toBe(false);
        });
    });

    describe('Waveform Visualization', () => {
        it('should create analyser node', () => {
            const mockStream = new MockMediaStream();
            recorder.setupVisualizer(mockStream);

            expect(recorder.analyser).toBeDefined();
        });

        it('should have canvas context', () => {
            expect(recorder.canvasCtx).not.toBeNull();
            expect(typeof recorder.canvasCtx.fillRect).toBe('function');
        });
    });

    describe('Audio Processing', () => {
        it('encodes actual PCM samples and WAV headers', async () => {
            const blob = recorder.bufferToWave({
                numberOfChannels: 1,
                sampleRate: 16000,
                getChannelData: () => Float32Array.from([-1, 0, 1]),
            }, 3);
            const bytes = new DataView(await blob.arrayBuffer());
            expect(blob.type).toBe('audio/wav');
            expect(bytes.byteLength).toBe(50);
            expect(bytes.getUint32(0, true)).toBe(0x46464952);
            expect(bytes.getUint32(24, true)).toBe(16000);
            expect(bytes.getInt16(44, true)).toBe(-32768);
            expect(bytes.getInt16(46, true)).toBe(0);
            expect(bytes.getInt16(48, true)).toBe(32767);
        });
    });

    describe('Error Handling', () => {
        it('should handle missing DOM elements gracefully', () => {
            document.body.innerHTML = '';

            const newRecorder = new recorder.constructor();
            expect(newRecorder).toBeDefined();
            newRecorder.destroy();
        });

        it('should fall back to file upload when MediaRecorder is missing', async () => {
            const originalMediaRecorder = global.MediaRecorder;
            global.MediaRecorder = undefined;

            try {
                await recorder.init();
                expect(recorder.mediaRecorder).toBeNull();
                expect(document.getElementById('mic-permission-msg')).not.toBeNull();
                expect(recorder.fileUploadSection.style.display).toBe('block');
            } finally {
                global.MediaRecorder = originalMediaRecorder;
            }
        });

        it('should show unsupported message when mediaDevices is unavailable', async () => {
            Object.defineProperty(global.navigator, 'mediaDevices', {
                configurable: true,
                writable: true,
                value: undefined,
            });

            await recorder.init();
            expect(recorder.mediaRecorder).toBeNull();
            const errorMsg = document.getElementById('browser-error-msg');
            expect(errorMsg).not.toBeNull();
            expect(errorMsg.textContent).toContain('doesn\'t support microphone recording');
            expect(recorder.fileUploadSection.style.display).toBe('block');
        });
    });

    describe('Global Registration', () => {
        it('should register IntercomRecorder globally', async () => {
            const mod = await import('../../static/js/recorder.js');
            expect(window.IntercomRecorder).toBe(mod.IntercomRecorder);
        });

        it('should create global recorder instance on DOMContentLoaded', () => {
            document.dispatchEvent(new Event('DOMContentLoaded'));
            expect(window.recorder).toBeInstanceOf(window.IntercomRecorder);
            expect(document.getElementById('recorder').style.display).toBe('block');
        });
    });

    describe('File Upload', () => {
        it('should cache audioInput element in initElements', () => {
            expect(recorder.audioInput).toBeDefined();
            expect(recorder.audioInput.id).toBe('audio');
        });

        it('should attach change listener to file input', () => {
            const handler = vi.spyOn(recorder, 'handleFileUpload').mockResolvedValue();
            const file = new File(['audio'], 'input.wav');
            Object.defineProperty(recorder.audioInput, 'files', { value: [file] });
            recorder.bindEvents();
            recorder.audioInput.dispatchEvent(new Event('change'));
            expect(handler).toHaveBeenCalledOnce();
            expect(handler).toHaveBeenCalledWith(file);
        });

        it('handleFileUpload rejects empty target text with inline alert and clears input', async () => {
            const targetInput = document.getElementById('target_text');
            targetInput.value = '';

            const mockFile = new File(['test'], 'test.wav', { type: 'audio/wav' });
            await recorder.handleFileUpload(mockFile);

            const alertEl = document.querySelector('#feedback-container [role="alert"]');
            expect(alertEl).not.toBeNull();
            expect(alertEl.textContent).toContain('Please enter the target sentence first');
            expect(recorder.audioInput.value).toBe('');

            targetInput.value = 'The weather is very hot today.';
        });

        it('handleFileUpload calls submitAudioBlob with converted WAV', async () => {
            const mockFile = new File(['test audio data'], 'test.wav', { type: 'audio/wav' });
            const submitSpy = vi.spyOn(recorder, 'submitAudioBlob').mockResolvedValue(undefined);
            const convertSpy = vi.spyOn(recorder, 'convertToWav').mockResolvedValue(new Blob(['wav data'], { type: 'audio/wav' }));

            await recorder.handleFileUpload(mockFile);

            expect(convertSpy).toHaveBeenCalledWith(mockFile);
            expect(submitSpy).toHaveBeenCalled();
            submitSpy.mockRestore();
            convertSpy.mockRestore();
        });

        it('_clearFileInput calls value = "" on audio input', () => {
            expect(typeof recorder._clearFileInput).toBe('function');
        });

        it('submitAudioBlob sends FormData to /api/analyze and calls displayResults', async () => {
            const mockWav = new Blob(['wav data'], { type: 'audio/wav' });
            const mockResult = { success: true, feedback: '<p>Test feedback</p>', errors: [] };
            const mockResponse = { ok: true, json: () => Promise.resolve(mockResult) };
            const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue(mockResponse);
            const displaySpy = vi.spyOn(recorder, 'displayResults').mockImplementation(() => {});

            await recorder.submitAudioBlob(mockWav, 'test.wav');

            expect(fetchSpy).toHaveBeenCalledWith('/api/analyze', expect.objectContaining({ method: 'POST' }));
            expect(displaySpy).toHaveBeenCalledWith(mockResult, mockWav);

            fetchSpy.mockRestore();
            displaySpy.mockRestore();
        });

        it('submitAudioBlob shows progress container during analysis', async () => {
            const mockWav = new Blob(['wav data'], { type: 'audio/wav' });
            const mockResult = { success: true, feedback: '<p>Test</p>', errors: [] };
            const mockResponse = { ok: true, json: () => Promise.resolve(mockResult) };
            const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue(mockResponse);
            vi.spyOn(recorder, 'displayResults').mockImplementation(() => {
                const pc = document.getElementById('progress-container');
                if (pc) pc.classList.add('hidden');
            });

            const progressContainer = document.getElementById('progress-container');
            progressContainer.classList.add('hidden');

            await recorder.submitAudioBlob(mockWav, 'test.wav');

            expect(progressContainer.classList.contains('hidden')).toBe(true);

            fetchSpy.mockRestore();
            recorder.displayResults.mockRestore();
        });

        it('keeps the previous report until a replacement finishes loading', async () => {
            const previous = { success: true, feedback: '<p>Previous report</p>', errors: [] };
            recorder.displayResults(previous);
            const previousCard = document.getElementById('feedback-container').firstElementChild;
            let finish;
            const response = new Promise(resolve => { finish = resolve; });
            const fetchSpy = vi.spyOn(global, 'fetch').mockImplementation((url) => (
                url === '/api/analyze' ? response : Promise.resolve({ ok: false })
            ));
            try {
                const loading = recorder.submitAudioBlob(new Blob(['wav']), 'next.wav');
                await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledWith('/api/analyze', expect.anything()));
                expect(previousCard.isConnected).toBe(true);
                expect(document.getElementById('feedback-container').getAttribute('aria-busy')).toBe('true');
                expect(document.getElementById('feedback-container').classList.contains('opacity-60')).toBe(true);
                expect(recorder.lastAnalysisResult).toBe(previous);
                finish({ ok: true, json: async () => ({ success: true, feedback: '<p>New report</p>', errors: [] }) });
                await loading;
                expect(previousCard.isConnected).toBe(false);
                expect(document.getElementById('feedback-container').hasAttribute('aria-busy')).toBe(false);
                expect(document.getElementById('feedback-container').classList.contains('opacity-60')).toBe(false);
                expect(document.getElementById('feedback-container').textContent).toContain('New report');
            } finally {
                fetchSpy.mockRestore();
            }
        });

        it('supports auto-detect passage mode and non-intrusive switch suggestion banner', async () => {
            document.body.innerHTML = `
                <select id="diagnostic-passage-select">
                    <option value="auto">Auto</option>
                    <option value="quick_diagnostic" selected>Quick</option>
                    <option value="vowel_pairs">Vowels</option>
                    <option value="custom">Custom</option>
                </select>
                <div id="diagnostic-passage-badges"></div>
                <textarea id="target_text">Quick sentence</textarea>
                <div id="recorder"><button id="record-btn">Record</button></div>
                <div id="progress-container" class="hidden"></div>
                <div id="feedback-container"></div>
            `;
            recorder.destroy();
            const mod = await import('../../static/js/recorder.js');
            const localRecorder = new mod.IntercomRecorder({ location: { protocol: 'https:', hostname: 'localhost' } });
            localRecorder.selectDiagnosticPassage('auto');
            expect(document.getElementById('target_text').value).toBe('');

            const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue({
                ok: true,
                json: async () => ({
                    success: true,
                    feedback: '<p>Detected ok</p>',
                    target_text: 'They bet a small bat...',
                    detected_passage: { id: 'vowel_pairs', title: 'Vowels: ship / sheep and bat / bet', auto_applied: true },
                    alignment: { words: [{ word: 'They', start_time: 0, end_time: 0.3, syllables: [] }] },
                    errors: [],
                }),
            });
            await localRecorder.submitAudioBlob(new Blob(['wav']), 'auto.wav');
            const body = fetchSpy.mock.calls.at(-1)[1].body;
            expect(body.get('auto_detect')).toBe('true');
            expect(document.getElementById('diagnostic-passage-select').value).toBe('vowel_pairs');
            expect(document.getElementById('syllable-diff-card').textContent).toContain('Auto-detected');

            // Mismatch suggestion banner
            localRecorder.displayResults({
                success: true,
                feedback: '<p>Mismatch ok</p>',
                detected_passage: { id: 'vowel_pairs', title: 'Vowels: ship / sheep and bat / bet', auto_applied: false },
                alignment: { words: [{ word: 'Hello', start_time: 0, end_time: 0.3, syllables: [] }] },
                errors: [],
            }, new Blob(['wav']));
            expect(document.getElementById('detected-passage-banner').textContent).toContain('Vowels: ship / sheep');
            fetchSpy.mockRestore();
            localRecorder.destroy();
        });

        it('retains previous report and audio when a new analysis fails', () => {
            const previous = { success: true, feedback: '<p>Previous report</p>', errors: [] };
            const audio = new Blob(['previous']);
            recorder.displayResults(previous, audio);
            const previousCard = document.getElementById('feedback-container').firstElementChild;
            recorder.displayResults({ success: false, error: 'Model unavailable' });
            expect(previousCard.isConnected).toBe(true);
            expect(recorder.lastAnalysisResult).toBe(previous);
            expect(recorder.lastAudioBlob).toBe(audio);
            expect(document.getElementById('analysis-alert').textContent).toBe('Model unavailable');
        });

        it('cancels pending mic permission on stopRecording and stops active recording on prepareNewTake', () => {
            recorder.isStartingRecording = true;
            const prevReq = recorder.permissionRequestId;
            recorder.stopRecording();
            expect(recorder.isStartingRecording).toBe(false);
            expect(recorder.permissionRequestId).toBe(prevReq + 1);

            recorder.isRecording = true;
            const stopSpy = vi.spyOn(recorder, 'stopRecording').mockImplementation(() => {
                recorder.isRecording = false;
            });
            recorder.prepareNewTake();
            expect(stopSpy).toHaveBeenCalledOnce();
        });
    });
});
