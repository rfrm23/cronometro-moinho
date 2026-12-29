// Onde está a energia da tosse/porta e do moinho, por faixas de frequência (% do total 100 Hz-16 kHz)
import fs from 'node:fs';
import { execSync } from 'node:child_process';
const D = await import('/home/user/cronometro-moinho/dsp.js');
const load = (id) => D.decodeWav(new Uint8Array(fs.readFileSync(execSync(`find /home/user/cronometro-moinho-dados/gravacoes -name "*${id}*.wav"`).toString().trim())).buffer).samples;
const bands = [[100, 300], [300, 1000], [1000, 2800], [2800, 4000], [4000, 6000], [6000, 16000]];
function prof(x, a, b) { const an = new D.Analyzer(48000), acc = new Float64Array(bands.length); let n = 0; for (let o = a; o + 2048 <= b; o += 1024) { an.frame(x, o, false); const pw = an.pw, hz = 48000 / 2048; bands.forEach(([lo, hi], j) => { for (let k = Math.ceil(lo / hz); k < hi / hz; k++) acc[j] += pw[k]; }); n++; } const tot = acc.reduce((s, v) => s + v, 0); return { pct: Array.from(acc, (v) => (100 * v) / tot), lvl: 10 * Math.log10(tot / n) }; }
const cou = load('093813'), rms = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return s / (b - a); };
// os 6 momentos mais fortes (1 s) da gravação de tosse/porta
const tops = []; for (let o = 0; o + 48000 <= cou.length; o += 4800) tops.push([rms(cou, o, o + 48000), o]); tops.sort((a, b) => b[0] - a[0]);
const pick = []; for (const [, o] of tops) if (pick.every((p) => Math.abs(p - o) > 72000)) { pick.push(o); if (pick.length === 6) break; }
const g = load('102218');
const show = (nm, p) => console.log(nm.padEnd(22), p.pct.map((v, j) => `${bands[j][0]}-${bands[j][1]} Hz ${v.toFixed(0).padStart(3)}%`).join(' | '), `| nível ${p.lvl.toFixed(1)} dB`);
show('moinho (café)', prof(g, Math.round(5 * 48000), Math.round(14 * 48000)));
pick.sort((a, b) => a - b).forEach((o) => show(`tosse/porta @${(o / 48000).toFixed(1)} s`, prof(cou, o, o + 48000)));
