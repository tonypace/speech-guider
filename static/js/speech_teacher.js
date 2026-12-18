import { decodeSpeech, MAX_TAKE_SECONDS, pcmAudio, PCM_RATE, SpeechCapture } from './speech_capture.js';
import { cueAt, guideTime, PauseHints, suggestPauseCues, takeWindow, validCues } from './speech_timeline.js';
import { microphoneError } from './microphone.js';

const API = '/api/speech-teacher';
const emptyCue = () => ({ start: null, end: null });
const rounded = time => Math.round(time * 1000) / 1000;
const clipRange = (start, end, duration) => ({
    start: Math.min(Math.max(0, start), duration),
    end: Math.min(Math.max(0, end), duration),
});

async function request(path, options) {
    const response = await fetch(API + path, options);
    if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(typeof body.detail === 'string' ? body.detail : 'Speech Teacher could not complete the request.');
    }
    return response;
}

function setPlayer(player, blob) {
    player.pause();
    if (player.dataset.url) URL.revokeObjectURL(player.dataset.url);
    delete player.dataset.url;
    if (blob) {
        player.dataset.url = URL.createObjectURL(blob);
        player.src = player.dataset.url;
    } else {
        player.removeAttribute('src');
        player.load();
    }
}

function makeButton(label, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', handler);
    return button;
}

class SpeechTeacher {
    constructor(panel) {
        this.panel = panel;
        this.fields = Object.fromEntries(Array.from(panel.querySelectorAll('[data-speech]'), el => [el.dataset.speech, el]));
        this.view = 'prepare';
        this.phrases = [];
        this.endings = new Set();
        this.guides = new Map();
        this.library = [];
        this.selection = 0;
        this.revision = 0;
        this.take = null;
        this.bind();
        this.show('prepare');
    }

    get source() { return this.fields.source.value; }
    get guide() { return this.guides.get(this.source); }

    bind() {
        const actions = {
            'prepare-tab': () => this.show('prepare'), start: () => this.startRun(),
            'review-tab': () => this.openReview(), 'library-tab': () => this.openLibrary(),
            apply: () => this.applyScript(), generate: () => this.generate(),
            regenerate: () => this.generate(this.selection),
            'cancel-generation': () => {
                this.abortGeneration();
                this.updateControls();
                this.status('Generation cancelled.');
            },
            'teacher-record': () => this.recordTeacher(), 'tap-start': () => this.tap('start'),
            'tap-end': () => this.tap('end'), undo: () => this.undo(),
            preview: () => this.preview(), echo: () => this.previewEcho(),
            suggest: () => this.suggestCues(),
            'save-guide': () => this.saveGuide(), help: () => this.help(),
            keep: () => this.keepListening(), rejoin: () => this.requestRejoin(),
            mark: () => this.mark(), finish: () => this.capture ? this.finish() : this.show('prepare'),
            whole: () => this.play(this.take.audio), 'save-take': () => this.saveTake(),
            discard: () => this.closeTake(), 'play-me': () => this.playSelectedTake(),
            'play-model': () => this.playModel(), 'play-other': () => this.playOther(),
            retry: () => this.recordRetry(), measure: () => this.measure(),
            'add-note': () => this.addNote(), 'dismiss-mark': () => this.dismissMark(),
        };
        for (const [key, handler] of Object.entries(actions)) {
            this.fields[key].addEventListener('click', () => this.report(handler));
        }
        this.fields.import.addEventListener('change', () => this.report(() => this.importTeacher()));
        this.fields.source.addEventListener('change', () => this.renderGuide());
        this.fields.script.addEventListener('input', () => {
            this.abortGeneration();
            this.updateControls();
        });
        this.fields.marks.addEventListener('change', () => {
            const value = this.fields.marks.value;
            if (value === '' || !this.take) return;
            const mark = this.take.marks[Number(value)];
            this.selectReview(mark.cue, mark);
        });
        this.fields['text-size'].addEventListener('input', () => {
            this.panel.style.setProperty('--speech-line-size', `${this.fields['text-size'].valueAsNumber}px`);
        });
        window.addEventListener('speechguider:tabchange', ({ detail }) => {
            if (detail !== 'speech-teacher') this.leave();
        });
        window.addEventListener('pagehide', () => {
            this.capture?.close();
            this.abortGeneration();
        });
    }

    async report(handler) {
        try {
            await handler();
        } catch (error) {
            if (error.name !== 'AbortError') this.status(error.message);
        }
    }

    status(message) { this.fields.status.textContent = message; }

    show(view) {
        if (this.capture || this.finishing) return;
        cancelAnimationFrame(this.raf);
        this.fields.player.onplaying = null;
        this.view = view;
        this.panel.querySelectorAll('[data-view]').forEach(section => { section.hidden = section.dataset.view !== view; });
        setPlayer(this.fields.player);
        this.fields.player.hidden = true;
        this.status('');
        this.updateControls();
        if (view === 'prepare') this.renderGuide();
    }

