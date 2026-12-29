// Corre o detetor (dsp.js indicado em DSP, por omissão o publicado) sobre gravações e mostra o resultado e os troços ignorados.
import fs from 'node:fs';
import path from 'node:path';
const DSP = process.env.DSP || '/home/user/cronometro-moinho/dsp.js';
const D = await import(DSP);
const DATA = '/home/user/cronometro-moinho-dados';
const fp = JSON.parse(fs.readFileSync(`${DATA}/impressao-digital.json`, 'utf8'));
const all = fs.readdirSync(`${DATA}/gravacoes`, { recursive: true }).filter((f) => f.endsWith('.wav')).map((f) => path.join(DATA, 'gravacoes', f));
const ids = process.argv.slice(2);
const P = process.env.P ? JSON.parse(process.env.P) : {};
for (const id of ids) {
  const f = all.find((x) => x.includes(id));
  if (!f) { console.log(id, 'não encontrado'); continue; }
  const meta = JSON.parse(fs.readFileSync(f.replace(/\.wav$/, '.json'), 'utf8'));
  const { samples, sampleRate } = D.decodeWav(new Uint8Array(fs.readFileSync(f)).buffer);
  const { frames } = D.analyzeSamples(samples, sampleRate);
  const det = new D.Detector(D.RATE, fp, P);
  let fimAt = null;
  for (const fr of frames) { det.push(fr); if (det.state === 'fim' && fimAt == null) { fimAt = det.i; break; } }
  const r = det.result();
  console.log(`${path.basename(f, '.wav')} | ${meta.version} | ${meta.note || ''} | ${meta.verdict || '-'}`);
  console.log('   app:   ', meta.detection?.detected ? `${meta.detection.totalSec} s [${meta.detection.startSec}-${meta.detection.endSec}] c${meta.detection.cafeSec} v${meta.detection.vazioSec}` : `nodet ${meta.detection?.reason}`);
  console.log('   agora: ', r.detected ? `${r.totalSec} s [${r.startSec}-${r.endSec}] c${r.cafeSec} v${r.vazioSec} ${r.reason}` : `nodet ${r.reason}`);
  if (det.ignored.length) console.log('   ignorados:', det.ignored.map((x) => `${x.why} ${x.totalSec}s @${x.startSec}${x.geral ? ` (nota ${x.geral.nota.toFixed(1)} tom ${x.geral.tone.toFixed(1)} inst ${x.geral.inst.toFixed(3)})` : ''}`).join(' | '));
}
