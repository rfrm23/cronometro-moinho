// Como blocos3, mas com a envolvente (estabilidade) em várias faixas, e com a tosse/porta colocada como no teste de
// esforço (a gravação inteira de tosse/porta a começar 0 ou 3 s depois do início da gravação, ao volume real e +6 dB).
import fs from 'node:fs';
import path from 'node:path';
const S = '/tmp/claude-0/-home-user/603a26c5-eb0c-5dcc-97dd-cb9e4905fbcb/scratchpad';
const D = await import(path.join(S, 'dsp_v036c.mjs'));
const SR = 48000, H = D.HOP, hop = H / SR, dir = '/home/user/cronometro-moinho-dados';
const BANDS = [[1500, 6000], [2800, 4000], [2500, 4500], [3000, 3800], [1000, 4000], [2000, 4000]];
const fi = (t) => Math.round((t * SR - D.FFT_SIZE / 2) / H);
function envOf(x, lo, hi) {
  const bq = (type, f, q = 0.707) => { const w = (2 * Math.PI * f) / SR, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al; const b = type === 'hp' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [(1 - c) / 2, 1 - c, (1 - c) / 2]; return [b[0] / a0, b[1] / a0, b[2] / a0, (-2 * c) / a0, (1 - al) / a0]; };
  let y = x;
  for (const q of [bq('hp', lo), bq('hp', lo), bq('lp', hi), bq('lp', hi)]) { const z = new Float32Array(y.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < y.length; i++) { const v = q[0] * y[i] + q[1] * x1 + q[2] * x2 - q[3] * y1 - q[4] * y2; x2 = x1; x1 = y[i]; y2 = y1; y1 = v; z[i] = v; } y = z; }
  const M = Math.floor(y.length / 48), e = new Float64Array(M); for (let m = 0; m < M; m++) { let a = 0; for (let j = 0; j < 48; j++) a += y[m * 48 + j] ** 2; e[m] = Math.sqrt(a / 48); } return e;
}
function blocks(x, t0, t1) {
  const fr = D.analyzeSamples(x, SR).frames, envs = BANDS.map(([lo, hi]) => envOf(x, lo, hi));
  const from = Math.max(0, fi(t0)), to = Math.min(fr.length - 1, fi(t1)), a = from + Math.round(0.3 / hop), b = to - Math.round(0.2 / hop), out = [];
  for (let s = a; s + 11 <= b; s += 12) {
    let lo = 0, hi = 0, lv = 0;
    for (let i = s; i < s + 12; i++) { lo += fr[i].tone[0]; hi += fr[i].tone[1]; lv += 10 ** (fr[i].level / 10); }
    const m0 = Math.floor((s * H) / 48), m1 = Math.floor(((s + 12) * H) / 48);
    const es = envs.map((e) => { let n = 0, s1 = 0, s2 = 0; for (let m = m0; m < Math.min(m1, e.length); m++) { n++; s1 += e[m]; s2 += e[m] * e[m]; } return [n, s1, s2]; });
    out.push({ lo, hi, lv: 10 * Math.log10(lv / 12), es });
  }
  return out;
}
const ev = JSON.parse(fs.readFileSync('eventos2.json', 'utf8'));
const dec = (f) => D.decodeWav(new Uint8Array(fs.readFileSync(f)).buffer).samples;
const all = fs.readdirSync(path.join(dir, 'gravacoes'), { recursive: true }).filter((f) => f.endsWith('.wav'));
const load = (id) => dec(path.join(dir, 'gravacoes', all.find((f) => f.includes(id))));
const cat = (ids) => { const p = ids.map(load), n = p.reduce((a, x) => a + x.length, 0), y = new Float32Array(n); let o = 0; for (const x of p) { y.set(x, o); o += x.length; } return y; };
const BG = cat(['104827', '125724', '105530', '105554']), KET = load('093743'), COU = load('093813');
const rms = (x, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
const out = { bands: BANDS, ev: [], rob: { dist6: [], chaleira: [], tosseLoop: [], t0_0: [], t0_3: [], t6_0: [], t6_3: [], t0_m3: [], t6_m3: [] } };
let j = 0;
for (const e of ev) {
  const x = dec(e.file);
  out.ev.push({ id: e.id, t0: e.t0, t1: e.t1, kind: e.kind, day: e.day, label: e.label, b: blocks(x, e.t0, e.t1) });
  if (e.kind !== 'moinho') continue;
  const pa = Math.max(0, Math.round((e.t0 - 3) * SR)), pb = Math.max(pa + 4800, Math.round((e.t0 - 0.5) * SR)), bgOwn = rms(x, pa, pb), bgRef = rms(BG);
  const off = (j++ * 7919 * 13) % BG.length;
  const mk = (fn) => { const y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = fn(i); return y; };
  const k6 = 10 ** (-6 / 20), kb = (bgOwn / bgRef) * Math.sqrt(1 - 10 ** (-6 / 10));
  const R = out.rob, add = (v, y) => R[v].push({ id: e.id, t0: e.t0, b: blocks(y, e.t0, e.t1) });
  add('dist6', mk((i) => x[i] * k6 + kb * BG[(off + i) % BG.length]));
  add('chaleira', mk((i) => x[i] + KET[(off + i) % KET.length]));
  add('tosseLoop', mk((i) => x[i] + COU[(off + i) % COU.length]));
  const place = (o, gdb) => { const g = 10 ** (gdb / 20), oo = Math.round(o * SR); return mk((i) => { const k = i - oo; return x[i] + (k >= 0 && k < COU.length ? g * COU[k] : 0); }); };
  add('t0_0', place(0, 0)); add('t0_3', place(3, 0)); add('t6_0', place(0, 6)); add('t6_3', place(3, 6)); add('t0_m3', place(-3, 0)); add('t6_m3', place(-3, 6));
}
fs.writeFileSync('blocos4.json', JSON.stringify(out));
console.log('ok', out.ev.length);
