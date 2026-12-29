// Falsos positivos nas gravações sem moinho com o telemóvel mais perto (+dB) e mais longe (-dB, sem repor o fundo).
// Uso: node ruidoganho.mjs dspA.mjs dspB.mjs ...
import fs from 'node:fs';
import path from 'node:path';
const DATA = '/home/user/cronometro-moinho-dados';
const REF = JSON.parse(fs.readFileSync('/tmp/claude-0/s/696253330909/scratchpad/ref/ref.json', 'utf8'));
const fp = JSON.parse(fs.readFileSync(`${DATA}/impressao-digital.json`, 'utf8'));
const files = fs.readdirSync(`${DATA}/gravacoes`, { recursive: true }).filter((f) => f.endsWith('.wav') && REF[path.basename(f).slice(0, 15)]?.kind === 'ruido').sort();
const mods = process.argv.slice(2);
const G = (process.env.G || '-6,-3,0,3,6,9').split(',').map(Number);
const out = {};
for (const f of files) {
  const id = path.basename(f).slice(0, 15);
  const buf = new Uint8Array(fs.readFileSync(`${DATA}/gravacoes/${f}`)).buffer;
  for (const g of G) {
    let frames = null;
    for (const m of mods) {
      const D = await import(path.resolve(m));
      const DL = await import(path.resolve(mods[mods.length - 1]));
      if (!frames) { const { samples } = DL.decodeWav(buf); const k = 10 ** (g / 20); frames = DL.analyzeSamples(samples.map((v) => v * k), DL.RATE).frames; }
      const det = new D.Detector(D.RATE, fp, { timeoutSec: 1e9 });
      for (const fr of frames) { det.push(fr); if (det.state === 'fim') break; }
      const r = det.result();
      const k = `${path.basename(m)} ${g}`;
      out[k] ??= [];
      if (r.detected) out[k].push(`${id.slice(4)}:${r.totalSec.toFixed(1)}s@${r.startSec}${r.salvaged ? '(salvo)' : ''}`);
    }
  }
}
for (const m of mods) for (const g of G) { const k = `${path.basename(m)} ${g}`; console.log(`${k.padEnd(22)} falsos ${out[k].length}/${files.length} ${out[k].join(' ')}`); }
