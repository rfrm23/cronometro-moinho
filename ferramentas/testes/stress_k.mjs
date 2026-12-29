// Testes de stress do detetor: gravações reais + chaleira e sons curtos simulados.
// Uso: node stress.mjs <dsp.js> <pasta-dados> [json de parâmetros]
import fs from 'node:fs';
import path from 'node:path';
const REF = JSON.parse(fs.readFileSync('/tmp/claude-0/s/696253330909/scratchpad/ref/ref.json', 'utf8'));
const [modPath, dir, pjson] = process.argv.slice(2);
const D = await import(path.resolve(modPath));
const P = pjson ? JSON.parse(pjson) : {};
const fp = JSON.parse(fs.readFileSync(path.join(dir, 'impressao-digital.json'), 'utf8'));
const files = fs.readdirSync(path.join(dir, 'gravacoes'), { recursive: true }).filter((f) => f.endsWith('.wav')).sort();

// ---------- gravações reais
const recs = [];
for (const f of files) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'gravacoes', f.replace('.wav', '.json')), 'utf8'));
  const noise = REF[meta.id.slice(0, 15)]?.kind === 'ruido';
  const R = REF[meta.id.slice(0, 15)];
  if (!R) continue;
  const truth = R.kind === 'moagem' ? [[R.start, R.end]] : null;
  const { samples, sampleRate: sr } = D.decodeWav(new Uint8Array(fs.readFileSync(path.join(dir, 'gravacoes', f))).buffer);
  recs.push({ id: meta.id.slice(9, 15), label: meta.label, sr, samples, truth: truth || [], known: noise || !!truth });
}
const SR = recs[0].sr;
const lvl = (x) => D.analyzeSamples(x, SR).frames.map((f) => f.level);

// Corre o detetor tal como a app: armado em t=0, termina no primeiro 'fim'.
function detect(samples, sr) {
  const { frames } = D.analyzeSamples(samples, sr);
  const det = new D.Detector(sr, fp, { ...P, timeoutSec: 1e9 });
  for (const f of frames) { det.push(f); if (det.state === 'fim') break; }
  return { res: det.result(), ignored: det.ignored || [] };
}

// ---------- 1) gravações reais
let falses = 0, missed = 0;
const errS = [], errE = [], lines = [];
for (const r of recs) {
  if (!r.known) continue;
  const { res, ignored } = detect(r.samples, r.sr);
  const ig = ignored.length ? ` (ignorados ${ignored.map((x) => x.totalSec).join(',')})` : '';
  if (!r.truth.length) {
    if (res.detected) { falses++; lines.push(`  ${r.id} ${r.label}: FALSO ${res.totalSec.toFixed(2)} s @${res.startSec}${ig}`); }
    else if (ig) lines.push(`  ${r.id} ${r.label}: ok${ig}`);
    continue;
  }
  const [ts, te] = r.truth[0];
  if (!res.detected || res.endSec < ts || res.startSec > te) { missed++; lines.push(`  ${r.id} ${r.label}: FALHADO ${res.detected ? `${res.startSec}-${res.endSec}` : ''}${ig}`); continue; }
  errS.push(res.startSec - ts); errE.push(res.endSec - te);
  const bad = Math.abs(res.startSec - ts) > 0.35 || Math.abs(res.endSec - te) > 0.35;
  lines.push(`  ${r.id} ${r.label.padEnd(10)} ${res.startSec.toFixed(2)}–${res.endSec.toFixed(2)} verdade ${ts.toFixed(2)}–${te.toFixed(2)} Δi ${(res.startSec - ts).toFixed(2)} Δf ${(res.endSec - te).toFixed(2)} c${res.cafeSec.toFixed(1)} v${res.vazioSec.toFixed(1)}${bad ? ' <<' : ''}${ig}`);
}
const q = (a) => a.length ? `${D.percentile(a, 50).toFixed(2)} [${Math.min(...a).toFixed(2)}, ${Math.max(...a).toFixed(2)}]` : '-';
if (0) console.log(`REAIS: falsos ${falses}, falhados ${missed} | erro início ${q(errS)} | erro fim ${q(errE)}`);
if (process.env.V) console.log(lines.join('\n'));

