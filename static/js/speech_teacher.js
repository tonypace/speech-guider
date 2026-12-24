import { decodeSpeech, MAX_TAKE_SECONDS, SpeechCapture } from './speech_capture.js';
import { SpeechLibraryController } from './speech_library.js';
import {
    SpeechRehearsalController,
    buildReplacedGeneratedPhrase,
    prepareGenerationTarget,
    requestGeneratedAudio,
} from './speech_rehearsal.js';
import { SpeechReviewController } from './speech_review.js';
import { suggestPauseCues, validCues } from './speech_timeline.js';
import { microphoneError } from './microphone.js';

const API = '/api/speech-teacher';
const emptyCue = () => ({ start: null, end: null });
const rounded = (time) => Math.round(time * 1000) / 1000;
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

export class SpeechTeacher {
    constructor(panel) {
        this.panel = panel;
        this.fields = Object.fromEntries(Array.from(panel.querySelectorAll('[data-speech]'), (el) => [el.dataset.speech, el]));
        this.view = 'prepare';
        this.phrases = [];
        this.endings = new Set();
        this.guides = new Map();
        this.selection = 0;
        this.revision = 0;
        this.sourceRevision = 0;
        this.take = null;
        this.takeDirty = false;
        const helpers = { request, setPlayer, makeButton, rounded, clipRange };
        this.library = new SpeechLibraryController(this, helpers);
        this.review = new SpeechReviewController(this, helpers);
        this.rehearsal = new SpeechRehearsalController(this, helpers);
        this.bind();
        this.show('prepare');
    }

    get source() { return this.fields.source.value; }
    get guide() { return this.guides.get(this.source); }

    bind() {
        const actions = {
            'prepare-tab': () => this.show('prepare'),
            start: () => this.startRun(),
            'review-tab': () => this.review.openReview(),
            'library-tab': () => this.library.openLibrary(),
            apply: () => this.applyScript(),
            generate: () => this.generate(),
            regenerate: () => this.generate(this.selection),
            'cancel-generation': () => { this.abortGeneration(); this.updateControls(); this.status('Generation cancelled.'); },
            'teacher-record': () => this.recordTeacher(),
            'tap-start': () => this.tap('start'),
            'tap-end': () => this.tap('end'),
            undo: () => this.undo(),
            preview: () => this.preview(),
            echo: () => this.previewEcho(),
            suggest: () => this.suggestCues(),
            'save-guide': () => this.saveGuide(),
            help: () => this.help(),
            keep: () => this.keepListening(),
            rejoin: () => this.requestRejoin(),
            mark: () => this.mark(),
            finish: () => (this.capture ? this.finish() : this.show('prepare')),
            whole: () => this.play(this.take.audio),
            'save-take': () => this.review.saveTake(),
            discard: () => this.review.closeTake(),
            'play-me': () => this.review.playSelectedTake(),
            'play-model': () => this.review.playModel(),
            'play-other': () => this.review.playOther(),
            retry: () => this.review.recordRetry(),
            measure: () => this.review.measure(),
            'add-note': () => this.review.addNote(),
            'dismiss-mark': () => this.review.dismissMark(),
        };
        for (const [key, handler] of Object.entries(actions)) {
            this.fields[key].addEventListener('click', () => this.report(handler));
        }
        this._bindInputsAndWindow();
    }

    _bindInputsAndWindow() {
        this.fields.import.addEventListener('change', () => this.report(() => this.importTeacher()));
        this.fields.source.addEventListener('change', () => { this.sourceRevision += 1; this.renderGuide(); });
        this.fields.script.addEventListener('input', () => { this.abortGeneration(); this.updateControls(); });
        for (const key of ['take-title', 'alias']) {
            this.fields[key].addEventListener('input', () => { if (this.take) this.takeDirty = true; });
        }
        this.fields.marks.addEventListener('change', () => {
            const value = this.fields.marks.value;
            if (value === '' || !this.take) return;
            const mark = this.take.marks[Number(value)];
            this.review.selectReview(mark.cue, mark);
        });
        this.fields['text-size'].addEventListener('input', () => {
            this.panel.style.setProperty('--speech-line-size', `${this.fields['text-size'].valueAsNumber}px`);
        });
        window.addEventListener('speechguider:tabchange', ({ detail }) => { if (detail !== 'speech-teacher') this.leave(); });
        window.addEventListener('pagehide', () => { this.capture?.close(); this.abortGeneration(); });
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
        this.panel.querySelectorAll('[data-view]').forEach((section) => { section.hidden = section.dataset.view !== view; });
        setPlayer(this.fields.player);
        this.fields.player.hidden = true;
        this.status('');
        this.updateControls();
        if (view === 'prepare') this.renderGuide();
    }

