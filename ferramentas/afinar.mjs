// Procura os melhores parâmetros do detetor sobre as gravações reais.
// Uso: node ferramentas/afinar.mjs ../cronometro-moinho-dados saida.json
import fs from 'node:fs';
import path from 'node:path';
import * as D from '../dsp.js';
const dir = process.argv[2];
const fp = JSON.parse(fs.readFileSync(path.join(dir, 'impressao-digital.json'), 'utf8'));
const files = fs.readdirSync(path.join(dir, 'gravacoes'), { recursive: true }).filter((f) => f.endsWith('.wav')).sort();
const recs = [];
for (const f of files) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'gravacoes', f.replace('.wav', '.json')), 'utf8'));
  const noise = ['ruido', 'maquina'].includes(meta.label);
  const truth = meta.marks?.length ? meta.marks : meta.label === 'medicao' && meta.detection?.detected ? [[meta.detection.startSec, meta.detection.endSec]] : null;
  if (!noise && !truth) continue; // sem verdade conhecida
  const { samples, sampleRate: sr } = D.decodeWav(new Uint8Array(fs.readFileSync(path.join(dir, 'gravacoes', f))).buffer);
  recs.push({ id: meta.id.slice(9), label: meta.label, sr, frames: D.analyzeSamples(samples, sr).frames, truth: truth || [], old: meta.label === 'medicao' ? meta.detection : null });
}
function run(r, p) {
  // armado em t=0; depois de cada deteção, volta a armar (para apanhar deteções extra)
  const out = [];
  let det = new D.Detector(r.sr, fp, { ...p, timeoutSec: 1e9 }), off = 0;
  r.frames.forEach((f, i) => {
    const x = det.push(f);
    if (det.state === 'moer' && det._confirmAt == null) det._confirmAt = (i * D.HOP + D.FFT_SIZE) / r.sr;
    if (det.state === 'fim') {
      const res = det.result();
      const sh = off * D.HOP / r.sr;
      out.push({ s: res.startSec + sh, e: res.endSec + sh, tot: res.totalSec, confirm: det._confirmAt, fimAt: (i * D.HOP + D.FFT_SIZE) / r.sr });
      off = i + 1;
      det = new D.Detector(r.sr, fp, { ...p, timeoutSec: 1e9 });
    }
  });
  if (det.state === 'moer') { const res = det.result(); const sh = off * D.HOP / r.sr; out.push({ s: res.startSec + sh, e: res.endSec + sh, tot: res.totalSec, confirm: det._confirmAt, fimAt: null }); }
  return out;
}
function evaluate(p, verbose = false) {
  let falses = 0, missed = 0; const lagS = [], lagE = [], dTot = [], errS = [], errE = [], notes = [];
  for (const r of recs) {
    const found = run(r, p);
    if (!r.truth.length) { falses += found.length; found.forEach((x) => notes.push(`${r.id}: falso ${x.tot.toFixed(2)} s @${x.s.toFixed(1)}`)); continue; }
    const [ts, te] = r.truth[0];
    const hit = found.find((x) => x.e > ts && x.s < te);
    if (!hit) { missed++; notes.push(`${r.id}: falhado`); }
    for (const x of found) if (x !== hit) { falses++; notes.push(`${r.id}: extra ${x.tot.toFixed(2)} s @${x.s.toFixed(1)}`); }
    if (!hit) continue;
    lagS.push(hit.confirm - hit.s); if (hit.fimAt) lagE.push(hit.fimAt - hit.e);
    errS.push(hit.s - ts); errE.push(hit.e - te);
    if (r.old) dTot.push(hit.tot - r.old.totalSec);
    if (verbose) notes.push(`${r.id}: ${hit.s.toFixed(2)}–${hit.e.toFixed(2)} (${hit.tot.toFixed(2)} s) verdade ${ts.toFixed(2)}–${te.toFixed(2)}${r.old ? ` | v0.1: ${r.old.totalSec.toFixed(2)} s` : ''}`);
  }
  const P = (a, q) => (a.length ? D.percentile(a, q) : NaN);
  return { falses, missed, lagS: P(lagS, 50), lagSmax: P(lagS, 100), lagE: P(lagE, 50), lagEmax: P(lagE, 100), dTot: dTot.map((x) => +x.toFixed(2)), errS: P(errS, 50), errE: P(errE, 50), notes };
}
const rows = [];
for (const smoothSec of [0.08, 0.12, 0.16]) for (const onThr of [0.85, 0.9, 0.93]) for (const offThr of [0.6, 0.7]) for (const minStartSec of [0.1, 0.15, 0.2, 0.25]) for (const maxGapSec of [0.1, 0.15, 0.2]) {
  const p = { smoothSec, onThr, offThr, minStartSec, maxGapSec };
  rows.push({ p, ...evaluate(p) });
}
rows.sort((a, b) => (a.falses + 3 * a.missed) - (b.falses + 3 * b.missed) || (a.lagS + a.lagE) - (b.lagS + b.lagE));
console.log('melhores (falsos, falhados, atraso arranque mediana/máx, atraso paragem mediana/máx):');
for (const r of rows.slice(0, 12)) console.log(JSON.stringify(r.p), r.falses, r.missed, `| arranque ${r.lagS.toFixed(2)}/${r.lagSmax.toFixed(2)} s | paragem ${r.lagE.toFixed(2)}/${r.lagEmax.toFixed(2)} s`);
const v01 = evaluate({ smoothSec: 0.001, onThr: 0.7, offThr: 0.55, minStartSec: 0.3, maxGapSec: 0.6 });
console.log('v0.1:', v01.falses, v01.missed, `| arranque ${v01.lagS.toFixed(2)} | paragem ${v01.lagE.toFixed(2)}`, '\n  ', v01.notes.join('\n   '));
fs.writeFileSync(process.argv[3], JSON.stringify(rows.slice(0, 40).map((r) => ({ p: r.p, falses: r.falses, missed: r.missed }))));

// ---- detalhe da escolha
const best = { smoothSec: 0.12, onThr: 0.9, offThr: 0.7, minStartSec: 0.2, maxGapSec: 0.1 };
const e = evaluate(best, true);
console.log('\nESCOLHA', JSON.stringify(best), 'falsos', e.falses, 'falhados', e.missed, 'Δtotal vs v0.1 (medições):', JSON.stringify(e.dTot));
console.log('  ' + e.notes.join('\n  '));
// "piscadelas": troços ligados que não chegam a confirmar (o que um ecrã provisório mostraria por engano)
let blips = 0, blipSec = 0, noiseSec = 0;
for (const r of recs) {
  const det = new D.Detector(r.sr, fp, { ...best, minStartSec: 1e9, timeoutSec: 1e9 });
  let run = 0;
  const T = r.truth;
  r.frames.forEach((f, i) => {
    const t = D.frameTime(i, r.sr);
    const near = T.some(([a, b]) => t > a - 0.8 && t < b + 0.8);
    if (!near) noiseSec += D.HOP / r.sr;
    const o = det.push(f).on && !near;
    if (o) run++;
    else if (run) { if (run * D.HOP / r.sr < best.minStartSec) { blips++; blipSec += run * D.HOP / r.sr; } run = 0; }
  });
}
console.log(`piscadelas (ligado < ${best.minStartSec}s fora do moinho): ${blips} em ${noiseSec.toFixed(0)} s de som sem moinho`);
