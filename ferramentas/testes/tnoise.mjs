import fs from 'node:fs';
import path from 'node:path';
import { toneTrack } from './tone.mjs';
const D = await import('/home/user/cronometro-moinho/dsp.js');
const DATA = '/home/user/cronometro-moinho-dados';
const REF = JSON.parse(fs.readFileSync('../ref/ref.json', 'utf8'));
const files = fs.readdirSync(`${DATA}/gravacoes`, { recursive: true }).filter((f) => f.endsWith('.wav')).sort();
for (const f of files) {
  const id = path.basename(f).slice(0, 15);
  if (REF[id]?.kind !== 'ruido') continue;
  const meta = JSON.parse(fs.readFileSync(`${DATA}/gravacoes/${f.replace('.wav', '.json')}`, 'utf8'));
  const { samples, sampleRate } = D.decodeWav(new Uint8Array(fs.readFileSync(`${DATA}/gravacoes/${f}`)).buffer);
  const t = toneTrack(D, samples, sampleRate).filter(Boolean).map((x) => x[0]);
  const fr = (th) => (100 * t.filter((v) => v > th).length / t.length).toFixed(0).padStart(3) + '%';
  console.log(id, meta.label.padEnd(8), `tom>10 ${fr(10)} >14 ${fr(14)} >18 ${fr(18)} p50 ${D.percentile(t, 50).toFixed(1)} p95 ${D.percentile(t, 95).toFixed(1)}`, (meta.note || '').slice(0, 50));
}
