import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    PresenterRemoteController,
    formatRemoteKeyLabel,
    normalizeRemoteKey,
} from '../../static/js/remote_controller.js';

describe('PresenterRemoteController', () => {
    let controller;

    beforeEach(() => {
        document.body.innerHTML = `
            <div id="feedback-container">
                <div data-playback>
                    <audio src="blob:test"></audio>
                    <select>
                        <option value="0.3">0.3x</option>
                        <option value="0.5" selected>0.5x</option>
                        <option value="0.75">0.75x</option>
                        <option value="1">1x</option>
                    </select>
                </div>
            </div>
            <select id="comparison-speed">
                <option value="0.25">0.25x</option>
                <option value="0.5" selected>0.5x</option>
                <option value="1">1x</option>
            </select>
            <textarea id="target_text">Hello</textarea>
            <input id="scrub-range" type="range" min="0" max="100" value="0">
            <input id="link-check" type="checkbox">
        `;
        window.currentTab = 'analysis';
        window.__SPEECH_GUIDER_SETTINGS__ = {
            remote_enabled: true,
            remote_record_mode: 'toggle',
            remote_bindings: {
                record: 'PageDown',
                play_pause: 'PageUp',
                speed_up: 'AudioVolumeUp',
                speed_down: 'AudioVolumeDown',
            },
        };
        controller = new PresenterRemoteController();
    });

    afterEach(() => {
        controller?.destroy();
        delete window.recorder;
        delete window.prosodyLabRecorder;
        delete window.comparisonLab;
        delete window.currentTab;
        delete window.__SPEECH_GUIDER_SETTINGS__;
        delete window.__TAURI_INTERNALS__;
        vi.restoreAllMocks();
    });

    it('normalizes and formats keyboard and hardware media keys', () => {
        expect(normalizeRemoteKey({ key: ' ' })).toBe('Space');
        expect(normalizeRemoteKey({ key: 'B' })).toBe('b');
        expect(normalizeRemoteKey({ key: 'Shift' })).toBe('');
        expect(normalizeRemoteKey('AudioVolumeUp')).toBe('AudioVolumeUp');

        expect(formatRemoteKeyLabel('')).toBe('Not assigned');
        expect(formatRemoteKeyLabel('AudioVolumeUp')).toBe('Volume Up');
        expect(formatRemoteKeyLabel('AudioVolumeDown')).toBe('Volume Down');
        expect(formatRemoteKeyLabel('PageDown')).toBe('Page Down');
        expect(formatRemoteKeyLabel('b')).toBe('B');
    });

    it('toggles recording across Analysis, Prosody Lab, and Comparison Lab in toggle mode', () => {
        const analysisRec = {
            isRecording: false,
            startRecording: vi.fn(() => { analysisRec.isRecording = true; }),
            stopRecording: vi.fn(() => { analysisRec.isRecording = false; }),
        };
        const prosodyRec = {
            isRecording: false,
            startRecording: vi.fn(() => { prosodyRec.isRecording = true; }),
            stopRecording: vi.fn(() => { prosodyRec.isRecording = false; }),
        };
        const compRec = {
            isRecording: false,
            startRecording: vi.fn(() => { compRec.isRecording = true; }),
            stopRecording: vi.fn(() => { compRec.isRecording = false; }),
        };
        window.recorder = analysisRec;
        window.prosodyLabRecorder = prosodyRec;
        window.comparisonLab = compRec;

        // Analysis toggle on / off
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', cancelable: true }));
        expect(analysisRec.startRecording).toHaveBeenCalledOnce();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', cancelable: true }));
        expect(analysisRec.stopRecording).toHaveBeenCalledOnce();

        // Prosody toggle
        window.currentTab = 'prosody';
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', cancelable: true }));
        expect(prosodyRec.startRecording).toHaveBeenCalledOnce();

        // Comparison toggle
        window.currentTab = 'comparison';
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', cancelable: true }));
        expect(compRec.startRecording).toHaveBeenCalledOnce();
    });

    it('starts on keydown and stops on keyup or blur in hold mode', () => {
        window.__SPEECH_GUIDER_SETTINGS__.remote_record_mode = 'hold';
        const analysisRec = {
            isRecording: false,
            startRecording: vi.fn(() => { analysisRec.isRecording = true; }),
            stopRecording: vi.fn(() => { analysisRec.isRecording = false; }),
        };
        window.recorder = analysisRec;

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', cancelable: true }));
        expect(analysisRec.startRecording).toHaveBeenCalledOnce();
        document.dispatchEvent(new KeyboardEvent('keyup', { key: 'PageDown', cancelable: true }));
        expect(analysisRec.stopRecording).toHaveBeenCalledOnce();

        // Release on blur if keyup is missed
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', cancelable: true }));
        expect(analysisRec.isRecording).toBe(true);
        window.dispatchEvent(new Event('blur'));
        expect(analysisRec.stopRecording).toHaveBeenCalledTimes(2);
    });

    it.each(['Tab', 'PageDown'])('keeps recording across short %s pulses in Toggle mode', (key) => {
        window.__SPEECH_GUIDER_SETTINGS__.remote_bindings.record = key;
        const recorder = {
            isRecording: false,
            startRecording: vi.fn(() => { recorder.isRecording = true; }),
            stopRecording: vi.fn(() => { recorder.isRecording = false; }),
        };
        window.recorder = recorder;
        const input = document.getElementById('target_text');
        const pulse = () => {
            const down = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
            input.dispatchEvent(down);
            input.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
            expect(down.defaultPrevented).toBe(true);
        };
        pulse();
        expect(recorder.isRecording).toBe(true);
        expect(recorder.stopRecording).not.toHaveBeenCalled();
        pulse();
        expect(recorder.isRecording).toBe(false);
        expect(recorder.stopRecording).toHaveBeenCalledOnce();
    });

    it('cancels pending microphone permission when Hold is released', () => {
        window.__SPEECH_GUIDER_SETTINGS__.remote_record_mode = 'hold';
        const recorder = {
            isStartingRecording: false,
            startRecording: vi.fn(() => { recorder.isStartingRecording = true; }),
            stopRecording: vi.fn(() => { recorder.isStartingRecording = false; }),
        };
        window.comparisonLab = recorder;
        window.currentTab = 'comparison';
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown' }));
        document.dispatchEvent(new KeyboardEvent('keyup', { key: 'PageDown' }));
        expect(recorder.stopRecording).toHaveBeenCalledOnce();
        expect(recorder.isStartingRecording).toBe(false);
    });

    it('steps playback speed with Volume Up / Volume Down via native media-key events', () => {
        const analysisSelect = document.querySelector('#feedback-container [data-playback] select');
        const changeSpy = vi.fn();
        analysisSelect.addEventListener('change', changeSpy);

        window.dispatchEvent(new CustomEvent('speechguider:mediakey', {
            detail: { key: 'AudioVolumeUp', type: 'keydown', repeat: false },
        }));
        expect(analysisSelect.value).toBe('0.75');
        expect(changeSpy).toHaveBeenCalledOnce();

        window.dispatchEvent(new CustomEvent('speechguider:mediakey', {
            detail: { key: 'AudioVolumeDown', type: 'keydown', repeat: false },
        }));
        expect(analysisSelect.value).toBe('0.5');

        // Also works in Comparison Lab
        window.currentTab = 'comparison';
        const compSelect = document.getElementById('comparison-speed');
        window.dispatchEvent(new CustomEvent('speechguider:mediakey', {
            detail: { key: 'AudioVolumeUp', type: 'keydown', repeat: false },
        }));
        expect(compSelect.value).toBe('1');
    });

    it('toggles Analysis audio playback on play_pause key', () => {
        const audio = document.querySelector('#feedback-container audio');
        let paused = true;
        Object.defineProperty(audio, 'paused', { configurable: true, get: () => paused });
        Object.defineProperty(audio, 'ended', { configurable: true, get: () => false });
        const playSpy = vi.spyOn(audio, 'play').mockImplementation(() => {
            paused = false;
            return Promise.resolve();
        });
        const pauseSpy = vi.spyOn(audio, 'pause').mockImplementation(() => {
            paused = true;
        });

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', cancelable: true }));
        expect(playSpy).toHaveBeenCalledOnce();

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', cancelable: true }));
        expect(pauseSpy).toHaveBeenCalledOnce();
    });

    it('captures native media keys and Escape cancellation in learning mode and syncs Tauri IPC', async () => {
        const invoke = vi.fn().mockResolvedValue({ supported: true, permission_granted: true, tap_active: true });
        window.__TAURI_INTERNALS__ = { invoke };

        const learned = vi.fn();
        controller.setLearningCallback(learned);
        expect(invoke).toHaveBeenCalledWith('set_media_key_capture', {
            learning: true,
            boundKeys: ['AudioVolumeUp', 'AudioVolumeDown'],
        });

        window.dispatchEvent(new CustomEvent('speechguider:mediakey', {
            detail: { key: 'AudioVolumeUp', type: 'keydown', repeat: false },
        }));
        expect(learned).toHaveBeenCalledWith({ key: 'AudioVolumeUp', label: 'Volume Up' });

        const cancelled = vi.fn();
        controller.setLearningCallback(cancelled);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
        expect(cancelled).toHaveBeenCalledWith({ cancelled: true });
    });

    it('ignores printable keys while typing in text inputs, but allows non-typing presenter keys like Tab', () => {
        const analysisRec = {
            isRecording: false,
            startRecording: vi.fn(() => { analysisRec.isRecording = true; }),
            stopRecording: vi.fn(() => { analysisRec.isRecording = false; }),
        };
        window.recorder = analysisRec;
        window.__SPEECH_GUIDER_SETTINGS__.remote_bindings.record = 'Tab';
        window.__SPEECH_GUIDER_SETTINGS__.remote_bindings.play_pause = 'b';
        const textarea = document.getElementById('target_text');
        const audio = document.querySelector('#feedback-container audio');
        const playSpy = vi.spyOn(audio, 'play').mockResolvedValue();

        // Printable 'b' inside textarea should NOT trigger play_pause
        const bEvent = new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true });
        textarea.dispatchEvent(bEvent);
        expect(playSpy).not.toHaveBeenCalled();
        expect(bEvent.defaultPrevented).toBe(false);

        // Non-typing 'Tab' bound to record SHOULD trigger recording and prevent default Tab navigation
        const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
        textarea.dispatchEvent(tabEvent);
        expect(analysisRec.startRecording).toHaveBeenCalledOnce();
        expect(tabEvent.defaultPrevented).toBe(true);

        // Pressing 'Tab' again stops recording
        const tabStopEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
        textarea.dispatchEvent(tabStopEvent);
        expect(analysisRec.stopRecording).toHaveBeenCalledOnce();
        expect(tabStopEvent.defaultPrevented).toBe(true);
    });

    it('fires bound remote keys when focus is on range sliders, checkboxes, or selects, and yields on Settings tab', () => {
        const analysisRec = {
            isRecording: false,
            startRecording: vi.fn(() => { analysisRec.isRecording = true; }),
            stopRecording: vi.fn(() => { analysisRec.isRecording = false; }),
        };
        window.recorder = analysisRec;
        window.__SPEECH_GUIDER_SETTINGS__.remote_bindings.record = 'b';

        document.getElementById('scrub-range').dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true }));
        expect(analysisRec.startRecording).toHaveBeenCalledOnce();

        document.getElementById('link-check').dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true }));
        expect(analysisRec.stopRecording).toHaveBeenCalledOnce();

        document.getElementById('comparison-speed').dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true }));
        expect(analysisRec.startRecording).toHaveBeenCalledTimes(2);

        // On Settings tab, bound keys are not hijacked (except during learning mode)
        window.currentTab = 'settings';
        const settingsEvent = new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true });
        document.dispatchEvent(settingsEvent);
        expect(settingsEvent.defaultPrevented).toBe(false);
    });

    it('yields presenter keys while feedback modal is open, routes Analysis play_pause to review play, and stops active Prosody playback', () => {
        const analysisRec = {
            isRecording: false,
            startRecording: vi.fn(),
            stopRecording: vi.fn(),
        };
        window.recorder = analysisRec;

        // While feedback modal is open, Tab must not start recording.
        document.body.classList.add('feedback-open');
        const modalTab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
        document.dispatchEvent(modalTab);
        expect(analysisRec.startRecording).not.toHaveBeenCalled();
        expect(modalTab.defaultPrevented).toBe(false);
        document.body.classList.remove('feedback-open');

        // Analysis review mode routes play_pause to [data-review-play] instead of raw audio.play().
        const reviewBtn = document.createElement('button');
        reviewBtn.setAttribute('data-review-play', '');
        const reviewClick = vi.fn();
        reviewBtn.addEventListener('click', reviewClick);
        document.getElementById('feedback-container').appendChild(reviewBtn);

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', cancelable: true }));
        expect(reviewClick).toHaveBeenCalledOnce();

        // Prosody Timing Review stops active audioPlayer when isPlaying is true.
        window.currentTab = 'prosody';
        const stopAllAudio = vi.fn();
        window.prosodyLabRecorder = {
            audioPlayer: { isPlaying: true },
            stopAllAudio,
        };
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', cancelable: true }));
        expect(stopAllAudio).toHaveBeenCalledOnce();
    });
});
