import fs from 'node:fs';
const { ev, rob } = JSON.parse(fs.readFileSync('blocos.json', 'utf8'));
const pct = (a, p) => { const v = a.slice().sort((x, y) => x - y), i = (p / 100) * (v.length - 1), lo = Math.floor(i), hi = Math.ceil(i); return v[lo] + (v[hi] - v[lo]) * (i - lo); };
function fit(X, y, wpos = 3, lam = 0.05, it = 3000, lr = 0.1) { const d = X[0].length; let w = new Array(d).fill(0), b = 0; for (let t = 0; t < it; t++) { const gw = new Array(d).fill(0); let gb = 0, ws = 0; for (let i = 0; i < X.length; i++) { const z = b + X[i].reduce((s, v, j) => s + v * w[j], 0), p = 1 / (1 + Math.exp(-z)), c = y[i] ? wpos : 1; for (let j = 0; j < d; j++) gw[j] += c * (p - y[i]) * X[i][j]; gb += c * (p - y[i]); ws += c; } for (let j = 0; j < d; j++) w[j] -= lr * (gw[j] / ws + lam * w[j]); b -= lr * gb / ws; } return { w, b }; }
const days = [...new Set(ev.map((e) => e.day))];
const rows = [];
for (const pt of [50, 60, 70, 80]) for (const [wn, wk] of [['0,5 s', 'inst'], ['0,25 s', 'inst1']]) for (const pi of [20, 30, 40, 50]) for (const M of [0.5]) {
  const f = (b) => [pct(b.tone, pt), pct(b[wk], pi)];
  const X0 = ev.map((e) => f(e.b));
  const train = (idx) => { const tr = idx.map((i) => X0[i]), mu = [0, 1].map((j) => tr.reduce((s, x) => s + x[j], 0) / tr.length), sd = [0, 1].map((j) => Math.sqrt(tr.reduce((s, x) => s + (x[j] - mu[j]) ** 2, 0) / tr.length)); const m = fit(tr.map((x) => x.map((v, j) => (v - mu[j]) / sd[j])), idx.map((i) => (ev[i].kind === 'moinho' ? 1 : 0))); const a1 = m.w[0] / sd[0], K = -(m.w[1] / sd[1]) / a1, nota = (x) => x[0] - K * x[1]; const min = Math.min(...idx.filter((i) => ev[i].kind === 'moinho').map((i) => nota(X0[i]))) - M / a1; return { K, min, nota }; };
  let fn = 0, fpos = 0;
  for (const d of days) { const t = train(ev.map((_, i) => i).filter((i) => ev[i].day !== d)); ev.forEach((e, i) => { if (e.day !== d) return; const k = t.nota(X0[i]) >= t.min; if (e.kind === 'moinho' && !k) fn++; if (e.kind === 'outro' && k) fpos++; }); }
  const T = train(ev.map((_, i) => i));
  const rl = Object.fromEntries(Object.entries(rob).map(([v, arr]) => [v, arr.filter((r) => T.nota(f(r.b)) < T.min).length]));
  const marg = Math.min(...Object.values(rob).flat().map((r) => T.nota(f(r.b)))) - T.min;
  rows.push({ nm: `tom p${pt} | inst ${wn} p${pi}`, fn, fpos, rl, marg, K: T.K, min: T.min, oRej: ev.filter((e, i) => e.kind === 'outro' && T.nota(X0[i]) < T.min).length });
}
rows.sort((a, b) => a.fn - b.fn || Object.values(a.rl).reduce((s, v) => s + v, 0) - Object.values(b.rl).reduce((s, v) => s + v, 0) || a.fpos - b.fpos);
for (const r of rows.slice(0, 22)) console.log(`${r.nm.padEnd(26)} | LODO perdidos ${r.fn}/80, outros aceites ${String(r.fpos).padStart(2)}/45 | robustez perdidos ${Object.entries(r.rl).map(([v, n]) => v + ' ' + n).join(', ')} | folga mínima ${r.marg.toFixed(2)} | K ${r.K.toFixed(1)} limiar ${r.min.toFixed(2)}`);
