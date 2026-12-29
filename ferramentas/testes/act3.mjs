// Ativações (ecrã "a moer") fora do moinho, por minuto, e reação/erros nas moagens reais. Variantes em JSON nos argumentos.
import fs from 'node:fs';
const D = await import(process.env.DSP || '/home/user/cronometro-moinho/dsp.js');
const dir = '/home/user/cronometro-moinho-dados';
const fp = JSON.parse(fs.readFileSync(`${dir}/impressao-digital.json`, 'utf8'));
const files = fs.readdirSync(`${dir}/gravacoes`, { recursive: true }).filter((f) => f.endsWith('.wav')).sort();
const recs = [];
for (const f of files) {
  const meta = JSON.parse(fs.readFileSync(`${dir}/gravacoes/${f.replace('.wav', '.json')}`, 'utf8'));
  const noise = ['ruido', 'maquina'].includes(meta.label) || meta.verdict === 'nao_moinho' || (meta.label === 'medicao' && !meta.detection?.detected);
  const truth = noise ? null : meta.marks?.length ? meta.marks[0] : meta.label === 'medicao' && meta.detection?.detected ? [meta.detection.startSec, meta.detection.endSec] : null;
  if (!noise && !truth) continue;
  const { samples, sampleRate: sr } = D.decodeWav(new Uint8Array(fs.readFileSync(`${dir}/gravacoes/${f}`)).buffer);
  recs.push({ id: meta.id.slice(0, 15), sr, frames: D.analyzeSamples(samples, sr).frames, truth });
}
const variants = process.argv.slice(2).map((x) => JSON.parse(x));
for (const p of variants) {
  const durs = []; let acts = 0, noiseSec = 0, conf = 0, falseDet = 0, missed = 0; const lat = [], errS = [], errE = [], bad = [], fd = [], flick = [];
  for (const r of recs) {
    const hop = D.HOP / r.sr;
    let det = new D.Detector(r.sr, fp, { ...p, timeoutSec: 1e9 }), base = 0, pendAt = null, hit = null;
    r.frames.forEach((fr, i) => {
      det.push(fr);
      const t = D.frameTime(i, r.sr);
      const near = r.truth && t > r.truth[0] - 0.8 && t < r.truth[1] + 0.8;
      if (!near) noiseSec += hop;
      const showing = det.showing ? det.showing() : (det.pending() || det.state === 'moer');
      if (showing && pendAt == null) { pendAt = t; if (!near) acts++; }
      if (!showing && pendAt != null && !(r.truth && pendAt > r.truth[0] - 0.8 && pendAt < r.truth[1] + 0.8)) durs.push(t - pendAt);
      if (!showing) pendAt = null;
      if (det.state === 'moer' && det._c == null) { det._c = t; if (!near) conf++; }
      if (det.state === 'fim') {
        const res = det.result(); const s = res.startSec + base * hop, e = res.endSec + base * hop;
        if (r.truth && e > r.truth[0] && s < r.truth[1]) { hit = { s, e, shown: det._shown }; }
        else { falseDet++; fd.push(`${r.id}@${s.toFixed(1)}:${res.totalSec.toFixed(1)}`); }
        base = i + 1; det = new D.Detector(r.sr, fp, { ...p, timeoutSec: 1e9 }); pendAt = null;
      }
      if (showing && det._shown == null && r.truth && near) det._shown = t;
      if (!showing && det._shown != null && det.state === 'moer' && r.truth && t > r.truth[0] + 0.5 && t < r.truth[1] - 0.3 && !det._flick) { det._flick = 1; flick.push(r.id + '@' + t.toFixed(1)); }
    });
    if (det.state === 'moer') { const res = det.result(); const s = res.startSec + base * hop, e = res.endSec + base * hop; if (r.truth && e > r.truth[0] && s < r.truth[1]) hit = { s, e, shown: det._shown }; }
    if (r.truth) {
      if (!hit) { missed++; bad.push(`${r.id}:falhado`); continue; }
      errS.push(hit.s - r.truth[0]); errE.push(hit.e - r.truth[1]);
      if (hit.shown != null) lat.push(hit.shown - r.truth[0]);
      if (Math.abs(hit.s - r.truth[0]) > 0.3 || Math.abs(hit.e - r.truth[1]) > 0.3) bad.push(`${r.id}:${(hit.s - r.truth[0]).toFixed(2)}/${(hit.e - r.truth[1]).toFixed(2)}`);
    }
  }
  const Q = (a, q) => D.percentile(a, q).toFixed(2);
  const cnt = (d) => durs.filter((x) => x >= d).length;
  console.log('  tempo total de "a moer" falso', durs.reduce((s, x) => s + x, 0).toFixed(1), 's | >=2 s', cnt(2), '| >=3 s', cnt(3), '| duração das ativações falsas: n', durs.length, '>=0,06', cnt(0.06), '>=0,1', cnt(0.1), '>=0,15', cnt(0.15), '>=0,2', cnt(0.2), '>=0,3', cnt(0.3), '>=0,5', cnt(0.5), '>=1', cnt(1));
  console.log(JSON.stringify(p), `\n  ativações fora do moinho: ${acts} (${(acts / noiseSec * 60).toFixed(1)}/min em ${(noiseSec / 60).toFixed(1)} min) | confirmadas ${conf} | deteções falsas ${falseDet} ${fd.join(' ')}\n  moagens: falhadas ${missed} | ecrã depois do início: mediana ${Q(lat, 50)} p95 ${Q(lat, 95)} máx ${Q(lat, 100)} | erro início ${Q(errS, 50)} [${Q(errS, 0)}, ${Q(errS, 100)}] fim ${Q(errE, 50)} [${Q(errE, 0)}, ${Q(errE, 100)}]\n  fora de ±0,3 s: ${bad.join(' ')}\n  ecrã a piscar a meio de moagens: ${flick.length} ${flick.join(' ')}`);
}
