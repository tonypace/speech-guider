import { convertAudioToWav, encodePcmWav } from './audio_conversion.js';
import { releaseCapture, watchStreamTracks } from './capture_resources.js';
import { openMicrophone } from './microphone.js';

export const MAX_TAKE_SECONDS = 480;
export const PCM_RATE = 16000;

export function pcmAudio(samples, rate = PCM_RATE) {
    const buffer = {
        length: samples.length, numberOfChannels: 1, sampleRate: rate, getChannelData: () => samples,
    };
    const duration = samples.length / rate;
    const wav = (start = 0, end = duration) => {
        const first = Math.max(0, Math.round(start * rate));
        const last = Math.min(samples.length, Math.round(end * rate));
        return encodePcmWav(buffer, Math.max(0, last - first), true, first);
    };
    return { samples, rate, duration, wav };
}

export async function decodeSpeech(blob) {
    return convertAudioToWav(blob, PCM_RATE, buffer => {
        if (!buffer.length || buffer.duration > MAX_TAKE_SECONDS) {
            throw new Error('Choose audio shorter than eight minutes.');
        }
        const samples = new Float32Array(buffer.length);
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
            const input = buffer.getChannelData(channel);
            for (let i = 0; i < input.length; i++) samples[i] += input[i] / buffer.numberOfChannels;
        }
        return pcmAudio(samples, buffer.sampleRate);
    }, { timeoutMs: 20000 });
}

export class SpeechCapture {
    constructor(onSignal, onInterrupted) {
        this.onSignal = onSignal;
        this.onInterrupted = onInterrupted;
        this.chunks = [];
        this.length = 0;
        this.originFrame = null;
        this.closed = false;
    }

    async start() {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass || typeof AudioWorkletNode === 'undefined') {
            throw new Error('This browser cannot record rehearsal audio. Use the desktop app or a current browser.');
        }
        const audio = new AudioContextClass({ sampleRate: PCM_RATE });
        this.audioContext = audio;
        const resume = audio.resume();
        // Open the mic within the button gesture and own any late permission result.
        const mic = openMicrophone().then(stream => {
            if (this.closed) stream.getTracks().forEach(track => track.stop());
            else this.stream = stream;
            return stream;
        });
        // Prevent unhandled rejection if addModule rejects before mic settles.
        mic.catch(() => {});
        const [, stream] = await Promise.all([resume, mic, audio.audioWorklet.addModule('/static/js/speech_capture_worklet.js')]);
        if (this.closed) return;
        this.rate = audio.sampleRate;
        this._unwatchTracks = watchStreamTracks(stream, () => this.onInterrupted('Microphone disconnected.'));
        this.visualizerSource = audio.createMediaStreamSource(stream);
        this.node = new AudioWorkletNode(audio, 'speech-capture', {
            numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit',
        });
        this.node.onprocessorerror = () => this.onInterrupted('Microphone capture stopped.');
        this.node.port.onmessage = ({ data }) => {
            if (data.finished) {
                this.finishFlush?.();
                return;
            }
            if (this.originFrame === null) this.originFrame = data.frame;
            const offset = data.frame - this.originFrame;
            const missing = offset - this.length;
            // On a short render interruption, preserve clock position and record silence.
            if (missing > 0 && missing <= this.rate / 4) {
                this.chunks.push(new Float32Array(missing));
                this.length += missing;
            } else if (missing && !this.gap) {
                this.gap = true;
                this.onInterrupted('Microphone capture was interrupted.');
                return;
            }
            if (this.gap) return;
            this.chunks.push(data.samples);
            this.length += data.samples.length;
            let energy = 0;
            let peak = 0;
            for (const value of data.samples) {
                energy += value * value;
                peak = Math.max(peak, Math.abs(value));
            }
            this.onSignal(this.length / this.rate, Math.sqrt(energy / data.samples.length), peak);
        };
        this.visualizerSource.connect(this.node);
        // A connected output keeps WebKit processing. The processor emits silence.
        this.node.connect(audio.destination);
    }

    get time() {
        return this.originFrame === null || !this.audioContext
            ? 0 : Math.max(0, this.audioContext.currentTime - this.originFrame / this.rate);
    }

    stop() {
        if (this.stopping) return this.stopping;
        this.stopping = this.finish();
        return this.stopping;
    }

    async finish() {
        if (this.node) {
            await new Promise(resolve => {
                const timer = setTimeout(resolve, 750);
                this.finishFlush = () => {
                    clearTimeout(timer);
                    resolve();
                };
                this.node.port.postMessage('finish');
            });
        }
        this.close();
        const samples = new Float32Array(this.length);
        let offset = 0;
        for (const chunk of this.chunks) {
            samples.set(chunk, offset);
            offset += chunk.length;
        }
        this.chunks.length = 0;
        return pcmAudio(samples, this.rate || PCM_RATE);
    }

    close() {
        if (this.closed) return;
        this.closed = true;
        if (this.node) {
            this.node.port.onmessage = null;
            this.node.port.close();
            this.node.disconnect();
            this.node = null;
        }
        releaseCapture(this);
    }
}