// ---------- ruídos sintéticos
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const gauss = () => { let u = 0; while (!u) u = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd()); };
// Ruído com envolvente espetral dada (dB por frequência), por FFT longa.
function shapedNoise(n, envDb) {
  const N = 1 << Math.ceil(Math.log2(n));
  const fft = new D.FFT(N);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[i] = gauss();
  fft.transform(re, im);
  for (let k = 0; k <= N / 2; k++) {
    const g = Math.pow(10, envDb((k * SR) / N) / 20);
    re[k] *= g; im[k] *= g;
    if (k && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; }
  }
  // inversa: conj -> fft -> conj / N
  for (let i = 0; i < N; i++) im[i] = -im[i];
  fft.transform(re, im);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = re[i] / N;
  return out;
}
const fpEnv = (cls) => {
  const c = fp.classes[cls], cs = fp.centers;
  return (f) => {
    if (f < cs[0]) return c.mu[0] - 20;
    for (let k = 0; k < cs.length - 1; k++) if (f < cs[k + 1]) { const t = (f - cs[k]) / (cs[k + 1] - cs[k]); return c.mu[k] * (1 - t) + c.mu[k + 1] * t; }
    return c.mu[cs.length - 1] - 10;
  };
};
const pink = (f) => (f < 40 ? -40 : -10 * Math.log10(f / 100) + (f < 300 ? 6 : 0));
function scaleTo(x, targetLevel) {
  const l = D.median(lvl(x));
  const g = Math.pow(10, (targetLevel - l) / 20);
  return x.map((v) => v * g);
}
// "chaleira": ruído largo + borbulhar (modulação lenta e aleatória)
function kettle(n, env, bubbling) {
  const x = shapedNoise(n, env);
  if (!bubbling) return x;
  let e = 0, a = 0;
  for (let i = 0; i < n; i++) {
    if (i % 480 === 0) a = 0.5 + Math.abs(gauss()) * 0.8;
    e += (a - e) * 0.002;
    x[i] *= e;
  }
  return x;
}
function loopOf(src, s0, s1, n) {
  const seg = src.slice(Math.round(s0 * SR), Math.round(s1 * SR));
  const out = new Float32Array(n), L = seg.length, xf = Math.round(0.2 * SR);
  for (let i = 0; i < n; i++) {
    const k = i % (L - xf);
    let v = seg[k];
    if (k < xf && i >= L - xf) v = seg[k] * (k / xf) + seg[k + L - xf] * (1 - k / xf);
    out[i] = v;
  }
  return out;
}
const mix = (a, b) => a.map((v, i) => v + (b[i] || 0));

// nível típico do moinho
const cafe = recs.find((r) => r.id === '134635');
const grindLevel = D.median(lvl(cafe.samples).filter((_, i) => { const t = D.frameTime(i, SR); return t > 2 && t < 8.5; }));
console.log(`nível do moinho (café): ${grindLevel.toFixed(1)} dB`);

const targets = recs.filter((r) => r.truth.length && ['cafe', 'vazio', 'misto', 'ruido_cafe', 'medicao'].includes(r.label));
// ---------- 2) chaleira simulada: ligada desde antes de armar
const pre = 2.5; // s de chaleira antes da gravação começar (a app foi armada com a chaleira ligada)
const kettles = {
  'rosa+borbulhar': (n) => kettle(n, pink, true),
};
for (const [kn, gen] of Object.entries(process.env.NOSYN ? {} : kettles)) {
  for (const rel of [-18]) {
    let ok = 0, never = 0, early = 0, late = [], startE = [], fs_ = 0;
    for (const r of targets) {
      const n = r.samples.length + Math.round(pre * SR);
      const k = scaleTo(gen(n), grindLevel + rel);
      const x = new Float32Array(n);
      x.set(r.samples, Math.round(pre * SR));
      const m = mix(x, k);
      const { res } = detect(m, SR);
      const [ts, te] = r.truth[0].map((t) => t + pre);
      if (process.env.DBG === `${kn}:${rel}`) console.log('   ', r.id, r.label, JSON.stringify(res), 'verdade', ts.toFixed(2), te.toFixed(2));
      if (!res.detected) { never++; continue; }
      if (res.startSec < ts - 0.5) { fs_++; console.log('   cedo', r.id, (res.startSec - pre).toFixed(2), 'verdade', (ts - pre).toFixed(2), res.totalSec.toFixed(2)); continue; }
      if (res.reason !== 'ok' || !res.complete) { never++; continue; }
      startE.push(res.startSec - ts);
      late.push(res.endSec - te);
      if (Math.abs(res.endSec - te) <= 0.35) ok++; else if (res.endSec < te) early++;
    }
    console.log(`CHALEIRA ${kn.padEnd(15)} ${String(rel).padStart(3)} dB: certos ${ok}/${targets.length} | não parou/não detetou ${never} | arranque antes do moinho ${fs_} | parou cedo ${early} | erro fim ${q(late)} | erro início ${q(startE)}`);
  }
}

