import fs from 'node:fs';
const { bands, ev, rob } = JSON.parse(fs.readFileSync('blocos4.json', 'utf8'));
const pct = (a, p) => { const v = a.slice().sort((x, y) => x - y), i = (p / 100) * (v.length - 1), lo = Math.floor(i), hi = Math.ceil(i); return v[lo] + (v[hi] - v[lo]) * (i - lo); };
function feat(B, bi, P) {
  const tone = B.map((b) => 10 * Math.log10(b.hi / b.lo)), inst = [];
  for (let k = 0; k + 1 < B.length; k++) { const a = B[k].es[bi], c = B[k + 1].es[bi], n = a[0] + c[0], s1 = a[1] + c[1], s2 = a[2] + c[2], m = s1 / n; inst.push(Math.sqrt(Math.max(0, s2 / n - m * m)) / m); }
  if (tone.length < 3 || inst.length < 2) return null;
  return [pct(tone, 50), pct(inst, P)];
}
function fit(X, y, wpos = 3, lam = 0.05, it = 3000, lr = 0.1) { const d = X[0].length; let w = new Array(d).fill(0), b = 0; for (let t = 0; t < it; t++) { const gw = new Array(d).fill(0); let gb = 0, ws = 0; for (let i = 0; i < X.length; i++) { const z = b + X[i].reduce((s, v, j) => s + v * w[j], 0), p = 1 / (1 + Math.exp(-z)), c = y[i] ? wpos : 1; for (let j = 0; j < d; j++) gw[j] += c * (p - y[i]) * X[i][j]; gb += c * (p - y[i]); ws += c; } for (let j = 0; j < d; j++) w[j] -= lr * (gw[j] / ws + lam * w[j]); b -= lr * gb / ws; } return { w, b }; }
function train(items) { const X = items.map((e) => e.f), mu = [0, 1].map((j) => X.reduce((s, x) => s + x[j], 0) / X.length), sd = [0, 1].map((j) => Math.sqrt(X.reduce((s, x) => s + (x[j] - mu[j]) ** 2, 0) / X.length)); const m = fit(X.map((x) => x.map((v, j) => (v - mu[j]) / sd[j])), items.map((e) => (e.kind === 'moinho' ? 1 : 0))); const a1 = m.w[0] / sd[0], K = -(m.w[1] / sd[1]) / a1, nota = (x) => x[0] - K * x[1]; return { K, min: Math.min(...items.filter((e) => e.kind === 'moinho').map((e) => nota(e.f))) - 0.5 / a1, nota }; }
const days = [...new Set(ev.map((e) => e.day))];
for (const P of [20, 50]) for (let bi = 0; bi < bands.length; bi++) {
  const items = ev.map((e) => ({ ...e, f: feat(e.b, bi, P) })).filter((e) => e.f);
  let fn = 0, fpos = 0; for (const d of days) { const t = train(items.filter((e) => e.day !== d)); for (const e of items.filter((e) => e.day === d)) { const k = t.nota(e.f) >= t.min; if (e.kind === 'moinho' && !k) fn++; if (e.kind === 'outro' && k) fpos++; } }
  const T = train(items);
  const fin = Object.entries(rob).map(([v, a]) => [v, a.filter((r) => { const f = feat(r.b, bi, P); return f && T.nota(f) < T.min; }).length]);
  const runFlag = (B) => { for (let k = 10; k <= B.length; k++) { const f = feat(B.slice(0, k), bi, P); if (f && T.nota(f) < T.min) return true; } return false; };
  const gRun = items.filter((e) => e.kind === 'moinho' && runFlag(e.b)).length, rRun = Object.entries(rob).map(([v, a]) => [v, a.filter((r) => runFlag(r.b)).length]);
  const oRun = items.filter((e) => e.kind === 'outro' && runFlag(e.b)).length;
  const sumF = fin.reduce((s, [, n]) => s + n, 0), sumR = rRun.reduce((s, [, n]) => s + n, 0);
  console.log(`estabilidade ${bands[bi][0]}-${bands[bi][1]} Hz, p${P}: no fim LODO perdidos ${fn}/80, outros aceites ${fpos}/45, perdidos c/ tosse etc. ${sumF} (${fin.filter(([, n]) => n).map(([v, n]) => v + ' ' + n).join(' ')}) | contínua a partir dos 3 s: cortados ${gRun}/80, c/ tosse etc. ${sumR} (${rRun.filter(([, n]) => n).map(([v, n]) => v + ' ' + n).join(' ')}), outros apanhados ${oRun}/45`);
}
