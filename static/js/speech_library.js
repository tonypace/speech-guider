import { decodeSpeech } from './speech_capture.js';

function cloneRecord(item) {
    const cloneSpan = span => ({ start: span.start, end: span.end });
    return {
        ...item,
        phrases: [...(item.phrases || [])],
        cues: (item.cues || []).map(cloneSpan),
        endings: [...(item.endings || [])],
        marks: (item.marks || []).map(mark => ({ ...mark })),
        windows: Object.fromEntries(
            Object.entries(item.windows || {}).map(([key, span]) => [key, cloneSpan(span)]),
        ),
        measurements: Object.fromEntries(
            Object.entries(item.measurements || {}).map(([key, entry]) => [
                key,
                {
                    clip: cloneSpan(entry.clip),
                    evidence: {
                        ...entry.evidence,
                        learner_speech: entry.evidence.learner_speech
                            ? cloneSpan(entry.evidence.learner_speech)
                            : null,
                        candidates: (entry.evidence.candidates || []).map(row => ({ ...row })),
                    },
                },
            ]),
        ),
        assisted: (item.assisted || []).map(cloneSpan),
    };
}

export class SpeechLibraryController {
    constructor(host, helpers) {
        this.host = host;
        this.helpers = helpers;
        this.library = [];
        this.saving = false;
        this.openingBusy = false;
        this.opening = null;
    }

    async refresh() {
        const response = await this.helpers.request('/library');
        this.library = await response.json();
        return this.library;
    }

    async persist(item, details, { id = null } = {}) {
        if (this.saving) throw new Error('A save is already in progress.');
        this.saving = true;
        this.host.updateControls();
        try {
            const form = new FormData();
            form.set('metadata', JSON.stringify({
                phrases: item.phrases,
                cues: item.cues,
                source: item.source,
                endings: item.endings,
                ...details,
            }));
            if (id) {
                const response = await this.helpers.request(`/library/${id}`, { method: 'PUT', body: form });
                const saved = await response.json();
                const existingIndex = this.library.findIndex(record => record.id === saved.id);
                if (existingIndex >= 0) this.library[existingIndex] = saved;
                else this.library.unshift(saved);
                return saved;
            }
            form.set('model', item.model.wav(), 'model.wav');
            if (item.audio) form.set('take', item.audio.wav(), 'take.wav');
            const response = await this.helpers.request('/library', { method: 'POST', body: form });
            const saved = await response.json();
            this.library.unshift(saved);
            return saved;
        } finally {
            this.saving = false;
            this.host.updateControls();
        }
    }

    async openLibrary() {
        this.host.show('library');
        await this.refresh();
        this.renderLibrary();
    }

    renderLibrary() {
        const list = this.host.fields.library;
        const type = {
            guide: 'Guide',
            complete: 'Complete take',
            partial: 'Partial take',
            assisted: 'Assisted finish',
        };
        const entries = this.library.map(item => {
            const row = document.createElement('div');
            row.className = 'speech-library-entry';
            const label = document.createElement('p');
            label.textContent = [item.title, item.source, item.learner, type[item.finish]]
                .filter(Boolean)
                .join(' · ');
            const actions = document.createElement('div');
            actions.className = 'speech-actions';
            const openBtn = this.helpers.makeButton('Open', () => this.host.report(() => this.openItem(item)));
            const deleteBtn = this.helpers.makeButton('Delete', () => this.host.report(async () => {
                if (!window.confirm(`Delete “${item.title}” and its saved audio?`)) return;
                await this.helpers.request(`/library/${item.id}`, { method: 'DELETE' });
                this.library = this.library.filter(record => record.id !== item.id);
                if (this.host.take?.id === item.id) {
                    this.host.take.id = null;
                    this.host.takeDirty = true;
                }
                this.renderLibrary();
                this.host.status('Saved recording deleted.');
            }));
            openBtn.disabled = this.openingBusy;
            deleteBtn.disabled = this.openingBusy;
            actions.append(openBtn, deleteBtn);
            row.append(label, actions);
            return row;
        });
        list.replaceChildren(...(entries.length ? entries : [document.createTextNode('No saved guides or takes.')]));
    }

    setLibraryButtonsDisabled(disabled) {
        this.host.fields.library.querySelectorAll('button').forEach(button => {
            button.disabled = disabled;
        });
    }

    async loadAudio(id, type) {
        const response = await this.helpers.request(`/library/${id}/${type}`);
        return decodeSpeech(await response.blob());
    }

    async openItem(item) {
        if (this.openingBusy) return;
        const opening = Symbol();
        this.opening = opening;
        const isTake = item.finish !== 'guide';
        if (isTake && this.host.take && (!this.host.take.id || this.host.takeDirty)) {
            this.openingBusy = true;
            this.setLibraryButtonsDisabled(true);
            this.host.status('Saving previous take…');
            try {
                await this.host.review.saveTake();
            } catch (error) {
                this.openingBusy = false;
                this.setLibraryButtonsDisabled(false);
                throw error;
            }
            if (this.opening !== opening || this.host.view !== 'library' || window.currentTab !== 'speech-teacher') {
                this.openingBusy = false;
                this.setLibraryButtonsDisabled(false);
                return;
            }
        }
        this.openingBusy = true;
        this.setLibraryButtonsDisabled(true);
        try {
            const [model, audio] = await Promise.all([
                this.loadAudio(item.id, 'model'),
                isTake ? this.loadAudio(item.id, 'take') : null,
            ]);
            if (this.opening !== opening || this.host.view !== 'library' || window.currentTab !== 'speech-teacher') return;
            const cloned = cloneRecord(item);
            if (audio) {
                this.host.take = { ...cloned, audio, model };
                this.host.takeDirty = false;
                this.host.fields['take-title'].value = cloned.title;
                this.host.fields.alias.value = cloned.learner;
                this.host.review.openReview();
            } else {
                this.host.fields.script.value = cloned.phrases.join('\n');
                this.host.applyScript();
                this.host.endings = new Set(cloned.endings);
                this.host.show('prepare');
                this.host.setGuide(cloned.source, model, cloned.cues);
                this.host.fields['guide-title'].value = cloned.title;
            }
        } finally {
            this.openingBusy = false;
            this.setLibraryButtonsDisabled(false);
        }
    }
}
