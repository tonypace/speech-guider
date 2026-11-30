import { afterEach, describe, expect, it, vi } from 'vitest';
import { selectContext, referenceTimeMap, mappedReferenceTime } from '../../static/js/analysis_timing.js';
import { AnalysisReferencePlayer } from '../../static/js/analysis_reference_player.js';
import { stretchReference } from '../../static/js/audio_timewarp.js';

function alignment(scale = 1) {
    const words = ['I', 'walk', 'to', 'work', 'now', 'Next'];
    const spans = [[0, .2], [.2, .6], [.6, .8], [.8, 1.3], [1.31, 1.7], [2.2, 2.5]];
    return { total_duration: 2.6 * scale, words: words.map((word, index) => ({
        word, start_time: spans[index][0] * scale, end_time: spans[index][1] * scale,
        syllables: [{ start_time: spans[index][0] * scale, end_time: spans[index][1] * scale }],
        phonemes: index === 3 ? [{ phoneme: 'k', start_time: scale === 1 ? 1.1 : .72, end_time: 1.3 * scale }] : [],
    })) };
}

function media(element) {
    let paused = true;
    Object.defineProperty(element, 'paused', { configurable: true, get: () => paused });
    Object.defineProperty(element, 'readyState', { configurable: true, get: () => 1 });
    vi.spyOn(element, 'play').mockImplementation(async () => { paused = false; element.dispatchEvent(new Event('play')); });
    vi.spyOn(element, 'pause').mockImplementation(() => { paused = true; element.dispatchEvent(new Event('pause')); });
}

let player;
afterEach(() => { player?.destroy(); player = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function setup() {
    document.body.innerHTML = `<section><audio src="blob:student"></audio><audio data-reference-audio></audio>
        <select><option value="0.5">0.5</option></select><button data-reference-tract></button>
        <button data-review-play></button><button data-review-voice="you"></button><button data-review-voice="reference"></button>
        <p data-review-context></p><p data-review-cue></p><p data-review-target></p><p data-review-heard></p><p data-review-moment></p><p data-review-status></p></section>`;
    const section = document.querySelector('section');
    section.querySelectorAll('audio').forEach(media);
    player = new AnalysisReferencePlayer(section, section.querySelector('audio'), section.querySelector('select'), {
        targetText: 'I walk to work now. Next.', alignment: alignment(), contactExaggeration: { enabled: false },
    });
    vi.spyOn(player, 'decodeReference').mockResolvedValue(tone(1.56));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:warped-reference');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    return player;
}

function tone(duration) {
    const sampleRate = 16000;
    const data = Float32Array.from({ length: duration * sampleRate }, (_, index) => .3 * Math.sin(2 * Math.PI * 220 * index / sampleRate));
    return { sampleRate, length: data.length, numberOfChannels: 1, getChannelData: () => data };
}

const reference = () => ({ alignment: alignment(.6), frames: Array.from({ length: 90 }, () => ({ lip_aperture: .3 })), frame_rate: 50, audio_base64: 'AA==', audio_format: 'wav', parity_stream_id: 'analysis-reference-fixture' });

describe('Analysis contextual timing', () => {
    it('includes exactly two prior syllables and stops before the next pause', () => {
        const context = selectContext(alignment(), 1.1, 1.3, 'work', 'k');
        expect(context.first.wordIndex).toBe(1);
        expect(context.start).toBeCloseTo(.16);
        expect(context.end).toBeCloseTo(1.78);
        expect(context.text).toBe('walk to work now');
    });

    it('maps the detected sound onto reference phoneme timing rather than a global ratio', () => {
        const context = selectContext(alignment(), 1.1, 1.3, 'work', 'k');
        const anchors = referenceTimeMap(alignment(), alignment(.6), context);
        expect(mappedReferenceTime(anchors, 1.1).time).toBeCloseTo(.72);
        expect(mappedReferenceTime(anchors, 1.3).time).toBeCloseTo(.78);
        expect(mappedReferenceTime(anchors, context.start).time).toBeCloseTo(.08);
        const wrong = alignment(.6);
        wrong.words[3].word = 'different';
        expect(() => referenceTimeMap(alignment(), wrong, context)).toThrow(/could not be matched/);
    });
});

describe('Analysis reference ownership', () => {
    it('starts both mouths, selects one audible voice, and pauses both from the reference mouth', async () => {
        const current = setup();
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => reference() }));
        await current.playContext(1.1, 1.3, 'work', { target_phoneme: 'k' });
        expect(current.audio.play).toHaveBeenCalledOnce();
        expect(current.reference.play).toHaveBeenCalledOnce();
        expect(current.displayTrace.count()).toBeGreaterThan(0);
        expect(current.audio.muted).toBe(false);
        expect(current.reference.muted).toBe(true);
        current.section.querySelector('[data-review-voice="reference"]').click();
        expect(current.audio.muted).toBe(true);
        expect(current.reference.muted).toBe(false);
        expect(current.reference.preservesPitch).toBe(true);
        current.audio.currentTime = 1.15;
        current.sync(true);
        expect(current.section.classList.contains('review-error-moment')).toBe(true);
        expect(current.reference.currentTime).toBeCloseTo(.99);
        expect(current.reference.playbackRate).toBe(.5);
        current.section.querySelector('[data-reference-tract]').click();
        expect(current.audio.paused).toBe(true);
        expect(current.reference.paused).toBe(true);
    });

    it('reuses full-sentence reference and discards a superseded selection', async () => {
        const current = setup();
        let resolve;
        const data = new Promise(done => { resolve = done; });
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => data });
        vi.stubGlobal('fetch', fetchMock);
        const first = current.playContext(1.1, 1.3, 'work', { target_phoneme: 'k' });
        const second = current.playContext(1.31, 1.7, 'now');
        resolve(reference());
        await Promise.all([first, second]);
        expect(fetchMock).toHaveBeenCalledOnce();
        expect(JSON.parse(fetchMock.mock.calls[0][1].body).target_text).toBe('I walk to work now. Next.');
        expect(current.context.label).toBe('now');
        expect(current.audio.play).toHaveBeenCalledOnce();
        await current.playContext(1.1, 1.3, 'work', { target_phoneme: 'k' });
        expect(fetchMock).toHaveBeenCalledOnce();
    });

    it('does not start playback after disposal during reference preparation', async () => {
        const current = setup();
        let resolve;
        vi.stubGlobal('fetch', vi.fn(() => new Promise(done => { resolve = done; })));
        const loading = current.playContext(1.1, 1.3, 'work');
        current.destroy();
        resolve({ ok: true, json: async () => reference() });
        await loading;
        expect(current.audio.play).not.toHaveBeenCalled();
        expect(current.reference.play).not.toHaveBeenCalled();
    });
});

describe('pitch-preserving reference warp', () => {
    it.each([1.4, 3.2])('matches %s seconds of learner timing without shifting a 220 Hz tone', duration => {
        const result = stretchReference(tone(2), [{ time: 0, referenceTime: 0 }, { time: duration * .4, referenceTime: .8 }, { time: duration, referenceTime: 2 }]);
        expect(result.length).toBe(Math.round(duration * 16000));
        const data = result.getChannelData(0);
        let crossings = 0;
        const first = 3200, last = data.length - 3200;
        for (let index = first; index < last; index++) if (data[index] <= 0 && data[index + 1] > 0) crossings++;
        expect(Math.abs(crossings * 16000 / (last - first) - 220)).toBeLessThan(8);
        expect(data.every(Number.isFinite)).toBe(true);
    });
});
