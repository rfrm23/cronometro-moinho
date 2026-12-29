// Tom do motor: proeminência do pico mais forte em 300-480 Hz (FFT 8192, média de ~0,4 s) face à mediana de ±80 Hz.
export class MotorTone {
  constructor(D, sr, { avgSec = 0.4, f0 = 300, f1 = 480, side = 80, excl = 12 } = {}) {
    this.N = 8192; this.sr = sr; this.fft = new D.FFT(this.N);
    this.buf = new Float32Array(this.N); this.w = 0; this.filled = 0;
    this.re = new Float64Array(this.N); this.im = new Float64Array(this.N);
    this.win = new Float64Array(this.N);
    for (let i = 0; i < this.N; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / this.N);
    const bh = sr / this.N; this.bh = bh;
    this.k0 = Math.floor((f0 - side) / bh); this.k1 = Math.ceil((f1 + side) / bh);
    this.p0 = Math.ceil(f0 / bh) - this.k0; this.p1 = Math.floor(f1 / bh) - this.k0;
    this.side = Math.round(side / bh); this.excl = Math.round(excl / bh);
    this.M = Math.max(1, Math.round(avgSec / (1024 / sr)));
    this.hist = []; this.sum = new Float64Array(this.k1 - this.k0 + 1);
    this.first = true;
  }
  push(x, from, to) {
    for (let i = from; i < to; i++) { this.buf[this.w] = x[i]; this.w = (this.w + 1) % this.N; }
    this.filled = Math.min(this.N, this.filled + (to - from));
    if (this.filled < this.N) return null;
    const N = this.N, re = this.re, im = this.im;
    for (let i = 0; i < N; i++) { re[i] = this.buf[(this.w + i) % N] * this.win[i]; im[i] = 0; }
    this.fft.transform(re, im);
    const sp = new Float64Array(this.sum.length);
    for (let k = 0; k < sp.length; k++) { const q = k + this.k0; sp[k] = re[q] * re[q] + im[q] * im[q]; this.sum[k] += sp[k]; }
    this.hist.push(sp);
    if (this.hist.length > this.M) { const o = this.hist.shift(); for (let k = 0; k < o.length; k++) this.sum[k] -= o[k]; }
    const db = Array.from(this.sum, (v) => 10 * Math.log10(Math.max(v, 1e-30)));
    let best = -Infinity, bk = -1;
    for (let k = this.p0; k <= this.p1; k++) {
      const ref = [];
      for (let j = k - this.side; j <= k + this.side; j++) if (Math.abs(j - k) > this.excl && j >= 0 && j < db.length) ref.push(db[j]);
      ref.sort((a, b) => a - b);
      const p = db[k] - ref[ref.length >> 1];
      if (p > best) { best = p; bk = k; }
    }
    return [best, (bk + this.k0) * this.bh];
  }
}
// Calcula, para cada janela de analyzeSamples, o tom (alinhado com o fim da janela de análise).
export function toneTrack(D, samples, sr, opts) {
  const mt = new MotorTone(D, sr, opts), out = [];
  for (let off = 0; off + D.FFT_SIZE <= samples.length; off += D.HOP) {
    const from = off === 0 ? 0 : off + D.FFT_SIZE - D.HOP, to = off + D.FFT_SIZE;
    out.push(mt.push(samples, from, to));
  }
  return out;
}
