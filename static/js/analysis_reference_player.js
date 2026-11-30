import { DEFAULT_STATE, SvgArticulatoryRenderer } from './svg_articulatory_renderer.js';
import { mappedReferenceTime, referenceTimeMap, selectContext } from './analysis_timing.js';
import { stretchReference } from './audio_timewarp.js';
import { encodePcmWav } from './audio_conversion.js';
import { createDisplayTrace } from './r5_display_trace.js';

/** Student media owns the clock; the reference follows aligned landmarks. */
export class AnalysisReferencePlayer {
    constructor(section, audio, speed, options) {
        this.section = section;
        this.audio = audio;
        this.speed = speed;
        this.options = options;
        this.reference = section.querySelector('[data-reference-audio]');
        this.renderer = new SvgArticulatoryRenderer(section.querySelector('[data-reference-tract]'), {
            prefix: 'analysis-reference', contactExaggeration: options.contactExaggeration,
        });
        this.renderer.mount();
        this.voice = 'you';
        this.context = null;
        this.anchors = null;
        this.section.querySelector('[data-review-voice="reference"]').disabled = true;
        this.referenceData = null;
        this.displayTrace = null;
        this.displayStreamId = null;
        this.referencePromise = null;
        this.warpUrl = null;
        this.generation = 0;
        this.disposed = false;
        this.animation = null;
        this.request = new AbortController();
        this.listeners = [];
        for (const media of [this.audio, this.reference]) {
            media.preservesPitch = true;
            media.webkitPreservesPitch = true;
        }
        this.listen(this.audio, 'play', () => this.onPlay());
        this.listen(this.audio, 'pause', () => this.pauseReference());
        this.listen(this.audio, 'seeked', () => this.sync(true));
        this.listen(this.reference, 'error', () => this.fail('Reference audio could not play. Try again.'));
        this.listen(speed, 'change', () => this.sync(true));
        this.listen(section.querySelector('[data-reference-tract]'), 'click', () => this.toggle());
        this.listen(section.querySelector('[data-review-play]'), 'click', () => this.toggle());
        section.querySelectorAll('[data-review-voice]').forEach(button => {
            this.listen(button, 'click', () => this.setVoice(button.dataset.reviewVoice));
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
        this.voice = voice === 'reference' ? 'reference' : 'you';
        this.audio.muted = this.voice !== 'you';
        this.reference.muted = this.voice !== 'reference';
        this.section.querySelectorAll('[data-review-voice]').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.reviewVoice === this.voice));
        });
    }

    async loadReference() {
        if (!this.referencePromise) {
            this.referencePromise = (async () => {
                const response = await fetch('/api/reference-animation', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ target_text: this.options.targetText, include_alignment: true, capture_parity: true }),
                    signal: this.request.signal,
                });
                const data = await response.json();
                if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Reference could not be prepared. Try again.');
                if (!data.alignment?.words?.length || !data.frames?.length) {
                    throw new Error(data.alignment_warning || 'Reference timing is unavailable. Your recording is still playable.');
                }
                const bytes = Uint8Array.from(atob(data.audio_base64), character => character.charCodeAt(0));
                const audioBuffer = await this.decodeReference(bytes.buffer);
                return { ...data, audioBuffer };
            })().catch(error => { this.referencePromise = null; throw error; });
        }
        return this.referencePromise;
    }

    async decodeReference(bytes) {
        const context = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
        try { return await context.decodeAudioData(bytes); }
        finally { await context.close(); }
    }

    metadata(media) {
        if (media.readyState >= 1) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const cleanup = () => {
                clearTimeout(timer);
                media.removeEventListener('loadedmetadata', ready);
                media.removeEventListener('error', failed);
                this.request.signal.removeEventListener('abort', aborted);
            };
            const ready = () => { cleanup(); resolve(); };
            const failed = () => { cleanup(); reject(new Error('Audio could not load. Try again.')); };
            const aborted = () => { cleanup(); reject(new DOMException('Playback cancelled', 'AbortError')); };
            const timer = setTimeout(failed, 15000);
            media.addEventListener('loadedmetadata', ready, { once: true });
            media.addEventListener('error', failed, { once: true });
            this.request.signal.addEventListener('abort', aborted, { once: true });
        });
    }

    async playContext(start, end, label, error = null) {
        const generation = ++this.generation;
        this.audio.pause();
        this.pauseReference();
        this.context = null;
        this.anchors = null;
        this.section.classList.remove('review-error-moment');
        this.status(`Preparing reference for “${label}”…`);
        try {
            if (!this.audio.getAttribute('src')) throw new Error('Recording audio is unavailable. Record or upload a take to compare.');
            const context = selectContext(this.options.alignment, start, end, label, error?.target_phoneme);
            const data = await this.loadReference();
            if (this.disposed || generation !== this.generation) return;
            const anchors = referenceTimeMap(this.options.alignment, data.alignment, context);
            this.referenceData = data;
            if (data.parity_stream_id && this.displayStreamId !== data.parity_stream_id) {
                this.displayTrace?.stop();
                this.displayTrace = createDisplayTrace({ streamId: data.parity_stream_id, view: 'Analysis', side: 'reference' });
                this.displayStreamId = data.parity_stream_id;
            }
            const warped = stretchReference(data.audioBuffer, anchors);
            if (this.warpUrl) URL.revokeObjectURL(this.warpUrl);
            this.warpUrl = URL.createObjectURL(encodePcmWav(warped));
            this.reference.src = this.warpUrl;
            await Promise.all([this.metadata(this.audio), this.metadata(this.reference)]);
            if (this.disposed || generation !== this.generation) return;
            this.context = context;
            this.anchors = anchors;
            this.section.querySelector('[data-review-voice="reference"]').disabled = false;
            this.section.querySelector('[data-review-context]').textContent = context.text;
            this.section.querySelector('[data-review-cue]').textContent = error?.student_feedback
                || `Listen to “${label}”. Compare your mouth movement with the reference.`;
            this.section.querySelector('[data-review-target]').textContent = error?.target_phoneme ? `Target /${error.target_phoneme}/` : `Check “${label}”`;
            this.section.querySelector('[data-review-heard]').textContent = error?.predicted_phoneme && !error.predicted_phoneme.startsWith('<')
                ? `Heard closer to /${error.predicted_phoneme}/` : 'Listen to the highlighted sound';
            this.audio.currentTime = context.start;
            if (!this.sync(true)) return;
            this.status('Reference ready · timing matched to your recording');
            await this.audio.play();
        } catch (error) {
            if (this.disposed || generation !== this.generation || error.name === 'AbortError') return;
            this.fail(error.message || 'Comparison could not start. Press Play to retry.');
        }
    }

    fail(message) {
        if (this.disposed) return;
        this.audio.pause();
        this.pauseReference();
        if (!this.anchors) this.setVoice('you');
        this.status(message, true);
    }

    onPlay() {
        this.section.querySelector('[data-review-play]').textContent = 'Pause';
        if (!this.context || !this.anchors) return;
        if (this.audio.currentTime < this.context.start || this.audio.currentTime >= this.context.end) {
            this.audio.currentTime = this.context.start;
        }
        if (!this.sync(true)) return;
        void this.reference.play().catch(error => {
            if (error.name !== 'AbortError' && !this.audio.paused) this.fail('Reference ready. Press Play to start both mouths.');
        });
        cancelAnimationFrame(this.animation);
        const tick = () => {
            if (this.disposed || this.audio.paused) return;
            if (this.audio.currentTime >= this.context.end) {
                this.audio.pause();
                this.audio.currentTime = this.context.end;
                return;
            }
            this.sync();
            this.animation = requestAnimationFrame(tick);
        };
        this.animation = requestAnimationFrame(tick);
    }

    sync(forceSeek = false) {
        if (!this.context || !this.anchors || this.disposed) return false;
        const time = this.clampTime(this.audio.currentTime);
        if (forceSeek && time !== this.audio.currentTime) this.audio.currentTime = time;
        const mapped = mappedReferenceTime(this.anchors, time);
        const speed = Number(this.speed.value) || 0.5;
        try {
            this.reference.playbackRate = speed;
            const referenceClock = time - this.context.start;
            if (forceSeek || Math.abs(this.reference.currentTime - referenceClock) > 0.08) this.reference.currentTime = referenceClock;
        } catch (error) {
            this.fail(error.message || 'This reference timing cannot be played by your browser.');
            return false;
        }
        const data = this.referenceData;
        const index = Math.min(data.frames.length - 1, Math.max(0, Math.floor(mapped.time * data.frame_rate)));
        const frame = data.frames[index];
        this.renderer.setState({ ...DEFAULT_STATE, ...frame });
        if (this.displayTrace) {
            const center = data.center_samples?.[index] ?? index * 320 + 160;
            this.displayTrace.record({ renderer: this.renderer, input: { ...DEFAULT_STATE, ...frame },
                audioTimeS: mapped.time, playbackRate: speed,
                selection: { left_center_sample: center, right_center_sample: center, alpha: 0 } });
        }
        const inError = time >= this.context.errorStart && time <= this.context.errorEnd;
        this.section.classList.toggle('review-error-moment', inError);
        this.section.querySelector('[data-review-moment]').textContent = inError ? 'Sound to check — now' : 'Two mouths · one synchronized timeline';
        this.options.onTime?.(time, this.context);
        return true;
    }

    clampTime(time) {
        return this.context ? Math.max(this.context.start, Math.min(time, this.context.end)) : time;
    }

    toggle() {
        if (!this.audio.getAttribute('src')) return;
        if (this.audio.paused || this.audio.ended) {
            if (this.context && this.audio.currentTime >= this.context.end) this.audio.currentTime = this.context.start;
            void this.audio.play().catch(error => this.fail(error.message || 'Playback could not start.'));
        } else this.audio.pause();
    }

    pauseReference() {
        cancelAnimationFrame(this.animation);
        this.animation = null;
        this.reference.pause();
        this.section.querySelector('[data-review-play]').textContent = 'Play context';
    }

    clearContext() {
        this.generation++;
        this.context = null;
        this.anchors = null;
        this.section.querySelector('[data-review-voice="reference"]').disabled = true;
        this.pauseReference();
        this.setVoice('you');
        this.section.classList.remove('review-error-moment');
    }

    destroy() {
        this.disposed = true;
        this.generation++;
        this.request.abort();
        this.displayTrace?.stop();
        this.pauseReference();
        this.listeners.forEach(([target, type, handler]) => target.removeEventListener(type, handler));
        this.reference.removeAttribute('src');
        if (this.warpUrl) URL.revokeObjectURL(this.warpUrl);
        this.warpUrl = null;
        this.renderer.destroy();
    }
}
