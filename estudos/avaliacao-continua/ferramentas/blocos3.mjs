// Por bloco de 12 janelas (~0,26 s): energia 1-2,8 e 2,8-4 kHz, somas da envolvente 1,5-6 kHz (e por janela),
// nível médio, semelhança média com o moinho. Original e variantes (tosse em vários sítios, chaleira, mais longe).
import fs from 'node:fs';
import path from 'node:path';
const S = '/tmp/claude-0/-home-user/603a26c5-eb0c-5dcc-97dd-cb9e4905fbcb/scratchpad';
const D = await import(path.join(S, 'dsp_v036c.mjs'));
const SR = 48000, hop = D.HOP / SR, dir = '/home/user/cronometro-moinho-dados';
const fp = JSON.parse(fs.readFileSync(path.join(dir, 'impressao-digital.json'), 'utf8'));
const fi = (t) => Math.round((t * SR - D.FFT_SIZE / 2) / D.HOP);
function blocks(x, t0, t1) {
  const fr = D.analyzeSamples(x, SR).frames, det = new D.Detector(SR, fp, { timeoutSec: 1e9, geralMin: null });
  for (const f of fr) { det.push(f); if (det.state === 'fim') det.state = 'escuta'; }
  const from = Math.max(0, fi(t0)), to = Math.min(fr.length - 1, fi(t1)), a = from + Math.round(0.3 / hop), b = to - Math.round(0.2 / hop), out = [];
  for (let s = a; s + 11 <= b; s += 12) {
    let lo = 0, hi = 0, n = 0, s1 = 0, s2 = 0, lv = 0, rw = 0, pr = 0;
    for (let i = s; i < s + 12; i++) { lo += fr[i].tone[0]; hi += fr[i].tone[1]; n += fr[i].env[0]; s1 += fr[i].env[1]; s2 += fr[i].env[2]; lv += 10 ** (fr[i].level / 10); rw += det.raw[i]; pr += det.pres[i]; }
    out.push([lo, hi, n, s1, s2, 10 * Math.log10(lv / 12), rw / 12, pr / 12]);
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
let TOP = 0, best = 0; for (let o = 0; o + 72000 <= COU.length; o += 4800) { const r = rms(COU, o, o + 72000); if (r > best) { best = r; TOP = o; } }
const out = { ev: [], rob: { dist6: [], chaleira: [], tosse: [], tosse1: [], tIni05: [], tIni15: [], tIni25: [], tIni05x2: [] } };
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
  add('tosse', mk((i) => x[i] + COU[(off + i) % COU.length]));
  const at = (t, g = 1) => { const m0 = Math.round(t * SR); return (i) => (i >= m0 && i < m0 + 72000 ? g * COU[TOP + i - m0] : 0); };
  const mid = at((e.t0 + e.t1) / 2 - 0.75), i05 = at(e.t0 + 0.5), i15 = at(e.t0 + 1.5), i25 = at(e.t0 + 2.5), i05x2 = at(e.t0 + 0.5, 2);
  add('tosse1', mk((i) => x[i] + mid(i)));
  add('tIni05', mk((i) => x[i] + i05(i)));
  add('tIni15', mk((i) => x[i] + i15(i)));
  add('tIni25', mk((i) => x[i] + i25(i)));
  add('tIni05x2', mk((i) => x[i] + i05x2(i)));
}
fs.writeFileSync('blocos3.json', JSON.stringify(out));
console.log('ok', out.ev.length);
