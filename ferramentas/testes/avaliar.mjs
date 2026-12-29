// Avalia o detetor sobre ficheiros WAV (uso: node ferramentas/avaliar.mjs pasta-ou-ficheiros...)
// Aceita: pasta com os .wav + .json exportados pela app, ou ficheiros soltos.
import fs from 'node:fs';
import path from 'node:path';
import * as D from '../dsp.js';

const args = process.argv.slice(2);
const files = args.flatMap((a) => fs.statSync(a).isDirectory()
  ? fs.readdirSync(a, { recursive: true }).filter((f) => f.endsWith('.wav')).map((f) => path.join(a, f))
  : [a]);

const load = (f) => {
  const { samples, sampleRate } = D.decodeWav(new Uint8Array(fs.readFileSync(f)).buffer);
  const metaPath = f.replace(/\.wav$/, '.json');
  const meta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, 'utf8')) : {};
  const label = meta.label || path.basename(f, '.wav').split('_').pop();
  const { frames } = D.analyzeSamples(samples, sampleRate);
  return { file: f, label, marks: meta.marks || [], sampleRate, frames, meta };
};

const recs = files.map(load);
const fp = D.buildFingerprint(recs);
console.log('impressão digital:', Object.fromEntries(Object.entries(fp.classes).map(([k, c]) => [k, { bandas: c.charBands.length, janelas: c.nFrames }])));
for (const r of recs) {
  const { result } = D.detectOffline(r.frames, r.sampleRate, fp);
  const m = r.marks.length ? r.marks.map(([s, e]) => `${s.toFixed(2)}–${e.toFixed(2)}`).join(',') : '';
  console.log(path.basename(r.file).padEnd(28), r.label.padEnd(8),
    result.detected ? `início ${result.startSec.toFixed(2)}  fim ${result.endSec.toFixed(2)}  total ${result.totalSec.toFixed(2)}  café ${result.cafeSec.toFixed(2)}  vazio ${result.vazioSec.toFixed(2)}` : `não detetado (${result.reason})`,
    m ? ` marcas ${m}` : '');
}
