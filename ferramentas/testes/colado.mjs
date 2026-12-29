// Moagem + som da máquina colado logo a seguir (enxaguamento real), D dB abaixo da moagem.
// Uso: node colado.mjs dspA.mjs dspB.mjs ...
import fs from 'node:fs';
import path from 'node:path';
const DATA = '/home/user/cronometro-moinho-dados';
const REF = JSON.parse(fs.readFileSync('/tmp/claude-0/s/696253330909/scratchpad/ref/ref.json', 'utf8'));
const LAB = JSON.parse(fs.readFileSync('/tmp/claude-0/s/696253330909/scratchpad/cv/labels.json', 'utf8'));
const fp = JSON.parse(fs.readFileSync(`${DATA}/impressao-digital.json`, 'utf8'));
const all = fs.readdirSync(`${DATA}/gravacoes`, { recursive: true }).filter((f) => f.endsWith('.wav'));
const mods = process.argv.slice(2);
const D0 = await import(path.resolve(mods[mods.length - 1]));
const load = (id) => D0.decodeWav(new Uint8Array(fs.readFileSync(`${DATA}/gravacoes/${all.find((f) => f.includes(id))}`)).buffer).samples;
const lvlOf = (x, a, b) => { const fr = D0.analyzeSamples(x.subarray(Math.round(a * 48000), Math.round(b * 48000)), 48000).frames; return D0.median(fr.map((f) => f.level)); };
const SEGS = [['20261215-121401', 25.09, 6.12], ['20261215-121500', 24.34, 5.8], ['20261215-121946', 19.46, 3.82]].map(([id, t, d]) => { const x = load(id); const s = x.slice(Math.round(t * 48000), Math.round((t + d) * 48000)); return { id, s, lv: lvlOf(x, t, t + d) }; });
const grinds = Object.entries(LAB).filter(([, v]) => v[0] === 'c' && v[1] === 'perto').map(([id]) => id);
const DB = (process.env.DB || '3,6').split(',').map(Number);
const stat = {};
for (const id of grinds) {
  const R = REF[id], x0 = load(id), lg = lvlOf(x0, R.start + 0.5, R.end - 0.3);
  for (const seg of SEGS) for (const d of DB) {
    const n = Math.max(x0.length, Math.round((R.end + 0.5) * 48000) + seg.s.length);
    const x = new Float32Array(n); x.set(x0);
    const k = 10 ** ((lg - d - seg.lv) / 20), o = Math.round((R.end - 0.1) * 48000);
    for (let i = 0; i < seg.s.length; i++) { const fade = Math.min(1, i / 480); x[o + i] += seg.s[i] * k * fade; }
    let frames = null;
    for (const m of mods) {
      const D = await import(path.resolve(m));
      frames ??= D0.analyzeSamples(x, D0.RATE).frames;
      const det = new D.Detector(D.RATE, fp, { timeoutSec: 1e9 });
      for (const fr of frames) { det.push(fr); if (det.state === 'fim') break; }
      const r = det.result(), key = `${path.basename(m)} ${d} dB`;
      const s = (stat[key] ??= { ok: 0, tarde: 0, perdida: 0, outro: 0, salvo: 0, n: 0 });
      s.n++;
      if (!r.detected || r.endSec < R.start || r.startSec > R.end) s.perdida++;
      else if (Math.abs(r.startSec - R.start) <= 0.35 && Math.abs(r.endSec - R.end) <= 0.35) { s.ok++; if (r.salvaged) s.salvo++; }
      else if (r.endSec > R.end + 0.35 && Math.abs(r.startSec - R.start) <= 0.35) s.tarde++;
      else s.outro++;
    }
  }
}
for (const [k, s] of Object.entries(stat)) console.log(`${k.padEnd(22)} certas ${s.ok}/${s.n} (das quais com a parte boa recuperada ${s.salvo}) | parou tarde ${s.tarde} | perdida ${s.perdida} | outro ${s.outro}`);
