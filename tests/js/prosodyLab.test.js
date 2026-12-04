import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ProsodyLabRecorder } from '../../static/js/prosody_lab.js';
import { trimProsodyHistory } from '../../static/js/prosody_history.js';
import {
    renderVocAlignTetherDiagnosticSVG,
    renderFlowMatrixTrainerSVG,
    alignRecordPairToTetherItems,
    ProsodyAudioPlayer,
} from '../../static/js/prosody_rhythm_views.js';

describe('Prosody Lab helpers', () => {
    beforeEach(() => {
        document.body.innerHTML = '';
        localStorage.clear();
    });

    it('trims recording history to the latest three entries', () => {
        const history = [
            { recording_id: '1' },
            { recording_id: '2' },
            { recording_id: '3' },
            { recording_id: '4' },
        ];

        const trimmed = trimProsodyHistory(history, 3);
        expect(trimmed).toHaveLength(3);
        expect(trimmed.map((item) => item.recording_id)).toEqual(['1', '2', '3']);
    });

    it('renders Goal 1 VocAlign Elastic Tether & Beat Bin SVG for presets and recorded pairs', () => {
        const presetSvg = renderVocAlignTetherDiagnosticSVG({
            phraseId: 'prepared',
            profileKey: 'dysfluent_hesitation',
            normFactor: 0.0,
        });
        expect(presetSvg).toContain('data-prosody-tether-svg="true"');
        expect(presetSvg).toContain('REFERENCE');
        expect(presetSvg).toContain('LEARNER TAKE');
        expect(presetSvg).not.toContain('DEDICATED MILLISECOND DEVIATION');

        const teacherRecord = {
            recording_id: 'teach-1',
            summary: { duration_seconds: 1.6, syllable_count: 3 },
            syllable_details: [
                { index: 0, nucleus_time: 0.2, p_center_time: 0.18, consonant_onset_time: 0.14, pre_duration: 0.04, vowel_duration: 0.22, prominence: 0.9, is_stressed: true },
                { index: 1, nucleus_time: 0.6, p_center_time: 0.58, consonant_onset_time: 0.56, pre_duration: 0.02, vowel_duration: 0.07, prominence: 0.25, is_stressed: false },
                { index: 2, nucleus_time: 1.0, p_center_time: 0.96, consonant_onset_time: 0.90, pre_duration: 0.06, vowel_duration: 0.28, prominence: 0.95, is_stressed: true },
            ],
        };
        const studentRecord = {
            recording_id: 'stu-1',
            summary: { duration_seconds: 2.0, syllable_count: 3 },
            syllable_details: [
                { index: 0, nucleus_time: 0.25, p_center_time: 0.22, consonant_onset_time: 0.18, pre_duration: 0.04, vowel_duration: 0.20, prominence: 0.85, is_stressed: true },
                { index: 1, nucleus_time: 0.75, p_center_time: 0.72, consonant_onset_time: 0.70, pre_duration: 0.02, vowel_duration: 0.22, prominence: 0.75, is_stressed: false },
                { index: 2, nucleus_time: 1.55, p_center_time: 1.50, consonant_onset_time: 1.44, pre_duration: 0.06, vowel_duration: 0.14, prominence: 0.80, is_stressed: true },
            ],
        };

        const aligned = alignRecordPairToTetherItems(teacherRecord, studentRecord, 'prepared');
        expect(aligned.sourceMode).toBe('recorded_pair');
        expect(aligned.lrnSyls).toHaveLength(3);

        const pairSvg = renderVocAlignTetherDiagnosticSVG({
            phraseId: 'prepared',
            normFactor: 0.0,
            teacherRecord,
            studentRecord,
        });
        expect(pairSvg).toContain('data-source-mode="recorded_pair"');
    });

    it('renders Goal 2 Stationary 16-Slot Prosodic Flow Matrix SVG', () => {
        const flowSvg = renderFlowMatrixTrainerSVG({
            phraseId: 'contrastive',
            beat: 1.75,
            isResponseBar: true,
            performer: 'bot_dysfluent',
        });
        expect(flowSvg).toContain('data-prosody-flow-svg="true"');
        expect(flowSvg).toContain('BAR 2: LIVE RESPONSE');
        expect(flowSvg).toContain('♦ P-Center');
        expect(flowSvg).toContain('|| PAUSE GATE');

        const emptyLiveSvg = renderFlowMatrixTrainerSVG({
            phraseId: 'prepared',
            beat: 0.0,
            isResponseBar: false,
            performer: 'recorded_take',
            liveRecord: null,
        });
        expect(emptyLiveSvg).toContain('Listen &amp; Speak (2-Bar) to auto-record in Bar 2');
        expect(emptyLiveSvg).not.toContain('stroke="#10b981"');
    });

    it('keeps Demo profiles isolated from stored recordings and uses monotonic DP alignment', () => {
        const stuShort = {
            recording_id: 'stu-short',
            summary: { duration_seconds: 1.5, syllable_count: 5 },
            syllable_details: [
                { index: 0, p_center_time: 0.2, vowel_duration: 0.1, prominence: 0.2, is_stressed: false },
                { index: 1, p_center_time: 0.45, vowel_duration: 0.24, prominence: 0.9, is_stressed: true },
                { index: 2, p_center_time: 0.85, vowel_duration: 0.22, prominence: 0.85, is_stressed: true },
                { index: 3, p_center_time: 1.18, vowel_duration: 0.30, prominence: 0.95, is_stressed: true },
                { index: 4, p_center_time: 1.48, vowel_duration: 0.25, prominence: 0.9, is_stressed: true },
            ],
        };
        const demoAligned = alignRecordPairToTetherItems(null, stuShort, 'prepared', 'dysfluent_hesitation');
        expect(demoAligned.sourceMode).toBe('preset');

        const recAligned = alignRecordPairToTetherItems(null, stuShort, 'prepared', 'recorded_take');
        expect(recAligned.sourceMode).toBe('recorded_vs_phrase');
        expect(recAligned.hasExplicitTeacher).toBe(false);
        expect(recAligned.lrnSyls.filter((s) => !s.isMissing)).toHaveLength(5);
        expect(recAligned.lrnSyls.some((s) => s.isMissing)).toBe(true);

        const extraSyls = Array.from({ length: 14 }, (_, idx) => ({
            index: idx,
            p_center_time: 0.15 + idx * 0.16,
            vowel_duration: 0.12,
            prominence: idx % 3 === 1 ? 0.9 : 0.25,
            is_stressed: idx % 3 === 1,
        }));
        const extraAligned = alignRecordPairToTetherItems(
            null,
            { recording_id: 'stu-long', summary: { duration_seconds: 2.5 }, syllable_details: extraSyls },
            'prepared',
            'recorded_take',
        );
        expect(extraAligned.lrnSyls).toHaveLength(11);
        expect(extraAligned.lrnSyls.every((s) => !s.isMissing)).toBe(true);
    });

    it('renders awaiting state when recorded_take has no recordings', () => {
        const svg = renderVocAlignTetherDiagnosticSVG({
            phraseId: 'prepared',
            profileKey: 'recorded_take',
            teacherRecord: null,
            studentRecord: null,
        });
        expect(svg).toContain('data-source-mode="awaiting_recording"');
        expect(svg).toContain('Hold Record');
    });

    it('renders monotone learner stress as uniform height, flat/strong tags, and pitch curve', () => {
        const monoSyllables = Array.from({ length: 11 }, (_, idx) => ({
            index: idx,
            p_center_time: 0.2 + idx * 0.22,
            vowel_duration: 0.14,
            prominence: 0.50,
            is_stressed: false,
            pitch_st: 0.0,
        }));
        const monoRecord = {
            recording_id: 'mono-1',
            summary: {
                duration_seconds: 2.8,
                syllable_count: 11,
                stress_contrast: 0.05,
                pitch_range_st: 0.8,
                npvi: 8.0,
                mean_midi: 52.0,
            },
            pitch_track: [
                { time: 0.2, midi: 52.0, voiced: true },
                { time: 1.4, midi: 52.2, voiced: true },
                { time: 2.5, midi: 51.9, voiced: true },
            ],
            syllable_details: monoSyllables,
        };
        const svg = renderVocAlignTetherDiagnosticSVG({
            phraseId: 'prepared',
            profileKey: 'recorded_take',
            studentRecord: monoRecord,
        });
        expect(svg).toContain('data-prosody-pitch-curve="reference"');
        expect(svg).toContain('data-prosody-pitch-curve="learner"');
        expect(svg).toContain('Stress: Flat');
        expect(svg).toContain('Melody: Monotone (0.8 st)');
        expect(svg).toContain('Rhythm: Monotimed (nPVI 8)');
        expect(svg).toContain('data-stress-tag="flat"');
        expect(svg).toContain('data-stress-tag="strong"');

        const heights = Array.from(svg.matchAll(/data-learner-height="(\d+)"/g)).map((m) => Number(m[1]));
        expect(heights).toHaveLength(11);
        expect(new Set(heights).size).toBe(1);
    });

    it('renders expressive learner stress with taller stressed capsules and Strong pill', () => {
        // Phrase "prepared" beats & stressed indices: 1, 3, 7, 8, 10
        const stressedSet = new Set([1, 3, 7, 8, 10]);
        const beats = [0.16, 0.38, 0.76, 0.94, 1.28, 1.48, 1.65, 1.86, 2.86, 3.24, 3.46];
        const durs = [0.13, 0.34, 0.11, 0.30, 0.13, 0.12, 0.11, 0.48, 0.32, 0.14, 0.44];
        const secPerBeat = 60 / 84;
        const expSyllables = beats.map((beat, idx) => ({
            index: idx,
            p_center_time: 0.15 + (beat - 0.16) * secPerBeat,
            vowel_duration: durs[idx] * secPerBeat,
            prominence: stressedSet.has(idx) ? 0.90 : 0.22,
            is_stressed: stressedSet.has(idx),
            pitch_st: stressedSet.has(idx) ? 3.5 : -1.5,
        }));
        const expRecord = {
            recording_id: 'exp-1',
            summary: {
                duration_seconds: 3.1,
                syllable_count: 11,
                stress_contrast: 0.85,
                pitch_range_st: 7.4,
                npvi: 58.0,
            },
            syllable_details: expSyllables,
        };
        const svg = renderVocAlignTetherDiagnosticSVG({
            phraseId: 'prepared',
            profileKey: 'recorded_take',
            studentRecord: expRecord,
        });
        expect(svg).toContain('Stress: Strong');
        expect(svg).toContain('Melody: Expressive (7.4 st)');
        expect(svg).toContain('Rhythm: Stress-timed (nPVI 58)');
        expect(svg).not.toContain('data-stress-tag="flat"');
        expect(svg).not.toContain('data-stress-tag="strong"');

        const heights = Array.from(svg.matchAll(/data-learner-height="(\d+)"/g)).map((m) => Number(m[1]));
        expect(heights[1]).toBeGreaterThan(heights[0]);
        expect(heights[7]).toBeGreaterThan(heights[6]);
    });

    it('flags inverted/off-target stress, off-beat/clipped rhythm, and keeps pause tear in gutter without capsule overlap', () => {
        // Reproduces poor student take: strong function words, flat content words, off-beat timing + mid-phrase pause
        const invProms = [0.82, 0.68, 0.52, 0.62, 0.56, 0.50, 0.78, 0.35, 0.66, 0.58, 0.32];
        const invDurs = [0.20, 0.14, 0.11, 0.12, 0.11, 0.10, 0.19, 0.07, 0.14, 0.13, 0.06];
        const invTimes = [0.15, 0.38, 0.62, 0.88, 1.12, 1.48, 1.72, 1.95, 2.28, 2.75, 3.05];
        const poorRecord = {
            recording_id: 'poor-1',
            summary: {
                duration_seconds: 3.3,
                syllable_count: 11,
                stress_contrast: 0.72,
                pitch_range_st: 1.8,
                npvi: 53.0,
            },
            syllable_details: invProms.map((prom, idx) => ({
                index: idx,
                p_center_time: invTimes[idx],
                vowel_duration: invDurs[idx],
                prominence: prom,
                is_stressed: prom >= 0.60,
                pitch_st: 0.2,
            })),
        };
        const svg = renderVocAlignTetherDiagnosticSVG({
            phraseId: 'prepared',
            profileKey: 'recorded_take',
            studentRecord: poorRecord,
        });
        expect(svg).toContain('Stress: Off-target');
        expect(svg).toContain('Melody: Monotone (1.8 st)');
        expect(svg).toContain('Rhythm: Off-beat / Clipped (nPVI 53)');

        // Capsules must never overlap horizontally
        const boxes = Array.from(
            svg.matchAll(/data-learner-stress="[^"]+"\s+data-learner-height="[^"]+"\s+x="([\d.]+)"\s+y="[\d.]+"\s+width="([\d.]+)"/g),
        ).map((m) => ({ x: Number(m[1]), w: Number(m[2]) }));
        expect(boxes).toHaveLength(11);
        for (let i = 0; i < boxes.length - 1; i += 1) {
            expect(boxes[i + 1].x).toBeGreaterThanOrEqual(boxes[i].x + boxes[i].w);
        }

        // Pause tear box stays inside gutter (above lrnTrackY=216)
        const tearMatch = svg.match(/data-prosody-pause-tear="true"[^>]*y="([\d.]+)"[^>]*width="[\d.]+"\s+height="([\d.]+)"/);
        if (tearMatch) {
            const tearY = Number(tearMatch[1]);
            const tearH = Number(tearMatch[2]);
            expect(tearY + tearH).toBeLessThanOrEqual(216);
        }
    });

    it('renders persisted history labels and metrics as text', () => {
        const historyEl = document.createElement('div');
        const recorder = Object.create(ProsodyLabRecorder.prototype);
        recorder.historyEl = historyEl;
        recorder.getTeacherId = () => '';
        recorder.getStudentId = () => '';
        recorder.setRole = () => {};
        const hostile = '<img src=x onerror=alert(1)>';

        recorder.renderHistory([{
            recording_id: hostile,
            created_at: 'invalid date',
            summary: { syllable_count: hostile, pause_count: 1, rhythm_balance: hostile },
        }]);

        expect(historyEl.querySelector('img')).toBeNull();
        expect(historyEl.textContent).toContain(hostile.slice(0, 6));
        expect(historyEl.textContent).toContain(hostile);
        expect(historyEl.querySelector('button').getAttribute('data-recording-id')).toBe(hostile);
    });

    it('renders feedback summary values as text', () => {
        const feedbackEl = document.createElement('div');
        const recorder = Object.create(ProsodyLabRecorder.prototype);
        recorder.feedbackEl = feedbackEl;
        const hostile = '<svg onload=alert(1)>';

        recorder.renderFeedback({ summary: { mean_note: hostile, syllable_count: 2 } });

        expect(feedbackEl.querySelector('svg')).toBeNull();
        expect(feedbackEl.textContent).toContain(hostile);
    });

    it('renders vocalic nPVI in the Prosody Lab current summary', () => {
        const currentSummaryEl = document.createElement('div');
        const recorder = Object.create(ProsodyLabRecorder.prototype);
        recorder.currentSummaryEl = currentSummaryEl;
        recorder.feedbackEl = null;
        recorder.currentLabelEl = null;

        recorder.renderCurrent({
            summary: {
                syllable_count: 5,
                pause_count: 1,
                rhythm_balance: 0.85,
                npvi: 46.27,
                mean_note: 'G3',
                mean_f0_hz: 196,
                speech_rate: 3.4,
            },
        });

        expect(currentSummaryEl.textContent).toContain('Vocalic nPVI');
        expect(currentSummaryEl.textContent).toContain('46.3');
    });
});

