// dsp.js — processamento de sinal do Cronómetro do Moinho.
// Sem DOM: corre igual no browser e em Node (para analisar as gravações offline).

export const FFT_SIZE = 2048;   // ~43 ms a 48 kHz
export const HOP = 1024;        // ~21 ms entre análises
export const N_BANDS = 48;      // bandas em escala mel
export const F_LO = 80;
export const F_HI = 16000;
export const RATE = 48000;      // toda a análise é feita a 48 kHz (a do iPhone e a da calibração): o mesmo som
                                // analisado a 44,1 kHz dá bandas ligeiramente diferentes e engana a comparação
const LEVEL_LO = 200;           // nível global medido entre 200 Hz e 12 kHz
const LEVEL_HI = 12000;

const mel = (f) => 2595 * Math.log10(1 + f / 700);
const imel = (m) => 700 * (Math.pow(10, m / 2595) - 1);

// ---------------------------------------------------------------- conversão para 48 kHz
// Reamostragem por sinc com janela de Blackman (tabela de 1024 fases), em blocos: serve para o microfone ao vivo
// (o iPhone às vezes abre a 44,1 kHz, por exemplo com auscultadores) e para gravações antigas.
export class Resampler {
  constructor(from, to = RATE, half = 16) {
    this.step = from / to;
    const fc = Math.min(1, to / from) * 0.95;      // corte, em fração do Nyquist da entrada
    this.W = Math.ceil(half / fc);                 // amostras de entrada de cada lado
    const P = this.P = 1024, W = this.W, T = 2 * W;
    this.tab = new Float32Array((P + 1) * T);
    for (let ph = 0; ph <= P; ph++) {
      const fr = ph / P;
      for (let j = 0; j < T; j++) {
        const d = fr + W - 1 - j;                  // distância da amostra (k = floor(pos) - W + 1 + j) ao ponto pedido
        const u = d / W, x = fc * d;
        const win = Math.abs(u) >= 1 ? 0 : 0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u);
        this.tab[ph * T + j] = fc * (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * win;
      }
    }
    this.buf = new Float32Array(W);                // começa com W zeros de "passado"
    this.base = -W;                                // índice absoluto de buf[0]
    this.pos = 0;                                  // posição (na entrada) da próxima saída
  }
  push(x) {
    const W = this.W, T = 2 * W, P = this.P, tab = this.tab;
    const b = new Float32Array(this.buf.length + x.length);
    b.set(this.buf); b.set(x, this.buf.length);
    const end = this.base + b.length;
    const out = new Float32Array(Math.max(0, Math.ceil((end - W - this.pos) / this.step) + 1));
    let n = 0, pos = this.pos;
    while (Math.floor(pos) + W < end) {
      const k = Math.floor(pos), ph = Math.round((pos - k) * P), o = k - W + 1 - this.base, t = ph * T;
      let acc = 0;
      for (let j = 0; j < T; j++) acc += b[o + j] * tab[t + j];
      out[n++] = acc;
      pos += this.step;
    }
    this.pos = pos;
    const keep = Math.floor(pos) - W + 1 - this.base;
    this.buf = b.slice(keep);
    this.base += keep;
    return n === out.length ? out : out.slice(0, n);
  }
  flush() { return this.push(new Float32Array(this.W + 1)); }
}

// Converte um sinal completo para 48 kHz (devolve o mesmo se já estiver).
export function toRate(samples, sampleRate) {
  if (sampleRate === RATE) return { samples, sampleRate };
  const r = new Resampler(sampleRate), a = r.push(samples), b = r.flush();
  const n = Math.round(samples.length * RATE / sampleRate), out = new Float32Array(n);
  out.set(a.length >= n ? a.subarray(0, n) : a);
  if (a.length < n) out.set(b.subarray(0, n - a.length), a.length);
  return { samples: out, sampleRate: RATE };
}

// ---------------------------------------------------------------- FFT radix-2
export class FFT {
  constructor(n) {
    this.n = n;
    const bits = Math.round(Math.log2(n));
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0, x = i;
      for (let b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; }
      this.rev[i] = r;
    }
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((-2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((-2 * Math.PI * i) / n);
    }
  }
  transform(re, im) {
    const n = this.n, rev = this.rev;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = this.cos[k * step], wi = this.sin[k * step];
          const a = start + k, b = a + half;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  }
}

// ---------------------------------------------------------------- análise por janela
export class Analyzer {
  constructor(sampleRate) {
    this.sr = sampleRate;
    this.fft = new FFT(FFT_SIZE);
    this.nBins = FFT_SIZE / 2;
    this.binHz = sampleRate / FFT_SIZE;
    this.re = new Float64Array(FFT_SIZE);
    this.im = new Float64Array(FFT_SIZE);
    this.pw = new Float64Array(this.nBins);
    this.win = new Float64Array(FFT_SIZE);
    let s = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE);
      s += this.win[i];
    }
    // normalização: uma sinusoide de amplitude 1 dá 0 dB
    this.norm = 1 / Math.pow(s / 2, 2);

    const fHi = Math.min(F_HI, sampleRate / 2 * 0.98);
    const mlo = mel(F_LO), mhi = mel(fHi);
    this.edges = [];
    for (let b = 0; b <= N_BANDS; b++) this.edges.push(imel(mlo + ((mhi - mlo) * b) / N_BANDS));
    this.bandK0 = new Int32Array(N_BANDS);
    this.bandK1 = new Int32Array(N_BANDS);
    this.centers = new Float64Array(N_BANDS);
    for (let b = 0; b < N_BANDS; b++) {
      const lo = this.edges[b], hi = this.edges[b + 1];
      this.centers[b] = Math.sqrt(lo * hi);
      let k0 = Math.ceil(lo / this.binHz), k1 = Math.ceil(hi / this.binHz) - 1;
      if (k1 < k0) k0 = k1 = Math.round(this.centers[b] / this.binHz);
      this.bandK0[b] = Math.max(1, k0);
      this.bandK1[b] = Math.min(this.nBins - 1, Math.max(k0, k1));
    }
    this.levK0 = Math.ceil(LEVEL_LO / this.binHz);
    this.levK1 = Math.min(this.nBins - 1, Math.floor(LEVEL_HI / this.binHz));
    this.pulse = new Pulse50(sampleRate);
    // tom do motor: energia 2,8-4 kHz face a 1-2,8 kHz (só conta na visão geral do troço, ver Detector.overall)
    this.toneK = [Math.ceil(1000 / this.binHz), Math.ceil(2800 / this.binHz), Math.floor(4000 / this.binHz)];
    this.env = new BandEnv(sampleRate, 1500, 6000);
    this.mt = new MotorTone(sampleRate);
    this.mtFirst = true;
  }

  // Analisa FFT_SIZE amostras a partir de `off`. Devolve dB por bin, por banda e o nível global.
  frame(x, off = 0, wantSpec = true) {
    const N = FFT_SIZE, re = this.re, im = this.im, w = this.win, pw = this.pw;
    const len = x.length;
    for (let i = 0; i < N; i++) {
      const j = off + i;
      re[i] = j < len ? x[j] * w[i] : 0;
      im[i] = 0;
    }
    this.fft.transform(re, im);
    const nb = this.nBins, norm = this.norm;
    const spec = wantSpec ? new Float32Array(nb) : null;
    for (let k = 0; k < nb; k++) {
      const p = (re[k] * re[k] + im[k] * im[k]) * norm;
      pw[k] = p;
      if (spec) spec[k] = 10 * Math.log10(p + 1e-14);
    }
    const bands = new Float32Array(N_BANDS);
    for (let b = 0; b < N_BANDS; b++) {
      let acc = 0;
      const k0 = this.bandK0[b], k1 = this.bandK1[b];
      for (let k = k0; k <= k1; k++) acc += pw[k];
      bands[b] = 10 * Math.log10(acc / (k1 - k0 + 1) + 1e-14);
    }
    let lev = 0;
    for (let k = this.levK0; k <= this.levK1; k++) lev += pw[k];
    const [t0, t1, t2] = this.toneK;
    let tLo = 0, tHi = 0;
    for (let k = t0; k < t1; k++) tLo += pw[k];
    for (let k = t1; k <= t2; k++) tHi += pw[k];
    // pulsação a 50 Hz e envolvente 1,5-6 kHz: as amostras novas desde a janela anterior (HOP), uma vez cada, por ordem
    const to = Math.min(len, off + HOP);
    const pulse = this.pulse.push(x, off, to);
    const env = this.env.push(x, off, to);
    // tom do motor: as amostras novas até ao fim desta janela (na primeira, a janela inteira)
    const mFrom = this.mtFirst ? off : off + N - HOP, mTo = Math.min(len, off + N);
    this.mtFirst = false;
    const mt = this.mt.push(x, mFrom, mTo);
    return { spec, bands, level: 10 * Math.log10(lev + 1e-14), pulse, tone: [tLo, tHi], env, mt };
  }
}

