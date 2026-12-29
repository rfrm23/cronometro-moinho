// Guarda os valores por bloco (tom) e por janela de 0,5 s (instabilidade) de cada troço, no original e nas variantes,
// para testar outras formas de os resumir (percentis) sem voltar a analisar o áudio.
import fs from 'node:fs';
import path from 'node:path';
const S = '/tmp/claude-0/-home-user/603a26c5-eb0c-5dcc-97dd-cb9e4905fbcb/scratchpad';
const D = await import(path.join(S, 'dsp_v036a.mjs'));
const SR = 48000, hop = D.HOP / SR, dir = '/home/user/cronometro-moinho-dados';
const fi = (t) => Math.round((t * SR - D.FFT_SIZE / 2) / D.HOP);
function blocks(frames, t0, t1) {
  const from = Math.max(0, fi(t0)), to = Math.min(frames.length - 1, fi(t1));
  const B = 12, a = from + Math.round(0.3 / hop), b = to - Math.round(0.2 / hop), tone = [], blk = [], inst = [], inst1 = [];
  for (let s = a; s + B - 1 <= b; s += B) {
    let lo = 0, hi = 0, n = 0, s1 = 0, s2 = 0;
    for (let i = s; i < s + B; i++) { const t = frames[i].tone, e = frames[i].env; lo += t[0]; hi += t[1]; n += e[0]; s1 += e[1]; s2 += e[2]; }
    tone.push(10 * Math.log10(hi / lo)); blk.push([n, s1, s2]);
    const m = s1 / n; inst1.push(Math.sqrt(Math.max(0, s2 / n - m * m)) / m);
  }
  for (let k = 0; k + 1 < blk.length; k++) { const n = blk[k][0] + blk[k + 1][0], s1 = blk[k][1] + blk[k + 1][1], s2 = blk[k][2] + blk[k + 1][2], m = s1 / n; inst.push(Math.sqrt(Math.max(0, s2 / n - m * m)) / m); }
  return { tone, inst, inst1 };
}
const ev = JSON.parse(fs.readFileSync('eventos2.json', 'utf8'));
const cache = {};
const frOf = (file) => (cache.f === file ? cache.fr : ((cache.f = file), (cache.fr = D.analyzeSamples(D.decodeWav(new Uint8Array(fs.readFileSync(file)).buffer).samples, SR).frames)));
for (const e of ev) e.b = blocks(frOf(e.file), e.t0, e.t1);
const all = fs.readdirSync(path.join(dir, 'gravacoes'), { recursive: true }).filter((f) => f.endsWith('.wav'));
const load = (id) => D.decodeWav(new Uint8Array(fs.readFileSync(path.join(dir, 'gravacoes', all.find((f) => f.includes(id))))).buffer).samples;
const cat = (ids) => { const p = ids.map(load), n = p.reduce((a, x) => a + x.length, 0), y = new Float32Array(n); let o = 0; for (const x of p) { y.set(x, o); o += x.length; } return y; };
const BG = cat(['104827', '125724', '105530', '105554']), KET = load('093743'), COU = load('093813');
const rms = (x, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
let TOP = 0, best = 0; for (let o = 0; o + 72000 <= COU.length; o += 4800) { const r = rms(COU, o, o + 72000); if (r > best) { best = r; TOP = o; } }
const out = { dist6: [], chaleira: [], tosse: [], tosse1: [], tosse_6: [] };
let j = 0;
for (const e of ev.filter((e) => e.kind === 'moinho')) {
  const x = D.decodeWav(new Uint8Array(fs.readFileSync(e.file)).buffer).samples;
  const pa = Math.max(0, Math.round((e.t0 - 3) * SR)), pb = Math.max(pa + 4800, Math.round((e.t0 - 0.5) * SR)), bgOwn = rms(x, pa, pb), bgRef = rms(BG);
  const off = (j++ * 7919 * 13) % BG.length;
  const mk = (fn) => { const y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = fn(i); return y; };
  const k6 = 10 ** (-6 / 20), kb = (bgOwn / bgRef) * Math.sqrt(1 - 10 ** (-6 / 10));
  const fe = (y) => blocks(D.analyzeSamples(y, SR).frames, e.t0, e.t1);
  out.dist6.push({ id: e.id, t0: e.t0, b: fe(mk((i) => x[i] * k6 + kb * BG[(off + i) % BG.length])) });
  out.chaleira.push({ id: e.id, t0: e.t0, b: fe(mk((i) => x[i] + KET[(off + i) % KET.length])) });
  out.tosse.push({ id: e.id, t0: e.t0, b: fe(mk((i) => x[i] + COU[(off + i) % COU.length])) });
  out.tosse_6.push({ id: e.id, t0: e.t0, b: fe(mk((i) => x[i] + 0.5 * COU[(off + i) % COU.length])) });
  const mid = Math.round(((e.t0 + e.t1) / 2) * SR) - 36000;
  out.tosse1.push({ id: e.id, t0: e.t0, b: fe(mk((i) => x[i] + (i >= mid && i < mid + 72000 ? COU[TOP + i - mid] : 0))) });
}
fs.writeFileSync('blocos.json', JSON.stringify({ ev, rob: out }));
console.log('ok');
