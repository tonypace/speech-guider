import { DEFAULT_STATE, SvgArticulatoryRenderer } from './svg_articulatory_renderer.js';
import { mappedReferenceTime, referenceTimeMap, selectContext, wholeContext } from './analysis_timing.js';
import { stretchReference } from './audio_timewarp.js';
import { encodePcmWav } from './audio_conversion.js';
import { createDisplayTrace } from './parity_display_trace.js';

/** One native media clock drives both mouths; cached mono clips select the voice. */
export class AnalysisReferencePlayer {
    constructor(section, audio, speed, options) {
        Object.assign(this, { section, audio, speed, options });
        this.renderer = new SvgArticulatoryRenderer(section.querySelector('[data-reference-tract]'), {
            prefix: 'analysis-reference', contactExaggeration: options.contactExaggeration,
        });
        this.renderer.mount();
        this.voice = 'you';
        this.context = null;
        this.anchors = null;
        this.referenceData = null;
        this.displayTrace = null;
        this.displayStreamId = null;
        this.referencePromise = null;
        this.studentPromise = null;
        this.audioContext = null;
        this.activeClip = null;
        this.audibleVoice = 'you';
        this.switching = null;
        this.clips = new Map();
        this.generation = 0;
        this.pending = false;
        this.disposed = false;
        this.animation = null;
        this._cancelPendingReady = null;
        this._lastSyncedIndex = -1;
        this.request = new AbortController();
        this.listeners = [];
        audio.preservesPitch = true;
        audio.webkitPreservesPitch = true;
        this.listen(audio, 'playing', () => this.onPlaying());
        this.listen(audio, 'waiting', () => this.stopAnimation());
        this.listen(audio, 'pause', () => this.stopAnimation());
        this.listen(audio, 'ended', () => { this.stopAnimation(); this.sync(true); });
        this.listen(audio, 'seeked', () => this.sync(true));
        this.listen(audio, 'error', () => {
            if (!this.pending) this.fail('Audio could not play. Select the word again.');
        });
        this.listen(section.querySelector('[data-reference-tract]'), 'click', () => this.toggle());
        this.listen(section.querySelector('[data-review-play]'), 'click', () => this.toggle());
        section.querySelectorAll('[data-review-voice]').forEach(button => {
            this.listen(button, 'click', () => {
                this.setVoice(button.dataset.reviewVoice);
                if (this.voice === 'silent' && this.audio.paused && !this.pending) this.toggle();
            });
        });
        this.setVoice('you');
    }

    listen(target, type, handler) {
        target.addEventListener(type, handler);
        this.listeners.push([target, type, handler]);
    }

    status(message, error = false) {
        const status = this.section.querySelector('[data-review-status]');
        status.textContent = message;
        status.classList.toggle('review-error', error);
    }