// Tom do motor do moinho: em vazio, o motor (sem carga) assobia numa frequência fixa entre ~320 e 400 Hz, 15 a 29 dB
// acima das frequências vizinhas; com café, a moagem tapa-o. Devolve, a cada janela, a proeminência (dB) do pico mais
// forte em 300-480 Hz face à mediana de ±80 Hz à volta (sem os ±12 Hz do próprio pico), num espectro fino (FFT de
// 8192 pontos, ~6 Hz) somado ao longo dos últimos ~0,4 s. Independente do volume: vale igual com o telemóvel mais longe.
// O valor de cada janela descreve os ~0,55 s que acabam no fim dessa janela (centro ~0,26 s antes).
const MT_N = 8192;
class MotorTone {
  constructor(sr, { avgSec = 0.4, f0 = 300, f1 = 480, side = 80, excl = 12 } = {}) {
    this.fft = new FFT(MT_N);
    this.buf = new Float32Array(MT_N); this.w = 0; this.filled = 0;
    this.re = new Float64Array(MT_N); this.im = new Float64Array(MT_N);
    this.win = new Float64Array(MT_N);
    for (let i = 0; i < MT_N; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / MT_N);
    const bh = sr / MT_N;
    this.k0 = Math.floor((f0 - side) / bh);
    const k1 = Math.ceil((f1 + side) / bh);
    this.p0 = Math.ceil(f0 / bh) - this.k0; this.p1 = Math.floor(f1 / bh) - this.k0;
    this.side = Math.round(side / bh); this.excl = Math.round(excl / bh);
    this.M = Math.max(1, Math.round(avgSec / (HOP / sr)));
    this.hist = []; this.sum = new Float64Array(k1 - this.k0 + 1);
    this.db = new Float64Array(this.sum.length); this.ref = [];
  }
  push(x, from, to) {
    for (let i = from; i < to; i++) { this.buf[this.w] = x[i]; this.w = (this.w + 1) % MT_N; }
    this.filled = Math.min(MT_N, this.filled + (to - from));
    if (this.filled < MT_N) return null;
    const re = this.re, im = this.im;
    for (let i = 0; i < MT_N; i++) { re[i] = this.buf[(this.w + i) % MT_N] * this.win[i]; im[i] = 0; }
    this.fft.transform(re, im);
    const sp = new Float64Array(this.sum.length);
    for (let k = 0; k < sp.length; k++) { const q = k + this.k0; sp[k] = re[q] * re[q] + im[q] * im[q]; this.sum[k] += sp[k]; }
    this.hist.push(sp);
    if (this.hist.length > this.M) { const o = this.hist.shift(); for (let k = 0; k < o.length; k++) this.sum[k] -= o[k]; }
    const db = this.db;
    for (let k = 0; k < db.length; k++) db[k] = 10 * Math.log10(Math.max(this.sum[k], 1e-30));
    let best = -Infinity;
    for (let k = this.p0; k <= this.p1; k++) {
      const ref = this.ref; ref.length = 0;
      for (let j = k - this.side; j <= k + this.side; j++) if (Math.abs(j - k) > this.excl && j >= 0 && j < db.length) ref.push(db[j]);
      ref.sort((a, b) => a - b);
      const p = db[k] - ref[ref.length >> 1];
      if (p > best) best = p;
    }
    return Math.round(best * 100) / 100;
  }
}

// Pulsação da envolvente dos agudos (6-16 kHz) a 50 Hz. A bomba vibratória da máquina (enxaguamento, café) bate ao
// ritmo da rede elétrica e os agudos da água pulsam 50 vezes por segundo; o moinho não. Devolve, a cada janela, quanto
// a componente de 50 Hz da envolvente (últimos 0,5 s) se destaca das frequências vizinhas, em dB (~0 sem pulsação).
const PULSE_WIN = 500;                                     // pontos da envolvente (1 por ms)
const PULSE_REF = [-20, -17, -14, -11, -8, 8, 11, 14, 17, 20];
class Pulse50 {
  constructor(sr) {
    const bq = (type, f, q = 0.707) => {
      const w = (2 * Math.PI * f) / sr, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al;
      const b = type === 'hp' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [(1 - c) / 2, 1 - c, (1 - c) / 2];
      return { b0: b[0] / a0, b1: b[1] / a0, b2: b[2] / a0, a1: (-2 * c) / a0, a2: (1 - al) / a0, x1: 0, x2: 0, y1: 0, y2: 0 };
    };
    this.f = [bq('hp', 6000), bq('hp', 6000), bq('lp', Math.min(16000, sr * 0.45)), bq('lp', Math.min(16000, sr * 0.45))];
    this.dec = Math.round(sr / 1000);
    this.acc = 0; this.cnt = 0;
    this.env = new Float64Array(PULSE_WIN); this.n = 0;   // anel com os últimos 0,5 s da envolvente
    const freqs = [50, ...PULSE_REF.map((d) => 50 + d)];
    this.cos = freqs.map((fr) => Float64Array.from({ length: PULSE_WIN }, (_, m) => Math.cos((2 * Math.PI * fr * m) / 1000) * (0.5 - 0.5 * Math.cos((2 * Math.PI * m) / (PULSE_WIN - 1)))));
    this.sin = freqs.map((fr) => Float64Array.from({ length: PULSE_WIN }, (_, m) => Math.sin((2 * Math.PI * fr * m) / 1000) * (0.5 - 0.5 * Math.cos((2 * Math.PI * m) / (PULSE_WIN - 1)))));
  }
  push(x, from, to) {
    const fs = this.f, dec = this.dec;
    for (let i = from; i < to; i++) {
      let v = x[i];
      for (const q of fs) {
        const y = q.b0 * v + q.b1 * q.x1 + q.b2 * q.x2 - q.a1 * q.y1 - q.a2 * q.y2;
        q.x2 = q.x1; q.x1 = v; q.y2 = q.y1; q.y1 = y; v = y;
      }
      this.acc += v * v;
      if (++this.cnt === dec) { this.env[this.n++ % PULSE_WIN] = Math.sqrt(this.acc / dec); this.acc = 0; this.cnt = 0; }
    }
    if (this.n < PULSE_WIN) return null;
    const e = this.env, o = this.n % PULSE_WIN;           // e[o] é o ponto mais antigo
    let mean = 0;
    for (let m = 0; m < PULSE_WIN; m++) mean += e[m];
    mean /= PULSE_WIN;
    const P = this.cos.map((cs, j) => {
      const sn = this.sin[j];
      let c = 0, s = 0;
      for (let m = 0; m < PULSE_WIN; m++) { const v = e[(o + m) % PULSE_WIN] - mean; c += v * cs[m]; s += v * sn[m]; }
      return c * c + s * s;
    });
    return 10 * Math.log10(P[0] / (median(P.slice(1)) + 1e-30) + 1e-12);
  }
}

