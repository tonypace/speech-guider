/**
 * Dual-mode audio engine supporting both:
 * - 'synth_beats': Formant voice + rhythmic beat pulse synthesis
 * - 'real_tts': Real recorded / OmniVoice TTS playback without synthetic beats
 */
export class ProsodyAudioPlayer {
    constructor() {
        this.ctx = null;
        this.activeNodes = [];
        this.activeAudioEl = null;
        this.playGen = 0;
        this.seqEndTimer = null;
    }

    get isPlaying() {
        return Boolean(
            this.activeNodes.length > 0 ||
            (this.activeAudioEl && !this.activeAudioEl.paused && !this.activeAudioEl.ended),
        );
    }

    ensureAudioContext() {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        if (!this.ctx || this.ctx.state === 'closed') {
            this.ctx = new AudioCtx();
        }
        if (this.ctx.state === 'suspended') {
            void Promise.resolve(this.ctx.resume()).catch(() => {});
        }
        return this.ctx;
    }

    _ensureCtx() {
        return this.ensureAudioContext();
    }

    stop() {
        this.playGen += 1;
        if (this.seqEndTimer) {
            clearTimeout(this.seqEndTimer);
            this.seqEndTimer = null;
        }
        this.activeNodes.forEach((node) => {
            try {
                node.stop?.();
                node.disconnect?.();
            } catch {
                // Ignore already-stopped nodes
            }
        });
        this.activeNodes = [];
        if (this.activeAudioEl) {
            try {
                this.activeAudioEl.pause();
                this.activeAudioEl.currentTime = 0;
            } catch {
                // Ignore audio element cleanup error
            }
            this.activeAudioEl = null;
        }
    }

    destroy() {
        this.stop();
        if (this.ctx) {
            try {
                void Promise.resolve(this.ctx.close?.()).catch(() => {});
            } catch {
                // Ignore AudioContext close error
            }
            this.ctx = null;
        }
    }

    _pruneNodes(...nodes) {
        this.activeNodes = this.activeNodes.filter((n) => !nodes.includes(n));
        nodes.forEach((node) => {
            try {
                node.disconnect?.();
            } catch {
                // Ignore disconnect error
            }
        });
    }

    playBase64Audio(base64, mimeType = 'audio/wav', { onStart, onEnd } = {}) {
        this.stop();
        if (!base64 || typeof Audio === 'undefined') return false;
        const gen = this.playGen;
        try {
            const audio = new Audio(`data:${mimeType};base64,${base64}`);
            this.activeAudioEl = audio;
            let endedCalled = false;
            const finish = () => {
                if (endedCalled) return;
                endedCalled = true;
                if (this.activeAudioEl === audio) this.activeAudioEl = null;
                if (gen === this.playGen) onEnd?.();
            };
            audio.addEventListener?.('playing', () => {
                if (gen !== this.playGen) return;
                const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null;
                onStart?.(dur);
            }, { once: true });
            audio.addEventListener?.('ended', finish, { once: true });
            void audio.play().catch(() => {
                finish();
            });
            return true;
        } catch {
            return false;
        }
    }

    playBlobUrl(blobUrl, { playbackRate = 1.0, trimStart = 0, trimEnd = null, onStart, onEnd } = {}) {
        this.stop();
        if (!blobUrl || typeof Audio === 'undefined') return false;
        const gen = this.playGen;
        try {
            const audio = new Audio(blobUrl);
            audio.preload = 'auto';
            if ('preservesPitch' in audio) audio.preservesPitch = true;
            if ('mozPreservesPitch' in audio) audio.mozPreservesPitch = true;
            if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = true;
            const rate = Math.max(0.5, Math.min(2.0, Number(playbackRate) || 1.0));
            audio.playbackRate = rate;
            this.activeAudioEl = audio;

            let endedCalled = false;
            const finish = () => {
                if (endedCalled) return;
                endedCalled = true;
                if (this.activeAudioEl === audio) this.activeAudioEl = null;
                if (gen === this.playGen) onEnd?.();
            };

            const safeTrimStart = Math.max(0, Number(trimStart) || 0);
            const hasTrimEnd = trimEnd !== null && Number.isFinite(trimEnd) && trimEnd > safeTrimStart;

            audio.addEventListener?.('playing', () => {
                if (gen !== this.playGen) return;
                const rawDur = hasTrimEnd
                    ? (trimEnd - safeTrimStart)
                    : (Number.isFinite(audio.duration) && audio.duration > safeTrimStart
                        ? audio.duration - safeTrimStart
                        : null);
                onStart?.(rawDur ? rawDur / rate : null);
            }, { once: true });
            audio.addEventListener?.('ended', finish, { once: true });
            if (hasTrimEnd) {
                audio.addEventListener?.('timeupdate', () => {
                    if (gen === this.playGen && audio.currentTime >= trimEnd) {
                        try {
                            audio.pause();
                        } catch {
                            // Ignore pause error
                        }
                        finish();
                    }
                });
            }

            const beginPlayback = () => {
                if (gen !== this.playGen) return;
                if (safeTrimStart > 0) {
                    try {
                        audio.currentTime = safeTrimStart;
                    } catch {
                        // Ignore seek error before metadata
                    }
                }
                void audio.play().catch(() => {
                    finish();
                });
            };

            if ((audio.readyState ?? 0) >= 1 || typeof audio.addEventListener !== 'function') {
                beginPlayback();
            } else {
                audio.addEventListener('loadedmetadata', beginPlayback, { once: true });
                audio.load?.();
            }
            return true;
        } catch {
            return false;
        }
    }

