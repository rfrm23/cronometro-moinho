// Ecrã: segundos com a classe errada enquanto mostra "a moer" (moagens rotuladas). Uso: node ecra.mjs dsp...
import fs from 'node:fs';
import path from 'node:path';
const DATA = '/home/user/cronometro-moinho-dados';
const LAB = JSON.parse(fs.readFileSync('/tmp/claude-0/s/696253330909/scratchpad/cv/labels.json', 'utf8'));
const fp = JSON.parse(fs.readFileSync(`${DATA}/impressao-digital.json`, 'utf8'));
const files = fs.readdirSync(`${DATA}/gravacoes`, { recursive: true }).filter((f) => f.endsWith('.wav') && LAB[path.basename(f).slice(0, 15)]).sort();
const mods = process.argv.slice(2);
const DL = await import(path.resolve(mods[mods.length - 1]));
const out = mods.map(() => ({}));
for (const f of files) {
  const id = path.basename(f).slice(0, 15), [y, far] = LAB[id], cat = `${y}-${far}`;
  const { samples } = DL.decodeWav(new Uint8Array(fs.readFileSync(`${DATA}/gravacoes/${f}`)).buffer);
  const frames = DL.analyzeSamples(samples, DL.RATE).frames;
  for (const [mi, m] of mods.entries()) {
    const D = await import(path.resolve(m));
    const det = new D.Detector(D.RATE, fp, { timeoutSec: 1e9 });
    let wrong = 0, first = 0, tot = 0, t0 = null;
    for (const fr of frames) {
      const r = det.push(fr);
      if (det.state === 'moer' || det.pending()) {
        const c = r.cls || det.frameCls.slice(-30).filter(Boolean).pop();
        if (t0 == null) t0 = det.i;
        tot++;
        if (c === 'cafe' || c === 'vazio') { if ((c === 'vazio') !== (y === 'v')) { wrong++; if ((det.i - t0) * det.hopSec < 1.5) first++; } }
      } else if (det.state === 'escuta') t0 = null;
      if (det.state === 'fim') break;
    }
    const o = (out[mi][cat] ??= { w: 0, f: 0, t: 0 });
    o.w += wrong * det.hopSec; o.f += first * det.hopSec; o.t += tot * det.hopSec;
  }
}
mods.forEach((m, mi) => console.log(path.basename(m).padEnd(16), Object.entries(out[mi]).map(([k, o]) => `${k} ${o.w.toFixed(1)}/${o.t.toFixed(0)} s (1,5 s iniciais: ${o.f.toFixed(1)})`).join(' | ')));