// Envolvente de uma banda (1 valor por ms, RMS). Por janela devolve só somas dos valores novos [n, soma, soma dos
// quadrados], que chegam para a estabilidade do troço (coeficiente de variação em blocos de ~0,5 s).
class BandEnv {
  constructor(sr, lo, hi) {
    const bq = (type, f, q = 0.707) => {
      const w = (2 * Math.PI * f) / sr, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al;
      const b = type === 'hp' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [(1 - c) / 2, 1 - c, (1 - c) / 2];
      return { b0: b[0] / a0, b1: b[1] / a0, b2: b[2] / a0, a1: (-2 * c) / a0, a2: (1 - al) / a0, x1: 0, x2: 0, y1: 0, y2: 0 };
    };
    this.f = [bq('hp', lo), bq('hp', lo), bq('lp', hi), bq('lp', hi)];
    this.dec = Math.round(sr / 1000);
    this.acc = 0; this.cnt = 0;
  }
  push(x, from, to) {
    const fs = this.f, dec = this.dec;
    let n = 0, s1 = 0, s2 = 0;
    for (let i = from; i < to; i++) {
      let v = x[i];
      for (const q of fs) {
        const y = q.b0 * v + q.b1 * q.x1 + q.b2 * q.x2 - q.a1 * q.y1 - q.a2 * q.y2;
        q.x2 = q.x1; q.x1 = v; q.y2 = q.y1; q.y1 = y; v = y;
      }
      this.acc += v * v;
      if (++this.cnt === dec) { const e = Math.sqrt(this.acc / dec); n++; s1 += e; s2 += e * e; this.acc = 0; this.cnt = 0; }
    }
    return [n, s1, s2];
  }
}

// Analisa um sinal completo (para gravações guardadas).
export function analyzeSamples(samples, sampleRate, { spec = false } = {}) {
  const an = new Analyzer(sampleRate);
  const frames = [];
  for (let off = 0; off + FFT_SIZE <= samples.length; off += HOP) frames.push(an.frame(samples, off, spec));
  return { frames, hopSec: HOP / sampleRate, sampleRate, centers: Array.from(an.centers) };
}

export const frameTime = (i, sr) => (i * HOP + FFT_SIZE / 2) / sr;

// ---------------------------------------------------------------- utilitários
export function percentile(arr, p) {
  if (!arr.length) return NaN;
  const a = Float64Array.from(arr).sort();
  const idx = Math.min(a.length - 1, Math.max(0, (p / 100) * (a.length - 1)));
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return a[lo] + (a[hi] - a[lo]) * (idx - lo);
}
export const median = (arr) => percentile(arr, 50);
const r2 = (v) => Math.round(v * 100) / 100;

// ---------------------------------------------------------------- segmentação de gravações
// Devolve, para cada janela, 1 = moinho, 0 = fundo, -1 = incerto (fronteiras, outros sons).
export function grindMask(frames, sr, marks) {
  const hop = HOP / sr;
  const n = frames.length;
  const mask = new Int8Array(n).fill(-1);
  if (marks && marks.length) {
    for (let i = 0; i < n; i++) {
      const t = frameTime(i, sr);
      let inside = false, near = false;
      for (const [s, e] of marks) {
        if (t >= s + 0.25 && t <= e - 0.25) inside = true;
        if (t >= s - 0.5 && t <= e + 0.5) near = true;
      }
      mask[i] = inside ? 1 : near ? -1 : 0;
    }
    return { mask, auto: false };
  }
  // Sem marcas: o moinho é o troço contínuo mais longo bem acima do fundo.
  const lev = frames.map((f) => f.level);
  const thr = percentile(lev, 10) + 10;
  const above = lev.map((l) => l >= thr);
  const bridge = Math.round(0.3 / hop);
  let best = [0, -1], runS = -1, lastA = -1;
  for (let i = 0; i <= n; i++) {
    const a = i < n && above[i];
    if (a) {
      if (runS < 0 || i - lastA > bridge) {
        if (runS >= 0 && lastA - runS > best[1] - best[0]) best = [runS, lastA];
        runS = i;
      }
      lastA = i;
    }
  }
  if (runS >= 0 && lastA - runS > best[1] - best[0]) best = [runS, lastA];
  const shrink = Math.round(0.3 / hop), pad = Math.round(0.5 / hop);
  const [s, e] = best;
  const ok = e - s + 1 >= Math.round(1.0 / hop);
  for (let i = 0; i < n; i++) {
    if (ok && i >= s + shrink && i <= e - shrink) mask[i] = 1;
    else if (!above[i] && (!ok || i < s - pad || i > e + pad)) mask[i] = 0;
    else mask[i] = -1;
  }
  return { mask, auto: true };
}

