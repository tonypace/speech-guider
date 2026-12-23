export class SpeechReviewController {
    constructor(host, helpers) {
        this.host = host;
        this.helpers = helpers;
        this.reviewTake = null;
        this.reviewCue = 0;
        this.reviewSelection = 0;
        this.retryClips = new Map();
        this.retryCue = 0;
        this.measureInFlight = false;
        this.pendingMeasure = null;
    }

    cancelPendingMeasure() {
        this.pendingMeasure = null;
    }

    openReview() {
        if (!this.host.take) return;
        if (this.reviewTake !== this.host.take) {
            this.reviewTake = this.host.take;
            this.reviewCue = 0;
            this.retryClips = new Map();
        }
        this.host.show('review');
        this.renderReview();
        const take = this.host.take;
        void this.host.library.refresh().then(() => {
            if (this.host.take === take && this.host.view === 'review') this.renderCompare();
        }).catch(() => {});
    }

    renderReview() {
        const take = this.host.take;
        this.host.fields['review-lines'].replaceChildren(...take.phrases.map((phrase, index) => {
            const marked = take.marks.some(mark => mark.cue === index);
            return this.helpers.makeButton(`${marked ? '◆ ' : ''}${index + 1}. ${phrase}`, () => this.selectReview(index));
        }));
        this.host.fields.marks.replaceChildren(
            new Option('Find a marked moment', ''),
            ...take.marks.map((mark, index) =>
                new Option(`${mark.cue + 1}. ${mark.kind} · ${mark.time.toFixed(1)} s${mark.note ? ' · ' + mark.note : ''}`, index)),
        );
        this.selectReview(this.reviewCue);
        this.renderCompare();
    }

    renderCompare() {
        const take = this.host.take;
        this.host.fields.compare.replaceChildren(
            new Option('Select a take', ''),
            ...this.host.library.library
                .filter(item => item.finish !== 'guide' && item.id !== take.id && item.learner === (take.learner || '') &&
                    item.phrases.length === take.phrases.length && item.phrases.every((line, i) => line === take.phrases[i]))
                .map(item => new Option(`${item.title} · ${item.source}`, item.id)),
        );
    }

    selectReview(index, mark) {
        this.reviewCue = index;
        this.reviewSelection += 1;
        this.pendingMeasure = null;
        this.host.fields.measurements.replaceChildren();
        const take = this.host.take;
        const buttons = this.host.fields['review-lines'].children;
        Array.from(buttons).forEach((button, i) => button.setAttribute('aria-current', String(i === index)));
        if (mark) buttons[index]?.scrollIntoView({ block: 'nearest' });
        else this.host.fields.marks.value = '';
        this.host.fields.selected.textContent = take.phrases[index];
        const windowSpan = take.windows[index];
        const span = mark
            ? this.helpers.clipRange(mark.time - 1.4, mark.time + 1.8, take.audio.duration)
            : windowSpan ? this.helpers.clipRange(windowSpan.start - 0.3, windowSpan.end + 0.3, take.audio.duration) : null;
        this.host.fields['clip-start'].value = span ? this.helpers.rounded(span.start) : '';
        this.host.fields['clip-end'].value = span ? this.helpers.rounded(span.end) : '';
        const assisted = span && take.assisted.some(gap => span.start < gap.end && span.end > gap.start);
        this.host.fields['review-note'].textContent = [
            mark?.note || (span ? 'Approximate clip. Adjust the ends to match what you hear.' : 'No scheduled learner audio for this phrase.'),
            assisted ? 'This clip includes Help playback.' : '',
        ].filter(Boolean).join(' ');
        const old = this.host.fields['play-retry'];
        old?.remove();
        delete this.host.fields['play-retry'];
        const retryAudio = this.retryClips.get(index);
        if (retryAudio) {
            const button = this.helpers.makeButton('Play practice clip', () => this.host.report(() => this.host.play(retryAudio)));
            this.host.fields.retry.after(button);
            this.host.fields['play-retry'] = button;
        }
        if (!mark && take.measurements?.[index]) {
            const saved = take.measurements[index];
            this.host.fields['clip-start'].value = this.helpers.rounded(saved.clip.start);
            this.host.fields['clip-end'].value = this.helpers.rounded(saved.clip.end);
            this.renderEvidence(saved.evidence, saved.clip);
        }
    }

    selectedSpan() {
        const start = this.host.fields['clip-start'].valueAsNumber;
        const end = this.host.fields['clip-end'].valueAsNumber;
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > this.host.take.audio.duration + 0.001) {
            throw new Error('Choose clip start and end times within the learner recording.');
        }
        return this.helpers.clipRange(start, end, this.host.take.audio.duration);
    }

    playSelectedTake() {
        return this.host.play(this.host.take.audio, this.selectedSpan());
    }

    playModel() {
        const cue = this.host.take.cues[this.reviewCue];
        return this.host.play(this.host.take.model, this.helpers.clipRange(cue.start - 0.15, cue.end + 0.2, this.host.take.model.duration));
    }

    async playOther() {
        const item = this.host.library.library.find(record => record.id === this.host.fields.compare.value);
        if (!item) throw new Error('Select a saved take first.');
        const span = item.windows[this.reviewCue];
        if (!span) throw new Error('This phrase has no scheduled recording in the saved take.');
        const selection = this.reviewSelection;
        const audio = await this.host.library.loadAudio(item.id, 'take');
        if (selection !== this.reviewSelection || this.host.view !== 'review' || this.host.capture ||
            window.currentTab !== 'speech-teacher') return;
        this.host.status(`Playing ${item.title} · ${item.source} exemplar`);
        await this.host.play(audio, span);
    }

    async recordRetry() {
        if (this.host.capturePurpose === 'retry') return this.host.finish();
        this.retryCue = this.reviewCue;
        this.helpers.setPlayer(this.host.fields.player);
        this.host.fields.retry.textContent = 'Finish practice clip';
        this.host.status('Opening microphone…');
        try {
            if (await this.host.startCapture('retry')) {
                this.host.status(`Recording practice · ${this.host.take.phrases[this.retryCue]}`);
            }
        } finally {
            if (!this.host.capture) this.host.fields.retry.textContent = 'Try this phrase';
        }
    }

    addNote() {
        const span = this.selectedSpan();
        this.host.take.marks.push({
            cue: this.reviewCue,
            time: (span.start + span.end) / 2,
            kind: 'Teacher',
            note: this.host.fields.note.value.trim(),
        });
        this.host.fields.note.value = '';
        this.host.takeDirty = true;
        this.renderReview();
    }

    dismissMark() {
        if (this.host.fields.marks.value === '') return;
        this.host.take.marks.splice(Number(this.host.fields.marks.value), 1);
        this.host.takeDirty = true;
        this.renderReview();
    }

    async measure() {
        const take = this.host.take;
        if (!take) return;
        const span = this.selectedSpan();
        const cue = take.cues[this.reviewCue];
        if (take.assisted.some(gap => span.start < gap.end && span.end > gap.start)) {
            throw new Error('Select an unassisted clip for measurement.');
        }
        const job = {
            take,
            cueIndex: this.reviewCue,
            span,
            selection: this.reviewSelection,
            cue,
        };
        if (this.measureInFlight) {
            this.pendingMeasure = job;
            return;
        }
        await this._runMeasure(job);
    }

    async _runMeasure(job) {
        const { take, cueIndex, span, selection, cue } = job;
        this.measureInFlight = true;
        const form = new FormData();
        form.set('phrase', take.phrases[cueIndex]);
        form.set('learner', take.audio.wav(span.start, span.end), 'learner.wav');
        form.set('model', take.model.wav(cue.start, cue.end), 'model.wav');
        const results = this.host.fields.measurements;
        if (this.host.take === take && this.host.view === 'review' && this.reviewSelection === selection) {
            results.textContent = 'Measuring selected audio…';
        }
        try {
            const response = await this.helpers.request('/measure', { method: 'POST', body: form });
            const evidence = await response.json();
            if (this.host.take === take && this.host.view === 'review' && this.reviewSelection === selection) {
                take.measurements ??= {};
                take.measurements[cueIndex] = { clip: span, evidence };
                this.host.takeDirty = true;
                this.renderEvidence(evidence, span);
            }
        } catch (error) {
            if (this.host.take === take && this.host.view === 'review' && this.reviewSelection === selection) {
                results.textContent = error.message;
            }
        } finally {
            this.measureInFlight = false;
            const next = this.pendingMeasure;
            this.pendingMeasure = null;
            if (next && this.host.take === next.take && this.host.view === 'review' && this.reviewSelection === next.selection) {
                void this._runMeasure(next);
            }
        }
    }

    renderEvidence(evidence, span) {
        const take = this.host.take;
        if (!take) return;
        const summaries = [];
        const showPitch = value => value === null ? 'insufficient voicing' : `${value > 0 ? '+' : ''}${value} semitones`;
        summaries.push(
            `Clip length · Me ${evidence.learner_seconds} s · Model ${evidence.model_seconds} s.`,
            `Pitch change · Me ${showPitch(evidence.learner_pitch_change_st)} · Model ${showPitch(evidence.model_pitch_change_st)}.`,
        );
        const windowSpan = take.windows[this.reviewCue];
        if (windowSpan && evidence.learner_speech) {
            const drift = span.start + evidence.learner_speech.start - windowSpan.start;
            summaries.push(`Estimated onset · ${Math.abs(drift).toFixed(2)} s ${drift < 0 ? 'before' : 'after'} the guide cue.`);
        }
        summaries.push(evidence.alignment);
        const results = this.host.fields.measurements;
        results.replaceChildren(...summaries.map(text => {
            const row = document.createElement('p');
            row.textContent = text;
            return row;
        }));
        for (const candidate of evidence.candidates) {
            results.append(this.helpers.makeButton(`Listen to “${candidate.word}” · /${candidate.expected}/ → /${candidate.heard}/?`, () =>
                this.host.report(() => this.host.play(take.audio, this.helpers.clipRange(
                    span.start + candidate.start - 0.25,
                    span.start + candidate.end + 0.3,
                    take.audio.duration,
                )))));
        }
    }

    async saveTake() {
        const take = this.host.take;
        if (!take) return null;
        const title = this.host.fields['take-title'].value.trim() || 'Rehearsal';
        const learner = this.host.fields.alias.value.trim();
        const details = {
            title,
            learner,
            finish: take.finish,
            marks: take.marks,
            windows: take.windows,
            assisted: take.assisted,
            measurements: take.measurements,
        };
        const saved = await this.host.library.persist(take, details, { id: take.id || null });
        if (this.host.take === take) {
            take.title = title;
            take.learner = learner;
            take.id = saved.id;
            this.host.takeDirty = false;
            this.renderCompare();
            this.host.status('Take saved locally.');
        }
        return saved;
    }

    closeTake() {
        if (!this.host.take) return;
        if ((!this.host.take.id || this.host.takeDirty) && !window.confirm('Close and discard the unsaved take?')) return;
        this.reviewSelection += 1;
        this.pendingMeasure = null;
        this.host.take = null;
        this.host.takeDirty = false;
        this.reviewTake = null;
        this.retryClips.clear();
        this.host.show('prepare');
    }
}
