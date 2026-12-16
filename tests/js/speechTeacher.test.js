import { pcmAudio, SpeechCapture } from '../../static/js/speech_capture.js';
import { cueAt, guideTime, PauseHints, suggestPauseCues, takeWindow, validCues } from '../../static/js/speech_timeline.js';

describe('Speech Teacher timeline', () => {
    const cues = [{ start: 0, end: 2 }, { start: 4, end: 6 }, { start: 8, end: 10 }];

    test('holds a phrase through its pause and preserves repeated cue occurrences', () => {
        expect(validCues(cues, 10)).toBe(true);
        expect(validCues([{ start: 1, end: 3 }, { start: 2, end: 4 }], 5)).toBe(false);
        expect(validCues([cues[0], { start: null, end: 4 }], 5)).toBe(false);
        expect([0, 2, 3.99, 4, 8, 12].map(time => cueAt(cues, time))).toEqual([0, 0, 0, 1, 2, 2]);
    });

    test('cuts off learner clips at Help and maps resumed cues on the new clock', () => {
        const anchors = [{ take: 3, model: 0, firstCue: 0 }, { take: 15, model: 8, firstCue: 2, previousEnd: 4 }];
        const assisted = [{ start: 4, end: 15 }];
        expect(takeWindow(anchors, { ...cues[0], index: 0 }, 20, assisted)).toEqual({ start: 3, end: 4 });
        expect(takeWindow(anchors, { ...cues[1], index: 1 }, 20, assisted)).toBeNull();
        expect(takeWindow(anchors, { ...cues[2], index: 2 }, 20, assisted)).toEqual({ start: 15, end: 17 });
        expect(guideTime(anchors[1], 15.2)).toBeCloseTo(8.2);
        expect(takeWindow(anchors.slice(0, 1), { ...cues[1], index: 1 }, 20, assisted)).toBeNull();
    });

    test('emits one sustained pause hint and suppresses noisy or clipped evidence', () => {
        const simulate = (noise, peak) => {
            const hints = new PauseHints(cues, noise);
            return Array.from({ length: 30 }, (_, index) => {
                const time = 2 + index * 0.05;
                return hints.observe(time, time, 0.12, peak);
            }).filter(Boolean);
        };
        expect(simulate(0.005, 0.5)).toEqual([{ cue: 0, time: 2.75, kind: 'Pause here' }]);
        expect(simulate(0.045, 0.5)).toEqual([]);
        expect(simulate(0.005, 0.999)).toEqual([]);
    });

    test('suggests cue edges around a long silence and requires a pause for a second phrase', () => {
        const samples = new Float32Array(32000);
        samples.fill(0.15, 3200, 11200);
        samples.fill(0.15, 19200, 28800);
        const audio = pcmAudio(samples);
        const cues = suggestPauseCues(audio, 2);
        expect(cues[0].start).toBeCloseTo(0.16);
        expect(cues[0].end).toBeCloseTo(0.74);
        expect(cues[1].start).toBeCloseTo(1.16);
        expect(cues[1].end).toBeCloseTo(1.84);
        expect(suggestPauseCues(audio, 3)).toBeNull();
    });

    test('keeps exact native audio samples and serves a final contextual clip after five minutes', async () => {
        const capture = new SpeechCapture(() => {}, () => {});
        capture.rate = 16000;
        capture.chunks = Array.from({ length: 300 }, (_, i) => {
            const samples = new Float32Array(16000);
            samples[0] = i < 299 ? -0.5 : 0.5;
            return samples;
        });
        capture.length = capture.chunks.length * capture.rate;
        const audio = await capture.stop();
        expect(audio.duration).toBe(300);
        expect(audio.samples[0]).toBe(-0.5);
        expect(audio.samples[299 * capture.rate]).toBe(0.5);
        const tail = audio.wav(299, 300);
        expect(tail.size).toBe(32044);
        expect(pcmAudio(audio.samples).duration).toBe(300);
    });
});
