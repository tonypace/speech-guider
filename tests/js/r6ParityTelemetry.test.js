import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDisplayTrace, PARITY_SCHEMA, SVG_INPUT_KEYS } from '../../static/js/parity_display_trace.js';
import { showAnalysisTrajectory } from '../../static/js/analysis_trajectory.js';
import { isExact16kMonoPcm16Wav } from '../../static/js/recorder.js';

function make16kMonoPcm16WavBuffer(sampleCount = 320, sampleRate = 16000, channels = 1) {
    const dataBytes = sampleCount * channels * 2;
    const buffer = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buffer);
    view.setUint32(0, 0x52494646, false);
    view.setUint32(4, 36 + dataBytes, true);
    view.setUint32(8, 0x57415645, false);
    view.setUint32(12, 0x666d7420, false);
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * channels * 2, true);
    view.setUint16(32, channels * 2, true);
    view.setUint16(34, 16, true);
    view.setUint32(36, 0x64617461, false);
    view.setUint32(40, dataBytes, true);
    return buffer;
}

describe('R6 parity telemetry & R6 intake frontend', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
        window.__SPEECH_GUIDER_SETTINGS__ = {
            contact_enabled: true,
            parity_trace_enabled: true,
            microphone_label: 'Built-in Mic',
        };
        window.__SPEECH_GUIDER_TELEMETRY__ = {
            app_version: '1.0.0',
            app_commit: 'abc1234',
            renderer_sha256: 'e051b052',
        };
    });

    it('records finite display frames, enforces frame cap, and validates clock invariants', () => {
        const trace = createDisplayTrace({
            streamId: 'analysis-student-001',
            view: 'Analysis',
            side: 'student',
            maxFrames: 2,
        });
        const mockRenderer = {
            contactExaggeration: { enabled: true, lipFloor: 0.39 },
            $: (name) => ({ getAttribute: () => (name === 'jaw-group' ? 'translate(0, 5)' : null) }),
            _effectiveDegrees: () => ({ la: 0.2, ttcd: 0.4, tbcd: 0.5 }),
            geometrySnapshot: () => ({ tip: { gap: 1.0 }, body: { gap: 2.0 } }),
        };
        const input = Object.fromEntries(SVG_INPUT_KEYS.map((key, idx) => [key, (idx + 1) / 10]));

        trace.record({
            renderer: mockRenderer,
            input,
            audioTimeS: 0.01,
            playbackRate: 0.5,
            selection: { left_center_sample: 160, right_center_sample: 160, alpha: 0 },
        });
        trace.record({
            renderer: mockRenderer,
            input,
            audioTimeS: 0.03,
            playbackRate: 0.5,
            selection: { left_center_sample: 480, right_center_sample: 480, alpha: 0 },
        });
        trace.record({
            renderer: mockRenderer,
            input,
            audioTimeS: 0.05,
            playbackRate: 0.5,
            selection: { left_center_sample: 800, right_center_sample: 800, alpha: 0 },
        });

        expect(trace.count()).toBe(2);
        expect(trace.droppedCount()).toBe(1);
        const att = trace.attachment();
        expect(att.path).toBe('r6_parity/analysis-student-001/display_frames.json');
        const parsed = JSON.parse(att.text);
        expect(parsed.schema).toBe(PARITY_SCHEMA);
        expect(parsed.dropped_frames).toBe(1);
        expect(parsed.frames[0].jaw_transform).toBe('translate(0, 5)');

        expect(() => trace.record({
            renderer: mockRenderer,
            input: { ...input, lip_aperture: Number.NaN },
            audioTimeS: 0.01,
            playbackRate: 1,
            selection: { left_center_sample: 160, right_center_sample: 160, alpha: 0 },
        })).toThrow(/Incomplete SVG input/);
    });

    it('toggles contact exaggeration and sweeps all exact centers in analysis trajectory', () => {
        const container = document.createElement('div');
        const dispose = showAnalysisTrajectory(
            container,
            {
                frame_rate: 50,
                center_samples: [160, 480, 800],
                frames: [
                    { lip_aperture: 0.1, tongue_tip_constriction_degree: 0.35 },
                    { lip_aperture: 0.4, tongue_tip_constriction_degree: 0.5 },
                    { lip_aperture: 0.8, tongue_tip_constriction_degree: 0.9 },
                ],
            },
            null,
            {
                modelVersion: 'r6',
                parityStreamId: 'analysis-student-test',
                parityCaptureEnabled: true,
            },
        );

        expect(container.querySelector('input').type).toBe('range');
        const toggleBtn = container.querySelector('[data-exaggeration-toggle]');
        expect(toggleBtn.getAttribute('aria-checked')).toBe('false');
        expect(dispose.getContactExaggeration().enabled).toBe(false);

        toggleBtn.click();
        expect(toggleBtn.getAttribute('aria-checked')).toBe('true');
        expect(dispose.getContactExaggeration().enabled).toBe(true);
        toggleBtn.click();
        expect(toggleBtn.getAttribute('aria-checked')).toBe('false');
        expect(dispose.getContactExaggeration().enabled).toBe(false);

        const sweptCount = dispose.sweepExactCenters();
        expect(sweptCount).toBe(3);
        const parsed = JSON.parse(dispose.getDisplayTrace().attachment().text);
        expect(parsed.frames.map((f) => f.selection.left_center_sample)).toEqual([160, 480, 800]);
        expect(parsed.frames.every((f) => f.contact_exaggeration.enabled === false)).toBe(true);
        dispose();
    });

    it('detects exact 16kHz mono PCM16 WAVs and bypasses re-encoding in handleFileUpload', async () => {
        const exactBuf = make16kMonoPcm16WavBuffer(320, 16000, 1);
        const stereoBuf = make16kMonoPcm16WavBuffer(320, 16000, 2);
        expect(isExact16kMonoPcm16Wav(exactBuf)).toBe(true);
        expect(isExact16kMonoPcm16Wav(stereoBuf)).toBe(false);

        document.body.innerHTML = '<textarea id="target_text">Think about this thing.</textarea><input id="audio" type="file" />';
        const recorder = new IntercomRecorder();
        const convertSpy = vi.spyOn(recorder, 'convertToWav').mockResolvedValue(new Blob(['converted']));
        const submitSpy = vi.spyOn(recorder, 'submitAudioBlob').mockResolvedValue();

        const exactFile = new File([exactBuf], 'ffes0_001_val.wav', { type: 'audio/wav' });
        await recorder.handleFileUpload(exactFile);
        expect(convertSpy).not.toHaveBeenCalled();
        expect(submitSpy).toHaveBeenCalledWith(exactFile, 'ffes0_001_val.wav');

        const nonExactFile = new File([stereoBuf], 'stereo.wav', { type: 'audio/wav' });
        await recorder.handleFileUpload(nonExactFile);
        expect(convertSpy).toHaveBeenCalledWith(nonExactFile);
        recorder.destroy();
    });

    it('supports up to 3000 parity frames, deduplicates repeated trajectory renders, and hides parity controls in review mode', () => {
        expect(() => createDisplayTrace({
            streamId: 'analysis-student-cap',
            view: 'Analysis',
            side: 'student',
            maxFrames: 3000,
        })).not.toThrow();
        expect(() => createDisplayTrace({
            streamId: 'analysis-student-over',
            view: 'Analysis',
            side: 'student',
            maxFrames: 3001,
        })).toThrow(/Invalid diagnostic stream ID or frame limit/);

        const container = document.createElement('div');
        const dispose = showAnalysisTrajectory(
            container,
            {
                frame_rate: 50,
                center_samples: [160, 480],
                frames: [
                    { lip_aperture: 0.1, tongue_tip_constriction_degree: 0.35 },
                    { lip_aperture: 0.4, tongue_tip_constriction_degree: 0.5 },
                ],
            },
            null,
            {
                review: true,
                modelVersion: 'r6',
                parityStreamId: 'analysis-student-dedup',
                parityCaptureEnabled: true,
            },
        );
        expect(container.querySelector('[data-parity-sweep]')).toBeNull();
        expect(dispose.getDisplayTrace().count()).toBe(1);
        // Repeated slider input on frame 0 should not duplicate trace entry
        const slider = container.querySelector('input');
        slider.value = '0';
        slider.dispatchEvent(new Event('input'));
        expect(dispose.getDisplayTrace().count()).toBe(1);
        dispose();
    });

});
