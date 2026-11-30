import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDisplayTrace, PARITY_SCHEMA, SVG_INPUT_KEYS } from '../../static/js/r5_display_trace.js';
import { showAnalysisTrajectory } from '../../static/js/analysis_trajectory.js';
import { initFeedbackExport } from '../../static/js/feedback_export.js';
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

describe('R5 parity telemetry & R6 intake frontend', () => {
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
        expect(att.path).toBe('r5_parity/analysis-student-001/display_frames.json');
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
                modelVersion: 'r5',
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

    it('renders parity attachment preview and submits parity + R6 intake fields from feedback modal', async () => {
        document.body.innerHTML = `
            <select id="diagnostic-passage-select"><option value="g2_block_a_codas" selected>Drill A</option></select>
            <textarea id="target_text">I walk to work as it's only a short trip.</textarea>
            <button type="button" data-dev-export-tab="analysis">Send to Developer</button>
            <div id="dev-feedback-modal" class="hidden">
                <span id="dev-feedback-tab-label"></span>
                <span id="dev-feedback-audio-badge"></span>
                <form id="dev-feedback-form">
                    <div id="dev-feedback-categories"></div>
                    <textarea id="dev-feedback-note"></textarea>
                    <input id="dev-feedback-include-parity" type="checkbox" />
                    <div id="dev-feedback-attachments-preview"></div>
                    <input id="dev-feedback-intake-enabled" type="checkbox" />
                    <input id="dev-feedback-intake-speaker" type="text" />
                    <input id="dev-feedback-intake-l1" type="text" value="Mandarin" />
                    <select id="dev-feedback-intake-mic"><option value="wireless_nr" selected>wireless_nr</option></select>
                    <select id="dev-feedback-intake-judgment"><option value="worth_cueing" selected>worth_cueing</option></select>
                    <select id="dev-feedback-intake-realization"><option value="deleted" selected>deleted</option></select>
                    <select id="dev-feedback-intake-animflag"><option value="missed_closure" selected>missed_closure</option></select>
                    <input id="dev-feedback-intake-perm-review" type="checkbox" checked />
                    <input id="dev-feedback-intake-perm-training" type="checkbox" />
                    <p id="dev-feedback-status"></p>
                    <button type="button" id="dev-feedback-cancel">Cancel</button>
                    <button type="submit" id="dev-feedback-submit">Save Packet</button>
                </form>
            </div>
        `;

        const displayTrace = createDisplayTrace({
            streamId: 'analysis-student-xyz',
            view: 'Analysis',
            side: 'student',
        });
        displayTrace.record({
            renderer: { contactExaggeration: { enabled: false } },
            input: Object.fromEntries(SVG_INPUT_KEYS.map((k) => [k, 0.4])),
            audioTimeS: 0.01,
            playbackRate: 1.0,
            selection: { left_center_sample: 160, right_center_sample: 160, alpha: 0 },
        });
        window.currentTab = 'analysis';
        window.recorder = {
            lastAudioBlob: new Blob(['wav'], { type: 'audio/wav' }),
            lastAnalysisResult: {
                status: 'complete',
                audio_quality: { clipping_detected: false, near_zero_frame_fraction: 0.0 },
            },
            getTelemetrySnapshot: () => ({
                prompt_id: 'g2_block_a_codas',
                contact_exaggeration: { enabled: false, showContactHighlight: false },
                playback_rate: 1.0,
                audio_quality: { clipping_detected: false },
                parityStreams: [{
                    stream_id: 'analysis-student-xyz',
                    view: 'Analysis',
                    side: 'student',
                    displayTrace,
                    displayMeta: { playback_rate: 1.0 },
                }],
            }),
        };

        const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
            ok: true,
            json: async () => ({
                success: true,
                folder_name: '20261129_analysis_123456',
                r6_intake: { recording_id: 'rec_001' },
            }),
        });

        initFeedbackExport();
        document.querySelector('[data-dev-export-tab="analysis"]').click();

        expect(document.getElementById('dev-feedback-include-parity').checked).toBe(true);
        expect(document.getElementById('dev-feedback-attachments-preview').textContent)
            .toContain('r5_parity/analysis-student-xyz/');

        document.getElementById('dev-feedback-intake-enabled').checked = true;
        document.getElementById('dev-feedback-intake-speaker').value = 'spk_09';
        document.getElementById('dev-feedback-form').dispatchEvent(new Event('submit', { cancelable: true }));

        await vi.waitFor(() => {
            expect(fetchSpy).toHaveBeenCalledOnce();
        });
        const [, opts] = fetchSpy.mock.calls[0];
        expect(opts.body.get('include_parity_trace')).toBe('true');
        expect(opts.body.has('parity_streams_json')).toBe(false);
        const attachment = opts.body.get('parity_streams_file');
        expect(attachment.name).toBe('parity_streams.json');
        const text = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsText(attachment);
        });
        const streams = JSON.parse(text);
        expect(streams[0].stream_id).toBe('analysis-student-xyz');
        expect(JSON.parse(streams[0].display_trace_json).frames).toHaveLength(1);
        const intake = JSON.parse(opts.body.get('intake_json'));
        expect(intake.speaker_id).toBe('spk_09');
        expect(intake.mic_profile).toBe('wireless_nr');
        expect(intake.listener_judgment).toBe('worth_cueing');
    });
});
