export function cueAt(cues, time) {
    let low = 0;
    let high = cues.length;
    while (low < high) {
        const mid = (low + high) >> 1;
        if (cues[mid].start <= time) low = mid + 1;
        else high = mid;
    }
    return Math.max(0, low - 1);
}

export function validCues(cues, duration) {
    return cues.length > 0 && cues.every(({ start, end }, index) =>
        Number.isFinite(start) && Number.isFinite(end) && start >= 0
        && end > start && end <= duration + 0.001 && (!index || start >= cues[index - 1].end));
}

/** Capture-clock mappings for a fixed guide and explicit rejoin segments. */
export function guideTime(anchor, takeTime) {
    return Math.max(0, anchor.model + takeTime - anchor.take);
}

export function takeWindow(anchors, cue, duration, assisted = []) {
    const anchor = anchors.findLast(item => item.firstCue <= cue.index);
    if (!anchor) return null;
    const next = anchors[anchors.indexOf(anchor) + 1];
    const start = anchor.take + cue.start - anchor.model;
    const end = anchor.take + cue.end - anchor.model;
    const help = assisted.find(gap => gap.start >= anchor.take);
    const availableUntil = Math.min(next?.previousEnd ?? duration, help?.start ?? duration, duration);
    if (start >= availableUntil) return null;
    return { start: Math.max(0, start), end: Math.min(end, availableUntil) };
}

/** Suggest editable text boundaries from pauses in a human recording. */
export function suggestPauseCues(audio, count) {
    const { samples, rate, duration } = audio;
    const frame = Math.round(rate * 0.02);
    const levels = [];
    for (let i = 0; i + frame <= samples.length; i += frame) {
        let energy = 0;
        for (let j = i; j < i + frame; j++) energy += samples[j] ** 2;
        levels.push(Math.sqrt(energy / frame));
    }
    const sorted = levels.toSorted((a, b) => a - b);
    const noise = sorted[Math.floor(sorted.length * 0.1)] || 0;
    const voice = sorted[Math.floor(sorted.length * 0.9)] || 0;
    const threshold = Math.max(0.003, noise * 2.5, voice * 0.05);
    const first = levels.findIndex(level => level >= threshold);
    const last = levels.findLastIndex(level => level >= threshold);
    if (first < 0) return null;
    const gaps = [];
    let silenceStart = null;
    for (let i = first; i <= last; i++) {
        if (levels[i] < threshold) {
            silenceStart ??= i;
        } else if (silenceStart !== null) {
            if (i - silenceStart >= 14) gaps.push({ start: silenceStart * frame / rate, end: i * frame / rate });
            silenceStart = null;
        }
    }
    if (gaps.length < count - 1) return null;
    const picked = gaps.toSorted((a, b) => (b.end - b.start) - (a.end - a.start))
        .slice(0, count - 1).sort((a, b) => a.start - b.start);
    return Array.from({ length: count }, (_, i) => ({
        start: Math.max(0, (picked[i - 1]?.end ?? first * frame / rate) - 0.04),
        end: Math.min(duration, (picked[i]?.start ?? (last + 1) * frame / rate) + 0.04),
    }));
}

/** Pause activity is evidence about the mic, never a match to words. */
export class PauseHints {
    constructor(cues, noise) {
        this.cues = cues;
        this.threshold = Math.max(0.007, noise * 3.5);
        this.last = -Infinity;
        this.reset();
    }

    reset() {
        this.pause = -1;
        this.lateCue = -1;
        this.activeFrames = 0;
        this.quietFrames = 0;
        this.pauseQuiet = false;
    }

    observe(modelTime, takeTime, rms, peak) {
        const tolerance = 0.75;
        const i = cueAt(this.cues, modelTime);
        const cue = this.cues[i];
        const next = this.cues[i + 1];
        const safe = this.threshold < 0.075 && peak < 0.98;
        const speech = safe && rms >= this.threshold;
        this.activeFrames = speech ? this.activeFrames + 1 : 0;
        this.quietFrames = safe && !speech ? this.quietFrames + 1 : 0;

        let kind = null;
        let target = i;
        if (next && next.start - cue.end >= 1.5 && modelTime >= cue.end) {
            if (i !== this.pause) {
                this.pause = i;
                this.pauseQuiet = false;
            }
            if (this.quietFrames >= 4) this.pauseQuiet = true;
            if (modelTime >= cue.end + tolerance && this.activeFrames >= 5 && this.lateCue !== i) {
                this.lateCue = i;
                kind = 'Pause here';
            }
        } else if (i === this.pause + 1 && this.pause >= 0 &&
            modelTime >= cue.start + tolerance && modelTime < cue.start + tolerance + 0.15 &&
            modelTime < cue.end && this.lateCue !== this.pause && this.pauseQuiet && this.quietFrames >= 16) {
            this.lateCue = this.pause;
            kind = 'Next line';
        }
        if (!kind || takeTime - this.last < 10) return null;
        this.last = takeTime;
        if (kind === 'Next line') target = i;
        return { cue: target, time: takeTime, kind };
    }
}
