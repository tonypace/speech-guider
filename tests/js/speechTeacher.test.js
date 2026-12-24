import { pcmAudio, SpeechCapture } from '../../static/js/speech_capture.js';
import { SpeechLibraryController } from '../../static/js/speech_library.js';
import { SpeechReviewController } from '../../static/js/speech_review.js';
import { SpeechTeacher } from '../../static/js/speech_teacher.js';
import { cueAt, guideTime, PauseHints, suggestPauseCues, takeWindow, validCues } from '../../static/js/speech_timeline.js';

function createDeferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function makeFakeHost(overrides = {}) {
    const makeEl = (extra = {}) => ({
        value: '',
        valueAsNumber: NaN,
        textContent: '',
        disabled: false,
        hidden: false,
        children: [],
        rows: [],
        dataset: {},
        style: { setProperty: vi.fn() },
        classList: { toggle: vi.fn(), add: vi.fn(), remove: vi.fn() },
        replaceChildren(...nodes) { this.children = nodes; },
        append(...nodes) { this.children.push(...nodes); },
        after: vi.fn(),
        remove: vi.fn(),
        querySelectorAll: () => [],
        querySelector: () => ({ setAttribute: vi.fn() }),
        addEventListener: vi.fn(),
        ...extra,
    });
    const fields = {
        status: makeEl(),
        measurements: makeEl(),
        'clip-start': makeEl({ valueAsNumber: 0 }),
        'clip-end': makeEl({ valueAsNumber: 1 }),
        'take-title': makeEl({ value: 'Take 1' }),
        alias: makeEl({ value: 'Student' }),
        'review-lines': makeEl(),
        marks: makeEl(),
        selected: makeEl(),
        'review-note': makeEl(),
        retry: makeEl(),
        compare: makeEl(),
        library: makeEl(),
        script: makeEl(),
        source: makeEl({ value: 'Teacher' }),
        wpm: makeEl({ valueAsNumber: 105 }),
        voice: makeEl({ value: 'female' }),
        prompter: makeEl(),
        player: makeEl({ pause: vi.fn(), load: vi.fn(), removeAttribute: vi.fn(), play: vi.fn().mockResolvedValue() }),
        'assist-player': makeEl({ pause: vi.fn(), load: vi.fn(), removeAttribute: vi.fn() }),
        ...overrides.fields,
    };
    return {
        view: 'review',
        take: null,
        takeDirty: false,
        fields,
        status(msg) { fields.status.textContent = msg; },
        updateControls: vi.fn(),
        show: vi.fn(function show(v) { this.view = v; }),
        report: fn => fn(),
        play: vi.fn().mockResolvedValue(),
        ...overrides,
    };
}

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

