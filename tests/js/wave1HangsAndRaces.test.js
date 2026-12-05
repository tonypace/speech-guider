import { afterEach, describe, expect, it, vi } from 'vitest';
import { convertAudioToWav } from '../../static/js/audio_conversion.js';
import { openAnalysisProgress } from '../../static/js/analysis_progress.js';
import { IntercomRecorder } from '../../static/js/recorder.js';
import { AnalysisReferencePlayer } from '../../static/js/analysis_reference_player.js';
import { MockAudioContext, MockMediaRecorder, MockMediaStream } from './mocks/webAudioMock.js';

describe('Wave 1 hang & race hardening', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        document.body.innerHTML = '';
    });

    it('uses OfflineAudioContext for decode and times out hung decodeAudioData', async () => {
        vi.useFakeTimers();
        const decodeAudioData = vi.fn(() => new Promise(() => {}));
        const offlineCtor = vi.fn(function () {
            this.decodeAudioData = decodeAudioData;
        });
        vi.stubGlobal('OfflineAudioContext', offlineCtor);
        const encode = vi.fn();

        const promise = convertAudioToWav(
            { arrayBuffer: async () => new ArrayBuffer(8) },
            16000,
            encode,
            { timeoutMs: 25 },
        );
        const caught = promise.catch((err) => err);
        await vi.advanceTimersByTimeAsync(30);
        const err = await caught;
        expect(err).toBeInstanceOf(Error);
        expect(err.message).toMatch(/timed out/i);
        expect(offlineCtor).toHaveBeenCalledWith(1, 1, 16000);
        expect(encode).not.toHaveBeenCalled();
    });

    it('closes EventSource after repeated connection errors', async () => {
        const handlers = {};
        const close = vi.fn();
        const Source = vi.fn(function (url) {
            this.url = url;
            this.readyState = 1;
            this.close = close;
            this.addEventListener = (name, fn) => {
                handlers[name] = fn;
            };
        });
        Source.CLOSED = 2;
        vi.stubGlobal('EventSource', Source);
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ job_id: 'job-err' }),
        }));

        const progress = await openAnalysisProgress(vi.fn());
        expect(progress).not.toBeNull();
        handlers.error();
        handlers.error();
        expect(close).not.toHaveBeenCalled();
        handlers.error();
        expect(close).toHaveBeenCalledOnce();
    });

    it('separates passive init, alerts on empty chunks, recovers from start() throw, and runs onstop watchdog', async () => {
        vi.useFakeTimers();
        document.body.innerHTML = `
            <textarea id="target_text">Hello world</textarea>
            <div id="recorder">
                <button id="record-btn"><span class="btn-text">Hold to Record</span></button>
                <span id="rec-timer">00:00</span>
                <canvas id="waveform"></canvas>
            </div>
            <div id="progress-container" class="hidden"><div id="progress-bar"></div><span id="progress-text"></span></div>
            <div id="feedback-container"></div>
        `;
        vi.stubGlobal('MediaRecorder', MockMediaRecorder);
        vi.stubGlobal('AudioContext', MockAudioContext);

        window.__SPEECH_GUIDER_SETTINGS__ = { microphone_enabled: false };
        const rec = new IntercomRecorder({ location: { protocol: 'https:', hostname: 'localhost' } });
        await rec.init();
        expect(rec.initPromise).toBeNull();
        expect(rec.isInitializing).toBe(false);
        expect(rec.isStartingRecording).toBe(false);

        // Start throw rolls back cleanly
        window.__SPEECH_GUIDER_SETTINGS__ = { microphone_enabled: true };
        const stream = new MockMediaStream([{ stop: vi.fn(), readyState: 'live', kind: 'audio', addEventListener: vi.fn(), removeEventListener: vi.fn() }]);
        navigator.mediaDevices = { getUserMedia: vi.fn().mockResolvedValue(stream) };
        await rec.init();
        vi.spyOn(rec.mediaRecorder, 'start').mockImplementation(() => {
            throw new Error('NotAllowedError');
        });
        rec.startRecording();
        expect(rec.isRecording).toBe(false);

        // Empty chunks shows alert cleanly
        await rec.sendForAnalysis([]);
        expect(document.getElementById('analysis-alert')?.textContent).toMatch(/No audio/i);

        // Watchdog triggers if onstop never fires
        await rec.init();
        vi.spyOn(rec.mediaRecorder, 'stop').mockImplementation(() => {});
        const submitSpy = vi.spyOn(rec, 'sendForAnalysis').mockResolvedValue();
        rec.startRecording();
        expect(rec.isRecording).toBe(true);
        rec.audioChunks.push(new Blob(['wav']));
        rec.stopRecording();
        expect(rec.isStopping).toBe(true);
        await vi.advanceTimersByTimeAsync(2600);
        expect(rec.isStopping).toBe(false);
        expect(submitSpy).toHaveBeenCalledOnce();

        rec.destroy();
        delete window.__SPEECH_GUIDER_SETTINGS__;
    });

    it('preserves Cancel preparation text on pause while pending in AnalysisReferencePlayer', () => {
        document.body.innerHTML = `<section><audio src="blob:s"></audio>
            <select><option value="0.5">0.5</option></select><button data-reference-tract></button>
            <button data-review-play>Cancel preparation</button>
            <button data-review-voice="silent"></button><button data-review-voice="you"></button><button data-review-voice="reference"></button>
            <p data-review-context></p><p data-review-cue></p><p data-review-target></p><p data-review-heard></p><p data-review-moment></p><p data-review-status></p></section>`;
        const section = document.querySelector('section');
        const audio = section.querySelector('audio');
        const player = new AnalysisReferencePlayer(section, audio, section.querySelector('select'), {
            targetText: 'Hello',
            studentBlob: new Blob(['x']),
            alignment: { total_duration: 1, words: [] },
            contactExaggeration: { enabled: false },
        });
        player.pending = true;
        audio.dispatchEvent(new Event('pause'));
        expect(section.querySelector('[data-review-play]').textContent).toBe('Cancel preparation');
        player.destroy();
    });
});
