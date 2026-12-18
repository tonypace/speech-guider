/* global AudioWorkletProcessor, currentFrame, registerProcessor, sampleRate */
class SpeechCaptureProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this.pending = new Float32Array(Math.round(sampleRate / 20));
        this.used = 0;
        this.frame = null;
        this.active = true;
        this.port.onmessage = () => {
            this.active = false;
            this.flush();
            this.port.postMessage({ finished: true });
        };
    }

    flush() {
        if (!this.used) return;
        const samples = this.used === this.pending.length ? this.pending : this.pending.slice(0, this.used);
        this.port.postMessage({ frame: this.frame, samples }, [samples.buffer]);
        this.pending = new Float32Array(Math.round(sampleRate / 20));
        this.used = 0;
    }

    process(inputs, outputs) {
        if (!this.active) return false;
        const channel = inputs[0]?.[0];
        const frames = outputs[0][0].length;
        for (let i = 0; i < frames; i++) {
            if (!this.used) this.frame = currentFrame + i;
            this.pending[this.used++] = channel?.[i] ?? 0;
            if (this.used === this.pending.length) this.flush();
        }
        return true;
    }
}

registerProcessor('speech-capture', SpeechCaptureProcessor);