// ---------------------------------------------------------------- impressão digital
// items: [{ label, frames, sampleRate, marks }]
export function buildFingerprint(items) {
  const G = { cafe: [], vazio: [] };
  const recs = { cafe: 0, vazio: 0 };
  const secs = { cafe: 0, vazio: 0 };
  const BG = [];
  const all = [];
  let centers = null;
  for (const it of items) {
    if (!centers) centers = new Analyzer(it.sampleRate).centers;
    for (const f of it.frames) all.push(f.bands);
    if (it.label === 'cafe' || it.label === 'vazio') {
      const { mask } = grindMask(it.frames, it.sampleRate, it.marks);
      let used = 0;
      it.frames.forEach((f, i) => {
        if (mask[i] === 1) { G[it.label].push(f.bands); used++; secs[it.label] += HOP / it.sampleRate; }
        else if (mask[i] === 0) BG.push(f.bands);
      });
      if (used) recs[it.label]++;
    } else if (it.label === 'ruido') {
      for (const f of it.frames) BG.push(f.bands);
    }
  }
  if (!centers) return null;
  const col = (rows, k) => rows.map((r) => r[k]);
  const bg = [];
  for (let k = 0; k < N_BANDS; k++) bg.push(BG.length >= 20 ? median(col(BG, k)) : percentile(col(all, k), 10));

  const classes = {};
  for (const c of ['cafe', 'vazio']) {
    const rows = G[c];
    if (rows.length < 40) continue; // menos de ~1 s de moinho: insuficiente
    const mu = [], sd = [], tol = [];
    for (let k = 0; k < N_BANDS; k++) {
      const v = col(rows, k);
      const m = v.reduce((a, b) => a + b, 0) / v.length;
      const s = Math.sqrt(v.reduce((a, b) => a + (b - m) * (b - m), 0) / v.length);
      mu.push(m); sd.push(s); tol.push(Math.min(12, Math.max(6, 2.5 * s)));
    }
    let charBands = [];
    for (let k = 0; k < N_BANDS; k++) if (mu[k] - bg[k] >= 8 && centers[k] >= 120 && centers[k] <= 14000) charBands.push(k);
    if (charBands.length < 4) {
      charBands = [...Array(N_BANDS).keys()]
        .filter((k) => mu[k] - bg[k] > 3)
        .sort((a, b) => mu[b] - bg[b] - (mu[a] - bg[a]))
        .slice(0, 8)
        .sort((a, b) => a - b);
    }
    if (charBands.length < 3) continue;
    classes[c] = { mu: mu.map(r2), sd: sd.map(r2), tol: tol.map(r2), charBands, nFrames: rows.length, nRecs: recs[c], sec: r2(secs[c]) };
  }
  if (!Object.keys(classes).length) return { v: 2, nBands: N_BANDS, centers: Array.from(centers).map(r2), bg: bg.map(r2), classes, union: [], createdAt: new Date().toISOString() };
  const union = [...new Set(Object.values(classes).flatMap((c) => c.charBands))].sort((a, b) => a - b);
  for (const [c, cl] of Object.entries(classes)) {
    const negs = G[c].map((b) => shapeDeficit(b, cl.mu, union).neg);
    cl.negOk = r2(Math.max(1.2, 1.5 * percentile(negs, 95)));
  }
  return { v: 2, nBands: N_BANDS, centers: Array.from(centers).map(r2), bg: bg.map(r2), classes, union, createdAt: new Date().toISOString() };
}

// Défice de forma: depois de alinhar o volume (mediana), quanto falta em média
// face ao que o moinho produziria. Sons a mais (voz, rádio) quase não contam;
// sons com outra forma (bomba, motor do grupo) deixam bandas em falta.
export function shapeDeficit(bands, mu, union) {
  const dev = union.map((k) => bands[k] - mu[k]);
  const off = median(dev);
  let neg = 0, abs = 0;
  for (const d of dev) {
    const x = d - off;
    if (x < 0) neg -= x;
    abs += Math.abs(x);
  }
  return { neg: neg / dev.length, abs: abs / dev.length, off };
}

export const fingerprintUsable = (fp) => !!(fp && fp.v === 2 && fp.nBands === N_BANDS && fp.classes && Object.keys(fp.classes).length);

// ---------------------------------------------------------------- detetor
export const PARAMS = {
  smoothSec: 0.12,    // média móvel da semelhança: o moinho é estável, o ruído oscila
  rawThr: 0.5,        // semelhança instantânea que marca o fim real
  backThr: 0.25,      // ao confirmar, recua o início enquanto a semelhança estiver acima disto
  backMaxSec: 0.4,    // ... até este máximo (o motor demora um pouco a ganhar velocidade)
  backDb: 10,         // ... e só por janelas com volume a menos de 10 dB do moinho (não recua pelo ruído)
  onThr: 0.90,        // semelhança média para ligar (modo calibrado)
  offThr: 0.80,       // semelhança média para se manter ligado (o moinho fica perto de 1; uma chaleira oscila)
  minStartSec: 0.20,  // tempo ligado para confirmar o arranque
  maxGapSec: 0.20,    // tempo desligado para confirmar a paragem
  timeoutSec: 90,     // desiste se não ouvir o moinho
  basicOnDb: 12,      // modo básico: dB acima do fundo para ligar
  basicOffDb: 8,      // modo básico: dB acima do fundo para se manter
  classTau: 0.25,     // s, suavização café/vazio no ecrã
  minGrindSec: 3.0,   // moagens mais curtas são outra coisa (tosse, porta): ignora e continua à escuta
  holdPres: 0.9,      // a moer, um som mais alto por cima (tosse, porta) estraga a forma mas não tira as bandas do moinho:
  holdMaxSec: 1.0,    // ... enquanto a presença se mantiver, aguenta até isto sem parar
  holdAfterSec: 2.0,  // ... mas só depois de ouvir o moinho estável durante isto (a bomba do enxaguamento dá impulsos curtos)
  prePct: 20,         // ... volume de referência = este percentil da janela antes
  jumpDb: 6,          // o moinho arranca com uma subida de volume nítida (mediana 22 dB) face a 0,5–1,5 s antes
  slowStartSec: 1.0,  // sem essa subida: só conta (e só mostra) depois de 1 s estável
  lowStartDb: 5,      // graves a mais face à forma do moinho tolerados ao arrancar (chaleira, aparelhos: 8 dB ou mais)
  lowMaxDb: 3,        // ... e na mediana da moagem inteira (o moinho fica abaixo de 1 dB)
  lowSlowDb: 2,       // sem subida de volume, mais exigente (o café com a chaleira ligada tem -2 dB; a chaleira sozinha 2,4 a 3,5)
  qualMin: 0.935,     // qualidade do troço inteiro (sem os primeiros 0,3 s), mediana da semelhança: o moinho fica
                      // em 0,96-1; o enxaguamento da máquina só se parece de vez em quando (0,87-0,91)
  qualAlignMin: 0.94, // ... e a média da mesma semelhança com o volume alinhado: o moinho, mesmo com o telemóvel ao
                      // dobro da distância, fica acima de 0,95 (enxaguamento 0,89-0,92). Só se descarta o troço
                      // quando as duas ficam abaixo
  pulseMax: 4.5,      // ... ou se a pulsação a 50 Hz dos agudos passar disto (moinho até 3,7 dB; bomba 5-11 dB)
  showSec: 0.25,      // o ecrã só mostra "a moer" depois de o som durar isto (estalidos e loiça duram menos)
  backLongSec: 2.0,   // ao confirmar, continua a recuar o início até isto enquanto o som se parecer com o moinho
  backLongSim: 0.5,   // ... (semelhança média de 5 janelas) e o volume estiver a menos de backDb: ao longe, o motor em
                      // vazio a ganhar velocidade fica em 0,8-0,88, abaixo do limiar para ligar, durante 1-2 s (null: não recua)
  backLongFd: 0.5,    // ... e a forma do troço a mais (mediana da diferença café - vazio) do lado do vazio
  cutSegGuard: true,  // ... e abaixo do volume típico do troço todo (não só do último segundo)
  cutDb: 10,          // fim pela queda de volume: o moinho é constante (±1 dB); se o volume cair mais do que isto face ao
  cutSec: 0.15,       // ... último cutRefSec e ficar assim durante cutSec, a moagem acabou, mesmo que a seguir venha um som
  cutRefSec: 1.0,     // ... parecido (a bomba ou o grupo a seguir à moagem). O café a acabar baixa ~7 dB e devagar (null: desliga)
  cutAfterSec: 1.0,   // ... só depois de o troço durar isto
  cutWaitSec: 3.0,    // ... o fim fica na queda, mas a decisão (é o moinho?) usa também o som até cutWaitSec depois,
                      // como sem a queda: um som da máquina que fica mais baixo a meio não passa a contar só por ser cortado
  cvFd: 2.754,        // café ou vazio: vazio se cvFd*forma + cvTone*min(tom, cvToneMax) + cvBias > 0 e forma > cvFdMin
  cvTone: 0.827,      // ... forma: distância ao café menos distância ao vazio (média de ±0,2 s, só dentro da moagem);
  cvBias: -8.917,     // ... tom: tom do motor (dB). Ajustado às gravações (deixando um dia de fora de cada vez)
  cvToneMax: 16,      // ... um tom muito forte (ex.: zumbido da rede) não chega sozinho para dizer "vazio"
  cvFdMin: -0.8,      // ... com a forma claramente de café, é café, haja o tom que houver
  cvSpinSec: 0.4,     // ... nos primeiros cvSpinSec o motor está a arrancar: ficam com a classe dos cvSpinSec seguintes
  cvShowSec: 0.8,     // ... o ecrã só diz "com café" ou "em vazio" depois de o som durar isto (antes, só "a moer")
  geralK: 26.5,       // visão geral do troço no fim: nota = tom do motor (dB) - geralK x instabilidade (ver overall)
  geralPct: 20,       // ... instabilidade dos 20 % de meios segundos mais calmos
  geralMin: -20.2,    // ... e o troço é ignorado se a nota ficar abaixo disto (null: não verifica). Nas tuas gravações
                      // as moagens ficam entre -18,6 e -6 e os outros sons parecidos entre -33 e -11; o limite fica
                      // ~1,6 abaixo da moagem mais baixa, contando com o telemóvel mais longe, chaleira e tosses por cima
};

