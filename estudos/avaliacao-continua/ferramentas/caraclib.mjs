// Características do som completo de cada troço (só análise; nada disto está na app).
import fs from 'node:fs';
import path from 'node:path';
const S = '/tmp/claude-0/-home-user/603a26c5-eb0c-5dcc-97dd-cb9e4905fbcb/scratchpad';
const D = await import(path.join(S, 'dsp_v035.mjs'));
const fp = JSON.parse(fs.readFileSync('/home/user/cronometro-moinho-dados/impressao-digital.json', 'utf8'));
const SR = 48000;
const db = (x) => 10 * Math.log10(x + 1e-20);
const med = (a) => D.median(a), pct = (a, p) => D.percentile(a, p);
function bq(type, f, q = 0.707) { const w = 2 * Math.PI * f / SR, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al; const b = type === 'hp' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [(1 - c) / 2, 1 - c, (1 - c) / 2]; return [b[0] / a0, b[1] / a0, b[2] / a0, -2 * c / a0, (1 - al) / a0]; }
function bandpass(x, lo, hi) { let y = x; for (const q of [bq('hp', lo), bq('hp', lo), bq('lp', hi), bq('lp', hi)]) { const z = new Float32Array(y.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < y.length; i++) { const v = q[0] * y[i] + q[1] * x1 + q[2] * x2 - q[3] * y1 - q[4] * y2; x2 = x1; x1 = y[i]; y2 = y1; y1 = v; z[i] = v; } y = z; } return y; }
const ffts = {};
function spec(x, off, N) { const F = (ffts[N] ||= new D.FFT(N)); const re = new Float64Array(N), im = new Float64Array(N); for (let i = 0; i < N; i++) { const j = off + i; re[i] = (j >= 0 && j < x.length ? x[j] : 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); } F.transform(re, im); const p = new Float64Array(N / 2); for (let k = 0; k < N / 2; k++) p[k] = re[k] * re[k] + im[k] * im[k]; return p; }
function welch(x, a, b, N, hop) { const P = new Float64Array(N / 2); let n = 0; for (let o = a; o + N <= b; o += hop) { const p = spec(x, o, N); for (let k = 0; k < N / 2; k++) P[k] += p[k]; n++; } if (!n) { const p = spec(x, a, N); return p; } for (let k = 0; k < N / 2; k++) P[k] /= n; return P; }
function envelope(x, lo, hi) { const y = bandpass(x, lo, hi), dec = SR / 1000, M = Math.floor(y.length / dec), e = new Float64Array(M); for (let m = 0; m < M; m++) { let a = 0; for (let j = 0; j < dec; j++) a += y[m * dec + j] ** 2; e[m] = Math.sqrt(a / dec); } return e; }
function modSpec(e) { // Welch do espectro da envolvente (1 kHz), N=1000 -> 1 Hz
  const N = 1024, mean = e.reduce((s, v) => s + v, 0) / e.length, P = new Float64Array(N / 2); let n = 0;
  for (let o = 0; o + N <= e.length; o += 256) { const F = (ffts[N] ||= new D.FFT(N)); const re = new Float64Array(N), im = new Float64Array(N); for (let i = 0; i < N; i++) re[i] = (e[o + i] - mean) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); F.transform(re, im); for (let k = 0; k < N / 2; k++) P[k] += (re[k] ** 2 + im[k] ** 2) / (mean * mean * N); n++; }
  return { P: P.map((v) => v / Math.max(1, n)), hz: 1000 / N };
}
const prom = (P, hz, f, w = 3, refs = [-20, -14, -8, 8, 14, 20]) => { const at = (ff) => { let m = 0; for (let k = Math.round((ff - w) / hz); k <= Math.round((ff + w) / hz); k++) m = Math.max(m, P[k] || 0); return m; }; return db(at(f)) - db(med(refs.map((d) => at(f + d)))); };
export function feats(e, xIn) {
  const x = xIn || D.decodeWav(new Uint8Array(fs.readFileSync(e.file)).buffer).samples;
  const a = Math.round((e.t0 + 0.3) * SR), b = Math.min(x.length, Math.round((e.t1 - 0.2) * SR));
  const seg = x.subarray(a, b), r = {};
  // A. espectro fino (2,9 Hz)
  const N = 16384, P = welch(x, a, b, N, 4096), hz = SR / N, dB = Array.from(P, db);
  const sumB = (lo, hi) => { let s = 0; for (let k = Math.ceil(lo / hz); k <= Math.floor(hi / hz); k++) s += P[k]; return s; };
  const comb = (f0, lo, hi) => { const on = [], off = []; for (let h = Math.ceil(lo / f0); h * f0 <= hi; h++) { const pk = (f) => { let m = 0; for (let k = Math.round((f - 4) / hz); k <= Math.round((f + 4) / hz); k++) m = Math.max(m, P[k]); return m; }; on.push(db(pk(h * f0))); off.push(db(pk(h * f0 + f0 / 2))); } return med(on) - med(off); };
  r.comb50 = comb(50, 200, 3000); r.comb50hi = comb(50, 3000, 8000); r.comb100 = comb(100, 200, 3000);
  // tons: proeminência sobre a mediana de +-60 Hz
  let best = { p: -1, f: 0 }, nTon = 0;
  const W = Math.round(60 / hz);
  for (let k = Math.ceil(300 / hz); k <= Math.floor(8000 / hz); k += 1) {
    if (!(dB[k] >= dB[k - 1] && dB[k] >= dB[k + 1])) continue;
    const loc = []; for (let j = k - W; j <= k + W; j += 3) loc.push(dB[j]);
    const p = dB[k] - med(loc);
    if (p > 12) nTon++;
    if (p > best.p) best = { p, f: k * hz };
  }
  r.tonProm = best.p; r.tonFreq = best.f; r.nTons = nTon;
  let cs = 0, ct = 0, lg = 0, nl = 0, ar = 0; for (let k = Math.ceil(100 / hz); k <= Math.floor(16000 / hz); k++) { cs += P[k] * k * hz; ct += P[k]; lg += Math.log(P[k] + 1e-20); nl++; ar += P[k]; }
  r.centroid = cs / ct; r.flatness = db(Math.exp(lg / nl) / (ar / nl));
  r.hiRatio = db(sumB(6000, 16000)) - db(sumB(1000, 4000)); r.loRatio = db(sumB(40, 150)) - db(sumB(1000, 4000)); r.midRatio = db(sumB(150, 600)) - db(sumB(1000, 4000));
  r.ratio3k = db(sumB(2800, 4000)) - db(sumB(1000, 2800));
  // versões resistentes a barulhos por cima: mediana por blocos de 0,25 s
  { const rb = []; for (let o = a; o + 12288 <= b; o += 12000) { const p = spec(x, o, 16384); let s1 = 0, s2 = 0; for (let k = Math.ceil(1000 / hz); k <= Math.floor(2800 / hz); k++) s1 += p[k]; for (let k = Math.ceil(2800 / hz); k <= Math.floor(4000 / hz); k++) s2 += p[k]; rb.push(db(s2) - db(s1)); } r.ratio3kM = rb.length ? med(rb) : NaN; }
  // B. modulação da envolvente
  for (const [lo, hi, nm] of [[300, 1500, 'b'], [1500, 6000, 'm'], [6000, 16000, 'h']]) {
    const env = envelope(seg, lo, hi), { P: M, hz: mh } = modSpec(env);
    r['m50' + nm] = prom(M, mh, 50); r['m100' + nm] = prom(M, mh, 100);
    let lf = 0; for (let k = Math.ceil(2 / mh); k <= Math.floor(30 / mh); k++) lf += M[k];
    r['flut' + nm] = db(lf);
    const em = env.reduce((s, v) => s + v, 0) / env.length; r['cv' + nm] = Math.sqrt(env.reduce((s, v) => s + (v - em) ** 2, 0) / env.length) / em;
    // estabilidade resistente: (p75 - p25) / p50 da envolvente suavizada a 20 ms; e mediana dos CV em blocos de 0,5 s
    { const sm = []; for (let i = 0; i + 20 <= env.length; i += 10) { let s = 0; for (let j = i; j < i + 20; j++) s += env[j]; sm.push(s / 20); } r['iqr' + nm] = (pct(sm, 75) - pct(sm, 25)) / pct(sm, 50);
      const cvs = []; for (let i = 0; i + 500 <= env.length; i += 250) { let m1 = 0; for (let j = i; j < i + 500; j++) m1 += env[j]; m1 /= 500; let v = 0; for (let j = i; j < i + 500; j++) v += (env[j] - m1) ** 2; cvs.push(Math.sqrt(v / 500) / m1); } r['cvB' + nm] = cvs.length ? med(cvs) : NaN; }
  }
  // C. forma de onda (2-8 kHz): curtose em blocos de 20 ms, fator de crista em 100 ms
  const bp = bandpass(seg, 2000, 8000), ku = [], cf = [];
  for (let o = 0; o + 960 <= bp.length; o += 960) { let m2 = 0, m4 = 0; for (let i = o; i < o + 960; i++) { const v = bp[i]; m2 += v * v; m4 += v ** 4; } m2 /= 960; m4 /= 960; ku.push(m4 / (m2 * m2 + 1e-30)); }
  for (let o = 0; o + 4800 <= bp.length; o += 4800) { let m2 = 0, pk = 0; for (let i = o; i < o + 4800; i++) { m2 += bp[i] ** 2; pk = Math.max(pk, Math.abs(bp[i])); } cf.push(pk / Math.sqrt(m2 / 4800 + 1e-30)); }
  r.kurt = med(ku); r.crest = med(cf);
  // D/E. temporal, arranque e paragem (janelas de 21 ms do analisador, no sinal inteiro)
  const an = D.analyzeSamples(x, SR), fr = an.frames, ft = (i) => D.frameTime(i, SR);
  const inSeg = fr.filter((_, i) => ft(i) >= e.t0 + 0.3 && ft(i) <= e.t1 - 0.2);
  const lv = inSeg.map((f) => f.level), plat = med(lv);
  r.lvStd = Math.sqrt(lv.reduce((s, v) => s + (v - plat) ** 2, 0) / lv.length);
  const flux = []; for (let i = 1; i < inSeg.length; i++) { let s = 0; for (let k = 0; k < 48; k++) s += Math.abs(inSeg[i].bands[k] - inSeg[i - 1].bands[k]); flux.push(s / 48); } r.flux = med(flux);
  const lvAt = (t0, t1) => fr.filter((_, i) => ft(i) >= t0 && ft(i) < t1).map((f) => f.level);
  const pre = lvAt(e.t0 - 1.5, e.t0 - 0.5), post = lvAt(e.t1 + 0.5, e.t1 + 1.5);
  const preL = pre.length ? pct(pre, 20) : NaN, postL = post.length ? pct(post, 20) : NaN;
  r.jumpOn = plat - preL; r.jumpOff = plat - postL;
  const cross = (t0, t1, thr, up) => { for (let i = 0; i < fr.length; i++) { const t = ft(i); if (t < t0 || t > t1) continue; if (up ? fr[i].level >= thr : fr[i].level <= thr) return t; } return NaN; };
  if (r.jumpOn > 6) { const d = plat - preL; r.rise = cross(e.t0 - 0.5, e.t0 + 1.5, preL + 0.9 * d, true) - cross(e.t0 - 0.5, e.t0 + 1.5, preL + 0.2 * d, true); } else r.rise = NaN;
  if (r.jumpOff > 6) { const d = plat - postL; r.fall = cross(e.t1 - 0.6, e.t1 + 1.5, plat - 0.8 * d, false) - cross(e.t1 - 0.6, e.t1 + 1.5, plat - 0.1 * d, false); } else r.fall = NaN;
  // tom do motor ao parar e ao arrancar: segue o pico mais forte do troço (300-6000 Hz) com FFT 8192 a cada 10,7 ms
  let f0 = 0, p0 = -1; for (let k = Math.ceil(300 / hz); k <= Math.floor(6000 / hz); k++) { const loc = []; for (let j = k - W; j <= k + W; j += 3) loc.push(dB[j]); const p = dB[k] - med(loc); if (p > p0) { p0 = p; f0 = k * hz; } }
  r.f0 = f0; r.f0prom = p0;
  const track = (t0, t1) => { const N2 = 8192, h2 = SR / N2, out = []; for (let t = t0; t <= t1; t += 512 / SR) { const p = spec(x, Math.round(t * SR) - N2 / 2, N2); let bk = 0, bv = 0; const ks = []; for (let k = Math.floor(0.5 * f0 / h2); k <= Math.ceil(1.05 * f0 / h2); k++) { ks.push(p[k]); if (p[k] > bv) { bv = p[k]; bk = k; } } const pr = db(bv) - db(med(ks)); out.push({ t, r: (bk * h2) / f0, pr }); } return out; };
  if (p0 > 8) {
    const end = track(e.t1 - 0.2, e.t1 + 0.8).filter((o) => o.pr > 10);
    r.toneDrop = end.length >= 3 ? 1 - Math.min(...end.filter((o) => o.t >= e.t1 - 0.05).map((o) => o.r).concat([1])) : NaN;
    const st = track(e.t0 - 0.2, e.t0 + 0.8).filter((o) => o.pr > 10);
    r.toneRise = st.length >= 3 ? 1 - Math.min(...st.map((o) => o.r)) : NaN;
  } else { r.toneDrop = NaN; r.toneRise = NaN; }
  // F/G. medidas da app e volume face à calibração
  const det = new D.Detector(SR, fp, { timeoutSec: 1e9 }), qn = [], rawv = [], pul = [];
  fr.forEach((f, i) => { det.push(f); if (det.state === 'fim') det.state = 'escuta'; const t = ft(i); if (t >= e.t0 + 0.3 && t <= e.t1 - 0.2) { qn.push(det.qnV[i]); rawv.push(det.raw[i]); } if (t >= e.t0 + 0.55 && t <= e.t1 - 0.2 && Number.isFinite(det.pulse[i])) pul.push(det.pulse[i]); });
  r.appRaw = med(rawv); r.appQn = qn.reduce((s, v) => s + v, 0) / qn.length; r.appPulse = pul.length ? med(pul) : NaN;
  const c = fp.classes.cafe; r.relLevel = med(inSeg.map((f) => med(fp.union.map((k) => f.bands[k] - c.mu[k]))));
  r.dur = e.t1 - e.t0;
  return r;
}
