// Avaliação contínua: a nota calculada só com o que já se ouviu do troço (blocos de ~0,26 s desde o início + 0,3 s).
import fs from 'node:fs';
const { ev, rob } = JSON.parse(fs.readFileSync('blocos.json', 'utf8'));
const pct = (a, p) => { const v = a.slice().sort((x, y) => x - y), i = (p / 100) * (v.length - 1), lo = Math.floor(i), hi = Math.ceil(i); return v[lo] + (v[hi] - v[lo]) * (i - lo); };
const K = 26.5, MIN = -20.2, BS = 12 * 1024 / 48000;
const run = (b, k) => pct(b.tone.slice(0, k), 50) - K * pct(b.inst.slice(0, k - 1), 20);
const tOf = (k) => 0.3 + k * BS;
for (const k0 of [3, 4, 5, 6, 8]) {
  const flick = (b) => { for (let k = k0; k <= b.tone.length; k++) if (b.inst.slice(0, k - 1).length >= 2 && run(b, k) < MIN) return tOf(k); return null; };
  const g = ev.filter((e) => e.kind === 'moinho'), o = ev.filter((e) => e.kind === 'outro');
  const gF = g.filter((e) => flick(e.b) != null);
  const rv = Object.fromEntries(Object.entries(rob).map(([v, a]) => [v, a.filter((r) => flick(r.b) != null).length]));
  const oF = o.map((e) => flick(e.b)).filter((t) => t != null).sort((a, b) => a - b);
  const oFin = o.filter((e) => run(e.b, e.b.tone.length) < MIN).length;
  console.log(`a partir de ${tOf(k0).toFixed(2)} s: moinhos com a nota abaixo em algum momento ${gF.length}/${g.length}${gF.length ? ' (' + gF.map((e) => e.id.slice(4) + '@' + flick(e.b).toFixed(1) + 's').join(' ') + ')' : ''} | variantes ${Object.entries(rv).map(([v, n]) => v + ' ' + n).join(', ')} | outros apanhados ${oF.length}/${o.length} (no fim: ${oFin}), quando: mediana ${oF.length ? pct(oF, 50).toFixed(1) : '-'} s, máx ${oF.length ? oF.at(-1).toFixed(1) : '-'} s`);
}
// duração dos outros (para comparar com o momento em que seriam apanhados)
const o = ev.filter((e) => e.kind === 'outro'); console.log('duração dos outros sons: mediana', pct(o.map((e) => e.t1 - e.t0), 50).toFixed(1), 's');