describe('Speech Teacher review, library, and controller fixes', () => {
    test('coalesces overlapping /measure requests: renders 1st, discards 2nd, runs 3rd', async () => {
        const audio = pcmAudio(new Float32Array(16000 * 4));
        const take = {
            id: 't1',
            phrases: ['One'],
            cues: [{ start: 0, end: 2 }],
            windows: { 0: { start: 0, end: 2 } },
            assisted: [],
            marks: [],
            audio,
            model: audio,
            measurements: {},
        };
        const host = makeFakeHost({ take });
        const deferreds = [];
        const sent = [];
        const helpers = {
            request: vi.fn(async (_path, options) => {
                const d = createDeferred();
                deferreds.push(d);
                sent.push(options.body.get('learner').size);
                return d.promise;
            }),
            setPlayer: vi.fn(),
            makeButton: (label, handler) => {
                const b = document.createElement('button');
                b.textContent = label;
                b.addEventListener('click', handler);
                return b;
            },
            rounded: t => Math.round(t * 1000) / 1000,
            clipRange: (s, e, d) => ({ start: Math.max(0, s), end: Math.min(e, d) }),
        };
        const review = new SpeechReviewController(host, helpers);
        const makeEvidence = label => ({
            json: async () => ({
                learner_seconds: 1,
                model_seconds: 2,
                learner_pitch_change_st: null,
                model_pitch_change_st: null,
                alignment: label,
                candidates: [],
            }),
        });

        host.fields['clip-end'].valueAsNumber = 1;
        const p1 = review.measure();
        host.fields['clip-end'].valueAsNumber = 2;
        await review.measure();
        host.fields['clip-end'].valueAsNumber = 3;
        await review.measure();

        expect(helpers.request).toHaveBeenCalledTimes(1);
        deferreds[0].resolve(makeEvidence('first'));
        await p1;
        expect(host.fields.measurements.children.map(el => el.textContent)).toContain('first');
        expect(helpers.request).toHaveBeenCalledTimes(2);
        // 3rd request (3s -> 96044 bytes) replaced 2nd request (2s -> 64044 bytes).
        expect(sent).toEqual([32044, 96044]);

        deferreds[1].resolve(makeEvidence('third'));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        expect(host.fields.measurements.children.map(el => el.textContent)).toContain('third');

        // closeTake cancels pending and prevents crashes on stale responses
        host.fields['clip-end'].valueAsNumber = 1.5;
        const p4 = review.measure();
        host.takeDirty = false;
        review.closeTake();
        expect(host.take).toBeNull();
        deferreds[2].resolve(makeEvidence('stale'));
        await expect(p4).resolves.toBeUndefined();
    });

    test('openItem auto-saves dirty previous take without confirming and deep-clones record', async () => {
        const audio = pcmAudio(new Float32Array(16000));
        const saveDeferred = createDeferred();
        const confirmSpy = vi.spyOn(window, 'confirm');
        const host = makeFakeHost({
            view: 'library',
            take: { id: 'prev', title: 'Prev', phrases: ['A'], cues: [{ start: 0, end: 1 }], audio, model: audio, marks: [], windows: {}, assisted: [], measurements: {} },
            takeDirty: true,
        });
        host.review = {
            saveTake: vi.fn(() => saveDeferred.promise),
            openReview: vi.fn(),
        };
        const helpers = {
            request: vi.fn(),
            setPlayer: vi.fn(),
            makeButton: (label, handler) => {
                const b = document.createElement('button');
                b.textContent = label;
                b.addEventListener('click', handler);
                return b;
            },
        };
        const lib = new SpeechLibraryController(host, helpers);
        vi.spyOn(lib, 'loadAudio').mockResolvedValue(audio);
        window.currentTab = 'speech-teacher';

        const cachedItem = {
            id: 'saved-2',
            title: 'Saved 2',
            source: 'Teacher',
            learner: 'S1',
            finish: 'complete',
            phrases: ['Line 1'],
            cues: [{ start: 0, end: 1 }],
            endings: [],
            marks: [{ cue: 0, time: 0.5, kind: 'Teacher', note: 'Original' }],
            windows: { 0: { start: 0, end: 1 } },
            assisted: [],
            measurements: {},
        };
        const openPromise = lib.openItem(cachedItem);
        expect(host.fields.status.textContent).toBe('Saving previous take…');
        expect(host.review.saveTake).toHaveBeenCalledTimes(1);
        expect(confirmSpy).not.toHaveBeenCalled();

        saveDeferred.resolve({ id: 'prev' });
        await openPromise;

        expect(host.take.id).toBe('saved-2');
        expect(host.takeDirty).toBe(false);
        host.take.marks[0].note = 'Edited';
        expect(cachedItem.marks[0].note).toBe('Original');
        confirmSpy.mockRestore();
    });

    test('finish clamps assisted intervals to flushed audio.duration', async () => {
        const audio = pcmAudio(new Float32Array(16000 * 2));
        const fakeCapture = {
            time: 2.4,
            stop: vi.fn().mockResolvedValue(audio),
        };
        const teacher = Object.create(SpeechTeacher.prototype);
        teacher.capture = fakeCapture;
        teacher.capturePurpose = 'run';
        teacher.finishing = false;
        teacher.run = {
            source: 'Teacher',
            phrases: ['One'],
            cues: [{ start: 0, end: 1.5 }],
            endings: [],
            model: audio,
            anchors: [{ take: 0, model: 0, firstCue: 0 }],
            marks: [{ cue: 0, time: 2.3, kind: 'Teacher' }, { cue: 0, time: 1.0, kind: 'Teacher' }],
            assisted: [{ start: 0.5, end: 2.35 }, { start: 2.2, end: 2.4 }],
            assistedStart: null,
            mode: 'speaking',
        };
        teacher.fields = makeFakeHost().fields;
        teacher.fields['teacher-record'] = { textContent: '' };
        teacher.fields.retry = { textContent: '' };
        teacher.clearAssist = vi.fn();
        teacher.updateControls = vi.fn();
        teacher.review = { openReview: vi.fn() };
        teacher.status = vi.fn();

        await teacher.finish();
        expect(teacher.take.assisted).toEqual([{ start: 0.5, end: 2 }]);
        expect(teacher.take.marks).toEqual([{ cue: 0, time: 1.0, kind: 'Teacher' }]);
        expect(teacher.takeDirty).toBe(true);
    });

    test('preview clears falling-ending class on non-active phrases', async () => {
        const audio = pcmAudio(new Float32Array(16000 * 5));
        const p0 = document.createElement('p');
        const p1 = document.createElement('p');
        const prompter = document.createElement('div');
        prompter.append(p0, p1);
        const teacher = Object.create(SpeechTeacher.prototype);
        let rafCallback = null;
        const origRaf = globalThis.requestAnimationFrame;
        globalThis.requestAnimationFrame = cb => {
            rafCallback = cb;
            return 1;
        };
        try {
            const player = {
                paused: false,
                currentTime: 1.9,
                onplaying: null,
            };
            teacher.fields = {
                ...makeFakeHost().fields,
                prompter,
                help: { hidden: false },
                keep: { hidden: false },
                rejoin: { hidden: false },
                mark: { hidden: false },
                finish: { textContent: '' },
                hint: { textContent: '' },
                player,
            };
            teacher.view = 'run';
            teacher.capture = null;
            teacher.snapshot = () => ({
                source: 'Teacher',
                phrases: ['First phrase', 'Second phrase'],
                cues: [{ start: 0, end: 2 }, { start: 2.1, end: 4 }],
                endings: [0],
                model: audio,
            });
            teacher.show = vi.fn(() => { teacher.view = 'run'; });
            teacher.setupPrompter = vi.fn();
            teacher.drawCue = vi.fn();
            teacher.play = vi.fn().mockResolvedValue();

            await teacher.preview();
            player.onplaying();
            expect(p0.classList.contains('falling-ending')).toBe(true);
            expect(p1.classList.contains('falling-ending')).toBe(false);

            player.currentTime = 2.2;
            rafCallback();
            expect(p0.classList.contains('falling-ending')).toBe(false);
            expect(p1.classList.contains('falling-ending')).toBe(false);
        } finally {
            globalThis.requestAnimationFrame = origRaf;
        }
    });

    test('generate stores Generated result without hijacking source when user switched to Teacher', async () => {
        const audio = pcmAudio(new Float32Array(16000 * 3));
        const genDeferred = createDeferred();
        const origFetch = globalThis.fetch;
        const origOffline = window.OfflineAudioContext;
        const origAudioCtx = window.AudioContext;
        globalThis.fetch = vi.fn(() => genDeferred.promise);
        window.OfflineAudioContext = class {
            decodeAudioData() {
                return Promise.resolve({
                    length: audio.samples.length,
                    duration: audio.duration,
                    numberOfChannels: 1,
                    sampleRate: audio.rate,
                    getChannelData: () => audio.samples,
                });
            }
        };
        try {
            const teacher = Object.create(SpeechTeacher.prototype);
            const teacherAudio = pcmAudio(new Float32Array(16000 * 3));
            teacher.view = 'prepare';
            teacher.revision = 1;
            teacher.sourceRevision = 0;
            teacher.phrases = ['First phrase', 'Second phrase'];
            teacher.pauses = [0.5, 0];
            teacher.guides = new Map([
                ['Teacher', { audio: teacherAudio, cues: [{ start: 0, end: 1 }, { start: 1.5, end: 2.5 }], undo: [] }],
            ]);
            teacher.fields = makeFakeHost({
                fields: {
                    source: { value: 'Teacher' },
                    wpm: { valueAsNumber: 105 },
                    voice: { value: 'female' },
                    status: { textContent: '' },
                },
            }).fields;
            teacher.updateControls = vi.fn();
            teacher.setGuide = vi.fn();
            teacher.selectCue = vi.fn();
            teacher.status = msg => { teacher.fields.status.textContent = msg; };

            const genPromise = teacher.generate();
            // User switches source while waiting
            teacher.sourceRevision += 1;
            genDeferred.resolve({
                ok: true,
                headers: new Headers({ 'X-Speech-Cues': '0:16000,24000:40000' }),
                blob: async () => ({ arrayBuffer: async () => new ArrayBuffer(8) }),
            });
            await genPromise;

            expect(teacher.guides.has('Generated')).toBe(true);
            expect(teacher.setGuide).not.toHaveBeenCalled();
            expect(teacher.fields.source.value).toBe('Teacher');
            expect(teacher.fields.status.textContent).toBe('Generated guide ready.');
        } finally {
            globalThis.fetch = origFetch;
            window.OfflineAudioContext = origOffline;
            window.AudioContext = origAudioCtx;
        }
    });

    test('deleting the currently open take clears its id and marks it dirty', async () => {
        const host = makeFakeHost({
            take: { id: 'open-id', title: 'Open take', phrases: ['A'], cues: [{ start: 0, end: 1 }], marks: [], windows: {}, assisted: [], measurements: {} },
            takeDirty: false,
        });
        host.report = fn => fn();
        host.status = vi.fn();
        const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
        const helpers = {
            request: vi.fn().mockResolvedValue({}),
            makeButton: (label, handler) => {
                const b = document.createElement('button');
                b.textContent = label;
                b.addEventListener('click', handler);
                return b;
            },
        };
        const lib = new SpeechLibraryController(host, helpers);
        lib.library = [{ id: 'open-id', title: 'Open take', source: 'Teacher', learner: 'S1', finish: 'complete' }];
        lib.renderLibrary();

        const buttons = host.fields.library.children[0].querySelectorAll('button');
        const deleteBtn = Array.from(buttons).find(b => b.textContent === 'Delete');
        deleteBtn.click();
        await Promise.resolve();
        await Promise.resolve();

        expect(helpers.request).toHaveBeenCalledWith('/library/open-id', { method: 'DELETE' });
        expect(host.take.id).toBeNull();
        expect(host.takeDirty).toBe(true);
        confirmSpy.mockRestore();
    });

    test('buildReplacedGeneratedPhrase clamps cue end tolerance to sample length', () => {
        const teacher = Object.create(SpeechTeacher.prototype);
        const guideAudio = pcmAudio(new Float32Array(16000 * 2), 16000);
        const replAudio = pcmAudio(new Float32Array(16000), 16000);
        const res = teacher.buildReplacedGeneratedPhrase(
            { audio: guideAudio, cues: [{ start: 0, end: 1 }, { start: 1, end: 2.001 }] },
            1,
            replAudio,
            { start: 0, end: 1 },
        );
        expect(res.audio.samples.length).toBe(16000 * 2);
        expect(res.cues[1].end).toBeCloseTo(2, 3);
    });

    test('finish releases capture state when capture.stop rejects', async () => {
        const teacher = Object.create(SpeechTeacher.prototype);
        teacher.capture = { time: 1.0, stop: vi.fn().mockRejectedValue(new Error('stop boom')) };
        teacher.capturePurpose = 'run';
        teacher.finishing = false;
        teacher.run = { mode: 'speaking' };
        teacher.fields = makeFakeHost().fields;
        teacher.fields['teacher-record'] = { textContent: 'Stop teacher recording' };
        teacher.fields.retry = { textContent: 'Finish practice clip' };
        teacher.clearAssist = vi.fn();
        teacher.updateControls = vi.fn();

        await expect(teacher.finish()).rejects.toThrow('stop boom');
        expect(teacher.capture).toBeNull();
        expect(teacher.capturePurpose).toBeNull();
        expect(teacher.finishing).toBe(false);
        expect(teacher.fields['teacher-record'].textContent).toBe('Record teacher');
        expect(teacher.fields.retry.textContent).toBe('Try this phrase');
        expect(teacher.updateControls).toHaveBeenCalledTimes(1);
    });

    test('selectReview computes review-note from saved confirmed clip', () => {
        const audio = pcmAudio(new Float32Array(16000 * 5));
        const host = makeFakeHost({
            take: {
                phrases: ['Line 1'],
                cues: [{ start: 0, end: 1 }],
                windows: { 0: { start: 0.5, end: 2.5 } },
                assisted: [{ start: 0.4, end: 0.8 }],
                marks: [],
                audio,
                model: audio,
                measurements: {
                    0: {
                        clip: { start: 1.0, end: 2.0 },
                        evidence: {
                            learner_seconds: 1,
                            model_seconds: 1,
                            learner_pitch_change_st: null,
                            model_pitch_change_st: null,
                            alignment: 'No pronunciation candidates',
                            candidates: [],
                        },
                    },
                },
            },
        });
        const review = new SpeechReviewController(host, {
            rounded: t => Math.round(t * 1000) / 1000,
            clipRange: (s, e, d) => ({ start: Math.max(0, s), end: Math.min(e, d) }),
        });

        review.selectReview(0);
        expect(host.fields['clip-start'].value).toBe(1);
        expect(host.fields['clip-end'].value).toBe(2);
        expect(host.fields['review-note'].textContent).toBe('Confirmed clip.');
    });
});
