// Runs on Chrome's audio thread. Turns raw sound into the format AssemblyAI wants:
// 16-bit numbers, one channel, sent in 100 ms chunks.
// (The AudioContext that loads this is already set to 16,000 samples per second.)
const CHUNK = 1600; // 100 ms at 16 kHz

class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Int16Array(CHUNK);
    this.len = 0;
  }

  process(inputs) {
    const channels = inputs[0];
    if (!channels || channels.length === 0) return true;
    const frames = channels[0].length;
    for (let i = 0; i < frames; i++) {
      // Mix stereo down to mono.
      let sample = 0;
      for (let c = 0; c < channels.length; c++) sample += channels[c][i];
      sample = Math.max(-1, Math.min(1, sample / channels.length));
      this.buf[this.len++] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      if (this.len === CHUNK) {
        this.port.postMessage(this.buf.buffer, [this.buf.buffer]);
        this.buf = new Int16Array(CHUNK);
        this.len = 0;
      }
    }
    return true;
  }
}

registerProcessor('pcm-capture', PcmCapture);
