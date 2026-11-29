'use strict';
/* global AudioWorkletProcessor, registerProcessor */
// Turns the captured sound into 20 ms blocks of 48 kHz stereo s16le for the receiver.
const BLOCK = 960;
class PcmTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Int16Array(BLOCK * 2);
    this.n = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input.length) return true;
    const l = input[0];
    const r = input[1] || input[0];
    for (let i = 0; i < l.length; i++) {
      const a = Math.max(-1, Math.min(1, l[i]));
      const b = Math.max(-1, Math.min(1, r[i]));
      this.buf[2 * this.n] = a < 0 ? a * 32768 : a * 32767;
      this.buf[2 * this.n + 1] = b < 0 ? b * 32768 : b * 32767;
      if (++this.n === BLOCK) {
        this.port.postMessage(this.buf.buffer, [this.buf.buffer]);
        this.buf = new Int16Array(BLOCK * 2);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('pcm-tap', PcmTap);