export class Detector {
  constructor(sampleRate, fingerprint = null, params = {}) {
    this.p = { ...PARAMS, ...params };
    this.sr = sampleRate;
    this.hopSec = HOP / sampleRate;
    this.fp = fingerprintUsable(fingerprint) ? fingerprint : null;
    this.mode = this.fp ? 'calibrado' : 'basico';
    this.i = -1;
    this.state = 'escuta';
    this.reason = null;
    this.prevOn = false;
    this.runStart = -1;
    this.startFrame = -1;
    this.endFrame = -1;
    this.lastOn = -1;
    this.frameOn = [];
    this.frameCls = [];
    this.frameDiff = [];
    this.mtv = [];        // tom do motor por janela (dB; null antes de haver 8192 amostras)
    this.levels = [];
    this.bg = null;
    this.classDiff = 0;
    this.alpha = 1 - Math.exp(-this.hopSec / this.p.classTau);
    this.bgWin = Math.round(1.5 / this.hopSec);
    this.raw = [];        // semelhança instantânea por janela
    this.sum = 0;
    this.N = this.fp ? Math.max(1, Math.round(this.p.smoothSec / this.hopSec)) : 1;
    this.lastHigh = -1;   // última janela com semelhança instantânea alta
    this.provStart = -1;  // início provisório, antes de confirmar
    this.lv = [];         // volume por janela
    this.ignored = [];    // sons curtos descartados ({ startSec, totalSec })
    this.held = 0;        // janelas aguentadas por presença (som por cima do moinho)
    this.stableTot = 0;   // janelas com semelhança média alta (sem contar as aguentadas) desde o início provisório
    this.pres = [];       // presença por janela (energia nas bandas do moinho)
    this.ownStart = -1;   // início deste troço (sem a junção a um troço curto anterior)
    this.lastIgnored = null; // último troço curto ignorado { start, end } (janelas)
    this.low = [];        // graves a mais por janela (dB, face à forma do moinho)
    this.pulse = [];      // pulsação a 50 Hz dos agudos por janela (dB; a bomba da máquina pulsa, o moinho não)
    this.qnV = [];        // semelhança com o volume alinhado (para a qualidade do troço)
    this.tone = [];       // energia [1-2,8 kHz, 2,8-4 kHz] por janela (tom do motor, para a visão geral)
    this.env = [];        // envolvente 1,5-6 kHz por janela [n, soma, soma dos quadrados] (estabilidade)
    this.runPre = null;   // volume antes do troço provisório (para medir a subida)
    this.runFast = false; // troço provisório com arranque nítido (o ecrã já mostra "a moer")
    this.cutEnd = -1;     // fim da moagem marcado por uma queda de volume (à espera da decisão), ou -1
    this.cutAt = -1;      // janela em que a queda foi detetada
    this.endHow = null;   // como acabou a moagem: 'pausa' (o som parou ou deixou de se parecer) ou 'queda' (de volume)
    if (this.fp) {
      this.lowRef = this.fp.classes.cafe || Object.values(this.fp.classes)[0];
      this.lowB = this.fp.union.filter((k) => this.fp.centers[k] < 300);
    }
  }

  // Graves (< 300 Hz) a mais face à forma do moinho, depois de alinhar o volume.
  lowExcess(bands) {
    if (!this.lowB.length) return 0;
    const mu = this.lowRef.mu;
    const off = median(this.fp.union.map((k) => bands[k] - mu[k]));
    let s = 0;
    for (const k of this.lowB) s += bands[k] - mu[k] - off;
    return s / this.lowB.length;
  }

  // café ou vazio a partir da forma (fd) e do tom do motor (dB)
  isVazio(fd, mt) {
    const p = this.p;
    if (p.cvTone == null) return fd > 0;
    const t = Math.min(p.cvToneMax, mt ?? 0);
    return fd > p.cvFdMin && p.cvFd * fd + p.cvTone * t + p.cvBias > 0;
  }

  scoreFp(bands, mt = null) {
    const fp = this.fp;
    let best = 0, pres = 0, bestQn = 0;
    const dist = {};
    const detail = {};
    for (const [key, c] of Object.entries(fp.classes)) {
      let m = 0;
      for (const k of c.charBands) if (bands[k] >= c.mu[k] - c.tol[k]) m++;
      const presence = m / c.charBands.length;
      const { neg, abs } = shapeDeficit(bands, c.mu, fp.union);
      const shape = Math.min(1, Math.max(0, (2 * c.negOk - neg) / c.negOk));
      const sc = presence * shape;
      detail[key] = { presence, neg, shape, score: sc };
      // a mesma semelhança com o volume alinhado (o moinho mais longe continua com todas as bandas; ao enxaguamento
      // faltam algumas). Conta a melhor classe por esta medida: mais longe, o café parece-se em volume com o vazio
      const { off } = shapeDeficit(bands, c.mu, fp.union), sh = Math.min(0, off);
      let mn = 0;
      for (const k of c.charBands) if (bands[k] >= c.mu[k] + sh - c.tol[k]) mn++;
      bestQn = Math.max(bestQn, (mn / c.charBands.length) * shape);
      best = Math.max(best, sc);
      pres = Math.max(pres, presence);
      dist[key] = abs;
    }
    let cls;
    if (dist.cafe != null && dist.vazio != null) {
      this.frameDiff.push(dist.cafe - dist.vazio);
      this.classDiff += this.alpha * (dist.cafe - dist.vazio - this.classDiff);
      cls = this.isVazio(this.classDiff, mt) ? 'vazio' : 'cafe';
    } else {
      cls = Object.keys(fp.classes)[0];
    }
    this.lastDetail = detail;
    this.lastPres = pres;
    this.lastQn = bestQn;
    return { score: best, cls, pres };
  }

