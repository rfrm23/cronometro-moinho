// Características por janela dentro de cada moagem de referência: forma (dist café - dist vazio), tom do motor, volume.
import fs from 'node:fs';
import path from 'node:path';
import { toneTrack } from './tone.mjs';
const D = await import('/home/user/cronometro-moinho/dsp.js');
const DATA = '/home/user/cronometro-moinho-dados';
const REF = JSON.parse(fs.readFileSync('../ref/ref.json', 'utf8'));
const fp = JSON.parse(fs.readFileSync(`${DATA}/impressao-digital.json`, 'utf8'));
const files = fs.readdirSync(`${DATA}/gravacoes`, { recursive: true }).filter((f) => f.endsWith('.wav')).sort();
const out = [];
for (const f of files) {
  const id = path.basename(f).slice(0, 15), R = REF[id];
  if (!R || R.kind !== 'moagem') continue;
  const meta = JSON.parse(fs.readFileSync(`${DATA}/gravacoes/${f.replace('.wav', '.json')}`, 'utf8'));
  const { samples, sampleRate } = D.decodeWav(new Uint8Array(fs.readFileSync(`${DATA}/gravacoes/${f}`)).buffer);
  const { frames } = D.analyzeSamples(samples, sampleRate);
  const tone = toneTrack(D, samples, sampleRate);
  const det = new D.Detector(D.RATE, fp, { timeoutSec: 1e9 });
  const i0 = Math.max(0, Math.round((R.start - 0.5) * D.RATE / D.HOP)), i1 = Math.min(frames.length - 1, Math.round((R.end + 0.5) * D.RATE / D.HOP));
  const rows = [];
  for (let i = 0; i < frames.length; i++) {
    det.scoreFp(frames[i].bands);
    if (i < i0 || i > i1) continue;
    rows.push([+D.frameTime(i, D.RATE).toFixed(3), +det.frameDiff[i].toFixed(3), tone[i] ? +tone[i][0].toFixed(2) : null, tone[i] ? Math.round(tone[i][1]) : null, +frames[i].level.toFixed(1)]);
  }
  out.push({ id, start: R.start, end: R.end, label: meta.label, note: meta.note || '', verdict: meta.verdict || null, det: meta.detection?.detected ? [meta.detection.cafeSec, meta.detection.vazioSec] : null, rows });
}
fs.writeFileSync('feat.json', JSON.stringify(out));
console.log('ok', out.length);
