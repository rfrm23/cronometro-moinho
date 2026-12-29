// Recolha com o cálculo tal como fica na app (Detector.overall), com a verificação desligada.
// Para cada troço candidato (>= 3 s): a visão geral no próprio ganho (como a app a vê) e na gravação original.
// Depois as variantes de robustez das moagens (mais longe com fundo reposto, chaleira, tosse contínua, uma tosse).
import fs from 'node:fs';
import path from 'node:path';
const S = '/tmp/claude-0/-home-user/603a26c5-eb0c-5dcc-97dd-cb9e4905fbcb/scratchpad';
const D = await import(path.join(S, process.env.DSPF || 'dsp_v036a.mjs'));
const PX = JSON.parse(process.env.P || '{}');
const dir = '/home/user/cronometro-moinho-dados';
const fp = JSON.parse(fs.readFileSync(path.join(dir, 'impressao-digital.json'), 'utf8'));
const files = fs.readdirSync(path.join(dir, 'gravacoes'), { recursive: true }).filter((f) => f.endsWith('.json')).sort();
const GAINS = [-6, -3, 0, 3, 6];
const SR = 48000, hop = D.HOP / SR;
const fi = (t) => Math.round((t * SR - D.FFT_SIZE / 2) / D.HOP);
const ovAt = (frames, t0, t1) => { const o = { tone: frames.map((f) => f.tone), env: frames.map((f) => f.env), hopSec: hop, p: { geralK: 0 } }; return D.Detector.prototype.overall.call(o, Math.max(0, fi(t0)), Math.min(frames.length - 1, fi(t1))); };
const events = [];
for (const f of files) {
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'gravacoes', f), 'utf8'));
  const wavf = path.join(dir, 'gravacoes', f.replace('.json', '.wav'));
  if (!fs.existsSync(wavf)) continue;
  const id = m.id.slice(0, 15);
  if (id === '20261215-120615') continue;
  const noise = ['ruido', 'maquina'].includes(m.label) || m.verdict === 'nao_moinho' || (m.label === 'medicao' && m.verdict === 'certo' && !m.detection?.detected);
  const tr = m.marks?.length ? m.marks[0] : m.label === 'medicao' && m.detection?.detected && m.verdict !== 'nao_moinho' ? [m.detection.startSec, m.detection.endSec] : null;
  if (!noise && !tr) continue;
  const w = D.decodeWav(new Uint8Array(fs.readFileSync(wavf)).buffer);
  let frames0 = null;
  for (const G of GAINS) {
    const k = 10 ** (G / 20);
    const y = G === 0 ? w.samples : w.samples.map((v) => Math.max(-1, Math.min(1, v * k)));
    const frames = D.analyzeSamples(y, SR).frames;
    if (G === 0) frames0 = frames;
    const det = new D.Detector(SR, fp, { timeoutSec: 1e9, ...PX, geralMin: null });
    const segs = [];
    const ig = det.ignore.bind(det);
    det.ignore = (tot, why) => { if (tot >= 3) { const a = det.ownStart, b = a + Math.round(tot / hop) - 1; segs.push({ t0: D.frameTime(a, SR), t1: D.frameTime(a, SR) + tot, why, ov: det.overall(a, b) }); } return ig(tot, why); };
    for (const fr of frames) {
      det.push(fr);
      if (det.state === 'fim') { const r = det.result(); segs.push({ t0: r.startSec, t1: r.endSec, why: 'aceite', ov: det.overall(det.ownStart, det.endFrame) }); det.state = 'escuta'; det.endFrame = -1; det.startFrame = -1; }
    }
    for (const s of segs) {
      let kind;
      if (noise) kind = 'outro';
      else {
        const ov = Math.max(0, Math.min(s.t1, tr[1]) - Math.max(s.t0, tr[0])) / (s.t1 - s.t0);
        kind = ov > 0.5 ? 'moinho' : s.t1 < tr[0] - 0.5 || s.t0 > tr[1] + 1 ? 'outro' : 'ambiguo';
      }
      const ev = events.find((e) => e.id === id && Math.min(e.t1, s.t1) - Math.max(e.t0, s.t0) > 0.5 * Math.min(e.t1 - e.t0, s.t1 - s.t0));
      if (ev) { ev.gains[G] = s.why; ev.ovG[G] = s.ov; if (G === 0) { ev.t0 = s.t0; ev.t1 = s.t1; } }
      else events.push({ id, file: wavf, label: m.label, kind, day: id.slice(0, 8), t0: s.t0, t1: s.t1, truth: tr, gains: { [G]: s.why }, ovG: { [G]: s.ov } });
    }
  }
  for (const e of events.filter((e) => e.id === id)) e.f = ovAt(frames0, e.t0, e.t1);
}
fs.writeFileSync('eventos2.json', JSON.stringify(events));
const cnt = (k) => events.filter((e) => e.kind === k).length;
console.log('acontecimentos', events.length, '| moinho', cnt('moinho'), '| outro', cnt('outro'), '| ambíguo', cnt('ambiguo'));

// robustez
const all = fs.readdirSync(path.join(dir, 'gravacoes'), { recursive: true }).filter((f) => f.endsWith('.wav'));
const load = (id) => D.decodeWav(new Uint8Array(fs.readFileSync(path.join(dir, 'gravacoes', all.find((f) => f.includes(id))))).buffer).samples;
const cat = (ids) => { const p = ids.map(load), n = p.reduce((a, x) => a + x.length, 0), y = new Float32Array(n); let o = 0; for (const x of p) { y.set(x, o); o += x.length; } return y; };
const BG = cat(['104827', '125724', '105530', '105554']), KET = load('093743'), COU = load('093813');
const rms = (x, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
let TOP = 0, best = 0; for (let o = 0; o + 72000 <= COU.length; o += 4800) { const r = rms(COU, o, o + 72000); if (r > best) { best = r; TOP = o; } }
const out = { dist6: [], chaleira: [], tosse: [], tosse1: [] };
let j = 0;
for (const e of events.filter((e) => e.kind === 'moinho')) {
  const x = D.decodeWav(new Uint8Array(fs.readFileSync(e.file)).buffer).samples;
  const pa = Math.max(0, Math.round((e.t0 - 3) * SR)), pb = Math.max(pa + 4800, Math.round((e.t0 - 0.5) * SR)), bgOwn = rms(x, pa, pb), bgRef = rms(BG);
  const off = (j++ * 7919 * 13) % BG.length;
  const mk = (fn) => { const y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = fn(i); return y; };
  const k6 = 10 ** (-6 / 20), kb = (bgOwn / bgRef) * Math.sqrt(1 - 10 ** (-6 / 10));
  const fe = (y) => ovAt(D.analyzeSamples(y, SR).frames, e.t0, e.t1);
  out.dist6.push({ id: e.id, t0: e.t0, f: fe(mk((i) => x[i] * k6 + kb * BG[(off + i) % BG.length])) });
  out.chaleira.push({ id: e.id, t0: e.t0, f: fe(mk((i) => x[i] + KET[(off + i) % KET.length])) });
  out.tosse.push({ id: e.id, t0: e.t0, f: fe(mk((i) => x[i] + COU[(off + i) % COU.length])) });
  const mid = Math.round(((e.t0 + e.t1) / 2) * SR) - 36000;
  out.tosse1.push({ id: e.id, t0: e.t0, f: fe(mk((i) => x[i] + (i >= mid && i < mid + 72000 ? COU[TOP + i - mid] : 0))) });
}
fs.writeFileSync('robust2.json', JSON.stringify(out));
console.log('robustez ok');