  push(f) {
    const i = ++this.i;
    let score, raw, on, cls = null;
    if (this.fp) {
      const r = this.scoreFp(f.bands, f.mt);
      raw = r.score;
      this.raw.push(raw);
      this.sum += raw;
      if (this.raw.length > this.N) this.sum -= this.raw[this.raw.length - 1 - this.N];
      score = this.sum / Math.min(this.N, this.raw.length);
      on = this.prevOn ? score >= this.p.offThr : score >= this.p.onThr;
      if (on && (this.state === 'moer' || this.runStart >= 0 || !this.prevOn)) this.stableTot++;
      // a moer: se as bandas do moinho continuam lá, um som por cima não o pára (até holdMaxSec),
      // desde que antes se tenha ouvido o moinho estável durante holdAfterSec
      if (!on && this.state === 'moer' && r.pres >= this.p.holdPres && (i - this.lastHigh) * this.hopSec <= this.p.holdMaxSec
        && this.stableTot * this.hopSec >= this.p.holdAfterSec) {
        on = true;
        this.held++;
      }
      cls = r.cls;
      // o motor a arrancar ainda não diz se há café: o ecrã mostra só "a moer"
      const st = this.state === 'moer' ? this.startFrame : this.state === 'escuta' && this.runStart >= 0 ? this.provStart : -1;
      if (this.p.cvShowSec && (st < 0 || (i - st) * this.hopSec < this.p.cvShowSec)) cls = 'moinho';
    } else {
      if (this.state === 'escuta' && !this.prevOn) {
        this.levels.push(f.level);
        if (this.levels.length > this.bgWin) this.levels.shift();
        this.bg = percentile(this.levels, 20);
      }
      if (this.levels.length < 8) { score = 0; on = false; }
      else {
        score = f.level - this.bg;
        on = this.prevOn ? score >= this.p.basicOffDb : score >= this.p.basicOnDb;
      }
      raw = on ? 1 : 0;
      this.raw.push(raw);
      cls = 'moinho';
    }
    this.prevOn = on;
    this.frameOn.push(on);
    this.frameCls.push(on ? cls : null);
    this.lv.push(f.level);
    this.pres.push(this.fp ? this.lastPres : 0);
    this.pulse.push(f.pulse ?? NaN);
    this.qnV.push(this.fp ? this.lastQn : 0);
    this.low.push(this.fp ? this.lowExcess(f.bands) : 0);
    this.tone.push(f.tone || null);
    this.mtv.push(f.mt ?? null);
    this.env.push(f.env || null);
    const high = raw >= this.p.rawThr;

    if (this.state === 'escuta') {
      if (on) {
        if (this.runStart < 0) {
          this.runStart = i;
          // recua até ao instante real em que o som começou (compensa a média móvel e o arranque do motor)
          let j = i;
          const lim = i - Math.round(this.p.backMaxSec / this.hopSec);
          const minLv = f.level - this.p.backDb;
          while (j - 1 >= 0 && j - 1 >= lim && this.raw[j - 1] >= this.p.backThr && this.lv[j - 1] >= minLv) j--;
          if (this.fp && this.p.backLongSim != null && j === lim) {
            // ao longe, o motor em vazio a ganhar velocidade parece-se com o moinho, mas não o suficiente para ligar
            const lim2 = Math.max(0, i - Math.round(this.p.backLongSec / this.hopSec));
            const sm = (k) => { let a = 0, n = 0; for (let q = Math.max(0, k - 2); q <= Math.min(i, k + 2); q++) { a += this.raw[q]; n++; } return a / n; };
            let j2 = j;
            while (j2 - 1 >= lim2 && sm(j2 - 1) >= this.p.backLongSim && this.lv[j2 - 1] >= minLv) j2--;
            // só se antes houver uma subida nítida de volume (o motor a arrancar do silêncio); com um som contínuo
            // antes (chaleira, exaustor) não recua
            const pa = j2 - Math.round(0.6 / this.hopSec), pb = j2 - Math.round(0.1 / this.hopSec);
            // e só com a forma do motor em vazio no troço a mais (com café, o moinho soa logo a moinho e não precisa disto)
            const vz = this.p.backLongFd == null || median(this.frameDiff.slice(j2, j)) > this.p.backLongFd;
            if (j2 < j && pa >= 0 && vz && median(this.lv.slice(j2, i + 1)) - median(this.lv.slice(pa, pb)) >= this.p.jumpDb) j = j2;
          }
          this.provStart = j;
          // volume de 0,5 a 1,5 s antes: o moinho arranca com uma subida nítida, a chaleira não
          const a = j - Math.round(1.5 / this.hopSec), b = j - Math.round(0.5 / this.hopSec);
          // (percentil baixo: uma tosse ou uma porta nessa janela não esconde a subida)
          this.runPre = this.fp && b - Math.max(0, a) >= 10 ? percentile(this.lv.slice(Math.max(0, a), b), this.p.prePct) : null;
        }
        if (high) this.lastHigh = i;
        const len = (i - this.runStart + 1) * this.hopSec;
        let go = len >= this.p.minStartSec;
        if (this.fp) {
          const lowNow = median(this.low.slice(this.provStart, i + 1));
          const jump = this.runPre == null ? Infinity : median(this.lv.slice(this.provStart, i + 1)) - this.runPre;
          this.runFast = jump >= this.p.jumpDb && lowNow <= this.p.lowStartDb;
          // sem arranque nítido, só conta depois de slowStartSec estável e com os graves do moinho
          go = this.runFast ? go : len >= this.p.slowStartSec && lowNow <= this.p.lowSlowDb;
        } else this.runFast = true;
        if (go) {
          this.state = 'moer';
          this.cutEnd = this.cutAt = -1;
          this.startFrame = this.ownStart = this.provStart;
          // Uma tosse no primeiro segundo parte a moagem em dois: se o troço curto anterior acabou
          // há pouco e o intervalo não teve silêncio (as bandas do moinho continuaram lá), junta-os.
          const lg = this.lastIgnored;
          if (lg && (this.provStart - lg.end - 1) * this.hopSec <= this.p.holdMaxSec) {
            let ok = true;
            for (let j = lg.end + 1; j < this.provStart; j++) if (this.pres[j] < this.p.holdPres) { ok = false; break; }
            if (ok) this.startFrame = lg.start;
          }
          this.lastOn = i;
          if (this.lastHigh < this.startFrame) this.lastHigh = i;
        }
      } else { this.runStart = -1; this.provStart = -1; this.stableTot = 0; this.runFast = false; }
      if (this.state === 'escuta' && frameTime(i, this.sr) > this.p.timeoutSec) {
        this.state = 'fim';
        this.reason = 'sem-moinho';
      }
    } else if (this.state === 'moer') {
      if (this.cutEnd < 0 && this.fp && this.p.cutDb != null) {
        // o volume caiu de repente: a moagem acabou antes da queda, mesmo que a seguir venha um som parecido
        const cut = this.volumeDrop(i);
        if (cut >= 0) { this.cutEnd = Math.max(this.startFrame, Math.min(this.lastHigh, cut - 1)); this.cutAt = i; }
      }
      if (on) {
        this.lastOn = i;
        if (high) this.lastHigh = i;
      }
      const pause = !on && (i - this.lastOn) * this.hopSec > this.p.maxGapSec;
      const waited = this.cutEnd >= 0 && (i - this.cutAt) * this.hopSec >= this.p.cutWaitSec;
      if (pause || waited) {
        // o fim é a última janela com semelhança alta (a média móvel fica ligada um pouco mais), ou a queda de volume
        const last = pause ? Math.max(this.startFrame, this.lastHigh) : i;
        if (this.cutEnd >= 0) this.closeSegment(this.cutEnd, 'queda', Math.max(this.cutEnd, last));
        else this.closeSegment(last, 'pausa', last);
      }
    }
    return { i, t: frameTime(i, this.sr), score, raw, on, cls: on ? cls : null, state: this.state };
  }

