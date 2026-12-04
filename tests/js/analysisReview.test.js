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
    Object.defineProperty(element, 'readyState', { configurable: true, get: () => 4 });
    vi.spyOn(element, 'play').mockImplementation(async () => { paused = false; element.dispatchEvent(new Event('play')); element.dispatchEvent(new Event('playing')); });
    vi.spyOn(element, 'load').mockImplementation(() => {});
    vi.spyOn(element, 'pause').mockImplementation(() => { paused = true; element.dispatchEvent(new Event('pause')); });
}

let player;
afterEach(() => { player?.destroy(); player = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function setup() {
    document.body.innerHTML = `<section><audio src="blob:student"></audio>
        <select><option value="0.5">0.5</option></select><button data-reference-tract></button>
        <button data-review-play></button><button data-review-voice="silent"></button><button data-review-voice="you"></button><button data-review-voice="reference"></button>
        <p data-review-context></p><p data-review-cue></p><p data-review-target></p><p data-review-heard></p><p data-review-moment></p><p data-review-status></p></section>`;
    const section = document.querySelector('section');
    section.querySelectorAll('audio').forEach(media);
    player = new AnalysisReferencePlayer(section, section.querySelector('audio'), section.querySelector('select'), {
        targetText: 'I walk to work now. Next.', studentBlob: new Blob(['test']), alignment: alignment(), contactExaggeration: { enabled: false },
    });
    window.AudioContext = vi.fn(() => { throw new Error('Live media bridge must not be used'); });
    window.OfflineAudioContext = class {};
    vi.spyOn(player, 'loadStudent').mockResolvedValue(tone(2.6));
    vi.spyOn(player, 'decodeReference').mockResolvedValue(tone(1.56));
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:clip-${URL.createObjectURL.mock.calls.length}`);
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

    it('handles tight TTS tails where reference total_duration equals the final word end', () => {
        const stu = alignment();
        const ref = alignment(.6);
        // Reference audio ends immediately at final word boundary without tail padding
        const lastWord = ref.words[3];
        ref.total_duration = lastWord.end_time;
        const context = selectContext(stu, 1.1, 1.3, 'work', 'k');
        const anchors = referenceTimeMap(stu, ref, context);
        expect(anchors[0].time).toBeCloseTo(context.start);
        expect(anchors.at(-1).time).toBeCloseTo(context.end);
        expect(anchors.at(-1).referenceTime).toBeCloseTo(ref.total_duration);
    });
});

describe('Analysis reference ownership', () => {
    it('starts both mouths, selects one audible voice, and pauses both from the reference mouth', async () => {
        const current = setup();
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => reference() }));
        await current.playContext(1.1, 1.3, 'work', { target_phoneme: 'k' });
        expect(current.audio.play).toHaveBeenCalledOnce();
        expect(window.AudioContext).not.toHaveBeenCalled();
        expect(current.clips.size).toBe(1);
        expect(current.displayTrace.count()).toBeGreaterThan(0);
        expect(current.audio.muted).toBe(false);
        expect(current.audio.getAttribute('src')).toBe(current.activeClip.you);
        await current.setVoice('reference');
        expect(current.audio.muted).toBe(false);
        expect(current.audio.getAttribute('src')).toBe(current.activeClip.reference);
        expect(current.audio.preservesPitch).toBe(true);
        current.audio.currentTime = 1.15 - current.context.start;
        current.sync(true);
        expect(current.section.classList.contains('review-error-moment')).toBe(true);
        expect(current.currentTime()).toBeCloseTo(1.15);
        expect(current.audio.playbackRate).toBe(.5);
        current.section.querySelector('[data-reference-tract]').click();
        expect(current.audio.paused).toBe(true);
        expect(current.animation).toBeNull();
    });

    it('does not animate on play requests before the media actually starts playing', async () => {
        const current = setup();
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => reference() }));
        let finishPlay;
        current.audio.play.mockImplementation(() => new Promise(resolve => { finishPlay = resolve; }));
        const preparing = current.playContext(1.1, 1.3, 'work');
        await vi.waitFor(() => expect(finishPlay).toBeTypeOf('function'));
        current.audio.dispatchEvent(new Event('play'));
        expect(current.animation).toBeNull();
        Object.defineProperty(current.audio, 'paused', { configurable: true, get: () => false });
        current.audio.dispatchEvent(new Event('playing'));
        expect(current.animation).not.toBeNull();
        finishPlay();
        await preparing;
    });

    it('cancels pending preparation without late playback and supports full synced silent playback', async () => {
        const current = setup();
        let release;
        vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { release = resolve; })));
        const preparing = current.playContext(1.1, 1.3, 'work');
        await vi.waitFor(() => expect(release).toBeTypeOf('function'));
        current.reset();
        release({ ok: true, json: async () => reference() });
        await preparing;
        expect(current.audio.play).not.toHaveBeenCalled();
        current.setVoice('silent');
        await current.playWhole();
        expect(current.audio.play).toHaveBeenCalledOnce();
        expect(current.audio.muted).toBe(true);
        expect(current.audio.getAttribute('src')).toBe(current.activeClip.you);
        expect(current.context.lastWord).toBe(5);
        expect(current.section.classList.contains('review-error-moment')).toBe(false);
        current.reset();
        expect(current.audio.currentTime).toBe(0);
        expect(current.context).toBeNull();
    });

    it('preserves the cursor across rapid voice switches without overlapping playback', async () => {
        const current = setup();
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => reference() }));
        await current.playContext(1.1, 1.3, 'work');
        current.audio.currentTime = .7;
        const waiting = [];
        vi.spyOn(current, 'ready').mockImplementation(() => new Promise(resolve => waiting.push(resolve)));
        const first = current.setVoice('reference');
        const second = current.setVoice('you');
        waiting.forEach(resolve => resolve());
        await Promise.all([first, second]);
        expect(current.audio.currentTime).toBeCloseTo(.7);
        expect(current.audio.getAttribute('src')).toBe(current.activeClip.you);
        expect(current.audio.play).toHaveBeenCalledTimes(2);
        expect(current.pending).toBe(false);
    });

    it('caches continuous mono waves and leaves the recording samples unchanged', async () => {
        const current = setup();
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => reference() }));
        await current.playContext(1.1, 1.3, 'work');
        for (const [clipIndex, [blob]] of URL.createObjectURL.mock.calls.entries()) {
            const bytes = await new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsArrayBuffer(blob); });
            const view = new DataView(bytes);
            expect(view.getUint16(22, true)).toBe(1);
            expect(view.getUint32(24, true)).toBe(16000);
            const samples = new Int16Array(bytes, 44);
            if (clipIndex === 0) {
                const original = tone(2.6).getChannelData(0);
                const offset = Math.round(current.context.start * 16000);
                for (let index = 0; index < samples.length; index += 157) {
                    expect(Math.abs(samples[index] / 32768 - original[offset + index])).toBeLessThan(2 / 32768);
                }
            }
            for (let first = 320; first < samples.length - 320; first += 160) {
                const energy = samples.slice(first, first + 160).reduce((sum, value) => sum + (value / 32768) ** 2, 0);
                expect(Math.sqrt(energy / 160)).toBeGreaterThan(.15);
            }
        }
        expect(window.AudioContext).not.toHaveBeenCalled();
    });

    it('reuses full-sentence reference and discards a superseded selection', async () => {
        const current = setup();
        let resolve;
        const data = new Promise(done => { resolve = done; });
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => data });
        vi.stubGlobal('fetch', fetchMock);
        const first = current.playContext(1.1, 1.3, 'work', { target_phoneme: 'k' });
        const second = current.playContext(1.31, 1.7, 'now');
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
        resolve(reference());
        await Promise.all([first, second]);
        expect(fetchMock).toHaveBeenCalledOnce();
        expect(JSON.parse(fetchMock.mock.calls[0][1].body).target_text).toBe('I walk to work now. Next.');
        expect(current.context.label).toBe('now');
        expect(current.audio.play).toHaveBeenCalledOnce();
        await current.playContext(1.1, 1.3, 'work', { target_phoneme: 'k' });
        expect(fetchMock).toHaveBeenCalledOnce();
        expect(URL.createObjectURL).toHaveBeenCalledTimes(4); // Two cached mono clips per context.
    });

    it('does not start playback after disposal during reference preparation', async () => {
        const current = setup();
        let resolve;
        vi.stubGlobal('fetch', vi.fn(() => new Promise(done => { resolve = done; })));
        const loading = current.playContext(1.1, 1.3, 'work');
        await vi.waitFor(() => expect(resolve).toBeTypeOf('function'));
        current.destroy();
        resolve({ ok: true, json: async () => reference() });
        await loading;
        expect(current.audio.play).not.toHaveBeenCalled();
        expect(current.animation).toBeNull();
    });

    it('restores studentUrl on reset, deduplicates identical sync frames, and protects activeClip from LRU eviction', async () => {
        document.body.innerHTML = `<section><audio src="blob:student-full"></audio>
            <select><option value="0.5">0.5</option></select><button data-reference-tract></button>
            <button data-review-play></button><button data-review-voice="silent"></button><button data-review-voice="you"></button><button data-review-voice="reference"></button>
            <p data-review-context></p><p data-review-cue></p><p data-review-target></p><p data-review-heard></p><p data-review-moment></p><p data-review-status></p></section>`;
        const section = document.querySelector('section');
        section.querySelectorAll('audio').forEach(media);
        player = new AnalysisReferencePlayer(section, section.querySelector('audio'), section.querySelector('select'), {
            targetText: 'I walk to work now. Next.',
            studentBlob: new Blob(['test']),
            studentUrl: 'blob:student-full',
            alignment: alignment(),
            contactExaggeration: { enabled: false },
        });
        window.OfflineAudioContext = class {};
        vi.spyOn(player, 'loadStudent').mockResolvedValue(tone(2.6));
        vi.spyOn(player, 'decodeReference').mockResolvedValue(tone(1.56));
        let urlCounter = 0;
        vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:clip-${++urlCounter}`);
        const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => reference() }));

        await player.playContext(1.1, 1.3, 'work');
        const initialCount = player.displayTrace.count();
        // Repeated sync() at identical playback position must not log duplicate parity frames
        player.sync();
        player.sync();
        expect(player.displayTrace.count()).toBe(initialCount);

        // Prepare 13 other clips while activeClip is kept; activeClip must not be evicted/revoked
        const pinnedClip = player.activeClip;
        for (let idx = 1; idx <= 13; idx += 1) {
            player.prepareClip(tone(2.6), tone(1.56), [
                { time: 0.1 + idx * 0.01, referenceTime: 0.05 },
                { time: 0.5 + idx * 0.01, referenceTime: 0.35 },
            ]);
        }
        expect([...player.clips.values()]).toContain(pinnedClip);
        expect(revokeSpy).not.toHaveBeenCalledWith(pinnedClip.you);

        player.reset();
        expect(player.audio.getAttribute('src')).toBe('blob:student-full');
        expect(player.activeClip).toBeNull();
        expect(player.section.querySelector('[data-review-voice="reference"]').disabled).toBe(true);
    });

    it('skips paused to the phoneme midpoint when seekToMoment is requested', async () => {
        const current = setup();
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => reference() }));

        await current.playContext(
            1.1,
            1.3,
            'work',
            { target_phoneme: 'k', predicted_phoneme: '<deleted>' },
            { seekToMoment: true },
        );
        expect(current.audio.play).not.toHaveBeenCalled();
        expect(current.currentTime()).toBeCloseTo(1.2);
        expect(current.section.classList.contains('review-error-moment')).toBe(true);
        expect(current.section.querySelector('[data-review-target]').textContent).toBe('Target /k/');
        expect(current.section.querySelector('[data-review-play]').textContent).toBe('Play synced');
        expect(current.section.querySelector('[data-review-moment]').textContent).toBe('Sound to check — now');

        await current.playContext(
            1.1,
            1.3,
            'work',
            { target_phoneme: 'k', is_error_moment: false },
            { seekToMoment: true },
        );
        expect(current.audio.play).not.toHaveBeenCalled();
        expect(current.currentTime()).toBeCloseTo(1.2);
        expect(current.section.classList.contains('review-error-moment')).toBe(false);
        expect(current.section.querySelector('[data-review-moment]').textContent).toBe('Showing /k/');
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
