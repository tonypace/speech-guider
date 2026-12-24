import { MAX_TAKE_SECONDS, PCM_RATE, decodeSpeech, pcmAudio } from './speech_capture.js';
import { cueAt, guideTime, PauseHints, takeWindow, validCues } from './speech_timeline.js';

export function prepareGenerationTarget(host, selectedIndex) {
    if (host.pauses.some((time) => !Number.isFinite(time) || time < 0 || time > 8)) {
        throw new Error('Generated pauses must be between 0 and 8 seconds.');
    }
    if (selectedIndex === null) return null;
    if (!host.guide || !validCues(host.guide.cues, host.guide.audio.duration)) {
        throw new Error('Set ordered start and end times for every phrase first.');
    }
    return { audio: host.guide.audio, cues: host.guide.cues.map((cue) => ({ ...cue })) };
}

export async function requestGeneratedAudio(host, requestFn, phrases, pauses, signal) {
    const response = await requestFn('/generate', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phrases, pauses, wpm: host.fields.wpm.valueAsNumber, voice: host.fields.voice.value.trim() }),
    });
    const audio = await decodeSpeech(await response.blob());
    const cues = (response.headers.get('X-Speech-Cues') || '').split(',').map((pair) => {
        const [start, end] = pair.split(':').map((value) => Number(value) / PCM_RATE);
        return { start, end };
    });
    return { audio, cues };
}

export function buildReplacedGeneratedPhrase(guide, index, audio, replacement) {
    const rate = guide.audio.rate;
    if (rate !== audio.rate) throw new Error('Replacement audio uses a different sample rate.');
    const cue = guide.cues[index];
    const maxSamples = guide.audio.samples.length;
    const end = Math.min(maxSamples, Math.max(0, Math.round(cue.end * rate)));
    const start = Math.min(end, Math.max(0, Math.round(cue.start * rate)));
    const edited = audio.samples.subarray(Math.round(replacement.start * rate), Math.round(replacement.end * rate));
    const delta = edited.length - (end - start);
    const samples = new Float32Array(guide.audio.samples.length + delta);
    samples.set(guide.audio.samples.subarray(0, start));
    samples.set(edited, start);
    samples.set(guide.audio.samples.subarray(end), start + edited.length);
    const cues = guide.cues.map((item, i) => {
        const itemStart = i === index ? start : Math.min(maxSamples, Math.max(0, Math.round(item.start * rate)));
        const itemEnd = i === index ? end : Math.min(maxSamples, Math.max(0, Math.round(item.end * rate)));
        return { start: (itemStart + (i > index ? delta : 0)) / rate, end: (itemEnd + (i >= index ? delta : 0)) / rate };
    });
    if (samples.length > MAX_TAKE_SECONDS * rate || !validCues(cues, samples.length / rate)) {
        throw new Error('Replacement does not fit the guide timeline.');
    }
    return { audio: pcmAudio(samples, rate), cues };
}

/**
 * Coordinates live Speech Teacher rehearsal prompter, Help playback, preview, and run finalization.
 */
export class SpeechRehearsalController {
    constructor(host, helpers) {
        this.host = host;
        this.setPlayer = helpers.setPlayer;
        this.clipRange = helpers.clipRange;
    }

    setupPrompter(phrases) {
        this.host.fields.prompter.replaceChildren(...phrases.map((phrase) => {
            const p = document.createElement('p');
            p.textContent = phrase;
            return p;
        }));
        this.host.activeCue = -1;
    }