    _updatePrimaryControls(recording, saving, matches, ready) {
        this.fields.start.disabled = recording || !ready;
        this.fields['review-tab'].disabled = recording || !this.take;
        this.fields['library-tab'].disabled = recording;
        this.fields['prepare-tab'].disabled = recording;
        this.fields.apply.disabled = recording || !this.fields.script.value.trim();
        this.fields['save-guide'].disabled = recording || saving || !ready;
        this.fields['save-take'].disabled = recording || saving || !this.take;
        this.fields.preview.disabled = recording || !ready;
        this.fields.echo.disabled = recording || !ready;
        this.fields.discard.disabled = recording || saving;
    }

    _updateGuideEditControls(recording, matches, ready) {
        const generating = Boolean(this.generation);
        const guideLocked = recording || !this.guide || !matches;
        const fields = this.fields;
        fields.generate.disabled = recording || !matches || !this.phrases.length || generating;
        fields.regenerate.disabled = !ready || this.source !== 'Generated' || recording || generating;
        fields['cancel-generation'].hidden = !generating;
        fields.import.disabled = recording || !matches;
        fields.source.disabled = recording;
        fields.script.disabled = recording;
        this._updateCaptureAndCueButtons(recording, matches, guideLocked);
    }

    _updateCaptureAndCueButtons(recording, matches, guideLocked) {
        const fields = this.fields;
        fields['teacher-record'].disabled = (recording && this.capturePurpose !== 'teacher') || !matches;
        fields.suggest.disabled = guideLocked || this.source !== 'Teacher';
        for (const key of ['tap-start', 'tap-end', 'undo']) fields[key].disabled = guideLocked;
        fields.retry.disabled = (recording && this.capturePurpose !== 'retry') || !this.take;
    }

    updateControls() {
        const recording = Boolean(this.capture || this.finishing);
        const saving = Boolean(this.library?.saving);
        const matches = this.fields.script.value.trim() === this.appliedText;
        const ready = Boolean(matches && this.guide && validCues(this.guide.cues, this.guide.audio.duration));
        this._updatePrimaryControls(recording, saving, matches, ready);
        this._updateGuideEditControls(recording, matches, ready);
    }

    applyScript() {
        const text = this.fields.script.value.trim();
        const phrases = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        if (!phrases.length || phrases.length > 100 || phrases.some((line) => line.length > 200)) {
            throw new Error('Use 1–100 nonempty lines with up to 200 characters per phrase.');
        }
        if (text !== this.appliedText) {
            this.abortGeneration();
            this.revision++;
            this.appliedText = text;
            this.phrases = phrases;
            this.endings.clear();
            this.pauses = phrases.map((_, index) => (index === phrases.length - 1 ? 0 : 0.7));
            this.guides.clear();
            this.selection = 0;
        }
        this.renderGuide();
        this.status(`${phrases.length} phrases ready. Add a teacher reading or generate an exemplar.`);
    }

    _buildGuideRow(phrase, i, guide) {
        const row = document.createElement('tr');
        const select = makeButton(phrase, () => {
            this.selectCue(i);
            const start = this.guide?.cues[i]?.start;
            if (Number.isFinite(start) && this.fields.player.readyState > 0) this.fields.player.currentTime = start;
        });
        row.insertCell().append(select);
        for (const edge of ['start', 'end', 'pause']) {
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
        }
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
    }

