// 'clock': reports the playback position (frames) to the box worker, which renders
// every box that far ahead. 'box-out': one per box, plays the blocks the worker sends
// it (each stamped with the frame it belongs at), silence where there is none.
class Clock extends AudioWorkletProcessor {
  constructor() {
    super();
    this.last = -1e9;
    this.port.onmessage = e => { this.out = e.data; };
  }
  process() {
    if (this.out && currentFrame - this.last >= 512) { this.out.postMessage(currentFrame); this.last = currentFrame; }
    return true;
  }
}

class BoxOut extends AudioWorkletProcessor {
  constructor() {
    super();
    this.q = [];
    this.playing = false;                             // between 'start' and 'stop': a gap = an underrun
    this.under = 0;
    this.lastReport = 0;
    this.port.onmessage = e => {
      const p = this.p = e.data;                      // the worker's port for this box
      p.onmessage = m => {
        const d = m.data;
        if (d.t === 'blk') this.q.push(d);
        else if (d.t === 'stop') { this.q = []; this.playing = false; }
        else if (d.t === 'start') { this.q = []; this.playing = true; this.from = d.at; }
      };
    };
  }
  process(inputs, outputs) {
    const out = outputs[0][0];
    if (!out) return true;
    let f = currentFrame, i = 0;
    while (i < out.length) {
      while (this.q.length && this.q[0].at + this.q[0].d.length <= f) this.q.shift();   // too late: drop
      const b = this.q[0];
      if (!b || b.at > f) { out[i++] = 0; if (this.playing && f >= this.from) this.under++; f++; continue; }
      const k = f - b.at, n = Math.min(out.length - i, b.d.length - k);
      out.set(b.d.subarray(k, k + n), i);
      i += n; f += n;
    }
    if (this.p && this.under && currentFrame - this.lastReport > 22050) {
      this.p.postMessage(this.under);                 // frames of silence that should have been sound
      this.under = 0;
      this.lastReport = currentFrame;
    }
    return true;
  }
}

registerProcessor('clock', Clock);
registerProcessor('box-out', BoxOut);