    async startRun() {
        const host = this.host;
        const guide = host.snapshot();
        if (host.take && !host.take.id && !window.confirm('Start a new rehearsal and replace the unsaved take?')) return;
        host.abortGeneration();
        host.fields['take-title'].value = '';
        host.show('run');
        this.setupPrompter(guide.phrases);
        host.run = {
            ...guide, mode: 'count', anchors: [], marks: [], assisted: [],
            noise: [], hintUntil: 0, useHints: host.fields.hints.checked,
            hintText: '', everAssisted: false,
        };
        for (const key of ['help', 'mark']) host.fields[key].hidden = false;
        host.fields.help.disabled = true;
        host.fields.mark.disabled = true;
        host.fields.keep.hidden = true;
        host.fields.rejoin.hidden = true;
        host.fields.help.textContent = 'Help';
        host.fields.finish.textContent = 'Finish';
        host.status('Opening microphone… Use headphones for Help.');
        try {
            if (!await host.startCapture('run', (...signal) => this.signal(...signal))) return;
            host.status('Recording · Follow the highlighted phrase.');
            this.frame();
        } catch (error) {
            host.run = null;
            host.show('prepare');
            throw error;
        }
    }

    signal(time, rms, peak) {
        const run = this.host.run;
        if (!run) return;
        if (run.mode === 'count' && time < 1) run.noise.push(rms);
        if (run.mode !== 'speaking' || !run.useHints || !run.hints) return;
        const event = run.hints.observe(guideTime(run.anchors.at(-1), time), time, rms, peak);
        if (!event) return;
        run.marks.push(event);
        run.hintText = event.kind;
        run.hintUntil = time + 1.5;
    }