    updateControls() {
        const recording = Boolean(this.capture || this.finishing);
        const matches = this.fields.script.value.trim() === this.appliedText;
        const ready = Boolean(matches && this.guide && validCues(this.guide.cues, this.guide.audio.duration));
        this.fields.start.disabled = recording || !ready;
        this.fields['review-tab'].disabled = recording || !this.take;
        this.fields['library-tab'].disabled = recording;
        this.fields['prepare-tab'].disabled = recording;
        this.fields.apply.disabled = recording || !this.fields.script.value.trim();
        this.fields.generate.disabled = recording || !matches || !this.phrases.length || !!this.generation;
        this.fields.regenerate.disabled = !ready || this.source !== 'Generated' || recording || !!this.generation;
        this.fields['cancel-generation'].hidden = !this.generation;
        this.fields.import.disabled = recording || !matches;
        this.fields.source.disabled = recording;
        this.fields.script.disabled = recording;
        this.fields['teacher-record'].disabled = (recording && this.capturePurpose !== 'teacher') || !matches;
        this.fields['save-guide'].disabled = recording || !ready;
        this.fields.preview.disabled = recording || !ready;
        this.fields.echo.disabled = recording || !ready;
        this.fields.suggest.disabled = recording || !this.guide || this.source !== 'Teacher' || !matches;
        for (const key of ['tap-start', 'tap-end', 'undo']) this.fields[key].disabled = recording || !this.guide || !matches;
        this.fields.retry.disabled = (recording && this.capturePurpose !== 'retry') || !this.take;
        this.fields.discard.disabled = recording;
    }

    applyScript() {
        const text = this.fields.script.value.trim();
        const phrases = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        if (!phrases.length || phrases.length > 100 || phrases.some(line => line.length > 200)) {
            throw new Error('Use 1–100 nonempty lines with up to 200 characters per phrase.');
        }
        if (text !== this.appliedText) {
            this.abortGeneration();
            this.revision++;
            this.appliedText = text;
            this.phrases = phrases;
            this.endings.clear();
            this.pauses = phrases.map((_, index) => index === phrases.length - 1 ? 0 : 0.7);
            this.guides.clear();
            this.selection = 0;
        }
        this.renderGuide();
        this.status(`${phrases.length} phrases ready. Add a teacher reading or generate an exemplar.`);
    }

    renderGuide() {
        const guide = this.guide;
        const rows = this.phrases.map((phrase, i) => {
            const row = document.createElement('tr');
            const phraseCell = row.insertCell();
            const select = makeButton(phrase, () => {
                this.selectCue(i);
                const start = this.guide?.cues[i]?.start;
                if (Number.isFinite(start) && this.fields.player.readyState > 0) this.fields.player.currentTime = start;
            });
            phraseCell.append(select);
            ['start', 'end', 'pause'].forEach(edge => {
                const input = document.createElement('input');
                input.type = 'number';
                input.min = '0';
                input.step = '0.001';
                input.value = (edge === 'pause' ? this.pauses[i] : guide?.cues[i][edge]) ?? '';
                input.setAttribute('aria-label', `Phrase ${i + 1} ${edge}`);
                input.disabled = edge !== 'pause' && !guide;
                input.addEventListener('focus', () => this.selectCue(i));
                input.addEventListener('change', () => {
                    if (edge === 'pause') this.pauses[i] = input.valueAsNumber;
                    else this.editCue(i, edge, input.valueAsNumber);
                });
                row.insertCell().append(input);
            });
            const ending = document.createElement('input');
            ending.type = 'checkbox';
            ending.checked = this.endings.has(i);
            ending.setAttribute('aria-label', `Mark phrase ${i + 1} as a falling ending`);
            ending.addEventListener('change', () => {
                if (ending.checked) this.endings.add(i);
                else this.endings.delete(i);
            });
            row.insertCell().append(ending);
            return row;
        });
        this.fields.cues.replaceChildren(...rows);
        const minutes = guide ? guide.audio.duration / 60 : 0;
        const words = this.phrases.reduce((sum, phrase) => sum + phrase.split(/\s+/).length, 0);
        this.fields['guide-summary'].textContent = guide
            ? `${this.source} exemplar · ${Math.floor(minutes)}:${String(Math.floor(guide.audio.duration % 60)).padStart(2, '0')} · ${Math.round(words / minutes)} words/min including pauses`
            : '';
        this.selectCue(this.selection);
        this.updateControls();
        if (this.view === 'prepare') {
            setPlayer(this.fields.player, guide?.audio.wav());
            this.fields.player.hidden = !guide;
        }
    }

    selectCue(index) {
        this.selection = index;
        Array.from(this.fields.cues.rows).forEach((row, i) => {
            row.querySelector('button').setAttribute('aria-current', String(i === index));
        });
    }

    editCue(index, edge, value) {
        const guide = this.guide;
        const old = guide.cues[index][edge];
        guide.undo.push({ index, edge, old });
        guide.cues[index][edge] = Number.isFinite(value) ? value : null;
        this.updateControls();
    }

    tap(edge) {
        const player = this.fields.player;
        if (player.readyState === 0) return;
        this.editCue(this.selection, edge, rounded(player.currentTime));
        this.refreshCueRow(this.selection);
        if (edge === 'end' && this.selection + 1 < this.phrases.length) this.selectCue(this.selection + 1);
    }

    refreshCueRow(index) {
        const inputs = this.fields.cues.rows[index].querySelectorAll('input');
        inputs[0].value = this.guide.cues[index].start ?? '';
        inputs[1].value = this.guide.cues[index].end ?? '';
    }

