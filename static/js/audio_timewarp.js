import { mappedReferenceTime } from './analysis_timing.js';

/** Waveform-similarity overlap-add preserves local pitch along aligned landmarks.
 * Roelands & Verhelst, Eurospeech 1993: doi:10.21437/Eurospeech.1993-59.
 */
export function stretchReference(buffer, anchors) {
    const sampleRate = buffer.sampleRate;
    const start = anchors[0].time;
    const duration = anchors.at(-1).time - start;
    if (!(duration > 0 && duration <= 120 && sampleRate > 0 && buffer.length > 0)) throw new Error('Invalid reference audio duration.');
    const source = new Float32Array(buffer.length);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const data = buffer.getChannelData(channel);
        for (let index = 0; index < source.length; index++) source[index] += data[index] / buffer.numberOfChannels;
    }
    const output = new Float32Array(Math.round(duration * sampleRate));
    const weights = new Float32Array(output.length);
    const windowSize = Math.max(32, Math.round(sampleRate * 0.02));
    const hop = Math.floor(windowSize / 2);
    const search = Math.round(sampleRate * 0.008);
    const window = Float32Array.from({ length: windowSize }, (_, index) => .5 - .5 * Math.cos(2 * Math.PI * index / (windowSize - 1)));
    const maxSource = Math.max(0, source.length - 1);
    for (let position = -hop; position < output.length; position += hop) {
        const center = Math.max(0, position + windowSize / 2);
        const target = mappedReferenceTime(anchors, start + center / sampleRate).time * sampleRate - windowSize / 2;
        const expected = Math.max(-hop, Math.min(maxSource, Math.round(target)));
        let best = expected;
        let bestScore = -Infinity;
        if (position > 0) {
            for (let candidate = Math.max(0, expected - search); candidate <= Math.min(maxSource, expected + search); candidate += 4) {
                let dot = 0, leftEnergy = 0, rightEnergy = 0;
                for (let index = 0; index < hop && position + index < output.length; index += 2) {
                    const weight = weights[position + index];
                    if (weight < .01) continue;
                    const left = output[position + index] / weight;
                    const right = source[candidate + index] || 0;
                    dot += left * right;
                    leftEnergy += left * left;
                    rightEnergy += right * right;
                }
                const score = dot / Math.sqrt(leftEnergy * rightEnergy + 1e-12) - Math.abs(candidate - expected) * 1e-7;
                if (score > bestScore) { bestScore = score; best = candidate; }
            }
        }
        for (let index = 0; index < windowSize; index++) {
            const destination = position + index;
            if (destination < 0 || destination >= output.length) continue;
            output[destination] += (source[best + index] || 0) * window[index];
            weights[destination] += window[index];
        }
    }
    for (let index = 0; index < output.length; index++) output[index] /= Math.max(1e-6, weights[index]);
    return { sampleRate, length: output.length, numberOfChannels: 1, getChannelData: () => output };
}
