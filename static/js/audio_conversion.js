const DEFAULT_DECODE_TIMEOUT_MS = 10000;
const CLOSE_TIMEOUT_MS = 1000;

function raceTimeout(promise, ms, message) {
    let timer = null;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => {
        if (timer !== null) clearTimeout(timer);
    });
}

/** Decode an upload using an offline context when available, releasing it even on failure. */
export async function convertAudioToWav(audioBlob, sampleRate, encode, { timeoutMs = DEFAULT_DECODE_TIMEOUT_MS } = {}) {
    const arrayBuffer = await audioBlob.arrayBuffer();
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const context = OfflineCtx
        ? new OfflineCtx(1, 1, sampleRate)
        : new AudioCtx({ sampleRate });
    try {
        const buffer = await raceTimeout(
            context.decodeAudioData(arrayBuffer),
            timeoutMs,
            'Audio decoding timed out.',
        );
        return encode(buffer, buffer.length);
    } finally {
        if (typeof context.close === 'function') {
            try {
                await raceTimeout(
                    Promise.resolve(context.close()),
                    CLOSE_TIMEOUT_MS,
                    'AudioContext close timed out.',
                ).catch(() => {});
            } catch {
                // Best-effort cleanup so close failures never mask decode errors.
            }
        }
    }
}

/** Check whether an ArrayBuffer is already 16 kHz mono 16-bit PCM WAV. */
export function isExact16kMonoPcm16Wav(arrayBuffer) {
    if (!(arrayBuffer instanceof ArrayBuffer) || arrayBuffer.byteLength < 44) return false;
    const view = new DataView(arrayBuffer);
    if (
        view.getUint32(0, false) !== 0x52494646 ||
        view.getUint32(8, false) !== 0x57415645
    ) {
        return false;
    }
    let offset = 12;
    let sawFmt = false;
    let sawData = false;
    while (offset + 8 <= arrayBuffer.byteLength) {
        const chunkId = view.getUint32(offset, false);
        const chunkSize = view.getUint32(offset + 4, true);
        const bodyOffset = offset + 8;
        if (bodyOffset + chunkSize > arrayBuffer.byteLength) return false;
        if (chunkId === 0x666d7420) {
            if (chunkSize < 16) return false;
            const audioFormat = view.getUint16(bodyOffset, true);
            const numChannels = view.getUint16(bodyOffset + 2, true);
            const sampleRate = view.getUint32(bodyOffset + 4, true);
            const bitsPerSample = view.getUint16(bodyOffset + 14, true);
            if (
                audioFormat !== 1 ||
                numChannels !== 1 ||
                sampleRate !== 16000 ||
                bitsPerSample !== 16
            ) {
                return false;
            }
            sawFmt = true;
        } else if (chunkId === 0x64617461 && chunkSize > 0) {
            sawData = true;
        }
        offset = bodyOffset + chunkSize + (chunkSize % 2);
    }
    return sawFmt && sawData;
}

/** Encode a decoded buffer as PCM WAV, optionally averaging channels for inference. */
export function encodePcmWav(audio, length = audio.length, mono = false, start = 0) {
    const channels = Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index));
    const outputChannels = mono ? 1 : channels.length;
    const bytes = new ArrayBuffer(44 + length * outputChannels * 2);
    const wav = new DataView(bytes);
    wav.setUint32(0, 0x46464952, true); // RIFF
    wav.setUint32(4, bytes.byteLength - 8, true);
    wav.setUint32(8, 0x45564157, true); // WAVE
    wav.setUint32(12, 0x20746d66, true); // fmt
    wav.setUint32(16, 16, true);
    wav.setUint16(20, 1, true);
    wav.setUint16(22, outputChannels, true);
    wav.setUint32(24, audio.sampleRate, true);
    wav.setUint32(28, audio.sampleRate * outputChannels * 2, true);
    wav.setUint16(32, outputChannels * 2, true);
    wav.setUint16(34, 16, true);
    wav.setUint32(36, 0x61746164, true); // data
    wav.setUint32(40, bytes.byteLength - 44, true);
    for (let frame = start, offset = 44; frame < start + length; frame++) {
        for (let channel = 0; channel < outputChannels; channel++, offset += 2) {
            const sample = mono
                ? channels.reduce((sum, data) => sum + data[frame], 0) / channels.length
                : channels[channel][frame];
            const clipped = Math.max(-1, Math.min(1, sample));
            wav.setInt16(offset, clipped * (clipped < 0 ? 32768 : 32767), true);
        }
    }
    return new Blob([bytes], { type: 'audio/wav' });
}