    undo() {
        const change = this.guide.undo.pop();
        if (!change) return;
        if (change.cues) {
            this.guide.cues = change.cues;
            this.renderGuide();
            return;
        }
        this.guide.cues[change.index][change.edge] = change.old;
        this.refreshCueRow(change.index);
        this.selectCue(change.index);
        this.updateControls();
    }

    suggestCues() {
        const guide = this.guide;
        const cues = suggestPauseCues(guide.audio, this.phrases.length);
        if (!cues) throw new Error('Too few clear pauses for suggestions. Set cue times while listening to the teacher reading.');
        guide.undo.push({ cues: guide.cues });
        guide.cues = cues.map(({ start, end }) => ({ start: rounded(start), end: rounded(end) }));
        this.renderGuide();
        this.status('Suggested from silence. Check every phrase against the teacher audio before rehearsing.');
    }

    abortGeneration() {
        this.generation?.abort();
        this.generation = null;
    }

    async generate(selectedIndex = null) {
        if (this.pauses.some(time => !Number.isFinite(time) || time < 0 || time > 8)) {
            throw new Error('Generated pauses must be between 0 and 8 seconds.');
        }
        const generation = new AbortController();
        this.generation = generation;
        const revision = this.revision;
        const old = selectedIndex === null ? null : this.guide;
        const indices = old ? (selectedIndex ? [0, selectedIndex] : [0]) : this.phrases.map((_, i) => i);
        const phrases = indices.map(index => this.phrases[index]);
        const pauses = old ? indices.map(() => 0) : this.pauses;
        this.updateControls();
        this.status(old ? 'Regenerating selected phrase.' : 'Generating the exemplar locally. Full speeches can take several minutes.');
        try {
            const response = await request('/generate', {
                method: 'POST', signal: generation.signal, headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ phrases, pauses, wpm: this.fields.wpm.valueAsNumber,
                    voice: this.fields.voice.value.trim() }),
            });
            const audio = await decodeSpeech(await response.blob());
            if (generation.signal.aborted || revision !== this.revision) return;
            const cues = (response.headers.get('X-Speech-Cues') || '').split(',').map(pair => {
                const [start, end] = pair.split(':').map(value => Number(value) / PCM_RATE);
                return { start, end };
            });
            if (cues.length !== phrases.length || !validCues(cues, audio.duration)) {
                throw new Error('Generated cue times do not match the audio.');
            }
            if (old) this.replaceGeneratedPhrase(old, selectedIndex, audio, cues.at(-1));
            else this.setGuide('Generated', audio, cues);
            this.status('Generated guide ready. Preview the joins and pauses before rehearsing.');
        } finally {
            if (this.generation === generation) this.generation = null;
            this.updateControls();
        }
    }

    replaceGeneratedPhrase(guide, index, audio, replacement) {
        const rate = guide.audio.rate;
        if (rate !== audio.rate) throw new Error('Replacement audio uses a different sample rate.');
        const cue = guide.cues[index];
        const start = Math.round(cue.start * rate);
        const end = Math.round(cue.end * rate);
        const edited = audio.samples.subarray(Math.round(replacement.start * rate), Math.round(replacement.end * rate));
        const delta = edited.length - (end - start);
        const samples = new Float32Array(guide.audio.samples.length + delta);
        samples.set(guide.audio.samples.subarray(0, start));
        samples.set(edited, start);
        samples.set(guide.audio.samples.subarray(end), start + edited.length);
        const cues = guide.cues.map((item, i) => ({
            start: (Math.round(item.start * rate) + (i > index ? delta : 0)) / rate,
            end: (Math.round(item.end * rate) + (i >= index ? delta : 0)) / rate,
        }));
        if (samples.length > MAX_TAKE_SECONDS * rate || !validCues(cues, samples.length / rate)) {
            throw new Error('Replacement does not fit the guide timeline.');
        }
        this.setGuide('Generated', pcmAudio(samples, rate), cues);
        this.selectCue(index);
    }

    async importTeacher() {
        const file = this.fields.import.files[0];
        this.fields.import.value = '';
        if (!file) return;
        if (file.size > 50 * 1024 * 1024) throw new Error('Choose a recording under 50 MiB.');
        const revision = this.revision;
        const audio = await decodeSpeech(file);
        if (revision === this.revision && this.fields.script.value.trim() === this.appliedText && this.view === 'prepare') {
            this.setGuide('Teacher', audio, this.phrases.map(emptyCue));
            this.status('Teacher audio ready. Play it and set the start and end of each phrase.');
        }
    }

    setGuide(source, audio, cues) {
        this.guides.set(source, { audio, cues, undo: [] });
        this.fields.source.value = source;
        this.selection = 0;
        this.renderGuide();
    }

    async startCapture(purpose, onSignal = () => {}) {
        if (this.capture || this.finishing) return null;
        const capture = new SpeechCapture((time, rms, peak) => {
            if (this.capture !== capture || this.finishing) return;
            if (time >= MAX_TAKE_SECONDS - 0.1) {
                void this.finish('Reached the eight-minute recording limit.');
            } else onSignal(time, rms, peak);
        }, message => { if (this.capture === capture) void this.finish(message); });
        this.capture = capture;
        this.capturePurpose = purpose;
        this.updateControls();
        try {
            await capture.start();
            return this.capture === capture ? capture : null;
        } catch (error) {
            if (this.capture === capture) {
                this.capture = null;
                capture.close();
                this.updateControls();
                throw new Error(microphoneError(error), { cause: error });
            }
            return null;
        }
    }

    async recordTeacher() {
        if (this.capturePurpose === 'teacher' && this.capture) return this.finish();
        setPlayer(this.fields.player);
        this.fields['teacher-record'].textContent = 'Stop teacher recording';
        this.status('Opening microphone…');
        try {
            if (await this.startCapture('teacher')) this.status('Recording teacher exemplar.');
        } finally {
            if (!this.capture) this.fields['teacher-record'].textContent = 'Record teacher';
        }
    }

    snapshot() {
        if (!this.guide || !validCues(this.guide.cues, this.guide.audio.duration)) {
            throw new Error('Set ordered start and end times for every phrase first.');
        }
        return { source: this.source, phrases: [...this.phrases], cues: this.guide.cues.map(cue => ({ ...cue })),
            endings: [...this.endings], model: this.guide.audio };
    }

    setupPrompter(phrases) {
        this.fields.prompter.replaceChildren(...phrases.map(phrase => {
            const p = document.createElement('p');
            p.textContent = phrase;
            return p;
        }));
        this.activeCue = -1;
    }

    async startRun() {
        const guide = this.snapshot();
        if (this.take && !this.take.id && !window.confirm('Start a new rehearsal and replace the unsaved take?')) return;
        this.abortGeneration();
        this.show('run');
        this.setupPrompter(guide.phrases);
        this.run = { ...guide, mode: 'count', anchors: [], marks: [], assisted: [], noise: [], hintUntil: 0,
            useHints: this.fields.hints.checked, hintText: '', everAssisted: false };
        for (const key of ['help', 'mark']) this.fields[key].hidden = false;
        this.fields.help.disabled = true;
        this.fields.mark.disabled = true;
        this.fields.keep.hidden = true;
        this.fields.rejoin.hidden = true;
        this.fields.help.textContent = 'Help';
        this.fields.finish.textContent = 'Finish';
        this.status('Opening microphone… Use headphones for Help.');
        try {
            if (!await this.startCapture('run', (...signal) => this.signal(...signal))) return;
            this.status('Recording · Follow the highlighted phrase.');
            this.frame();
        } catch (error) {
            this.run = null;
            this.show('prepare');
            throw error;
        }
    }

    signal(time, rms, peak) {
        const run = this.run;
        if (!run) return;
        if (run.mode === 'count' && time < 1) run.noise.push(rms);
        if (run.mode !== 'speaking' || !run.useHints || !run.hints) return;
        const event = run.hints.observe(guideTime(run.anchors.at(-1), time), time, rms, peak);
        if (event) {
            run.marks.push(event);
            run.hintText = event.kind;
            run.hintUntil = time + 1.5;
        }
    }

    drawCue(index, label) {
        const p = this.fields.prompter.children[index];
        if (p && index !== this.activeCue) {
            this.fields.prompter.children[this.activeCue]?.classList.remove('current');
            p.classList.add('current');
            const area = this.fields.prompter;
            const top = area.scrollTop + p.getBoundingClientRect().top - area.getBoundingClientRect().top - area.clientHeight / 3;
            area.scrollTo({ top, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
            this.activeCue = index;
        }
        if (this.fields['run-cue'].textContent !== label) this.fields['run-cue'].textContent = label;
    }

    frame() {
        const run = this.run;
        if (!run || !this.capture || this.finishing) return;
        const time = this.capture.time;
        let index = run.assistCue ?? 0;
        let label;
        if (run.mode === 'count' || run.mode === 'rejoin') {
            const rejoining = run.mode === 'rejoin';
            index = rejoining ? run.resumeCue : 0;
            const until = rejoining ? run.resumeAt : 3;
            if (time >= until) {
                if (rejoining) this.closeAssistance(until);
                run.anchors.push({ take: until, model: run.cues[index].start, firstCue: index,
                    previousEnd: run.helpStarted });
                run.mode = 'speaking';
                if (!rejoining) {
                    const noise = run.noise.toSorted((a, b) => a - b);
                    run.hints = new PauseHints(run.cues, noise[Math.floor(noise.length * 0.8)] || 0);
                }
                run.hints.reset();
            }
            label = `Start in ${Math.max(1, Math.ceil(until - time))}`;
        }
        if (run.mode === 'speaking') {
            const modelTime = guideTime(run.anchors.at(-1), time);
            index = cueAt(run.cues, modelTime);
            const cue = run.cues[index];
            const next = run.cues[index + 1];
            label = `Phrase ${index + 1} of ${run.cues.length}`;
            if (modelTime >= cue.end) {
                label = next ? `Pause · ${(next.start - modelTime).toFixed(1)} s` : 'End of guide · Finish when ready';
            }
        }
        this.fields.help.disabled = !['speaking', 'assist-failed'].includes(run.mode);
        this.fields.mark.disabled = run.mode !== 'speaking';
        this.fields.hint.textContent = run.mode === 'speaking' && time < run.hintUntil ? run.hintText : '';
        if (run.highlight && time >= run.highlight.until) {
            this.fields.prompter.children[run.highlight.cue]?.classList.remove('review-highlight');
            run.highlight = null;
        }
        this.drawCue(index, label || (run.mode === 'assisted-end' ? 'Exemplar finished · Finish when ready' : 'Listening to exemplar'));
        this.raf = requestAnimationFrame(() => this.frame());
    }

    mark() {
        if (this.run?.mode !== 'speaking') return;
        const time = this.capture.time;
        const cue = this.activeCue;
        if (this.run.highlight) {
            this.fields.prompter.children[this.run.highlight.cue]?.classList.remove('review-highlight');
        }
        this.run.highlight = { cue, until: time + 0.85 };
        this.fields.prompter.children[cue]?.classList.add('review-highlight');
        this.run.marks.push({ kind: 'Teacher', cue, time });
        this.status('Marked for review.');
    }

    help() {
        const run = this.run;
        if (!run) return;
        if (run.mode === 'speaking') {
            run.assistCue = this.activeCue;
            run.helpStarted = this.capture.time;
            run.assistedStart = run.helpStarted;
            run.everAssisted = true;
            run.assistFrom = run.cues[run.assistCue].start;
            run.marks.push({ kind: 'Help', cue: run.assistCue, time: run.helpStarted });
            run.continueListening = false;
        } else if (run.mode !== 'assist-failed') return;
        this.playHelp();
    }

    playHelp() {
        const run = this.run;
        const player = this.fields['assist-player'];
        const cue = run.cues[run.assistCue];
        const next = run.cues[run.assistCue + 1];
        run.mode = 'assist';
        this.fields.keep.hidden = run.continueListening || !next;
        this.fields.rejoin.hidden = !next;
        this.fields.rejoin.textContent = 'Rejoin next cue';
        const playback = (run.playback || 0) + 1;
        run.playback = playback;
        const current = () => this.run === run && run.mode === 'assist' && run.playback === playback && !this.finishing;
        const end = run.continueListening && next ? next.start : cue.end;
        run.assistEnd = end;
        setPlayer(player, run.model.wav(run.assistFrom, end));
        player.onended = () => {
            if (!current()) return;
            if (run.continueListening && next) {
                run.assistFrom = end;
                run.assistCue++;
                this.playHelp();
            } else this.resumeAfterHelp();
        };
        const failed = () => {
            if (!current()) return;
            run.mode = 'assist-failed';
            this.fields.keep.hidden = true;
            this.fields.help.textContent = 'Retry Help';
            this.fields.rejoin.textContent = 'Resume next cue';
            this.status('Model playback failed. Retry Help or resume at the next cue.');
        };
        player.onerror = failed;
        player.play().catch(failed);
    }

    keepListening() {
        if (this.run?.mode !== 'assist') return;
        this.run.continueListening = true;
        this.fields.keep.hidden = true;
    }

    requestRejoin() {
        if (this.run?.mode === 'assist-failed') this.resumeAfterHelp();
        else if (this.run?.mode === 'assist') {
            this.run.continueListening = false;
            this.fields.keep.hidden = true;
            this.fields.rejoin.hidden = true;
            this.status('Rejoining after this phrase.');
        }
    }

    closeAssistance(end) {
        const run = this.run;
        if (run && Number.isFinite(run.assistedStart) && end > run.assistedStart) {
            run.assisted.push({ start: run.assistedStart, end });
            run.assistedStart = null;
        }
    }

    resumeAfterHelp() {
        const run = this.run;
        this.clearAssist();
        const next = run.cues[run.assistCue + 1];
        if (!next) {
            run.mode = 'assisted-end';
            return;
        }
        run.mode = 'rejoin';
        run.resumeCue = run.assistCue + 1;
        const playedPause = Math.max(0, run.assistEnd - run.cues[run.assistCue].end);
        run.resumeAt = this.capture.time + Math.max(1, next.start - run.cues[run.assistCue].end - playedPause);
        this.status('Recording · Get ready to rejoin.');
    }

    clearAssist() {
        const player = this.fields['assist-player'];
        player.onended = null;
        player.onerror = null;
        setPlayer(player);
        this.fields.keep.hidden = true;
        this.fields.rejoin.hidden = true;
        this.fields.help.textContent = 'Help';
    }

    async finish(message = '') {
        const capture = this.capture;
        if (!capture || this.finishing) return;
        this.finishing = true;
        const purpose = this.capturePurpose;
        const run = this.run;
        this.clearAssist();
        cancelAnimationFrame(this.raf);
        const durationAtStop = capture.time;
        const audio = await capture.stop();
        this.capture = null;
        this.capturePurpose = null;
        this.finishing = false;
        this.fields['teacher-record'].textContent = 'Record teacher';
        this.fields.retry.textContent = 'Try this phrase';
        this.updateControls();
        if (audio.duration <= 0.05) {
            if (purpose === 'run') this.show('prepare');
            this.run = null;
            this.status(message || 'No microphone audio was captured.');
            return;
        }
        if (purpose === 'teacher') {
            this.setGuide('Teacher', audio, this.phrases.map(emptyCue));
            this.status(message || 'Teacher audio recorded. Set the start and end of each phrase.');
            return;
        }
        if (purpose === 'retry') {
            this.retryClips.set(this.retryCue, audio);
            this.renderReview();
            this.status(message || 'Practice clip captured. Play it alongside the original.');
            return;
        }
        this.closeAssistance(audio.duration);
        const windows = Object.fromEntries(run.cues.flatMap((cue, index) => {
            const window = takeWindow(run.anchors, { ...cue, index }, audio.duration, run.assisted);
            return window && window.end > window.start ? [[index, window]] : [];
        }));
        const last = run.anchors.at(-1);
        const reachedEnd = last && guideTime(last, durationAtStop) >= run.cues.at(-1).end;
        this.take = { ...run, audio, windows, measurements: {}, marks: run.marks.filter(mark => mark.time <= audio.duration),
            finish: run.mode === 'assisted-end' ? 'assisted' : reachedEnd && run.mode === 'speaking' ? 'complete' : 'partial' };
        this.run = null;
        this.openReview();
        this.status(message || (this.take.finish === 'partial' ? 'Partial take ready.' : 'Take ready for review.'));
    }

    async preview() {
        const guide = this.snapshot();
        this.show('run');
        this.setupPrompter(guide.phrases);
        for (const key of ['help', 'keep', 'rejoin', 'mark']) this.fields[key].hidden = true;
        for (const index of guide.endings) {
            const line = this.fields.prompter.children[index];
            const ending = document.createElement('span');
            const split = line.textContent.lastIndexOf(' ') + 1;
            ending.textContent = line.textContent.slice(split);
            line.replaceChildren(line.textContent.slice(0, split), ending);
        }
        this.fields.finish.textContent = 'Exit preview';
        this.fields.hint.textContent = '';
        const player = this.fields.player;
        const update = () => {
            if (this.view !== 'run' || this.capture || player.paused) return;
            const index = cueAt(guide.cues, player.currentTime);
            this.drawCue(index, `Preview · Phrase ${index + 1} of ${guide.cues.length}`);
            const cue = guide.cues[index];
            this.fields.prompter.children[index].classList.toggle('falling-ending',
                guide.endings.includes(index) && player.currentTime >= cue.end - 0.25 && player.currentTime <= cue.end + 0.45);
            this.raf = requestAnimationFrame(update);
        };
        this.drawCue(0, 'Preview');
        player.onplaying = () => {
            cancelAnimationFrame(this.raf);
            update();
        };
        await this.play(guide.model);
    }

    async previewEcho() {
        const { model } = this.snapshot();
        const slice = model.samples.subarray(0, 20 * model.rate);
        const samples = new Float32Array(slice.length + Math.round(0.65 * model.rate));
        const taps = [[0, 0.65], [0.19, 0.2], [0.37, 0.1], [0.62, 0.05]];
        for (const [delay, gain] of taps) {
            const offset = Math.round(delay * model.rate);
            slice.forEach((value, i) => { samples[i + offset] += value * gain; });
        }
        await this.play(pcmAudio(samples, model.rate));
        this.status('Echo audition · First 20 seconds. The rehearsal uses the original audio.');
    }

    async play(audio, span) {
        const player = this.fields.player;
        if (!audio) throw new Error('Audio is unavailable.');
        if (span && span.end <= span.start) throw new Error('Clip end must follow its start.');
        setPlayer(player, span ? audio.wav(span.start, span.end) : audio.wav());
        player.hidden = false;
        await player.play();
    }

    leave() {
        this.abortGeneration();
        cancelAnimationFrame(this.raf);
        setPlayer(this.fields.player);
        this.fields.player.hidden = true;
        if (this.capture && !this.finishing) {
            if (this.capture.originFrame === null) {
                const capture = this.capture;
                this.capture = null;
                this.capturePurpose = null;
                capture.close();
                this.run = null;
                this.show('prepare');
            } else {
                void this.finish('Recording stopped when you left Speech Teacher.');
            }
        } else if (!this.finishing && this.view === 'run') {
            this.show('prepare');
        }
    }

    openReview() {
        if (!this.take) return;
        if (this.reviewTake !== this.take) {
            this.reviewTake = this.take;
            this.reviewCue = 0;
            this.retryClips = new Map();
        }
        this.show('review');
        this.renderReview();
        const take = this.take;
        void request('/library').then(response => response.json()).then(items => {
            this.library = items;
            if (this.take === take && this.view === 'review') this.renderCompare();
        }).catch(() => {});
    }

    renderReview() {
        const take = this.take;
        this.fields['review-lines'].replaceChildren(...take.phrases.map((phrase, index) => {
            const marked = take.marks.some(mark => mark.cue === index);
            return makeButton(`${marked ? '◆ ' : ''}${index + 1}. ${phrase}`, () => this.selectReview(index));
        }));
        this.fields.marks.replaceChildren(new Option('Find a marked moment', ''), ...take.marks.map((mark, index) =>
            new Option(`${mark.cue + 1}. ${mark.kind} · ${mark.time.toFixed(1)} s${mark.note ? ' · ' + mark.note : ''}`, index)));
        this.selectReview(this.reviewCue);
        this.renderCompare();
    }

    renderCompare() {
        const take = this.take;
        this.fields.compare.replaceChildren(new Option('Select a take', ''), ...this.library
            .filter(item => item.finish !== 'guide' && item.id !== take.id && item.learner === (take.learner || '') &&
                item.phrases.length === take.phrases.length && item.phrases.every((line, i) => line === take.phrases[i]))
            .map(item => new Option(`${item.title} · ${item.source}`, item.id)));
    }

    selectReview(index, mark) {
        this.reviewCue = index;
        this.reviewSelection = (this.reviewSelection || 0) + 1;
        this.fields.measurements.replaceChildren();
        const take = this.take;
        const buttons = this.fields['review-lines'].children;
        Array.from(buttons).forEach((button, i) => button.setAttribute('aria-current', String(i === index)));
        if (mark) buttons[index]?.scrollIntoView({ block: 'nearest' });
        else this.fields.marks.value = '';
        this.fields.selected.textContent = take.phrases[index];
        const window = take.windows[index];
        const span = mark ? clipRange(mark.time - 1.4, mark.time + 1.8, take.audio.duration) :
            window ? clipRange(window.start - 0.3, window.end + 0.3, take.audio.duration) : null;
        this.fields['clip-start'].value = span ? rounded(span.start) : '';
        this.fields['clip-end'].value = span ? rounded(span.end) : '';
        const assisted = span && take.assisted.some(gap => span.start < gap.end && span.end > gap.start);
        this.fields['review-note'].textContent = [
            mark?.note || (span ? 'Approximate clip. Adjust the ends to match what you hear.' : 'No scheduled learner audio for this phrase.'),
            assisted ? 'This clip includes Help playback.' : '',
        ].filter(Boolean).join(' ');
        const old = this.fields['play-retry'];
        old?.remove();
        delete this.fields['play-retry'];
        const retryAudio = this.retryClips.get(index);
        if (retryAudio) {
            const button = makeButton('Play practice clip', () => this.report(() => this.play(retryAudio)));
            this.fields.retry.after(button);
            this.fields['play-retry'] = button;
        }
        if (!mark && take.measurements?.[index]) {
            const saved = take.measurements[index];
            this.fields['clip-start'].value = rounded(saved.clip.start);
            this.fields['clip-end'].value = rounded(saved.clip.end);
            this.renderEvidence(saved.evidence, saved.clip);
        }
    }

    selectedSpan() {
        const start = this.fields['clip-start'].valueAsNumber;
        const end = this.fields['clip-end'].valueAsNumber;
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > this.take.audio.duration + 0.001) {
            throw new Error('Choose clip start and end times within the learner recording.');
        }
        return clipRange(start, end, this.take.audio.duration);
    }

    playSelectedTake() { return this.play(this.take.audio, this.selectedSpan()); }

    playModel() {
        const cue = this.take.cues[this.reviewCue];
        return this.play(this.take.model, clipRange(cue.start - 0.15, cue.end + 0.2, this.take.model.duration));
    }

    async playOther() {
        const item = this.library.find(record => record.id === this.fields.compare.value);
        if (!item) throw new Error('Select a saved take first.');
        const span = item.windows[this.reviewCue];
        if (!span) throw new Error('This phrase has no scheduled recording in the saved take.');
        const selection = this.reviewSelection;
        const audio = await this.loadAudio(item.id, 'take');
        if (selection !== this.reviewSelection || this.view !== 'review' || this.capture ||
            window.currentTab !== 'speech-teacher') return;
        this.status(`Playing ${item.title} · ${item.source} exemplar`);
        await this.play(audio, span);
    }

    async recordRetry() {
        if (this.capturePurpose === 'retry') return this.finish();
        this.retryCue = this.reviewCue;
        setPlayer(this.fields.player);
        this.fields.retry.textContent = 'Finish practice clip';
        this.status('Opening microphone…');
        try {
            if (await this.startCapture('retry')) this.status(`Recording practice · ${this.take.phrases[this.retryCue]}`);
        } finally {
            if (!this.capture) this.fields.retry.textContent = 'Try this phrase';
        }
    }

    addNote() {
        const span = this.selectedSpan();
        this.take.marks.push({ cue: this.reviewCue, time: (span.start + span.end) / 2, kind: 'Teacher',
            note: this.fields.note.value.trim() });
        this.fields.note.value = '';
        this.renderReview();
    }

    dismissMark() {
        if (this.fields.marks.value === '') return;
        this.take.marks.splice(Number(this.fields.marks.value), 1);
        this.renderReview();
    }

    async measure() {
        const take = this.take;
        const span = this.selectedSpan();
        const cue = take.cues[this.reviewCue];
        if (take.assisted.some(gap => span.start < gap.end && span.end > gap.start)) {
            throw new Error('Select an unassisted clip for measurement.');
        }
        const selection = this.reviewSelection;
        const form = new FormData();
        form.set('phrase', take.phrases[this.reviewCue]);
        form.set('learner', take.audio.wav(span.start, span.end), 'learner.wav');
        form.set('model', take.model.wav(cue.start, cue.end), 'model.wav');
        const results = this.fields.measurements;
        results.textContent = 'Measuring selected audio…';
        try {
            const response = await request('/measure', { method: 'POST', body: form });
            const evidence = await response.json();
            if (selection !== this.reviewSelection) return;
            take.measurements ??= {};
            take.measurements[this.reviewCue] = { clip: span, evidence };
            this.renderEvidence(evidence, span);
        } catch (error) {
            if (selection === this.reviewSelection) results.textContent = error.message;
        }
    }

    renderEvidence(evidence, span) {
        const take = this.take;
        const summaries = [];
        const showPitch = value => value === null ? 'insufficient voicing' : `${value > 0 ? '+' : ''}${value} semitones`;
        summaries.push(`Clip length · Me ${evidence.learner_seconds} s · Model ${evidence.model_seconds} s.`,
            `Pitch change · Me ${showPitch(evidence.learner_pitch_change_st)} · Model ${showPitch(evidence.model_pitch_change_st)}.`);
        const window = take.windows[this.reviewCue];
        if (window && evidence.learner_speech) {
            const drift = span.start + evidence.learner_speech.start - window.start;
            summaries.push(`Estimated onset · ${Math.abs(drift).toFixed(2)} s ${drift < 0 ? 'before' : 'after'} the guide cue.`);
        }
        summaries.push(evidence.alignment);
        const results = this.fields.measurements;
        results.replaceChildren(...summaries.map(text => {
            const row = document.createElement('p');
            row.textContent = text;
            return row;
        }));
        for (const candidate of evidence.candidates) {
            results.append(makeButton(`Listen to “${candidate.word}” · /${candidate.expected}/ → /${candidate.heard}/?`, () =>
                this.report(() => this.play(take.audio, clipRange(span.start + candidate.start - 0.25,
                    span.start + candidate.end + 0.3, take.audio.duration)))));
        }
    }

    async saveGuide() {
        const guide = this.snapshot();
        await this.persist(guide, { title: this.fields['guide-title'].value.trim() || `${guide.source} guide`, finish: 'guide' });
        this.status('Guide saved locally.');
    }

    async saveTake() {
        const take = this.take;
        const title = this.fields['take-title'].value.trim() || 'Rehearsal';
        const learner = this.fields.alias.value.trim();
        const saved = await this.persist(take, { title, learner, finish: take.finish, marks: take.marks,
            windows: take.windows, assisted: take.assisted, measurements: take.measurements });
        if (this.take === take) {
            take.learner = learner;
            take.id = saved.id;
            this.renderCompare();
            this.status('Take saved locally.');
        }
    }

    async persist(item, details) {
        const form = new FormData();
        form.set('metadata', JSON.stringify({ phrases: item.phrases, cues: item.cues, source: item.source,
            endings: item.endings, ...details }));
        form.set('model', item.model.wav(), 'model.wav');
        if (item.audio) form.set('take', item.audio.wav(), 'take.wav');
        const response = await request('/library', { method: 'POST', body: form });
        const saved = await response.json();
        this.library.unshift(saved);
        return saved;
    }

    closeTake() {
        if (!this.take.id && !window.confirm('Close and discard the unsaved take?')) return;
        this.take = null;
        this.reviewTake = null;
        this.retryClips.clear();
        this.show('prepare');
    }

    async openLibrary() {
        this.show('library');
        const response = await request('/library');
        this.library = await response.json();
        this.renderLibrary();
    }

    renderLibrary() {
        const list = this.fields.library;
        const entries = this.library.map(item => {
            const row = document.createElement('div');
            row.className = 'speech-library-entry';
            const label = document.createElement('p');
            const type = { guide: 'Guide', complete: 'Complete take', partial: 'Partial take', assisted: 'Assisted finish' };
            label.textContent = [item.title, item.source, item.learner, type[item.finish]].filter(Boolean).join(' · ');
            const actions = document.createElement('div');
            actions.className = 'speech-actions';
            actions.append(makeButton('Open', () => this.report(() => this.openItem(item))),
                makeButton('Delete', () => this.report(async () => {
                    if (!window.confirm(`Delete “${item.title}” and its saved audio?`)) return;
                    await request(`/library/${item.id}`, { method: 'DELETE' });
                    this.library = this.library.filter(record => record.id !== item.id);
                    this.renderLibrary();
                    this.status('Saved recording deleted.');
                })));
            row.append(label, actions);
            return row;
        });
        list.replaceChildren(...(entries.length ? entries : [document.createTextNode('No saved guides or takes.')]));
    }

    async loadAudio(id, type) {
        const response = await request(`/library/${id}/${type}`);
        return decodeSpeech(await response.blob());
    }

    async openItem(item) {
        const opening = Symbol();
        this.opening = opening;
        const [model, audio] = await Promise.all([
            this.loadAudio(item.id, 'model'), item.finish === 'guide' ? null : this.loadAudio(item.id, 'take'),
        ]);
        if (this.opening !== opening || this.view !== 'library' || window.currentTab !== 'speech-teacher') return;
        if (audio) {
            this.take = { ...item, audio, model };
            this.fields['take-title'].value = item.title;
            this.fields.alias.value = item.learner;
            this.openReview();
        } else {
            this.fields.script.value = item.phrases.join('\n');
            this.applyScript();
            this.endings = new Set(item.endings || []);
            this.show('prepare');
            this.setGuide(item.source, model, item.cues);
            this.fields['guide-title'].value = item.title;
        }
    }
}

export function initSpeechTeacher() {
    const panel = document.getElementById('tab-panel-speech-teacher');
    if (panel) new SpeechTeacher(panel);
}
