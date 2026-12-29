// Regressão sobre todas as gravações reais, contra a referência (ref.json).
// Uso: node reg.mjs dspA.mjs[:{"p":1}] dspB.mjs[:{...}] ...   (V=1 lista as diferenças por gravação)
import fs from 'node:fs';
import path from 'node:path';
const DATA = '/home/user/cronometro-moinho-dados';
const REF = JSON.parse(fs.readFileSync('/tmp/claude-0/s/696253330909/scratchpad/ref/ref.json', 'utf8'));
const fp = JSON.parse(fs.readFileSync(`${DATA}/impressao-digital.json`, 'utf8'));
const files = fs.readdirSync(`${DATA}/gravacoes`, { recursive: true }).filter((f) => f.endsWith('.wav')).sort();
const cfgs = process.argv.slice(2).map((a) => { const k = a.indexOf(':'); return k < 0 ? { mod: a, P: {} } : { mod: a.slice(0, k), P: JSON.parse(a.slice(k + 1)) }; });
const mods = {};
for (const c of cfgs) mods[c.mod] ??= await import(path.resolve(c.mod));
const rows = cfgs.map(() => []);
const cache = {};
for (const f of files) {
  const id = path.basename(f).slice(0, 15);
  const R = REF[id];
  if (!R) continue;
  const buf = new Uint8Array(fs.readFileSync(`${DATA}/gravacoes/${f}`)).buffer;
  cfgs.forEach((c, ci) => {
    const D = mods[c.mod];
    const key = c.mod;
    if (!cache[key]) { const { samples, sampleRate } = D.decodeWav(buf); cache[key] = D.analyzeSamples(samples, sampleRate).frames; }
    const det = new D.Detector(D.RATE, fp, { ...c.P, timeoutSec: 1e9 });
    for (const fr of cache[key]) { det.push(fr); if (det.state === 'fim') break; }
    const r = det.result();
    rows[ci].push({ id, R, r, ign: det.ignored.map((x) => `${x.why} ${x.totalSec}s@${x.startSec}`) });
  });
  for (const k in cache) delete cache[k];
}
const lab = (c) => path.basename(c.mod) + (Object.keys(c.P).length ? ' ' + JSON.stringify(c.P) : '');
cfgs.forEach((c, ci) => {
  let ok = 0, ok1 = 0, miss = 0, fa = 0, bad = 0, n = 0, nq = 0; const eS = [], eE = [], lines = [];
  for (const { id, R, r } of rows[ci]) {
    if (R.kind === 'ruido') { nq++; if (r.detected) { fa++; lines.push(`${id} FALSO ${r.totalSec}s @${r.startSec}`); } continue; }
    n++;
    if (!r.detected || r.endSec < R.start || r.startSec > R.end) { miss++; lines.push(`${id} FALHADO ${r.detected ? r.startSec + '-' + r.endSec : ''}`); continue; }
    const ds = r.startSec - R.start, de = r.endSec - R.end;
    eS.push(Math.abs(ds)); eE.push(Math.abs(de));
    if (Math.abs(ds) <= 0.35 && Math.abs(de) <= 0.35) { ok++; if (Math.abs(ds) <= 0.15 && Math.abs(de) <= 0.15) ok1++; }
    else { bad++; lines.push(`${id} ERRO Δi ${ds.toFixed(2)} Δf ${de.toFixed(2)} (${r.startSec}-${r.endSec} ref ${R.start}-${R.end})`); }
  }
  const P = (a, p) => mods[c.mod].percentile(a, p).toFixed(2);
  console.log(`== ${lab(c)}\n  moagens ${n}: certas (±0,35 s) ${ok}, das quais ±0,15 s ${ok1} | erradas ${bad} | falhadas ${miss} | sem moagem ${nq}: falsas ${fa}\n  |erro início| mediana ${P(eS, 50)} p90 ${P(eS, 90)} | |erro fim| mediana ${P(eE, 50)} p90 ${P(eE, 90)}`);
  if (process.env.V) for (const l of lines) console.log('   ', l);
});
if (cfgs.length > 1) {
  console.log('\n== diferenças face à 1.ª configuração (>0,05 s no início/fim/total ou café/vazio >0,3 s)');
  rows[0].forEach((a, k) => {
    const outs = rows.slice(1).map((rw) => rw[k].r);
    const ch = outs.some((b) => a.r.detected !== b.detected || (b.detected && (Math.abs(a.r.startSec - b.startSec) > 0.05 || Math.abs(a.r.endSec - b.endSec) > 0.05 || Math.abs(a.r.cafeSec - b.cafeSec) > 0.3)));
    if (!ch) return;
    const f = (r) => r.detected ? `${r.startSec}-${r.endSec} (${r.totalSec.toFixed(2)} c${r.cafeSec.toFixed(1)} v${r.vazioSec.toFixed(1)})${r.salvaged ? ' salvo' : ''}${r.endHow === 'queda' ? ' queda' : ''}` : 'nada';
    console.log(`  ${a.id} ${a.R.kind === 'ruido' ? 'ruído' : `ref ${a.R.start}-${a.R.end}`} | ${[a.r, ...outs].map(f).join(' | ')}`);
  });
}
