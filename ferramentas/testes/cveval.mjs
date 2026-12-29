// Erros café/vazio do detetor (método classes) nas moagens rotuladas, com o intervalo da referência.
// Uso: node cveval.mjs dsp.mjs[:{params}] ...
import fs from 'node:fs';
import path from 'node:path';
const DATA = '/home/user/cronometro-moinho-dados';
const REF = JSON.parse(fs.readFileSync('../ref/ref.json', 'utf8'));
const LAB = JSON.parse(fs.readFileSync('labels.json', 'utf8'));
const MIX = ['20261202-135047', '20261221-114140', '20261217-105356'];
const fp = JSON.parse(fs.readFileSync(`${DATA}/impressao-digital.json`, 'utf8'));
const files = fs.readdirSync(`${DATA}/gravacoes`, { recursive: true }).filter((f) => f.endsWith('.wav')).sort();
const cfgs = process.argv.slice(2).map((a) => { const k = a.indexOf(':'); return k < 0 ? { mod: a, P: {} } : { mod: a.slice(0, k), P: JSON.parse(a.slice(k + 1)) }; });
const res = cfgs.map(() => ({ err: {}, tot: {}, per: {}, mix: [] }));
for (const f of files) {
  const id = path.basename(f).slice(0, 15);
  if (!LAB[id] && !MIX.includes(id)) continue;
  const R = REF[id];
  const buf = new Uint8Array(fs.readFileSync(`${DATA}/gravacoes/${f}`)).buffer;
  let frames = null, last = null;
  for (const [ci, c] of cfgs.entries()) {
    const D = await import(path.resolve(c.mod));
    if (last !== c.mod) { const { samples } = D.decodeWav(buf); frames = D.analyzeSamples(samples, D.RATE).frames; last = c.mod; }
    const det = new D.Detector(D.RATE, fp, { ...c.P, timeoutSec: 1e9 });
    for (const fr of frames) det.push(fr);
    const s0 = Math.round((R.start * D.RATE - D.FFT_SIZE / 2) / D.HOP), e0 = Math.round((R.end * D.RATE - D.FFT_SIZE / 2) / D.HOP);
    const h = det.hopSec;
    const cl = det.classes ? det.classes(s0, e0) : Array.from({ length: e0 - s0 + 1 }, (_, k) => {
      const i = s0 + k, w = Math.round(0.2 / h), fd = det.frameDiff; let s = 0, n = 0;
      for (let q = Math.max(0, i - w); q <= Math.min(fd.length - 1, i + w); q++) { s += fd[q]; n++; }
      return s / n <= 0 ? 'cafe' : 'vazio';
    });
    if (MIX.includes(id)) { const k = cl.indexOf('vazio'); res[ci].mix.push(`${id.slice(4)}: café ${(cl.filter((x) => x === 'cafe').length * h).toFixed(1)} s, 1.º vazio aos ${(k * h).toFixed(1)} s`); continue; }
    const [y, far] = LAB[id], cat = y + '-' + far;
    const wrong = cl.filter((x) => (x === 'vazio') !== (y === 'v')).length * h;
    res[ci].err[cat] = (res[ci].err[cat] || 0) + wrong; res[ci].tot[cat] = (res[ci].tot[cat] || 0) + cl.length * h;
    if (wrong > 0.25) res[ci].per[id] = wrong;
  }
}
cfgs.forEach((c, ci) => {
  const r = res[ci];
  console.log(`== ${path.basename(c.mod)} ${JSON.stringify(c.P)}\n  ` + ['c-perto', 'v-perto', 'c-longe', 'v-longe'].map((k) => `${k} ${(r.err[k] || 0).toFixed(1)}/${(r.tot[k] || 0).toFixed(0)} s`).join(' | '));
  console.log('  >0,25 s:', Object.entries(r.per).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k.slice(4)}:${v.toFixed(1)}`).join(' '));
  console.log('  misto:', r.mix.join(' | '));
});