  // Café ou vazio, por janela, de `from` a `to` (fim da moagem já conhecido, por isso sem atraso):
  //  - forma: média centrada de ±0,2 s da diferença de forma, só com janelas da moagem;
  //  - tom do motor: o valor que descreve os ~0,55 s centrados nesta janela (o de ~0,26 s depois), sem sair da moagem;
  //  - os primeiros cvSpinSec (o motor a arrancar) ficam com a classe da maioria dos cvSpinSec seguintes.
  classes(from, to) {
    const h = this.hopSec, fd = this.frameDiff, mt = this.mtv, out = [];
    const w = Math.max(1, Math.round(0.2 / h)), lag = Math.round(0.256 / h), full = Math.round(0.533 / h);
    for (let i = from; i <= to; i++) {
      let s = 0, n = 0;
      const a = this.p.cvTone == null ? Math.max(0, i - w) : Math.max(from, i - w), b = this.p.cvTone == null ? Math.min(fd.length - 1, i + w) : Math.min(to, i + w);
      for (let q = a; q <= b; q++) { s += fd[q]; n++; }
      const j = Math.max(Math.min(from + full, to), Math.min(to, i + lag));
      out.push(this.isVazio(s / n, mt[j]) ? 'vazio' : 'cafe');
    }
    const sp = this.p.cvSpinSec ? Math.round(this.p.cvSpinSec / h) : 0;
    if (sp && out.length > sp) {
      const nxt = out.slice(sp, 2 * sp), v = nxt.filter((c) => c === 'vazio').length;
      const c = v * 2 > nxt.length ? 'vazio' : 'cafe';
      for (let k = 0; k < sp; k++) out[k] = c;
    }
    return out;
  }

  // Queda de volume: as últimas cutSec janelas todas mais de cutDb abaixo da mediana do cutRefSec anterior.
  // Devolve a primeira janela da queda, ou -1.
  volumeDrop(i) {
    const h = this.hopSec, n = Math.max(1, Math.round(this.p.cutSec / h)), k0 = i - n + 1;
    if ((k0 - this.ownStart) * h < this.p.cutAfterSec) return -1;
    const ref = median(this.lv.slice(Math.max(this.ownStart, k0 - Math.round(this.p.cutRefSec / h)), k0));
    for (let k = k0; k <= i; k++) if (this.lv[k] >= ref - this.p.cutDb) return -1;
    // e também abaixo do volume típico do troço inteiro: depois de uma tosse ou de uma porta mais altas do que o
    // moinho, o volume cai em relação ao segundo anterior, mas volta ao do moinho (não é o fim)
    if (this.p.cutSegGuard) {
      const seg = median(this.lv.slice(this.ownStart, k0));
      for (let k = k0; k <= i; k++) if (this.lv[k] >= seg - this.p.cutDb) return -1;
    }
    return k0;
  }

  // Verificações de um troço [from, to]: null se passa, ou o motivo para o ignorar.
  check(from, to) {
    if ((to - from + 1) * this.hopSec < this.p.minGrindSec) return 'curto';
    // graves a mais ao longo de todo o troço: chaleira ou outro aparelho, não o moinho
    if (this.fp && median(this.low.slice(from, to + 1)) > this.p.lowMaxDb) return 'graves';
    // parecido com o moinho só de vez em quando, ou a pulsar como a bomba
    if (this.fp && this.lowQuality(from, to)) return this.lastWhy;
    // o som inteiro não tem o tom do motor e a estabilidade do moinho
    if (this.fp && this.overallLow(from, to)) return 'geral';
    return null;
  }

  // Fecha o troço atual: a moagem acaba em `end`; a decisão (é o moinho?) olha para o som de ownStart a `decideTo`.
  // Aceita-o (fim da medição) ou ignora-o e volta à escuta.
  closeSegment(end, how, decideTo) {
    // a duração mínima conta só este troço (assim impulsos curtos, como os da bomba, não se somam)
    const tot = (end - this.ownStart + 1) * this.hopSec;
    if (tot < this.p.minGrindSec) {
      // curto demais para ser o moinho: esquece e continua à escuta
      this.lastIgnored = { start: this.ownStart, end };
      this.ignore(tot, 'curto');
      return;
    }
    this.lastOverall = null;
    const why = this.check(this.ownStart, decideTo);
    if (why) { this.ignore((decideTo - this.ownStart + 1) * this.hopSec, why); return; }
    this.state = 'fim';
    this.endFrame = end;
    this.reason = 'ok';
    this.endHow = how;
    this.endOverall = this.lastOverall;
  }

  // Qualidade do troço (sem os primeiros 0,3 s, o motor a arrancar): baixa se a semelhança mediana ficar
  // abaixo de qualMin e a média da semelhança com o volume alinhado abaixo de qualAlignMin.
  // Com a forma imperfeita, também descarta o troço se os agudos pulsarem a 50 Hz como a bomba da máquina
  // (mediana das janelas de 0,5 s inteiramente dentro do troço).
  lowQuality(from, to) {
    const a = Math.min(to, from + Math.round(0.3 / this.hopSec)), qn = this.qnV.slice(a, to + 1);
    if (median(this.raw.slice(a, to + 1)) >= this.p.qualMin) return false;
    this.lastWhy = 'forma';
    if (qn.reduce((s, x) => s + x, 0) / qn.length < this.p.qualAlignMin) return true;
    const pl = this.pulse.slice(Math.min(to, from + Math.round(0.55 / this.hopSec)), to + 1).filter((v) => Number.isFinite(v));
    this.lastWhy = 'bomba';
    return pl.length >= 20 && median(pl) > this.p.pulseMax;
  }

