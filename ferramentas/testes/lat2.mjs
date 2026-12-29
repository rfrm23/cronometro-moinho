// Mede quando o ecrã reage ao arranque e à paragem do moinho, nas gravações reais.
// Uso: node ferramentas/latencia.mjs ../cronometro-moinho-dados
import fs from 'node:fs';
import path from 'node:path';
const D = await import(process.env.DSP);
const dir = process.argv[2];
const fp = JSON.parse(fs.readFileSync(path.join(dir, 'impressao-digital.json'), 'utf8'));
const files = fs.readdirSync(path.join(dir, 'gravacoes'), { recursive: true }).filter((f) => f.endsWith('.wav')).sort();
const A = [], B = [], C = [], E = [];
console.log('gravação            som começa | ecrã "a moer" | confirmado | medido início | som acaba(*) | ecrã resultado | medido fim');
for (const f of files) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'gravacoes', f.replace('.wav', '.json')), 'utf8'));
  if (!['cafe', 'misto', 'vazio', 'medicao'].includes(meta.label)) continue;
  const { samples, sampleRate: sr } = D.decodeWav(new Uint8Array(fs.readFileSync(path.join(dir, 'gravacoes', f))).buffer);
  const { frames } = D.analyzeSamples(samples, sr);
  const det = new D.Detector(sr, fp);
  let prov = null, conf = null, fim = null, stop = null;
  frames.forEach((fr, i) => {
    if (fim != null) return;
    det.push(fr);
    const avail = (i * D.HOP + D.FFT_SIZE) / sr + 0.021; // + ~21 ms do bloco do microfone
    if ((det.pending() || det.state === 'moer') && prov == null) prov = avail;
    if (!det.pending() && det.state === 'escuta') prov = null;
    if (det.state === 'moer' && conf == null) conf = avail;
    if (det.state === 'fim') fim = avail;
    if ((det.state === 'fim' || det.confirming?.()) && stop == null) stop = avail;
  });
  const res = det.result();
  if (!res.detected) continue;
  // som começa: primeira janela, perto do início medido, com volume 10 dB acima do fundo antes dele
  const hop = D.HOP / sr, i0 = Math.round(res.startSec / hop);
  const pre = frames.slice(Math.max(0, i0 - 40), Math.max(1, i0 - 10)).map((x) => x.level);
  const bgl = D.median(pre);
  let k = Math.max(0, i0 - 15); while (k < frames.length && frames[k].level < bgl + 10) k++;
  const onset = D.frameTime(k, sr) - hop / 2;
  const fmt = (x) => (x == null ? '   –  ' : x.toFixed(2).padStart(6));
  A.push(prov - onset); B.push(conf - onset); if (fim) C.push(fim - res.endSec); if (stop) E.push(stop - res.endSec);
  console.log(`${meta.id.slice(9).padEnd(20)}${fmt(onset)} | ${fmt(prov)} (+${(prov - onset).toFixed(2)}) | ${fmt(conf)} | ${fmt(res.startSec)} | ${fmt(res.endSec)} | ${fmt(fim)} (+${fim ? (fim - res.endSec).toFixed(2) : '–'}) | ${res.totalSec.toFixed(2)} s`);
}
const P = (a) => `mediana ${D.median(a).toFixed(2)} s, máx ${Math.max(...a).toFixed(2)} s`;
console.log(`\necrã "a moer" depois do som: ${P(A)}\nconfirmação: ${P(B)}\nresultado depois do fim medido: ${P(C)}\ntempo parado no ecrã depois do fim medido: ${P(E)}`);
