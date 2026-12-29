// Recolhe troços candidatos (>=3 s que chegam ao fim, aceites ou rejeitados por graves/forma/bomba) com o detetor v0.3.5,
// em cada gravação a vários ganhos (simula o telemóvel mais perto/longe). Rotula: moinho / outro / ambíguo.
import fs from 'node:fs';
import path from 'node:path';
const S = '/tmp/claude-0/-home-user/603a26c5-eb0c-5dcc-97dd-cb9e4905fbcb/scratchpad';
const D = await import(path.join(S, process.env.DSPF || 'dsp_v035.mjs'));
const PX = JSON.parse(process.env.P || '{}');
const dir = '/home/user/cronometro-moinho-dados';
const fp = JSON.parse(fs.readFileSync(path.join(dir, 'impressao-digital.json'), 'utf8'));
const files = fs.readdirSync(path.join(dir, 'gravacoes'), { recursive: true }).filter((f) => f.endsWith('.json')).sort();
const GAINS = (process.env.G || '-6,-3,0,3,6').split(',').map(Number);
const events = [];
for (const f of files) {
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'gravacoes', f), 'utf8'));
  const wavf = path.join(dir, 'gravacoes', f.replace('.json', '.wav'));
  if (!fs.existsSync(wavf)) continue;
  const id = m.id.slice(0, 15);
  if (id === '20261215-120615') continue; // gravação estragada (36 s de silêncio digital), posta de parte a pedido
  const noise = ['ruido', 'maquina'].includes(m.label) || m.verdict === 'nao_moinho' || (m.label === 'medicao' && m.verdict === 'certo' && !m.detection?.detected);
  const tr = m.marks?.length ? m.marks[0] : m.label === 'medicao' && m.detection?.detected && m.verdict !== 'nao_moinho' ? [m.detection.startSec, m.detection.endSec] : null;
  if (!noise && !tr) continue;
  const w = D.decodeWav(new Uint8Array(fs.readFileSync(wavf)).buffer);
  for (const G of GAINS) {
    const k = 10 ** (G / 20);
    const y = G === 0 ? w.samples : w.samples.map((v) => Math.max(-1, Math.min(1, v * k)));
    const det = new D.Detector(48000, fp, { timeoutSec: 1e9, ...PX });
    const segs = [];
    const ig = det.ignore.bind(det);
    det.ignore = (tot, why) => { if (tot >= 3) segs.push({ t0: D.frameTime(det.ownStart, 48000), t1: D.frameTime(det.ownStart, 48000) + tot, why }); return ig(tot, why); };
    for (const fr of D.analyzeSamples(y, 48000).frames) {
      det.push(fr);
      if (det.state === 'fim') { const r = det.result(); segs.push({ t0: r.startSec, t1: r.endSec, why: 'aceite' }); det.state = 'escuta'; }
    }
    for (const s of segs) {
      let kind;
      if (noise) kind = 'outro';
      else {
        const ov = Math.max(0, Math.min(s.t1, tr[1]) - Math.max(s.t0, tr[0])) / (s.t1 - s.t0);
        kind = ov > 0.5 ? 'moinho' : s.t1 < tr[0] - 0.5 || s.t0 > tr[1] + 1 ? 'outro' : 'ambiguo';
      }
      // junta ao mesmo acontecimento (mesma gravação, sobreposição grande)
      const ev = events.find((e) => e.id === id && Math.min(e.t1, s.t1) - Math.max(e.t0, s.t0) > 0.5 * Math.min(e.t1 - e.t0, s.t1 - s.t0));
      if (ev) { ev.gains[G] = s.why; if (G === 0) { ev.t0 = s.t0; ev.t1 = s.t1; } }
      else events.push({ id, file: wavf, label: m.label, kind, day: id.slice(0, 8), t0: s.t0, t1: s.t1, truth: tr, gains: { [G]: s.why } });
    }
  }
}
fs.writeFileSync(process.env.OUT || 'eventos.json', JSON.stringify(events, null, 0));
const cnt = (k) => events.filter((e) => e.kind === k).length;
console.log('acontecimentos', events.length, '| moinho', cnt('moinho'), '| outro', cnt('outro'), '| ambíguo', cnt('ambiguo'));
console.log('outros por dia:', Object.entries(events.filter((e) => e.kind === 'outro').reduce((a, e) => ((a[e.day] = (a[e.day] || 0) + 1), a), {})).map(([d, n]) => d.slice(4) + ':' + n).join(' '));
console.log('moinhos por dia:', Object.entries(events.filter((e) => e.kind === 'moinho').reduce((a, e) => ((a[e.day] = (a[e.day] || 0) + 1), a), {})).map(([d, n]) => d.slice(4) + ':' + n).join(' '));
console.log('outros que passam (aceites) em algum ganho:', events.filter((e) => e.kind === 'outro' && Object.values(e.gains).includes('aceite')).length);
