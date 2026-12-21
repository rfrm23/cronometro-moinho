// enxaguamento de 15/12 14:08 (18-32 s) e depois o café de 15/12 10:22, ambos +3 dB (telemóvel mais perto)
import fs from 'node:fs';
import { execSync } from 'node:child_process';
const D = await import('/home/user/cronometro-moinho/dsp.js');
const f = (id) => execSync(`find /home/user/cronometro-moinho-dados/gravacoes -name "*${id}*.wav"`).toString().trim();
const a = D.decodeWav(new Uint8Array(fs.readFileSync(f('140817'))).buffer).samples.subarray(18 * 48000, 32 * 48000);
const b = D.decodeWav(new Uint8Array(fs.readFileSync(f('102218'))).buffer).samples;
const k = 10 ** (3 / 20), x = new Float32Array(a.length + b.length);
x.set(a); x.set(b, a.length);
for (let i = 0; i < x.length; i++) x[i] = Math.max(-1, Math.min(1, x[i] * k));
fs.writeFileSync(process.argv[2], Buffer.from(D.encodeWav(x, 48000)));
console.log((x.length / 48000).toFixed(1), 's');