describe('Prosody Lab pending audio ownership', () => {
    let recorder;

    beforeEach(() => {
        document.body.innerHTML = '<select id="prosody-phrase-select"><option value="prepared">Prepared</option><option value="contrastive">Contrastive</option></select>';
        recorder = new ProsodyLabRecorder();
        recorder.audioMode = 'real_tts';
        vi.spyOn(recorder.audioPlayer, 'playBase64Audio').mockReturnValue(true);
        vi.spyOn(recorder.audioPlayer, 'playSyllableSequence').mockReturnValue(0);
        vi.spyOn(recorder, 'startTetherPlayheadSweep').mockImplementation(() => {});
    });

    afterEach(() => {
        recorder.destroy();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it.each(['stop', 'destroy', 'phrase change'])('ignores pending reference playback after %s', async (action) => {
        let resolve;
        vi.stubGlobal('fetch', vi.fn(() => new Promise(done => { resolve = done; })));
        const audition = recorder.auditionTimingTrack('reference');

        if (action === 'stop') recorder.stopAllAudio();
        if (action === 'destroy') recorder.destroy();
        if (action === 'phrase change') {
            recorder.phraseSelectEl.value = 'contrastive';
            recorder.phraseSelectEl.dispatchEvent(new Event('change'));
        }
        resolve({ ok: true, json: async () => ({ audio_base64: 'old-reference' }) });
        await audition;

        expect(recorder.audioPlayer.playBase64Audio).not.toHaveBeenCalled();
        expect(recorder.audioPlayer.playSyllableSequence).not.toHaveBeenCalled();
        expect(recorder.startTetherPlayheadSweep).not.toHaveBeenCalled();
        expect(recorder.referenceTtsCache.contrastive).toBeUndefined();
    });

    it('does not let an older reference request interrupt a newer learner audition', async () => {
        let resolve;
        vi.stubGlobal('fetch', vi.fn(() => new Promise(done => { resolve = done; })));
        recorder.profileKey = 'dysfluent_hesitation';
        const reference = recorder.auditionTimingTrack('reference');
        await recorder.auditionTimingTrack('learner');
        resolve({ ok: true, json: async () => ({ audio_base64: 'old-reference' }) });
        await reference;

        expect(recorder.audioPlayer.playBase64Audio).not.toHaveBeenCalled();
        expect(recorder.audioPlayer.playSyllableSequence).toHaveBeenCalledOnce();
        expect(recorder.startTetherPlayheadSweep).toHaveBeenCalledOnce();
    });

    it('defaults to real_tts + recorded_take and keeps demo learner audio isolated from user blob', async () => {
        const fresh = new ProsodyLabRecorder();
        expect(fresh.audioMode).toBe('real_tts');
        expect(fresh.profileKey).toBe('recorded_take');
        expect(fresh.performer).toBe('recorded_take');
        fresh.latestRecordedBlobUrl = 'blob:student-voice';
        fresh.profileKey = 'dysfluent_hesitation';
        const playBlobSpy = vi.spyOn(fresh.audioPlayer, 'playBlobUrl').mockReturnValue(true);
        const playSeqSpy = vi.spyOn(fresh.audioPlayer, 'playSyllableSequence').mockReturnValue(1500);
        vi.spyOn(fresh, 'startTetherPlayheadSweep').mockImplementation(() => {});

        await fresh.auditionTimingTrack('learner');
        expect(playBlobSpy).not.toHaveBeenCalled();
        expect(playSeqSpy).toHaveBeenCalledOnce();
        fresh.destroy();
    });

    it('tracks ProsodyAudioPlayer.isPlaying accurately across play and stop', () => {
        const player = new ProsodyAudioPlayer();
        expect(player.isPlaying).toBe(false);
        const fakeAudio = {
            paused: false,
            ended: false,
            pause: vi.fn(() => { fakeAudio.paused = true; }),
            play: vi.fn().mockResolvedValue(undefined),
            addEventListener: vi.fn(),
        };
        vi.stubGlobal('Audio', vi.fn(function () { return fakeAudio; }));
        expect(player.playBase64Audio('AAAA', 'audio/wav')).toBe(true);
        expect(player.isPlaying).toBe(true);
        player.stop();
        expect(player.isPlaying).toBe(false);
        player.destroy();
    });

    it('supports explicit Teacher toggle-off, phrase feedback updates, and Live Flow Bar 2 auto-capture/preview', async () => {
        document.body.innerHTML = `
            <select id="prosody-phrase-select">
                <option value="prepared">Prepared</option>
                <option value="contrastive">Contrastive</option>
            </select>
            <div id="prosody-feedback"></div>
            <div id="prosody-tether-stage"></div>
            <div id="prosody-flow-stage"></div>
            <button id="prosody-flow-play-btn">Start</button>
            <button id="prosody-record-btn"><span class="btn-text">Hold</span></button>
            <span id="prosody-status"></span>
        `;
        const lab = new ProsodyLabRecorder();
        expect(document.getElementById('prosody-feedback').textContent).toContain('CORE');

        lab.phraseSelectEl.value = 'contrastive';
        lab.phraseSelectEl.dispatchEvent(new Event('change'));
        expect(document.getElementById('prosody-feedback').textContent).toContain('Contrastive stress');

        await lab.storeRecord({
            recording_id: 'rec-1',
            summary: { duration_seconds: 1.5, syllable_count: 2 },
            pitch_track: [],
            syllable_onsets: [0.2, 0.7],
        });
        await lab.storeRecord({
            recording_id: 'rec-2',
            summary: { duration_seconds: 1.5, syllable_count: 2 },
            pitch_track: [],
            syllable_onsets: [0.2, 0.7],
        });
        expect(lab.getTeacherId()).toBe('');
        await lab.setRole('teacher', 'rec-1');
        expect(lab.getTeacherId()).toBe('rec-1');
        await lab.setRole('teacher', 'rec-1');
        expect(lab.getTeacherId()).toBe('');

        // Bar 2 preview in demo mode plays bot sequence and animates
        lab.performer = 'bot_dysfluent';
        const seqSpy = vi.spyOn(lab.audioPlayer, 'playSyllableSequence').mockReturnValue(1200);
        await lab.previewBar2Response();
        expect(seqSpy).toHaveBeenCalledOnce();
        expect(lab.flowResponseBar).toBe(true);

        // Starting manual recording stops active flow loop
        window.currentTab = 'prosody';
        lab.flowPlaying = true;
        lab.mediaRecorder = { state: 'inactive', start: vi.fn(), stop: vi.fn() };
        lab.startRecording();
        expect(lab.flowPlaying).toBe(false);
        expect(lab.isRecording).toBe(true);
        lab.destroy();
    });

    it('auto-records Bar 2 and sends capture for analysis in Live Flow recorded_take mode', async () => {
        document.body.innerHTML = `
            <div id="prosody-flow-stage"></div>
            <button id="prosody-flow-play-btn">Start</button>
            <span id="prosody-status"></span>
        `;
        const lab = new ProsodyLabRecorder();
        lab.audioMode = 'real_tts';
        lab.performer = 'recorded_take';
        lab.referenceTtsCache.prepared = { audioBase64: 'AAA', mimeType: 'audio/wav', durationSec: 2.6, speechEndSec: 2.3 };
        vi.spyOn(lab.audioPlayer, 'playBase64Audio').mockReturnValue(true);

        const mediaRec = {
            state: 'inactive',
            mimeType: 'audio/webm',
            start: vi.fn(() => { mediaRec.state = 'recording'; }),
            stop: vi.fn(() => { mediaRec.state = 'inactive'; }),
        };
        lab.mediaRecorder = mediaRec;

        const rafQueue = [];
        vi.stubGlobal('requestAnimationFrame', vi.fn((cb) => {
            rafQueue.push(cb);
            return rafQueue.length;
        }));
        vi.stubGlobal('cancelAnimationFrame', vi.fn());
        let nowMs = 1000;
        vi.spyOn(performance, 'now').mockImplementation(() => nowMs);

        await lab.startFlowLoop();
        expect(rafQueue.length).toBe(1);

        // Bar 1 early frame (0..650ms before dot 1)
        nowMs = 1100;
        rafQueue.shift()(1100);
        expect(lab.flowResponseBar).toBe(false);
        expect(lab.flowCountdownDots).toBe(0);
        expect(lab.audioPlayer.playBase64Audio).toHaveBeenCalledOnce();
        expect(mediaRec.start).not.toHaveBeenCalled();

        // Overlapping slower count-in dots during Bar 1 (650ms each -> 1650..3600ms)
        nowMs = 1700;
        rafQueue.shift()(1700);
        expect(lab.flowResponseBar).toBe(false);
        expect(lab.flowPhase).toBe('count_in');
        expect(lab.flowCountdownDots).toBe(1);
        expect(lab.flowBeat).toBeGreaterThan(1.0);
        expect(mediaRec.start).not.toHaveBeenCalled();

        nowMs = 3000;
        rafQueue.shift()(3000);
        expect(lab.flowResponseBar).toBe(false);
        expect(lab.flowCountdownDots).toBe(3);
        expect(lab.flowBeat).toBeGreaterThan(3.0);
        expect(mediaRec.start).not.toHaveBeenCalled();

        // Bar 2 downbeat right after Dot 3 (1000 + 2600 = 3600ms) — zero gap
        nowMs = 3650;
        rafQueue.shift()(3650);
        expect(lab.flowResponseBar).toBe(true);
        expect(lab.flowCountdownDots).toBe(0);
        expect(lab.flowAutoRecording).toBe(true);
        expect(mediaRec.start).toHaveBeenCalledOnce();

        // End of Bar 2 (at 3600 + 2950 = 6550ms)
        nowMs = 6600;
        rafQueue.shift()(6600);
        expect(mediaRec.stop).toHaveBeenCalledOnce();
        expect(lab.flowPlaying).toBe(false);
        expect(lab.pendingAnalysisSource).toBe('auto');
        expect(lab.pendingStayInLiveFlow).toBe(true);
        lab.destroy();
    });

    it('does not allocate a recording URL or submit after destruction during speech decoding', async () => {
        let finishDecode;
        recorder.audioChunks = [new Blob(['capture'])];
        vi.spyOn(recorder, 'convertToWav').mockResolvedValue(new Blob(['wav']));
        vi.spyOn(recorder, '_measureWavSpeech').mockImplementation(() => new Promise(resolve => { finishDecode = resolve; }));
        const createUrl = vi.spyOn(URL, 'createObjectURL');
        vi.stubGlobal('fetch', vi.fn());
        const analysis = recorder.sendForAnalysis();
        await vi.waitFor(() => expect(recorder._measureWavSpeech).toHaveBeenCalled());
        recorder.destroy();
        finishDecode({ start: 0, end: 1, span: 1 });
        await analysis;

        expect(createUrl).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
        expect(recorder.latestRecordedBlobUrl).toBeNull();
    });

    it('honors Toggle vs Hold mode, stops Flow Loop on record, cancels pending mic, and exposes ProsodyAudioPlayer.isPlaying', () => {
        recorder.destroy();
        document.body.innerHTML = '<button id="prosody-record-btn"><span class="btn-text">Hold to Record</span></button>';
        window.currentTab = 'prosody';
        window.__SPEECH_GUIDER_SETTINGS__ = { remote_record_mode: 'toggle' };
        recorder = new ProsodyLabRecorder();
        recorder.mediaRecorder = { state: 'inactive', start: vi.fn(), stop: vi.fn() };
        recorder.analyser = { frequencyBinCount: 4, getByteTimeDomainData: vi.fn() };
        recorder.canvas = { width: 100, height: 40 };
        recorder.canvasCtx = { fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), fillStyle: '', strokeStyle: '', lineWidth: 1 };
        const stopFlowSpy = vi.spyOn(recorder, 'stopFlowLoop');

        // Toggle mode: click starts, clicking window elsewhere does NOT stop, second click stops.
        recorder.recordBtn.click();
        expect(recorder.isRecording).toBe(true);
        expect(stopFlowSpy).toHaveBeenCalledOnce();
        window.dispatchEvent(new MouseEvent('mouseup'));
        expect(recorder.isRecording).toBe(true);
        recorder.recordBtn.click();
        expect(recorder.isRecording).toBe(false);

        // stopRecording cancels pending mic permission
        recorder.isStartingRecording = true;
        const prevReqId = recorder.permissionRequestId;
        recorder.stopRecording();
        expect(recorder.isStartingRecording).toBe(false);
        expect(recorder.permissionRequestId).toBe(prevReqId + 1);

        // ProsodyAudioPlayer.isPlaying reflects active audio element and clears on ended
        const player = new ProsodyAudioPlayer();
        expect(player.isPlaying).toBe(false);
        let paused = false;
        let ended = false;
        const fakeAudio = {
            get paused() { return paused; },
            get ended() { return ended; },
            pause: () => { paused = true; },
            addEventListener: vi.fn(),
        };
        player.activeAudioEl = fakeAudio;
        expect(player.isPlaying).toBe(true);
        ended = true;
        expect(player.isPlaying).toBe(false);
        player.destroy();
        delete window.__SPEECH_GUIDER_SETTINGS__;
    });
});

describe('Prosody Lab Live Flow UX & phrase scoping', () => {
    const samplePreparedRecord = {
        recording_id: 'rec-prep-1',
        phrase_id: 'prepared',
        phrase_text: 'We NEED to focus on the CORE PROBLEMs first',
        source: 'auto',
        summary: {
            duration_seconds: 2.2,
            syllable_count: 11,
            pause_count: 0,
            stress_contrast: 0.65,
            pitch_range_st: 7.2,
            npvi: 52.0,
            rhythm_balance: 0.85,
            speech_rate: 4.5,
            articulation_rate: 4.9,
            mean_note: 'C4',
            mean_f0_hz: 261.6,
        },
        pitch_track: [
            { time: 0.2, midi: 60.0, voiced: true },
            { time: 1.5, midi: 63.0, voiced: true },
        ],
        syllable_onsets: [0.15, 0.35, 0.6, 0.8, 1.0, 1.2, 1.4, 1.6, 1.85, 2.05, 2.2],
        syllable_details: Array.from({ length: 11 }, (_, idx) => ({
            index: idx,
            p_center_time: 0.15 + idx * 0.2,
            vowel_duration: 0.12,
            prominence: idx % 2 === 1 ? 0.85 : 0.25,
            is_stressed: idx % 2 === 1,
            pitch_st: idx % 2 === 1 ? 2.5 : -1.0,
        })),
    };

    function mountFullLiveDom() {
        document.body.innerHTML = `
            <select id="prosody-phrase-select">
                <option value="prepared">1. Prepared</option>
                <option value="contrastive">3. Contrastive</option>
                <option value="custom">5. Custom</option>
            </select>
            <select id="prosody-audio-mode-select">
                <option value="real_tts" selected>Real Voice / TTS</option>
                <option value="synth_beats">Synth + Beats</option>
            </select>
            <select id="prosody-profile-select">
                <option value="recorded_take" selected>Recorded Take</option>
                <option value="native_expressive">Demo Native</option>
            </select>
            <select id="prosody-performer-select">
                <option value="recorded_take" selected>Live Mic</option>
                <option value="bot_dysfluent">Demo Dysfluent</option>
            </select>
            <button id="prosody-view-tab-review"></button>
            <button id="prosody-view-tab-live"></button>
            <div id="prosody-panel-review"></div>
            <div id="prosody-panel-live" class="hidden"></div>
            <button id="prosody-record-btn"><span class="btn-text">Hold to Record</span></button>
            <span id="prosody-rec-timer">00:00</span>
            <span id="prosody-status"></span>
            <span id="prosody-current-label">No recording yet</span>
            <div id="prosody-current-summary"></div>
            <div id="prosody-feedback"></div>
            <div id="prosody-history"></div>
            <div id="prosody-tether-stage"></div>
            <div id="prosody-flow-stage"></div>
            <div id="prosody-flow-banner"></div>
            <button id="prosody-flow-listen-btn">🔊 Listen to Model</button>
            <button id="prosody-flow-play-btn">▶ Listen &amp; Speak (2-Bar)</button>
            <button id="prosody-flow-bar2-btn" disabled>▶ Play My Take</button>
            <button id="prosody-send-to-review-btn">Open Timing Review →</button>
        `;
    }

    beforeEach(() => {
        document.body.innerHTML = '';
        localStorage.clear();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('isolates takes per phrase and never carries old recordings onto a new phrase in Timing Review', async () => {
        mountFullLiveDom();
        const lab = new ProsodyLabRecorder();

        // Defense-in-depth at alignment layer
        const mismatched = alignRecordPairToTetherItems(null, samplePreparedRecord, 'contrastive', 'recorded_take');
        expect(mismatched.phraseMismatch).toBe(true);
        expect(mismatched.sourceMode).toBe('awaiting_recording');
        expect(mismatched.lrnSyls).toHaveLength(0);

        await lab.storeRecord(samplePreparedRecord);
        lab.recordedBlobsById.set(samplePreparedRecord.recording_id, { url: 'blob:prep-1', speech: { start: 0.1, end: 2.2, span: 2.1 } });
        lab.renderFromStorage(samplePreparedRecord.recording_id);

        expect(lab.flowBar2BtnEl.disabled).toBe(false);
        expect(lab.flowBannerEl.textContent).toContain('Take captured');
        expect(lab.flowStageEl.innerHTML).toContain('YOUR CAPTURED TAKE');
        expect(lab.sendToReviewBtnEl.textContent).toContain('Review My Take');

        // Switch to contrastive phrase: old take must not follow into Live Flow, current metrics, or Timing Review
        lab.phraseSelectEl.value = 'contrastive';
        lab.phraseSelectEl.dispatchEvent(new Event('change'));

        expect(lab.getStudentRecord(lab.loadHistory())).toBeNull();
        expect(lab.currentLabelEl.textContent).toBe('No recording for this phrase yet');
        expect(lab.tetherStageEl.innerHTML).toContain('data-source-mode="awaiting_recording"');
        expect(lab.tetherStageEl.innerHTML).toContain('Hold Record (or use Live Flow Guide) to capture your take');
        expect(
            renderVocAlignTetherDiagnosticSVG({
                phraseId: 'contrastive',
                profileKey: 'recorded_take',
                studentRecord: samplePreparedRecord,
            }),
        ).toContain('No recording for this phrase yet');
        expect(lab.flowStageEl.innerHTML).not.toContain('YOUR CAPTURED TAKE');
        expect(lab.flowBar2BtnEl.disabled).toBe(true);
        expect(lab.sendToReviewBtnEl.textContent).toBe('Open Timing Review →');

        // Sending to Timing Review must not leak the prepared recording into contrastive Timing Review
        lab.sendToReviewBtnEl.click();
        expect(lab.activeRhythmTab).toBe('review');
        expect(lab.tetherStageEl.innerHTML).toContain('data-source-mode="awaiting_recording"');

        // Selecting the saved prepared student take in history switches phrase back cleanly
        await lab.setRole('student', samplePreparedRecord.recording_id);
        expect(lab.phraseId).toBe('prepared');
        expect(lab.phraseSelectEl.value).toBe('prepared');
        expect(lab.tetherStageEl.innerHTML).toContain('data-source-mode="recorded_vs_phrase"');
        lab.destroy();
    });

    it('lets user listen to the exemplar model in Bar 1 without starting recording', async () => {
        mountFullLiveDom();
        const lab = new ProsodyLabRecorder();
        lab.referenceTtsCache.prepared = { audioBase64: 'QQQ', mimeType: 'audio/wav', durationSec: 1.5 };
        const playRefSpy = vi.spyOn(lab.audioPlayer, 'playBase64Audio').mockReturnValue(true);
        const mediaRec = { state: 'inactive', start: vi.fn(), stop: vi.fn() };
        lab.mediaRecorder = mediaRec;

        vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
        vi.stubGlobal('cancelAnimationFrame', vi.fn());

        await lab.listenToFlowModel();
        expect(playRefSpy).toHaveBeenCalledOnce();
        expect(mediaRec.start).not.toHaveBeenCalled();
        expect(lab.flowResponseBar).toBe(false);
        expect(lab.flowPreviewMode).toBe('model');
        expect(lab.flowListenBtnEl.textContent).toBe('■ Stop Model');
        expect(lab.flowBannerEl.textContent).toContain('Listening to exemplar');

        // Clicking Listen to Model again stops preview
        await lab.listenToFlowModel();
        expect(lab.flowPreviewMode).toBeNull();
        expect(lab.flowListenBtnEl.textContent).toContain('Listen to Model');
        lab.destroy();
    });

    it('enables Play My Take for recorded audio and plays Bar 2 response cleanly', async () => {
        mountFullLiveDom();
        const lab = new ProsodyLabRecorder();
        const playBlobSpy = vi.spyOn(lab.audioPlayer, 'playBlobUrl').mockReturnValue(true);
        vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
        vi.stubGlobal('cancelAnimationFrame', vi.fn());

        expect(lab.flowBar2BtnEl.disabled).toBe(true);
        await lab.previewBar2Response();
        expect(playBlobSpy).not.toHaveBeenCalled();
        expect(lab.flowBannerEl.textContent).toContain('No recording for this phrase yet');

        await lab.storeRecord(samplePreparedRecord);
        lab.recordedBlobsById.set(samplePreparedRecord.recording_id, {
            url: 'blob:student-voice',
            speech: { start: 0.05, end: 1.9, span: 1.85 },
        });
        lab.renderFromStorage(samplePreparedRecord.recording_id);
        expect(lab.flowBar2BtnEl.disabled).toBe(false);

        await lab.previewBar2Response();
        expect(playBlobSpy).toHaveBeenCalledOnce();
        expect(lab.flowResponseBar).toBe(true);
        expect(lab.flowBar2BtnEl.textContent).toBe('■ Stop Take');

        // Switching performer to demo unlocks Play Demo Bar 2
        lab.performerSelectEl.value = 'bot_dysfluent';
        lab.performerSelectEl.dispatchEvent(new Event('change'));
        expect(lab.flowBar2BtnEl.disabled).toBe(false);
        expect(lab.flowBar2BtnEl.textContent).toContain('Play Demo Bar 2');
        lab.destroy();
    });

    it('shows unmistakable recording and analyzing feedback during Live Flow 2-bar capture', async () => {
        mountFullLiveDom();
        const lab = new ProsodyLabRecorder();
        lab.referenceTtsCache.prepared = { audioBase64: 'AAA', mimeType: 'audio/wav', durationSec: 2.6, speechEndSec: 2.3 };
        vi.spyOn(lab.audioPlayer, 'playBase64Audio').mockReturnValue(true);

        const mediaRec = {
            state: 'inactive',
            mimeType: 'audio/webm',
            start: vi.fn(() => { mediaRec.state = 'recording'; }),
            stop: vi.fn(() => { mediaRec.state = 'inactive'; }),
        };
        lab.mediaRecorder = mediaRec;

        const rafQueue = [];
        vi.stubGlobal('requestAnimationFrame', vi.fn((cb) => {
            rafQueue.push(cb);
            return rafQueue.length;
        }));
        vi.stubGlobal('cancelAnimationFrame', vi.fn());
        let nowMs = 1000;
        vi.spyOn(performance, 'now').mockImplementation(() => nowMs);

        await lab.startFlowLoop();
        nowMs = 1100;
        rafQueue.shift()(1100); // Bar 1
        expect(lab.flowBannerEl.textContent).toContain('Bar 1 — Listen to model');

        nowMs = 1700;
        rafQueue.shift()(1700); // Count-in dot 1 during Bar 1
        expect(lab.flowResponseBar).toBe(false);
        expect(lab.flowPhase).toBe('count_in');
        expect(lab.flowCountdownDots).toBe(1);
        expect(lab.flowBannerEl.textContent).toContain('say "We"');
        expect(lab.flowStageEl.innerHTML).toContain('data-flow-countdown="true"');
        expect(mediaRec.start).not.toHaveBeenCalled();

        nowMs = 3650;
        rafQueue.shift()(3650); // Bar 2 auto-record starts right after Dot 3
        expect(lab.flowCountdownDots).toBe(0);
        expect(lab.flowAutoRecording).toBe(true);
        expect(lab.flowBannerEl.textContent).toContain('Recording Bar 2 now');
        expect(lab.recordBtn.classList.contains('recording')).toBe(true);
        expect(lab.recordBtn.querySelector('.btn-text').textContent).toBe('Auto-Recording…');

        nowMs = 6600;
        rafQueue.shift()(6600); // Bar 2 finishes -> enters analyzing state
        expect(mediaRec.stop).toHaveBeenCalledOnce();
        expect(lab.flowAnalyzing).toBe(true);
        expect(lab.flowBannerEl.textContent).toContain('Recording captured — analyzing');
        expect(lab.flowStageEl.innerHTML).toContain('ANALYZING CAPTURE');
        expect(lab.recordBtn.classList.contains('recording')).toBe(false);
        lab.destroy();
    });

    it('renders readable exemplar labels, thicker stress-colored Ghost Trail, and trims trailing TTS silence', async () => {
        mountFullLiveDom();
        const lab = new ProsodyLabRecorder();

        // Off-target / flat take on prepared phrase
        const flatRecord = {
            recording_id: 'rec-flat',
            phrase_id: 'prepared',
            summary: { duration_seconds: 2.4, syllable_count: 11, stress_contrast: 0.12, npvi: 14 },
            pitch_track: [],
            syllable_onsets: Array.from({ length: 11 }, (_, idx) => 0.15 + idx * 0.2),
            syllable_details: Array.from({ length: 11 }, (_, idx) => ({
                index: idx,
                p_center_time: 0.15 + idx * 0.2,
                vowel_duration: 0.14,
                prominence: 0.50,
                is_stressed: false,
                pitch_st: 0.0,
            })),
        };
        const flatSvg = renderFlowMatrixTrainerSVG({
            phraseId: 'prepared',
            performer: 'recorded_take',
            liveRecord: flatRecord,
        });
        expect(flatSvg).toContain('viewBox="0 0 960 412"');
        // Readable full syllable labels instead of chopped pr- / OB / EED / IRST
        expect(flatSvg).toContain('>PROB-</text>');
        expect(flatSvg).toContain('>NEED</text>');
        expect(flatSvg).toContain('>FIRST</text>');
        expect(flatSvg).not.toContain('>pr-</text>');
        // Thicker Ghost Trail with stress color tags and legend
        expect(flatSvg).toContain('data-flow-trail-legend="true"');
        expect(flatSvg).toContain('data-flow-trail-tone="weak"');
        expect(flatSvg).toContain('data-flow-trail-tone="unreduced"');
        expect(flatSvg).toContain('data-flow-stress-tag="flat"');
        expect(flatSvg).toContain('data-flow-stress-tag="strong"');

        // Active-speech end calculation avoids sweeping across trailing TTS silence
        vi.stubGlobal('fetch', vi.fn(async () => ({
            ok: true,
            json: async () => ({
                audio_base64: 'AAA',
                mime_type: 'audio/wav',
                analysis: {
                    summary: { duration_seconds: 3.8 },
                    syllable_details: [{ p_center_time: 1.95, vowel_duration: 0.15 }],
                },
            }),
        })));
        const tts = await lab.getReferenceTts('prepared');
        expect(tts.durationSec).toBe(3.8);
        expect(tts.speechEndSec).toBeCloseTo(2.18, 2);
        lab.destroy();
    });
});
