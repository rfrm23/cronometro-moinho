// node gain.mjs <id> <dB> dsp1 [dsp2...] : corre a gravação com ganho (só ganhos positivos, ou negativos sem repor fundo)
import fs from 'node:fs';
import path from 'node:path';
const [id, g, ...mods] = process.argv.slice(2);
const DATA = '/home/user/cronometro-moinho-dados';
const fp = JSON.parse(fs.readFileSync(`${DATA}/impressao-digital.json`, 'utf8'));
const f = fs.readdirSync(`${DATA}/gravacoes`, { recursive: true }).find((x) => x.includes(id) && x.endsWith('.wav'));
for (const m of mods) {
  const D = await import(path.resolve(m));
  const { samples } = D.decodeWav(new Uint8Array(fs.readFileSync(`${DATA}/gravacoes/${f}`)).buffer);
  const k = 10 ** (+g / 20);
  const { frames } = D.analyzeSamples(samples.map((v) => v * k), D.RATE);
  const det = new D.Detector(D.RATE, fp, { timeoutSec: 1e9 });
  for (const fr of frames) { det.push(fr); if (det.state === 'fim') break; }
  const r = det.result();
  console.log(path.basename(m), JSON.stringify(r), '| ign', det.ignored.map((x) => `${x.why} ${x.totalSec}@${x.startSec}`).join(', '));
}