    setVoice(voice) {
        this.voice = ['reference', 'silent'].includes(voice) ? voice : 'you';
        this.audio.muted = this.voice === 'silent';
        if (this.voice !== 'silent') this.audibleVoice = this.voice;
        this.section.querySelectorAll('[data-review-voice]').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.reviewVoice === this.voice));
        });
        if (this.context && this.activeClip && this.audio.getAttribute('src') !== this.activeClip[this.audibleVoice]) {
            return this.switchVoice();
        }
        return Promise.resolve();
    }

    async unlock() {
        // Decode offline. Routing slowed HTML media through Web Audio can stutter in WebKit.
        if (!this.audioContext) this.audioContext = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 16000);
    }

    safeSetCurrentTime(seconds) {
        try {
            this.audio.currentTime = seconds;
        } catch {
            // WebKit throws InvalidStateError if metadata has not loaded yet.
        }
    }

    async awaitMetadata(generation) {
        if (this.audio.readyState >= 1) return;
        await new Promise((resolve) => {
            let settled = false;
            let timer = null;
            const cleanup = () => {
                clearTimeout(timer);
                this.audio.removeEventListener('loadedmetadata', done);
                this.audio.removeEventListener('canplay', done);
                this.audio.removeEventListener('error', done);
                this.request.signal.removeEventListener('abort', done);
                if (this._cancelPendingReady === cancel) this._cancelPendingReady = null;
            };
            const done = () => {
                if (settled) return;
                settled = true;
                cleanup();
                resolve();
            };
            const cancel = () => done();
            this._cancelPendingReady = cancel;
            timer = setTimeout(done, 5000);
            this.audio.addEventListener('loadedmetadata', done, { once: true });
            this.audio.addEventListener('canplay', done, { once: true });
            this.audio.addEventListener('error', done, { once: true });
            this.request.signal.addEventListener('abort', done, { once: true });
            if (this.disposed || generation !== this.generation || this.audio.readyState >= 1) {
                done();
            }
        });
    }

    async switchVoice() {
        this.switching ||= { time: this.currentTime(), playing: !this.audio.paused };
        const resume = this.switching;
        const generation = ++this.generation;
        this._cancelPendingReady?.();
        this.pending = true;
        this.audio.pause();
        this.stopAnimation();
        try {
            await this.useVoice(resume.time - this.context.start, generation);
            if (this.disposed || generation !== this.generation) return;
            this.pending = false;
            this.switching = null;
            this.sync(true);
            if (resume.playing) await this.audio.play();
        } catch (error) {
            if (generation !== this.generation || this.disposed || error?.name === 'AbortError') return;
            this.pending = false;
            this.switching = null;
            this.fail(error.message);
        }
    }

    async useVoice(offset, generation) {
        // Recheck after readiness: another voice may have been selected while loading.
        do {
            const url = this.activeClip[this.audibleVoice];
            if (this.audio.getAttribute('src') !== url) {
                this.audio.src = url;
                this.audio.load();
            }
            if (offset > 0 && this.audio.readyState < 1) {
                await this.awaitMetadata(generation);
                if (this.disposed || generation !== this.generation) return;
            }
            this.safeSetCurrentTime(Math.max(0, offset));
            await this.ready(generation);
            if (this.disposed || generation !== this.generation) return;
        } while (this.audio.getAttribute('src') !== this.activeClip[this.audibleVoice]);
        this.audio.playbackRate = Number(this.speed.value) || .5;
    }

    async decodeReference(bytes) {
        return this.audioContext.decodeAudioData(bytes);
    }

    async loadStudent() {
        if (!this.studentPromise) {
            this.studentPromise = this.options.studentBlob.arrayBuffer()
                .then(bytes => this.audioContext.decodeAudioData(bytes))
                .catch(error => { this.studentPromise = null; throw error; });
        }
        return this.studentPromise;
    }

    async loadReference() {
        if (!this.referencePromise) {
            this.referencePromise = (async () => {
                const response = await fetch('/api/reference-animation', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ target_text: this.options.targetText, include_alignment: true, capture_parity: true, view: 'Analysis' }),
                    signal: this.request.signal,
                });
                const data = await response.json();
                if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Reference could not be prepared. Try again.');
                if (!data.alignment?.words?.length || !data.frames?.length) {
                    throw new Error(data.alignment_warning || 'Reference timing is unavailable.');
                }
                const bytes = Uint8Array.from(atob(data.audio_base64), character => character.charCodeAt(0));
                return { ...data, audioBuffer: await this.decodeReference(bytes.buffer) };
            })().catch(error => { this.referencePromise = null; throw error; });
        }
        return this.referencePromise;
    }

    prepareClip(student, reference, anchors) {
        if (student.sampleRate !== reference.sampleRate) throw new Error('Audio sample rates do not match.');
        const key = JSON.stringify(anchors);
        if (this.clips.has(key)) {
            const existing = this.clips.get(key);
            this.clips.delete(key);
            this.clips.set(key, existing);
            return existing;
        }
        const warped = stretchReference(reference, anchors);
        const sampleRate = warped.sampleRate;
        const start = Math.round(anchors[0].time * sampleRate);
        const recording = new Float32Array(warped.length);
        for (let channel = 0; channel < student.numberOfChannels; channel++) {
            const samples = student.getChannelData(channel);
            for (let index = 0; index < recording.length; index++) {
                recording[index] += (samples[start + index] || 0) / student.numberOfChannels;
            }
        }
        const clip = {
            you: URL.createObjectURL(encodePcmWav({ sampleRate, length: recording.length,
                numberOfChannels: 1, getChannelData: () => recording })),
            reference: URL.createObjectURL(encodePcmWav(warped)),
        };
        // Keep a few recent selections without retaining every contextual waveform or evicting the active clip.
        if (this.clips.size >= 12) {
            for (const [candidateKey, candidateClip] of this.clips.entries()) {
                if (candidateClip === this.activeClip) continue;
                Object.values(candidateClip).forEach(url => URL.revokeObjectURL(url));
                this.clips.delete(candidateKey);
                break;
            }
        }
        this.clips.set(key, clip);
        return clip;
    }

    async ready(generation) {
        if (this.audio.readyState >= 3 && !this.audio.seeking) return;
        await new Promise((resolve, reject) => {
            const cleanup = () => {
                clearTimeout(timer);
                if (this._cancelPendingReady === cancel) this._cancelPendingReady = null;
                for (const type of ['canplay', 'seeked']) this.audio.removeEventListener(type, check);
                this.audio.removeEventListener('error', fail);
                this.request.signal.removeEventListener('abort', abort);
            };
            const cancel = () => { cleanup(); resolve(); };
            const check = () => {
                if (this.disposed || generation !== this.generation) { cleanup(); resolve(); }
                else if (this.audio.readyState >= 3 && !this.audio.seeking) { cleanup(); resolve(); }
            };
            const fail = () => { cleanup(); reject(new Error('Audio could not load. Select the word again.')); };
            const abort = () => { cleanup(); reject(new DOMException('Playback cancelled', 'AbortError')); };
            this._cancelPendingReady = cancel;
            const timer = setTimeout(fail, 15000);
            for (const type of ['canplay', 'seeked']) this.audio.addEventListener(type, check);
            this.audio.addEventListener('error', fail, { once: true });
            this.request.signal.addEventListener('abort', abort, { once: true });
            check();
        });
    }

    async playContext(start, end, label, error = null, options = {}) {
        try { await this.prepare(selectContext(this.options.alignment, start, end, label, error?.target_phoneme), error, options); }
        catch (failure) { this.fail(failure.message); }
    }

    async playWhole() {
        try { await this.prepare(wholeContext(this.options.alignment)); }
        catch (failure) { this.fail(failure.message); }
    }

    async prepare(context, error = null, options = {}) {
        const generation = ++this.generation;
        const seekToMoment = Boolean(options?.seekToMoment);
        const resolvedContext = { ...context, isErrorMoment: error?.is_error_moment !== false };
        this._cancelPendingReady?.();
        this.audio.pause();
        this.stopAnimation();
        this.pending = true;
        this.switching = null;
        this.context = null;
        this.anchors = null;
        this._lastSyncedIndex = -1;
        this.section.classList.remove('review-error-moment');
        this.status('Preparing cached audio and animations…');
        this.section.querySelector('[data-review-play]').textContent = 'Cancel preparation';
        try {
            if (!this.options.studentBlob) throw new Error('Record or upload a take to compare.');
            await this.unlock();
            if (this.disposed || generation !== this.generation) return;
            const [data, student] = await Promise.all([this.loadReference(), this.loadStudent()]);
            if (this.disposed || generation !== this.generation) return;
            const anchors = referenceTimeMap(this.options.alignment, data.alignment, resolvedContext);
            const clip = this.prepareClip(student, data.audioBuffer, anchors);
            this.referenceData = data;
            if (data.parity_stream_id && this.displayStreamId !== data.parity_stream_id) {
                this.displayTrace?.stop();
                this.displayTrace = createDisplayTrace({ streamId: data.parity_stream_id, view: 'Analysis', side: 'reference', maxFrames: 3000 });
                this.displayStreamId = data.parity_stream_id;
            }
            this.activeClip = clip;
            let initialOffset = 0;
            if (seekToMoment && Number.isFinite(resolvedContext.errorStart) && Number.isFinite(resolvedContext.errorEnd)) {
                const moment = (resolvedContext.errorStart + resolvedContext.errorEnd) / 2;
                initialOffset = Math.max(0, Math.min(resolvedContext.end - resolvedContext.start, moment - resolvedContext.start));
            }
            await this.useVoice(initialOffset, generation);
            if (this.disposed || generation !== this.generation) return;
            this.context = resolvedContext;
            this.anchors = anchors;
            this.pending = false;
            this.audio.playbackRate = Number(this.speed.value) || .5;
            this.section.querySelector('[data-review-voice="reference"]').disabled = false;
            this.section.querySelector('[data-review-context]').textContent = resolvedContext.text;
            this.section.querySelector('[data-review-cue]').textContent = error?.student_feedback || 'Compare the two mouth movements. Choose a voice or Animation only.';
            this.section.querySelector('[data-review-target]').textContent = error?.target_phoneme ? `Target /${error.target_phoneme}/` : resolvedContext.label;
            this.section.querySelector('[data-review-heard]').textContent = error?.predicted_phoneme && !error.predicted_phoneme.startsWith('<')
                ? `Heard closer to /${error.predicted_phoneme}/` : 'Your recording';
            this.sync(true);
            if (seekToMoment) {
                this.section.querySelector('[data-review-play]').textContent = 'Play synced';
                this.status('Paused on this sound · click Play or either mouth to listen');
            } else {
                this.status('Ready · one synchronized playback');
                await this.audio.play();
            }
        } catch (failure) {
            if (this.disposed || generation !== this.generation || failure.name === 'AbortError') return;
            this.pending = false;
            this.fail(failure.message);
        }
    }

    currentTime() { return (this.context?.start || 0) + this.audio.currentTime; }

    onPlaying() {
        if (!this.context || this.pending || this.disposed) { this.audio.pause(); return; }
        cancelAnimationFrame(this.animation);
        this.section.querySelector('[data-review-play]').textContent = 'Pause';
        const tick = () => {
            if (this.disposed || this.audio.paused || this.pending) return;
            this.sync();
            this.animation = requestAnimationFrame(tick);
        };
        tick();
    }

    sync(force = false) {
        if (!this.context || !this.anchors || this.disposed) return;
        const time = this.clampTime(this.currentTime());
        const mapped = mappedReferenceTime(this.anchors, time);
        const data = this.referenceData;
        const index = Math.min(data.frames.length - 1, Math.max(0, Math.floor(mapped.time * data.frame_rate)));
        const frameChanged = index !== this._lastSyncedIndex;
        if (frameChanged || force) {
            this._lastSyncedIndex = index;
            const frame = { ...DEFAULT_STATE, ...data.frames[index] };
            this.renderer.setState(frame, { timeS: mapped.time });
            if (this.displayTrace) {
                const center = data.center_samples?.[index] ?? index * 320 + 160;
                this.displayTrace.record({ renderer: this.renderer, input: frame, audioTimeS: mapped.time,
                    playbackRate: Number(this.speed.value) || .5,
                    selection: { left_center_sample: center, right_center_sample: center, alpha: 0 } });
            }
        }
        this.options.onFrame?.(time);
        const inMoment = Number.isFinite(this.context.errorStart) && time >= this.context.errorStart && time <= this.context.errorEnd;
        const inError = inMoment && this.context.isErrorMoment !== false;
        this.section.classList.toggle('review-error-moment', inError);
        let momentText = 'Two mouths · one synchronized timeline';
        if (inError) momentText = 'Sound to check — now';
        else if (inMoment && this.context.phone) momentText = `Showing /${this.context.phone}/`;
        this.section.querySelector('[data-review-moment]').textContent = momentText;
        this.options.onTime?.(time, this.context);
        if (time >= this.context.end && !this.audio.paused) this.audio.pause();
    }

    clampTime(time) { return this.context ? Math.max(this.context.start, Math.min(time, this.context.end)) : time; }

    seek(time) {
        this.safeSetCurrentTime(this.clampTime(time) - (this.context?.start || 0));
        this.sync(true);
    }

    toggle() {
        if (this.switching) {
            this.switching.playing = !this.switching.playing;
            this.section.querySelector('[data-review-play]').textContent = this.switching.playing ? 'Preparing…' : 'Play synced';
            return;
        }
        if (this.pending) { this.reset(); return; }
        if (!this.context) { void this.playWhole(); return; }
        if (!this.audio.paused && !this.audio.ended) { this.audio.pause(); return; }
        if (this.currentTime() >= this.context.end) this.safeSetCurrentTime(0);
        // A ready clip can start directly inside the gesture, including WebKit.
        void Promise.all([this.unlock(), this.audio.play()]).catch(error => {
            if (error?.name === 'AbortError' || this.disposed) return;
            this.fail(error.message);
        });
    }

    stopAnimation() {
        cancelAnimationFrame(this.animation);
        this.animation = null;
        if (!this.pending) {
            this.section.querySelector('[data-review-play]').textContent = 'Play synced';
        }
    }

    fail(message) {
        if (this.disposed) return;
        this.audio.pause();
        this.pending = false;
        this.stopAnimation();
        this.status(message || 'Playback could not start. Select the word again.', true);
    }

    reset() {
        this.generation++;
        this._cancelPendingReady?.();
        if (this.pending) {
            this.request.abort();
            this.request = new AbortController();
        }
        this.pending = false;
        this.switching = null;
        this.audio.pause();
        this.stopAnimation();
        this.context = null;
        this.anchors = null;
        this.activeClip = null;
        this._lastSyncedIndex = -1;
        if (this.options.studentUrl && this.audio.getAttribute('src') !== this.options.studentUrl) {
            this.audio.src = this.options.studentUrl;
            this.audio.load();
        }
        this.safeSetCurrentTime(0);
        const refVoiceBtn = this.section.querySelector('[data-review-voice="reference"]');
        if (refVoiceBtn) refVoiceBtn.disabled = true;
        this.renderer.setState({ ...DEFAULT_STATE, ...this.referenceData?.frames?.[0] }, { resetGlow: true });
        this.options.onFrame?.(0);
        this.options.onTime?.(0, null);
        this.section.classList.remove('review-error-moment');
        this.section.querySelector('[data-review-moment]').textContent = 'Two mouths · ready';
        this.status('Ready for a new take');
    }

    destroy() {
        this.disposed = true;
        this.generation++;
        this._cancelPendingReady?.();
        this.request.abort();
        this.audio.pause();
        this.stopAnimation();
        this.displayTrace?.stop();
        this.listeners.forEach(([target, type, handler]) => target.removeEventListener(type, handler));
        for (const clip of this.clips.values()) Object.values(clip).forEach(url => URL.revokeObjectURL(url));
        this.clips.clear();
        this.activeClip = null;
        this.studentPromise = null;
        this.referencePromise = null;
        this.referenceData = null;
        this.audioContext = null;
        this.renderer.destroy();
    }
}