    drawCue(index, label) {
        const host = this.host;
        const p = host.fields.prompter.children[index];
        if (p && index !== host.activeCue) {
            host.fields.prompter.children[host.activeCue]?.classList.remove('current');
            p.classList.add('current');
            const area = host.fields.prompter;
            const top = area.scrollTop + p.getBoundingClientRect().top - area.getBoundingClientRect().top - area.clientHeight / 3;
            area.scrollTo({ top, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
            host.activeCue = index;
        }
        if (host.fields['run-cue'].textContent !== label) host.fields['run-cue'].textContent = label;
    }

    _advanceCountdownOrRejoin(run, time) {
        const rejoining = run.mode === 'rejoin';
        const index = rejoining ? run.resumeCue : 0;
        const until = rejoining ? run.resumeAt : 3;
        if (time >= until) {
            if (rejoining) this.closeAssistance(until);
            run.anchors.push({ take: until, model: run.cues[index].start, firstCue: index, previousEnd: run.helpStarted });
            run.mode = 'speaking';
            if (!rejoining) {
                const noise = run.noise.toSorted((a, b) => a - b);
                run.hints = new PauseHints(run.cues, noise[Math.floor(noise.length * 0.8)] || 0);
            }
            run.hints.reset();
        }
        return { index, label: `Start in ${Math.max(1, Math.ceil(until - time))}` };
    }

    _computeSpeakingLabel(run, time) {
        const modelTime = guideTime(run.anchors.at(-1), time);
        const index = cueAt(run.cues, modelTime);
        const cue = run.cues[index];
        const next = run.cues[index + 1];
        if (modelTime < cue.end) return { index, label: `Phrase ${index + 1} of ${run.cues.length}` };
        return { index, label: next ? `Pause · ${(next.start - modelTime).toFixed(1)} s` : 'End of guide · Finish when ready' };
    }

    _updateFrameHud(run, time) {
        const host = this.host;
        host.fields.help.disabled = !['speaking', 'assist-failed'].includes(run.mode);
        host.fields.mark.disabled = run.mode !== 'speaking';
        host.fields.hint.textContent = run.mode === 'speaking' && time < run.hintUntil ? run.hintText : '';
        if (run.highlight && time >= run.highlight.until) {
            host.fields.prompter.children[run.highlight.cue]?.classList.remove('review-highlight');
            run.highlight = null;
        }
    }

    frame() {
        const host = this.host;
        const run = host.run;
        if (!run || !host.capture || host.finishing) return;
        const time = host.capture.time;
        let state = { index: run.assistCue ?? 0, label: '' };
        if (run.mode === 'count' || run.mode === 'rejoin') state = this._advanceCountdownOrRejoin(run, time);
        if (run.mode === 'speaking') state = this._computeSpeakingLabel(run, time);
        this._updateFrameHud(run, time);
        const fallback = run.mode === 'assisted-end' ? 'Exemplar finished · Finish when ready' : 'Listening to exemplar';
        this.drawCue(state.index, state.label || fallback);
        host.raf = requestAnimationFrame(() => this.frame());
    }

    mark() {
        const host = this.host;
        if (host.run?.mode !== 'speaking') return;
        const time = host.capture.time;
        const cue = host.activeCue;
        if (host.run.highlight) host.fields.prompter.children[host.run.highlight.cue]?.classList.remove('review-highlight');
        host.run.highlight = { cue, until: time + 0.85 };
        host.fields.prompter.children[cue]?.classList.add('review-highlight');
        host.run.marks.push({ kind: 'Teacher', cue, time });
        host.status('Marked for review.');
    }

    help() {
        const host = this.host;
        const run = host.run;
        if (!run) return;
        if (run.mode === 'speaking') {
            run.assistCue = host.activeCue;
            run.helpStarted = host.capture.time;
            run.assistedStart = run.helpStarted;
            run.everAssisted = true;
            run.assistFrom = run.cues[run.assistCue].start;
            run.marks.push({ kind: 'Help', cue: run.assistCue, time: run.helpStarted });
            run.continueListening = false;
        } else if (run.mode !== 'assist-failed') return;
        this.playHelp();
    }

    _handleAssistEnded(run, next, end, current) {
        if (!current()) return;
        if (run.continueListening && next) {
            run.assistFrom = end;
            // Advance the highlight into the next phrase during the pause for intentional read-ahead.
            run.assistCue++;
            this.playHelp();
        } else {
            this.resumeAfterHelp();
        }
    }

    playHelp() {
        const host = this.host;
        const run = host.run;
        const player = host.fields['assist-player'];
        const cue = run.cues[run.assistCue];
        const next = run.cues[run.assistCue + 1];
        run.mode = 'assist';
        host.fields.keep.hidden = run.continueListening || !next;
        host.fields.rejoin.hidden = !next;
        host.fields.rejoin.textContent = 'Rejoin next cue';
        const playback = (run.playback || 0) + 1;
        run.playback = playback;
        const current = () => host.run === run && run.mode === 'assist' && run.playback === playback && !host.finishing;
        const end = run.continueListening && next ? next.start : cue.end;
        run.assistEnd = end;
        this.setPlayer(player, run.model.wav(run.assistFrom, end));
        player.onended = () => this._handleAssistEnded(run, next, end, current);
        const failed = () => {
            if (!current()) return;
            run.mode = 'assist-failed';
            host.fields.keep.hidden = true;
            host.fields.help.textContent = 'Retry Help';
            host.fields.rejoin.textContent = 'Resume next cue';
            host.status('Model playback failed. Retry Help or resume at the next cue.');
        };
        player.onerror = failed;
        player.play().catch(failed);
    }

    keepListening() {
        if (this.host.run?.mode !== 'assist') return;
        this.host.run.continueListening = true;
        this.host.fields.keep.hidden = true;
    }

    requestRejoin() {
        const host = this.host;
        if (host.run?.mode === 'assist-failed') { this.resumeAfterHelp(); return; }
        if (host.run?.mode !== 'assist') return;
        host.run.continueListening = false;
        host.fields.keep.hidden = true;
        host.fields.rejoin.hidden = true;
        host.status('Rejoining after this phrase.');
    }

    closeAssistance(end) {
        const run = this.host.run;
        if (run && Number.isFinite(run.assistedStart) && end > run.assistedStart) {
            run.assisted.push({ start: run.assistedStart, end });
            run.assistedStart = null;
        }
    }

    resumeAfterHelp() {
        const host = this.host;
        const run = host.run;
        this.clearAssist();
        const next = run.cues[run.assistCue + 1];
        if (!next) { run.mode = 'assisted-end'; return; }
        run.mode = 'rejoin';
        run.resumeCue = run.assistCue + 1;
        const playedPause = Math.max(0, run.assistEnd - run.cues[run.assistCue].end);
        run.resumeAt = host.capture.time + Math.max(1, next.start - run.cues[run.assistCue].end - playedPause);
        host.status('Recording · Get ready to rejoin.');
    }

    clearAssist() {
        const host = this.host;
        const player = host.fields['assist-player'];
        player.onended = null;
        player.onerror = null;
        this.setPlayer(player);
        host.fields.keep.hidden = true;
        host.fields.rejoin.hidden = true;
        host.fields.help.textContent = 'Help';
    }

    finalizeRunTake(run, audio, durationAtStop, message) {
        const host = this.host;
        this.closeAssistance(audio.duration);
        const assisted = run.assisted
            .map((span) => this.clipRange(span.start, span.end, audio.duration))
            .filter((span) => span.end > span.start);
        const windows = Object.fromEntries(run.cues.flatMap((cue, index) => {
            const windowSpan = takeWindow(run.anchors, { ...cue, index }, audio.duration, assisted);
            return windowSpan && windowSpan.end > windowSpan.start ? [[index, windowSpan]] : [];
        }));
        const last = run.anchors.at(-1);
        const reachedEnd = last && guideTime(last, durationAtStop) >= run.cues.at(-1).end;
        const finish = run.mode === 'assisted-end' ? 'assisted' : (reachedEnd && run.mode === 'speaking' ? 'complete' : 'partial');
        host.take = {
            ...run,
            learner: host.fields.alias.value.trim(),
            audio, assisted, windows, measurements: {},
            marks: run.marks.filter((mark) => mark.time <= audio.duration),
            finish,
        };
        host.takeDirty = true;
        host.run = null;
        host.review.openReview();
        host.status(message || (finish === 'partial' ? 'Partial take ready.' : 'Take ready for review.'));
    }

    async preview() {
        const host = this.host;
        const guide = host.snapshot();
        host.show('run');
        host.setupPrompter(guide.phrases);
        for (const key of ['help', 'keep', 'rejoin', 'mark']) host.fields[key].hidden = true;
        for (const index of guide.endings) {
            const line = host.fields.prompter.children[index];
            const ending = document.createElement('span');
            const split = line.textContent.lastIndexOf(' ') + 1;
            ending.textContent = line.textContent.slice(split);
            line.replaceChildren(line.textContent.slice(0, split), ending);
        }
        host.fields.finish.textContent = 'Exit preview';
        host.fields.hint.textContent = '';
        const player = host.fields.player;
        const update = () => {
            if (host.view !== 'run' || host.capture || player.paused) return;
            const index = cueAt(guide.cues, player.currentTime);
            host.drawCue(index, `Preview · Phrase ${index + 1} of ${guide.cues.length}`);
            const cue = guide.cues[index];
            const showEnding = guide.endings.includes(index) && player.currentTime >= cue.end - 0.25 && player.currentTime <= cue.end + 0.45;
            Array.from(host.fields.prompter.children).forEach((line, i) => {
                line.classList.toggle('falling-ending', i === index && showEnding);
            });
            host.raf = requestAnimationFrame(update);
        };
        host.drawCue(0, 'Preview');
        player.onplaying = () => { cancelAnimationFrame(host.raf); update(); };
        await host.play(guide.model);
    }

    async previewEcho() {
        const { model } = this.host.snapshot();
        const slice = model.samples.subarray(0, 20 * model.rate);
        const samples = new Float32Array(slice.length + Math.round(0.65 * model.rate));
        for (const [delay, gain] of [[0, 0.65], [0.19, 0.2], [0.37, 0.1], [0.62, 0.05]]) {
            const offset = Math.round(delay * model.rate);
            slice.forEach((value, i) => { samples[i + offset] += value * gain; });
        }
        await this.host.play(pcmAudio(samples, model.rate));
        this.host.status('Echo audition · First 20 seconds. The rehearsal uses the original audio.');
    }
}
