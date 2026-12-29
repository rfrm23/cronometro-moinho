import fs from 'node:fs';
import path from 'node:path';
const [id, g, t0, t1, ...mods] = process.argv.slice(2);
const DATA = '/home/user/cronometro-moinho-dados';
const fp = JSON.parse(fs.readFileSync(`${DATA}/impressao-digital.json`, 'utf8'));
const f = fs.readdirSync(`${DATA}/gravacoes`, { recursive: true }).find((x) => x.includes(id) && x.endsWith('.wav'));
const rows = {};
for (const m of mods) {
  const D = await import(path.resolve(m));
  const { samples } = D.decodeWav(new Uint8Array(fs.readFileSync(`${DATA}/gravacoes/${f}`)).buffer);
  const k = 10 ** (+g / 20);
  const { frames } = D.analyzeSamples(samples.map((v) => v * k), D.RATE);
  const det = new D.Detector(D.RATE, fp, { timeoutSec: 1e9, cutDb: null });
  for (const fr of frames) {
    const r = det.push(fr);
    if (r.t >= +t0 && r.t <= +t1) (rows[r.i] ??= { t: r.t.toFixed(2) })[path.basename(m)] = `${r.on ? 'on ' : '-- '}${r.score.toFixed(2)} ${r.state} lh${det.lastHigh} lo${det.lastOn} st${det.startFrame}`;
    if (det.state === 'fim') break;
  }
}
for (const r of Object.values(rows)) console.log(Object.values(r).join(' | '));
