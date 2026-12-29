// Referência (verdade) de início/fim por gravação, a partir da envolvente de volume, semeada pela deteção v0.3.7 ou pelas marcas.
import fs from 'node:fs';
import path from 'node:path';
const D = await import('/home/user/cronometro-moinho/dsp.js');
const DATA = '/home/user/cronometro-moinho-dados';
const fp = JSON.parse(fs.readFileSync(`${DATA}/impressao-digital.json`, 'utf8'));
const files = fs.readdirSync(`${DATA}/gravacoes`, { recursive: true }).filter((f) => f.endsWith('.wav')).sort();
const h = D.HOP / D.RATE;
const T = (i) => D.frameTime(i, D.RATE);
const out = [];
for (const f of files) {
  const meta = JSON.parse(fs.readFileSync(`${DATA}/gravacoes/${f.replace('.wav', '.json')}`, 'utf8'));
  const id = meta.id.slice(0, 15);
  if (id === '20261215-120615') continue;
  const noise = ['ruido', 'maquina'].includes(meta.label) || meta.verdict === 'nao_moinho' || (meta.label === 'medicao' && meta.verdict === 'certo' && !meta.detection?.detected);
  const { samples, sampleRate } = D.decodeWav(new Uint8Array(fs.readFileSync(`${DATA}/gravacoes/${f}`)).buffer);
  const { frames } = D.analyzeSamples(samples, sampleRate);
  const det = new D.Detector(D.RATE, fp, { timeoutSec: 1e9 });
  for (const fr of frames) { det.push(fr); if (det.state === 'fim') break; }
  const r = det.result();
  const rec = { id, file: f, label: meta.label, verdict: meta.verdict || null, note: meta.note || '', dur: frames.length * h };
  if (noise) { out.push({ ...rec, kind: 'ruido', v037: r.detected ? [r.startSec, r.endSec] : null }); continue; }
  let seed = meta.marks?.length ? meta.marks[0] : r.detected ? [r.startSec, r.endSec] : null;
  if (!seed) { out.push({ ...rec, kind: 'sem-semente' }); continue; }
  // volume suavizado (mediana de 3 janelas)
  const L0 = frames.map((x) => x.level);
  const L = L0.map((_, i) => D.median(L0.slice(Math.max(0, i - 1), i + 2)));
  const sc = new D.Detector(D.RATE, fp);
  const S0 = frames.map((x) => sc.scoreFp(x.bands).score);
  const S = S0.map((_, i) => { const w = S0.slice(Math.max(0, i - 2), i + 3); return w.reduce((a, b) => a + b, 0) / w.length; });
  const fi = (t) => Math.max(0, Math.min(L.length - 1, Math.round((t * D.RATE - D.FFT_SIZE / 2) / D.HOP)));
  // patamar do início da moagem
  const a = fi(seed[0] + 0.5), b = fi(Math.min(seed[1], seed[0] + 2.5));
  const P0 = D.median(L.slice(a, Math.max(a + 1, b)));
  // início: recua enquanto o volume estiver a menos de 12 dB do patamar (tolera 2 janelas abaixo)
  let i = a, miss = 0, s = a;
  while (i > fi(seed[0] - 3)) { i--; if (L[i] >= P0 - 12 && S[i] >= 0.3) { s = i; miss = 0; } else if (++miss > 2) break; }
  // fim: primeira queda de 10 dB face ao patamar do último 1 s, que dure 0,15 s
  let e = null, e2why = null;
  for (let k = fi(seed[0] + 1.5); k < Math.min(L.length - 7, fi(seed[1] + 3)); k++) {
    const pl = D.median(L.slice(k - Math.round(1 / h), k));
    let all = true;
    for (let q = k; q < k + 7; q++) if (L[q] >= pl - 10) { all = false; break; }
    let simGone = true;
    for (let q = k; q < k + 7; q++) if (S[q] >= 0.4) { simGone = false; break; }
    if (all || simGone) { e = k - 1; e2why = all ? 'volume' : 'semelhança'; break; }
  }
  const start = +(T(s) - h / 2).toFixed(2), end = e != null ? +(T(e) + h / 2).toFixed(2) : null;
  out.push({ ...rec, kind: 'moagem', seed: seed.map((x) => +x.toFixed(2)), start, end, endFound: e != null, endWhy: e2why, P0: +P0.toFixed(1), v037: r.detected ? [r.startSec, r.endSec] : null, v037cls: r.detected ? [r.cafeSec, r.vazioSec] : null });
}
fs.writeFileSync('ref_auto.json', JSON.stringify(out, null, 1));
const g = out.filter((x) => x.kind === 'moagem');
console.log('moagens', g.length, 'ruído', out.filter((x) => x.kind === 'ruido').length, 'sem semente', out.filter((x) => x.kind === 'sem-semente').map((x) => x.id).join(' '));
for (const x of g) {
  const ds = x.v037 ? x.start - x.v037[0] : NaN, de = x.v037 && x.end != null ? x.end - x.v037[1] : NaN;
  if (!x.endFound || !(Math.abs(ds) <= 0.2) || !(Math.abs(de) <= 0.2)) console.log(`${x.id} ${x.label.padEnd(10)} ${x.verdict || '-'} ref ${x.start}–${x.end ?? '?'} v037 ${x.v037 ? x.v037.join('–') : '-'} Δi ${ds.toFixed(2)} Δf ${de.toFixed(2)} P0 ${x.P0} ${x.note.slice(0, 40)}`);
}
