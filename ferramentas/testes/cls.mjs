// node cls.mjs <id> dsp : classes por janela do resultado (c/v), em linha, 10 janelas por bloco
import fs from 'node:fs';
import path from 'node:path';
const [id, m] = process.argv.slice(2);
const DATA = '/home/user/cronometro-moinho-dados';
const fp = JSON.parse(fs.readFileSync(`${DATA}/impressao-digital.json`, 'utf8'));
const f = fs.readdirSync(`${DATA}/gravacoes`, { recursive: true }).find((x) => x.includes(id) && x.endsWith('.wav'));
const D = await import(path.resolve(m));
const { samples } = D.decodeWav(new Uint8Array(fs.readFileSync(`${DATA}/gravacoes/${f}`)).buffer);
const { frames } = D.analyzeSamples(samples, D.RATE);
const det = new D.Detector(D.RATE, fp, { timeoutSec: 1e9 });
for (const fr of frames) { det.push(fr); if (det.state === 'fim') break; }
const r = det.result();
const cl = det.classes ? det.classes(det.startFrame, det.endFrame) : [];
console.log(JSON.stringify(r));
let line = '';
cl.forEach((c, k) => { if (k % 47 === 0) line += `\n${(r.startSec + k * det.hopSec).toFixed(1).padStart(5)} `; line += c === 'cafe' ? 'c' : 'v'; });
console.log(line);
const lg = Math.round(0.256 / det.hopSec);
console.log('tom (cada 0,25 s):', Array.from({ length: Math.floor(cl.length / 12) }, (_, q) => det.mtv[Math.min(det.endFrame, det.startFrame + q * 12 + lg)]?.toFixed(0)).join(' '));
console.log('forma (cada 0,25 s):', Array.from({ length: Math.floor(cl.length / 12) }, (_, q) => det.frameDiff[det.startFrame + q * 12]?.toFixed(1)).join(' '));
