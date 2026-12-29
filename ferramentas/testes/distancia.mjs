// Simula o telemóvel mais longe: moagens reais mais baixas (g dB) + fundo real ao volume original.
// Uso: node distancia.mjs <pasta-dados> <dsp1.mjs> [dsp2.mjs ...]   (env P='{"param":..}' aplica a todos)
import fs from 'node:fs';
import path from 'node:path';
const LAB = JSON.parse(fs.readFileSync('/tmp/claude-0/s/696253330909/scratchpad/cv/labels.json', 'utf8'));
const REF = JSON.parse(fs.readFileSync('/tmp/claude-0/s/696253330909/scratchpad/ref/ref.json', 'utf8'));
const [dir, ...mods] = process.argv.slice(2);
const P = JSON.parse(process.env.P || '{}');
const fp = JSON.parse(fs.readFileSync(path.join(dir, 'impressao-digital.json'), 'utf8'));
// análise com o módulo mais recente (as janelas trazem todos os campos; os detetores antigos ignoram os novos)
const D0 = await import(path.resolve(mods[mods.length - 1]));
const files = fs.readdirSync(path.join(dir, 'gravacoes'), { recursive: true }).filter((f) => f.endsWith('.wav')).sort();
const recs = [], bgParts = [];
const BG = ['104827', '125724', '105530', '105554']; // fundo calmo (sem chaleira, tosse nem zumbido)
for (const f of files) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'gravacoes', f.replace('.wav', '.json')), 'utf8'));
  const id = meta.id.slice(9, 15);
  const { samples, sampleRate: sr } = D0.decodeWav(new Uint8Array(fs.readFileSync(path.join(dir, 'gravacoes', f))).buffer);
  if (BG.includes(id)) { bgParts.push(samples); continue; }
  if (meta.id.startsWith('20261215-120615')) continue;
  if (['ruido', 'maquina'].includes(meta.label) || meta.verdict === 'nao_moinho') continue;
  const R = REF[meta.id.slice(0, 15)];
  const truth = R?.kind === 'moagem' ? [R.start, R.end] : null;
  if (!truth) continue;
  const { frames: fr0, hopSec: h0 } = D0.analyzeSamples(samples, sr);
  const lv0 = fr0.map((x) => x.level), a0 = Math.round(truth[0] / h0);
  const pre = lv0.slice(Math.max(0, a0 - Math.round(3 / h0)), Math.max(0, a0 - Math.round(0.3 / h0)));
  const gl = fr0.map((x) => x.level).filter((_, i) => i * h0 > truth[0] + 0.5 && i * h0 < truth[1] - 0.3);
  const cv = meta.detection ? ((meta.detection.cafeSec || 0) >= (meta.detection.vazioSec || 0) ? 'c' : 'v') : meta.label === 'vazio' ? 'v' : 'c';
  recs.push({ fid: meta.id.slice(0, 15), id, label: cv, lvl: D0.median(gl), sr, samples, truth, pre: pre.length >= 20 ? D0.percentile(pre, 20) : -63.5 });
}
const bgLen = bgParts.reduce((a, p) => a + p.length, 0), bg = new Float32Array(bgLen);
{ let o = 0; for (const p of bgParts) { bg.set(p, o); o += p.length; } }
const SR = recs[0].sr;
const bgLv = D0.percentile(D0.analyzeSamples(bg, SR).frames.map((x) => x.level), 20);
const MODE = process.env.BG || 'igual'; // igual: repõe o fundo de cada gravação; fixo: fundo das gravações de ruído (-50 dB)
const lvl = (x) => 10 * Math.log10(x.reduce((a, v) => a + v * v, 0) / x.length + 1e-20);
console.log(`${recs.length} moagens; fundo ${(bgLen / SR).toFixed(0)} s, nível p20 ${bgLv.toFixed(1)} dB; modo ${MODE}`);
const gains = (process.env.G || '0,-3,-6,-9,-12,-15,-18').split(',').map(Number);
const mixes = {};
for (const g of gains) {
  const k = 10 ** (g / 20);
  mixes[g] = recs.map((r, j) => {
    const y = new Float32Array(r.samples.length), off = (j * 7919 * 13) % bgLen;
    // igual: o fundo da própria gravação baixou g dB; junta fundo real que o repõe ao volume original
    const kb = g >= 0 ? 0 : MODE === 'fixo' ? 1 : 10 ** ((r.pre - bgLv) / 20) * Math.sqrt(1 - 10 ** (g / 10));
    for (let i = 0; i < y.length; i++) y[i] = r.samples[i] * k + kb * bg[(off + i) % bgLen];
    return D0.analyzeSamples(y, r.sr).frames;
  });
}
for (const m of mods) {
  const D = await import(path.resolve(m));
  console.log(`\n== ${path.basename(m)} ${process.env.P || ''}`);
  for (const g of gains) {
    let ok = 0, miss = 0, early = 0, bad = 0, slow = 0; const lat = [], misses = []; const cvE = { c: 0, v: 0 }, cvT = { c: 0, v: 0 }, cvBad = [];
    recs.forEach((r, j) => {
      const det = new D.Detector(r.sr, fp, { ...P, timeoutSec: 1e9 });
      let shownAt = null, fastAtConfirm = null;
      for (const f of mixes[g][j]) {
        det.push(f);
        const t = (det.i * D.HOP + D.FFT_SIZE) / r.sr;
        if ((det.pending() || det.state === 'moer') && shownAt == null && t > r.truth[0] - 0.5) shownAt = t;
        if (det.state === 'moer' && fastAtConfirm == null) fastAtConfirm = det.runFast;
        if (det.state === 'fim') break;
      }
      const res = det.result(); const [ts, te] = r.truth;
      if (!res.detected || res.endSec < ts || res.startSec > te) { miss++; misses.push(r.id + (process.env.LV ? `(${r.lvl.toFixed(0)}${r.label[0]})` : '') + (process.env.V ? JSON.stringify((det.ignored||[]).map((x) => [x.startSec, x.totalSec, x.why])) + `[${ts.toFixed(1)}-${te.toFixed(1)}]` : '')); return; }
      if (res.startSec < ts - 0.5) { early++; return; }
      if (Math.abs(res.startSec - ts) > 0.35 || Math.abs(res.endSec - te) > 0.35) { bad++; return; }
      ok++; if (fastAtConfirm === false) slow++;
      const L = LAB[r.fid]; if (L) { const e = L[0] === 'c' ? res.vazioSec : res.cafeSec; cvE[L[0]] += e; cvT[L[0]] += res.totalSec; if (e > 1) cvBad.push(`${r.id}${L[0]}:${e.toFixed(1)}`); }
      if (shownAt != null) lat.push(shownAt - ts);
    });
    const med = lat.length ? D.percentile(lat, 50).toFixed(2) : '-', p95 = lat.length ? D.percentile(lat, 95).toFixed(2) : '-';
    console.log(`  ${String(g).padStart(3)} dB: certos ${ok}/${recs.length} | falhados ${miss} | arranque cedo ${early} | erro >0,35 s ${bad} | arranque lento ${slow} | ecrã mediana ${med} p95 ${p95} | café→vazio ${cvE.c.toFixed(1)}/${cvT.c.toFixed(0)} s, vazio→café ${cvE.v.toFixed(1)}/${cvT.v.toFixed(0)} s${cvBad.length ? ' [' + cvBad.join(' ') + ']' : ''}${misses.length && (process.env.LV || misses.length < 12) ? ' | falhados: ' + misses.join(' ') : ''}`);
  }
}