  // Visão geral do troço inteiro (sem os primeiros 0,3 s e os últimos 0,2 s), em blocos de 12 janelas (~0,26 s):
  //  - tom: mediana, por bloco, da energia 2,8-4 kHz face a 1-2,8 kHz (dB). O motor do moinho tem aí um tom forte
  //    (moinho -10 a +1 dB; enxaguamento, motor do grupo, exaustor, chaleira: muitas vezes -21 a -10 dB);
  //  - inst: instabilidade dos meios segundos mais calmos (percentil geralPct do coeficiente de variação da envolvente
  //    1,5-6 kHz em blocos de ~0,5 s). O moinho é muito constante; a bomba, o exaustor e a chaleira oscilam mesmo nos
  //    seus momentos mais calmos.
  // Mediana e percentil baixo fazem com que tosses ou uma porta por cima não estraguem a conta. Nenhuma das duas medidas
  // depende do volume nem da impressão digital, por isso valem igual com o telemóvel mais longe.
  overall(from, to) {
    const B = 12, a = from + Math.round(0.3 / this.hopSec), b = to - Math.round(0.2 / this.hopSec);
    const tone = [], inst = [], blk = [];
    for (let s = a; s + B - 1 <= b; s += B) {
      let lo = 0, hi = 0, n = 0, s1 = 0, s2 = 0;
      for (let i = s; i < s + B; i++) {
        const t = this.tone[i], e = this.env[i];
        if (t) { lo += t[0]; hi += t[1]; }
        if (e) { n += e[0]; s1 += e[1]; s2 += e[2]; }
      }
      if (lo > 0 && hi > 0) tone.push(10 * Math.log10(hi / lo));
      blk.push([n, s1, s2]);
    }
    for (let k = 0; k + 1 < blk.length; k++) {
      const n = blk[k][0] + blk[k + 1][0], s1 = blk[k][1] + blk[k + 1][1], s2 = blk[k][2] + blk[k + 1][2];
      if (n < 100 || s1 <= 0) continue;
      const m = s1 / n;
      inst.push(Math.sqrt(Math.max(0, s2 / n - m * m)) / m);
    }
    if (tone.length < 3 || inst.length < 2) return null;
    const t = median(tone), v = percentile(inst, this.p.geralPct);
    return { tone: r2(t), inst: Math.round(v * 1000) / 1000, nota: r2(t - this.p.geralK * v) };
  }
  overallLow(from, to) {
    const o = (this.lastOverall = this.overall(from, to));
    return this.p.geralMin != null && o != null && o.nota < this.p.geralMin;
  }

  // Descarta o troço atual (não era o moinho) e volta à escuta.
  ignore(tot, why) {
    this.ignored.push({ startSec: r2(frameTime(this.ownStart, this.sr)), totalSec: r2(tot), why, ...(this.lastOverall && why === 'geral' ? { geral: this.lastOverall } : {}) });
    this.lastOverall = null;
    this.state = 'escuta';
    this.cutEnd = this.cutAt = -1;
    this.startFrame = this.ownStart = this.runStart = this.provStart = this.lastOn = this.lastHigh = -1;
    this.stableTot = 0;
  }

  // Arranque ainda por confirmar (o ecrã já pode mostrar "a moer").
  pending() { return this.state === 'escuta' && this.runStart >= 0 && this.runFast && (this.i - this.runStart + 1) * this.hopSec >= this.p.showSec; }

  // a moagem já acabou (queda de volume) e a app está só a confirmar que era o moinho
  // (só para troços que já chegam para ser o moinho; os mais curtos vão ser ignorados de qualquer forma)
  confirming() { return this.state === 'moer' && this.cutEnd >= 0 && (this.cutEnd - this.ownStart + 1) * this.hopSec >= this.p.minGrindSec; }

  elapsed() {
    if (this.pending()) return (this.i - this.provStart + 1) * this.hopSec;
    if (this.startFrame < 0) return 0;
    const end = this.endFrame >= 0 ? this.endFrame : this.cutEnd >= 0 ? this.cutEnd : Math.max(this.startFrame, this.lastHigh);
    return (end - this.startFrame + 1) * this.hopSec;
  }

  result() {
    if (this.startFrame < 0) return { detected: false, mode: this.mode, reason: this.reason || 'interrompido' };
    const end = this.endFrame >= 0 ? this.endFrame : this.cutEnd >= 0 ? this.cutEnd : Math.max(this.startFrame, this.lastHigh);
    const counts = { cafe: 0, vazio: 0, moinho: 0 };
    if (this.frameDiff.length) {
      const cl = this.classes(this.startFrame, end);
      for (const c of cl) counts[c]++;
    } else {
      let last = null;
      for (let i = this.startFrame; i <= end; i++) {
        const c = this.frameCls[i] || last || 'moinho';
        counts[c]++;
        last = c;
      }
    }
    const h = this.hopSec;
    return {
      detected: true,
      complete: this.endFrame >= 0,
      mode: this.mode,
      reason: this.reason || 'interrompido',
      startSec: r2(frameTime(this.startFrame, this.sr) - h / 2),
      endSec: r2(frameTime(end, this.sr) + h / 2),
      totalSec: Math.round((end - this.startFrame + 1) * h * 1000) / 1000,
      cafeSec: Math.round(counts.cafe * h * 1000) / 1000,
      vazioSec: Math.round(counts.vazio * h * 1000) / 1000,
      ...(this.endOverall ? { geral: this.endOverall } : {}),
      ...(this.endHow ? { endHow: this.endHow } : {}),
    };
  }
}

// Corre o detetor sobre uma gravação inteira (avaliação offline).
export function detectOffline(frames, sampleRate, fingerprint, params) {
  const d = new Detector(sampleRate, fingerprint, params);
  for (const f of frames) {
    d.push(f);
    if (d.state === 'fim') break;
  }
  return { result: d.result(), frameOn: d.frameOn, frameCls: d.frameCls };
}

// ---------------------------------------------------------------- WAV
export function encodeWav(samples, sampleRate) {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buf;
}

// Lê um WAV. Devolve sempre o sinal a 48 kHz, como a análise o espera (fileRate é a do ficheiro).
export function decodeWav(buf) {
  const v = new DataView(buf);
  const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Não é um ficheiro WAV');
  let o = 12, fmt = null;
  while (o + 8 <= v.byteLength) {
    const id = tag(o), size = v.getUint32(o + 4, true), body = o + 8;
    if (id === 'fmt ') {
      fmt = { format: v.getUint16(body, true), ch: v.getUint16(body + 2, true), sr: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
    } else if (id === 'data' && fmt) {
      const bytes = fmt.bits / 8, frames = Math.floor(Math.min(size, v.byteLength - body) / (bytes * fmt.ch));
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        const p = body + i * bytes * fmt.ch;
        if (fmt.format === 3 && fmt.bits === 32) out[i] = v.getFloat32(p, true);
        else if (fmt.bits === 16) out[i] = v.getInt16(p, true) / 32768;
        else if (fmt.bits === 24) { const x = (v.getUint8(p) | (v.getUint8(p + 1) << 8) | (v.getInt8(p + 2) << 16)); out[i] = x / 8388608; }
        else if (fmt.bits === 32) out[i] = v.getInt32(p, true) / 2147483648;
      }
      return { ...toRate(out, fmt.sr), fileRate: fmt.sr };
    }
    o = body + size + (size & 1);
  }
  throw new Error('WAV sem dados');
}
