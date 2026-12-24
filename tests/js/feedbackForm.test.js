import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initFeedbackExport } from '../../static/js/feedback_export.js';
import { readSelections } from '../../static/js/feedback_form.js';
import { createDisplayTrace, SVG_INPUT_KEYS } from '../../static/js/parity_display_trace.js';

const template = readFileSync(resolve('app/templates/index.html'), 'utf8');
const defaults = () => ({
    speaker_id: 'spk_001', grade: '', level: '', chatty: false,
    speaker: { gender: '', l1: 'mandarin', mask: false, shy: false, distant: false },
    judgment: '', atonal: false, metronome: false, finals: [], sounds: [], fluency: [],
    mic: 'device_builtin', missed_contacts: [], spurious_contacts: [], lat_flutter: false,
    animation_other: false, animation_note: '', not_for_training: true,
});
let preferences, fetchMock, posted;
const input = (name, value) => document.querySelector(`[name="${name}"]${value ? `[value="${value}"]` : ''}`);
const fields = () => document.getElementById('dev-feedback-fields');
const open = async () => {
    document.querySelector('[data-dev-export-tab]').click();
    await vi.waitFor(() => expect(fields().disabled).toBe(false));
};
const fileText = blob => new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(blob); });

beforeEach(() => {
    const parsed = new DOMParser().parseFromString(template, 'text/html');
    document.body.innerHTML = `<button data-dev-export-tab="analysis">Report</button><textarea id="target_text">Changed target</textarea>${parsed.getElementById('dev-feedback-modal').outerHTML}`;
    preferences = { selections: defaults(), speakers: {}, next_speaker_number: 1 };
    posted = [];
    window.recorder = null;
    fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
        if (url === '/api/feedback-preferences' && options?.method === 'PUT') preferences.selections = JSON.parse(options.body);
        if (url === '/api/export-feedback') {
            posted.push(options.body);
            const labels = JSON.parse(options.body.get('report_json'));
            preferences.speakers[labels.speaker_id] = labels.speaker;
            preferences.next_speaker_number++;
            preferences.selections = { ...labels, speaker_id: `spk_${String(preferences.next_speaker_number).padStart(3, '0')}` };
        }
        const data = structuredClone(preferences);
        return { ok: true, json: async () => url === '/api/export-feedback' ? { preferences: data } : data };
    });
    initFeedbackExport();
});
afterEach(async () => {
    document.getElementById('dev-feedback-cancel')?.click();
    await new Promise(done => setTimeout(done, 0));
    vi.restoreAllMocks();
});