    renderGuide() {
        const guide = this.guide;
        this.fields.cues.replaceChildren(...this.phrases.map((phrase, i) => this._buildGuideRow(phrase, i, guide)));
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
        guide.undo.push({ index, edge, old: guide.cues[index][edge] });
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
        if (change.cues) { this.guide.cues = change.cues; this.renderGuide(); return; }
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

    abortGeneration() { this.generation?.abort(); this.generation = null; }

    _prepareGenerationTarget(selectedIndex) { return prepareGenerationTarget(this, selectedIndex); }
    _requestGeneratedAudio(phrases, pauses, signal) { return requestGeneratedAudio(this, request, phrases, pauses, signal); }

    _applyGeneratedGuide(next, old, selectedIndex, sourceRev) {
        this.guides.set('Generated', { audio: next.audio, cues: next.cues, undo: [] });
        if (this.view === 'prepare' && this.sourceRevision === sourceRev) {
            this.setGuide('Generated', next.audio, next.cues);
            if (old) this.selectCue(selectedIndex);
            this.status('Generated guide ready. Preview the joins and pauses before rehearsing.');
        } else {
            this.status('Generated guide ready.');
        }
    }

    async generate(selectedIndex = null) {
        const old = this._prepareGenerationTarget(selectedIndex);
        const generation = new AbortController();
        this.generation = generation;
        const revision = this.revision;
        const sourceRev = this.sourceRevision;
        const indices = old ? (selectedIndex ? [0, selectedIndex] : [0]) : this.phrases.map((_, i) => i);
        const phrases = indices.map((index) => this.phrases[index]);
        const pauses = old ? indices.map(() => 0) : [...this.pauses];
        this.updateControls();
        this.status(old ? 'Regenerating selected phrase.' : 'Generating the exemplar locally. Full speeches can take several minutes.');
        try {
            const { audio, cues } = await this._requestGeneratedAudio(phrases, pauses, generation.signal);
            if (generation.signal.aborted || revision !== this.revision) return;
            if (cues.length !== phrases.length || !validCues(cues, audio.duration)) {
                throw new Error('Generated cue times do not match the audio.');
            }
            const next = old ? this.buildReplacedGeneratedPhrase(old, selectedIndex, audio, cues.at(-1)) : { audio, cues };
            this._applyGeneratedGuide(next, old, selectedIndex, sourceRev);
        } finally {
            if (this.generation === generation) this.generation = null;
            this.updateControls();
        }
    }

    buildReplacedGeneratedPhrase(guide, index, audio, replacement) {
        return buildReplacedGeneratedPhrase(guide, index, audio, replacement);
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
            if (time >= MAX_TAKE_SECONDS - 0.1) void this.finish('Reached the eight-minute recording limit.');
            else onSignal(time, rms, peak);
        }, (message) => { if (this.capture === capture) void this.finish(message); });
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
        return {
            source: this.source, phrases: [...this.phrases],
            cues: this.guide.cues.map((cue) => ({ ...cue })),
            endings: [...this.endings], model: this.guide.audio,
        };
    }

    _rehearsalController() {
        if (!this.rehearsal) this.rehearsal = new SpeechRehearsalController(this, { setPlayer, clipRange });
        return this.rehearsal;
    }

    setupPrompter(phrases) { return this._rehearsalController().setupPrompter(phrases); }
    async startRun() { return this._rehearsalController().startRun(); }
    signal(time, rms, peak) { return this._rehearsalController().signal(time, rms, peak); }
    drawCue(index, label) { return this._rehearsalController().drawCue(index, label); }
    frame() { return this._rehearsalController().frame(); }
    mark() { return this._rehearsalController().mark(); }
    help() { return this._rehearsalController().help(); }
    playHelp() { return this._rehearsalController().playHelp(); }
    keepListening() { return this._rehearsalController().keepListening(); }
    requestRejoin() { return this._rehearsalController().requestRejoin(); }
    closeAssistance(end) { return this._rehearsalController().closeAssistance(end); }
    resumeAfterHelp() { return this._rehearsalController().resumeAfterHelp(); }
    clearAssist() { return this._rehearsalController().clearAssist(); }
    async preview() { return this._rehearsalController().preview(); }
    async previewEcho() { return this._rehearsalController().previewEcho(); }

    _resetCaptureButtons() {
        this.capture = null;
        this.capturePurpose = null;
        this.fields['teacher-record'].textContent = 'Record teacher';
        this.fields.retry.textContent = 'Try this phrase';
        this.updateControls();
    }

    async _stopActiveCapture(capture) {
        try { return await capture.stop(); }
        finally { this.finishing = false; this._resetCaptureButtons(); }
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
        const audio = await this._stopActiveCapture(capture);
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
            this.review.retryClips.set(this.review.retryCue, audio);
            this.review.renderReview();
            this.status(message || 'Practice clip captured. Play it alongside the original.');
            return;
        }
        this._rehearsalController().finalizeRunTake(run, audio, durationAtStop, message);
    }

    async play(audio, span) {
        const player = this.fields.player;
        if (!audio) throw new Error('Audio is unavailable.');
        if (span && span.end <= span.start) throw new Error('Clip end must follow its start.');
        setPlayer(player, span ? audio.wav(span.start, span.end) : audio.wav());
        player.hidden = false;
        await player.play();
    }

    async saveGuide() {
        const guide = this.snapshot();
        await this.library.persist(guide, {
            title: this.fields['guide-title'].value.trim() || `${guide.source} guide`,
            finish: 'guide',
        });
        this.status('Guide saved locally.');
    }

    leave() {
        this.abortGeneration();
        this.review.cancelPendingMeasure();
        cancelAnimationFrame(this.raf);
        setPlayer(this.fields.player);
        this.fields.player.hidden = true;
        if (this.capture && !this.finishing) {
            if (this.capture.originFrame !== null) {
                void this.finish('Recording stopped when you left Speech Teacher.');
                return;
            }
            const capture = this.capture;
            const purpose = this.capturePurpose;
            capture.close();
            this.run = null;
            this._resetCaptureButtons();
            if (purpose === 'run') this.show('prepare');
        } else if (!this.finishing && this.view === 'run') {
            this.show('prepare');
        }
    }
}

export function initSpeechTeacher() {
    const panel = document.getElementById('tab-panel-speech-teacher');
    if (panel) new SpeechTeacher(panel);
}