process.exit(0);
// ---------- 2b) chaleira REAL (gravação 093743) ligada desde antes de armar, com o volume gravado e mais alto
const kreal = recs.find((r) => r.id === '093743');
const creal = recs.find((r) => r.id === '093813');
if (kreal) {
  for (const gdb of [0, 3, 6, 9]) {
    let ok = 0, never = 0, early = 0, fs_ = 0; const late = [], startE = [], bad = [];
    for (const r of targets) {
      const n = r.samples.length + Math.round(pre * SR);
      const g = Math.pow(10, gdb / 20);
      const k = loopOf(kreal.samples, 6, 16.4, n).map((v) => v * g);
      const x = new Float32Array(n);
      x.set(r.samples, Math.round(pre * SR));
      const { res } = detect(mix(x, k), SR);
      const [ts, te] = r.truth[0].map((t) => t + pre);
      if (!res.detected) { never++; bad.push(`${r.id}:nada`); continue; }
      if (res.startSec < ts - 0.5) { fs_++; bad.push(`${r.id}:cedo@${(res.startSec - pre).toFixed(1)}`); continue; }
      if (!res.complete) { never++; bad.push(`${r.id}:não parou`); continue; }
      startE.push(res.startSec - ts); late.push(res.endSec - te);
      if (Math.abs(res.endSec - te) <= 0.35 && Math.abs(res.startSec - ts) <= 0.35) ok++; else { if (res.endSec < te - 0.35) early++; bad.push(`${r.id}:${(res.startSec - ts).toFixed(2)}/${(res.endSec - te).toFixed(2)}`); }
    }
    console.log(`CHALEIRA REAL +${gdb} dB: certos ${ok}/${targets.length} | não parou/não detetou ${never} | arranque antes ${fs_} | parou cedo ${early} | erro fim ${q(late)} | erro início ${q(startE)}${process.env.V ? '\n   ' + bad.join(' ') : ''}`);
  }
}
// ---------- 2c) tosse/porta REAIS (gravação 093813) por cima das gravações, em vários desfasamentos
if (creal) {
  for (const gdb of [0, 6]) {
    let hurt = 0, tot = 0, fa = 0, totq = 0; const bad = [];
    const g = Math.pow(10, gdb / 20);
    for (const r of [...targets, ...quietRecs()]) {
      for (const off of [-6, -3, 0, 3]) {
        const x = Float32Array.from(r.samples);
        const o = Math.round(off * SR);
        for (let i = 0; i < creal.samples.length; i++) { const j = o + i; if (j >= 0 && j < x.length) x[j] += creal.samples[i] * g; }
        const { res } = detect(x, SR);
        if (!r.truth.length) { totq++; if (res.detected) { fa++; bad.push(`${r.id}@${off}:falso ${res.totalSec.toFixed(1)}`); } continue; }
        tot++;
        const [ts, te] = r.truth[0];
        if (!res.detected || Math.abs(res.startSec - ts) > 0.35 || Math.abs(res.endSec - te) > 0.35) { hurt++; bad.push(`${r.id}@${off}:${res.detected ? `${(res.startSec - ts).toFixed(2)}/${(res.endSec - te).toFixed(2)}` : 'nada'}`); }
      }
    }
    console.log(`TOSSE/PORTA REAL +${gdb} dB: falsos ${fa}/${totq} | medições estragadas ${hurt}/${tot}${process.env.V ? '\n   ' + bad.join(' ') : ''}`);
  }
}
function quietRecs() { return recs.filter((r) => r.known && !r.truth.length && r.id !== '093813' && r.id !== '093743'); }