    scheduleBeatClick(beatIndex, whenSec) {
        const ctx = this._ensureCtx();
        if (!ctx) return;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(beatIndex % 4 === 0 ? 190 : 420, whenSec);
        gain.gain.setValueAtTime(0.001, whenSec);
        gain.gain.linearRampToValueAtTime(beatIndex % 4 === 0 ? 0.14 : 0.08, whenSec + 0.005);
        gain.gain.exponentialRampToValueAtTime(0.0001, whenSec + 0.055);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.onended = () => this._pruneNodes(osc, gain);
        osc.start(whenSec);
        osc.stop(whenSec + 0.06);
        this.activeNodes.push(osc, gain);
    }

    playSyllableSequence(syllables, bpm = 88, includeBeats = true, { normFactor = 1.0, onEnd } = {}) {
        this.stop();
        const ctx = this._ensureCtx();
        if (!ctx || !Array.isArray(syllables) || syllables.length === 0) return 0;

        const gen = this.playGen;
        const nf = Math.max(0, Math.min(1, Number.isFinite(Number(normFactor)) ? Number(normFactor) : 1.0));
        const secPerBeat = 60 / Math.max(60, bpm);
        const now = ctx.currentTime + 0.03;

        if (includeBeats) {
            for (let b = 0; b < 4; b += 1) {
                this.scheduleBeatClick(b, now + b * secPerBeat);
            }
        }

        let maxEndSec = includeBeats ? 4 * secPerBeat : 0.5;
        syllables.forEach((s) => {
            if (s.isMissing) return;
            const raw = s.rawBeat ?? s.beat ?? 0;
            const norm = s.normBeat ?? s.beat ?? 0;
            const beatPos = Number(raw) * (1 - nf) + Number(norm) * nf;
            const durSec = Math.max(0.05, Number(s.dur ?? 0.2) * secPerBeat);
            const startSec = now + beatPos * secPerBeat;
            maxEndSec = Math.max(maxEndSec, beatPos * secPerBeat + durSec + 0.05);
            const pitchST = Number(s.pitchST ?? (s.isGhost ? -1.5 : 3.0));
            const f0 = 145 * (2 ** (pitchST / 12));

            const osc = ctx.createOscillator();
            const filter = ctx.createBiquadFilter();
            const gain = ctx.createGain();

            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(f0, startSec);
            osc.frequency.linearRampToValueAtTime(f0 * (s.isGhost ? 0.96 : 0.90), startSec + durSec);

            filter.type = 'bandpass';
            filter.frequency.setValueAtTime(s.isGhost ? 560 : 720, startSec);
            filter.Q.setValueAtTime(3.2, startSec);

            const peakGain = s.isGhost ? 0.07 : 0.15;
            gain.gain.setValueAtTime(0.0001, startSec);
            gain.gain.linearRampToValueAtTime(peakGain, startSec + Math.min(0.02, durSec * 0.25));
            gain.gain.exponentialRampToValueAtTime(0.0001, startSec + durSec);

            osc.connect(filter);
            filter.connect(gain);
            gain.connect(ctx.destination);
            osc.onended = () => this._pruneNodes(osc, filter, gain);
            osc.start(startSec);
            osc.stop(startSec + durSec + 0.01);
            this.activeNodes.push(osc, filter, gain);
        });

        const totalMs = Math.round(Math.max(4.4 * secPerBeat, maxEndSec) * 1000);
        if (onEnd) {
            this.seqEndTimer = setTimeout(() => {
                this.seqEndTimer = null;
                if (gen === this.playGen) onEnd();
            }, totalMs);
        }
        return totalMs;
    }
}