describe('classroom report controls', () => {
    it('uses one dropdown, exclusive groups, repeatable bulk actions, and individual issue overrides', async () => {
        await open();
        expect(fields().querySelectorAll('select')).toHaveLength(1);
        expect(input('not_for_training').checked).toBe(true);
        input('grade', 'G7').click(); input('level', 'B').click();
        input('l1', 'english').click(); input('l1', 'other').click();
        expect(input('l1', 'english').checked).toBe(false);
        input('judgment', 'weak').click();
        expect(readSelections(fields()).fluency).toEqual(['hesitation', 'pause', 'repeat']);
        expect(readSelections(fields()).finals).toEqual(['td', 'k', 's', 'r']);
        input('finals', 'k').click();
        expect(readSelections(fields()).finals).not.toContain('k');
        input('judgment', 'weak').click();
        expect(readSelections(fields()).finals).toContain('k');
        input('missed_contacts', 'k').click();
        input('judgment', 'strong').click();
        const strong = readSelections(fields());
        expect(strong.finals).toEqual([]); expect(strong.fluency).toEqual([]);
        expect(strong.missed_contacts).toEqual(['k']); expect(strong.grade).toBe('G7');
        input('fluency', 'pause').click();
        expect(input('judgment', 'strong').checked).toBe(false);
        input('animation', 'animation_other').click();
        expect(document.querySelector('.report-other').classList.contains('hidden')).toBe(false);
    });

    it('opens from a Speech Diff report button added after initialization', async () => {
        document.querySelector('[data-dev-export-tab]').remove();
        document.body.insertAdjacentHTML('beforeend', '<button data-dev-export-tab="analysis">Send to Developer</button>');
        await open();
        expect(document.getElementById('dev-feedback-modal').classList.contains('hidden')).toBe(false);
    });

    it('restores a selected speaker and retains other selections on close/reopen', async () => {
        preferences.speakers.spk_009 = { gender: 'female', l1: 'other', mask: true, shy: true, distant: false };
        preferences.next_speaker_number = 10;
        preferences.selections.speaker_id = 'spk_010';
        await open();
        input('grade', 'G11').click();
        input('speaker_id').value = 'spk_009';
        input('speaker_id').dispatchEvent(new Event('change', { bubbles: true }));
        expect(readSelections(fields()).speaker).toEqual(preferences.speakers.spk_009);
        expect([...input('speaker_id').options].map(option => option.value)).toContain('spk_010');
        document.getElementById('dev-feedback-cancel').click();
        await open();
        expect(readSelections(fields()).grade).toBe('G11');
        expect(readSelections(fields()).speaker_id).toBe('spk_009');
    });

    it('automatically attaches full data and display traces, then advances only on success', async () => {
        const displayTrace = createDisplayTrace({ streamId: 'analysis-student-xyz', view: 'Analysis', side: 'student' });
        displayTrace.record({ input: Object.fromEntries(SVG_INPUT_KEYS.map(key => [key, .4])), audioTimeS: .01, playbackRate: 1, selection: { left_center_sample: 160, right_center_sample: 160, alpha: 0 } });
        window.recorder = { lastAudioBlob: new Blob(['wav']), lastAnalysisResult: { target_text: 'Original target', ssl_trajectory: { frames: [{ lip_aperture: .3 }] } }, getTelemetrySnapshot: () => ({ reference: { frames: [{ lip_aperture: .2 }], audio_base64: 'AAA=' }, parityStreams: [{ stream_id: 'analysis-student-xyz', displayTrace }] }) };
        await open();
        input('mic', 'wireless_raw').click();
        document.getElementById('dev-feedback-form').requestSubmit();
        await vi.waitFor(() => expect(posted).toHaveLength(1));
        await vi.waitFor(() => expect(input('speaker_id').value).toBe('spk_002'));
        const body = posted[0];
        expect(body.get('include_parity_trace')).toBe('true');
        expect(body.get('audio')).not.toBeNull();
        expect(body.get('target_text')).toBe('Original target');
        expect(body.get('payload_json')).toBeNull();
        const data = JSON.parse(await fileText(body.get('payload_file')));
        expect(data.analysis.ssl_trajectory.frames).toHaveLength(1);
        expect(data.reference.audio_base64).toBe('AAA=');
        const streams = JSON.parse(await fileText(body.get('parity_streams_file')));
        expect(JSON.parse(streams[0].display_trace_json).frames).toHaveLength(1);
        expect(JSON.parse(body.get('report_json')).mic).toBe('wireless_raw');
        expect(readSelections(fields()).mic).toBe('wireless_raw');
    });

    it('preserves speaker number, notes, and selections after a failed save', async () => {
        await open();
        document.getElementById('dev-feedback-note').value = 'Keep this observation';
        fetchMock.mockImplementation(async url => ({ ok: url !== '/api/export-feedback', json: async () => url === '/api/export-feedback' ? { detail: 'Disk full' } : preferences }));
        document.getElementById('dev-feedback-form').requestSubmit();
        await vi.waitFor(() => expect(document.getElementById('dev-feedback-status').textContent).toContain('Disk full'));
        expect(input('speaker_id').value).toBe('spk_001');
        expect(document.getElementById('dev-feedback-note').value).toBe('Keep this observation');
        expect(document.getElementById('dev-feedback-submit').disabled).toBe(false);
    });

    it('surfaces non-JSON HTTP 500 errors cleanly and avoids bricking when preferences is null', async () => {
        await open();
        fetchMock.mockImplementationOnce(async () => ({
            ok: false,
            status: 500,
            json: async () => { throw new SyntaxError('Unexpected token I'); },
        }));
        document.getElementById('dev-feedback-form').requestSubmit();
        await vi.waitFor(() => expect(document.getElementById('dev-feedback-status').textContent).toContain('Server error (HTTP 500)'));
        expect(document.getElementById('dev-feedback-submit').disabled).toBe(false);

        fetchMock.mockImplementationOnce(async () => ({
            ok: true,
            json: async () => ({ success: true, preferences: null }),
        }));
        document.getElementById('dev-feedback-form').requestSubmit();
        await vi.waitFor(() => expect(document.getElementById('dev-feedback-status').textContent).toContain('Saved spk_001'));
    });

    it('supports keyboard arrow-key change events on judgment radios and prevents duplicate controls on re-init', async () => {
        await open();
        const weak = input('judgment', 'weak');
        const strong = input('judgment', 'strong');

        // Simulate keyboard arrow selection firing 'change' without 'click'
        weak.checked = true;
        weak.dispatchEvent(new Event('change', { bubbles: true }));
        expect(readSelections(fields()).finals).toEqual(['td', 'k', 's', 'r']);
        expect(readSelections(fields()).fluency).toEqual(['hesitation', 'pause', 'repeat']);

        strong.checked = true;
        strong.dispatchEvent(new Event('change', { bubbles: true }));
        expect(readSelections(fields()).finals).toEqual([]);
        expect(readSelections(fields()).fluency).toEqual([]);

        // Re-initializing feedback export must not duplicate radio/checkbox controls
        initFeedbackExport();
        expect(fields().querySelectorAll('select')).toHaveLength(1);
    });
});