// ---------- 3) sons curtos (tosse, porta) sobre gravações sem moinho e antes do moinho
function cough(n) {
  const x = new Float32Array(n);
  const bursts = rnd() < 0.5 ? [0] : [0, 0.28 + rnd() * 0.15];
  const env = (f) => (f < 150 ? -30 : f < 600 ? 0 : f < 3000 ? -2 : -6 - 10 * Math.log10(f / 3000));
  const nz = shapedNoise(n, env);
  for (const b of bursts) {
    const s = Math.round(b * SR);
    for (let i = s; i < n; i++) {
      const t = (i - s) / SR;
      const a = t < 0.015 ? t / 0.015 : Math.exp(-(t - 0.015) / 0.12);
      const f0 = 2 * Math.PI * 160 * t;
      x[i] += a * (nz[i] + 0.4 * Math.sign(Math.sin(f0)) * Math.abs(nz[i]));
    }
  }
  return x;
}
function door(n) {
  const x = new Float32Array(n);
  const nz = shapedNoise(n, (f) => (f < 60 ? -30 : f < 400 ? 4 : -4 * Math.log2(f / 400)));
  for (const [s0, tau] of [[0, 0.03], [0.12, 0.08], [0.5, 0.05], [0.62, 0.1]]) {
    const s = Math.round(s0 * SR);
    for (let i = s; i < n; i++) { const t = (i - s) / SR; x[i] += nz[i] * Math.exp(-t / tau); }
  }
  return x;
}
const grindBit = (len) => (n) => { const x = loopOf(cafe.samples, 3, 3 + len + 0.3, n); for (let i = 0; i < n; i++) { const t = i / SR; x[i] *= t < 0.03 ? t / 0.03 : t > len ? Math.max(0, 1 - (t - len) / 0.03) : 1; } return x; };
const shorts = { tosse: cough, porta: door, 'moinho 0,5 s': grindBit(0.5), 'moinho 1,2 s': grindBit(1.2) };
const quiet = quietRecs();
if (process.env.NOSYN) process.exit(0);
for (const [sn, gen] of Object.entries(shorts)) {
  for (const rel of [-6, 0, 6]) {
    let fa = 0, tot = 0, hurt = 0, tot2 = 0;
    // a) sobre gravações sem moinho: a cada 3 s um som curto
    for (const r of quiet) {
      const x = Float32Array.from(r.samples);
      for (let t = 1; t + 1.2 < r.samples.length / SR; t += 3) {
        const s = gen(Math.round(1.0 * SR));
        const pk = Math.max(...lvl(s));
        const g = Math.pow(10, (grindLevel + rel - pk) / 20);
        const o = Math.round(t * SR);
        for (let i = 0; i < s.length && o + i < x.length; i++) x[o + i] += s[i] * g;
        tot++;
      }
      const { res } = detect(x, SR);
      if (res.detected) fa++;
    }
    // b) som curto 1 s antes do moinho e outro a meio da moagem: a medição não pode mudar
    for (const r of targets) {
      const [ts, te] = r.truth[0];
      if (ts < 1.3) continue;
      const x = Float32Array.from(r.samples);
      for (const at of [ts - 1.1, (ts + te) / 2]) {
        const s = gen(Math.round(1.0 * SR));
        const pk = Math.max(...lvl(s));
        const g = Math.pow(10, (grindLevel + rel - pk) / 20);
        const o = Math.round(at * SR);
        for (let i = 0; i < s.length && o + i < x.length; i++) x[o + i] += s[i] * g;
      }
      const { res } = detect(x, SR);
      tot2++;
      if (!res.detected || Math.abs(res.startSec - ts) > 0.35 || Math.abs(res.endSec - te) > 0.35) hurt++;
    }
    console.log(`CURTO ${sn.padEnd(13)} ${String(rel).padStart(3)} dB: falsos ${fa}/${quiet.length} gravações (${tot} sons) | medições estragadas ${hurt}/${tot2}`);
  }
}
