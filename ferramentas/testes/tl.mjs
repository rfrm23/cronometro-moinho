// Linha do tempo do detetor: a cada STEP s, volume, semelhança, presença, graves, pulsação, estado, classe
import fs from 'node:fs';
import path from 'node:path';
const D = await import(process.env.DSP || '/home/user/cronometro-moinho/dsp.js');
const DATA = '/home/user/cronometro-moinho-dados';
const fp = JSON.parse(fs.readFileSync(`${DATA}/impressao-digital.json`, 'utf8'));
const all = fs.readdirSync(`${DATA}/gravacoes`, { recursive: true }).filter((f) => f.endsWith('.wav')).map((f) => path.join(DATA, 'gravacoes', f));
const [id, from = 0, to = 1e9] = process.argv.slice(2);
const f = all.find((x) => x.includes(id));
const { samples, sampleRate } = D.decodeWav(new Uint8Array(fs.readFileSync(f)).buffer);
const { frames } = D.analyzeSamples(samples, sampleRate);
const det = new D.Detector(D.RATE, fp);
const STEP = +(process.env.STEP || 0.25), h = det.hopSec;
const rows = [];
let acc = [];
for (const fr of frames) {
  det.push(fr);
  const i = det.i;
  acc.push({ lv: det.lv[i], raw: det.raw[i], pres: det.pres[i], low: det.low[i], pulse: det.pulse[i], diff: det.frameDiff[i], on: det.frameOn[i], st: det.state });
  const t = D.frameTime(i, D.RATE);
  if (acc.length >= Math.round(STEP / h)) {
    const avg = (k) => { const v = acc.map((a) => a[k]).filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN; };
    if (t >= from && t <= to) rows.push(`${t.toFixed(2).padStart(6)} lv ${avg('lv').toFixed(1).padStart(6)} sim ${avg('raw').toFixed(2)} pres ${avg('pres').toFixed(2)} low ${avg('low').toFixed(1).padStart(5)} pul ${avg('pulse').toFixed(1).padStart(4)} diff ${avg('diff').toFixed(2).padStart(5)} on ${acc.filter((a) => a.on).length}/${acc.length} ${det.state}`);
    acc = [];
  }
  if (det.state === 'fim' && !process.env.NOBREAK) break;
}
console.log(rows.join('\n'));
console.log('ignorados', JSON.stringify(det.ignored));
const r = det.result(); console.log('resultado', JSON.stringify({ s: r.startSec, e: r.endSec, t: r.totalSec, c: r.cafeSec, v: r.vazioSec }));
