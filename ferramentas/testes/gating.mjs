import fs from 'node:fs';
const { ev, rob } = JSON.parse(fs.readFileSync('blocos3.json', 'utf8'));
const pct = (a, p) => { const v = a.slice().sort((x, y) => x - y), i = (p / 100) * (v.length - 1), lo = Math.floor(i), hi = Math.ceil(i); return v[lo] + (v[hi] - v[lo]) * (i - lo); };
function feat(B, gate) {
  const lv = B.map((b) => b[5]), ref = pct(lv, 50);
  const keep = B.map((b) => gate(b, ref));
  const tone = [], inst = [];
  B.forEach((b, k) => { if (keep[k]) tone.push(10 * Math.log10(b[1] / b[0])); });
  for (let k = 0; k + 1 < B.length; k++) { if (!keep[k] || !keep[k + 1]) continue; const n = B[k][2] + B[k + 1][2], s1 = B[k][3] + B[k + 1][3], s2 = B[k][4] + B[k + 1][4], m = s1 / n; inst.push(Math.sqrt(Math.max(0, s2 / n - m * m)) / m); }
  if (tone.length < 3 || inst.length < 2) return null;
  return [pct(tone, 50), pct(inst, 20)];
}
function fit(X, y, wpos = 3, lam = 0.05, it = 3000, lr = 0.1) { const d = X[0].length; let w = new Array(d).fill(0), b = 0; for (let t = 0; t < it; t++) { const gw = new Array(d).fill(0); let gb = 0, ws = 0; for (let i = 0; i < X.length; i++) { const z = b + X[i].reduce((s, v, j) => s + v * w[j], 0), p = 1 / (1 + Math.exp(-z)), c = y[i] ? wpos : 1; for (let j = 0; j < d; j++) gw[j] += c * (p - y[i]) * X[i][j]; gb += c * (p - y[i]); ws += c; } for (let j = 0; j < d; j++) w[j] -= lr * (gw[j] / ws + lam * w[j]); b -= lr * gb / ws; } return { w, b }; }
function train(items) { const X = items.map((e) => e.f), mu = [0, 1].map((j) => X.reduce((s, x) => s + x[j], 0) / X.length), sd = [0, 1].map((j) => Math.sqrt(X.reduce((s, x) => s + (x[j] - mu[j]) ** 2, 0) / X.length)); const m = fit(X.map((x) => x.map((v, j) => (v - mu[j]) / sd[j])), items.map((e) => (e.kind === 'moinho' ? 1 : 0))); const a1 = m.w[0] / sd[0], K = -(m.w[1] / sd[1]) / a1, nota = (x) => x[0] - K * x[1]; return { K, min: Math.min(...items.filter((e) => e.kind === 'moinho').map((e) => nota(e.f))) - 0.5 / a1, nota }; }
const gates = {
  'sem filtro (v0.3.6)': () => true,
  'fora: blocos +2 dB acima do típico': (b, r) => b[5] <= r + 2,
  'fora: blocos +3 dB acima do típico': (b, r) => b[5] <= r + 3,
  'fora: blocos +4 dB acima do típico': (b, r) => b[5] <= r + 4,
  'fora: blocos +6 dB acima do típico': (b, r) => b[5] <= r + 6,
  'fora: forma do moinho < 0,5': (b) => b[6] >= 0.5,
  'fora: +3 dB ou forma < 0,5': (b, r) => b[5] <= r + 3 && b[6] >= 0.5,
};
const days = [...new Set(ev.map((e) => e.day))];
for (const [nm, g] of Object.entries(gates)) {
  const items = ev.map((e) => ({ ...e, f: feat(e.b, g) })).filter((e) => e.f);
  // deixa-um-dia-de-fora
  let fn = 0, fpos = 0; for (const d of days) { const t = train(items.filter((e) => e.day !== d)); for (const e of items.filter((e) => e.day === d)) { const k = t.nota(e.f) >= t.min; if (e.kind === 'moinho' && !k) fn++; if (e.kind === 'outro' && k) fpos++; } }
  const T = train(items);
  const fin = Object.entries(rob).map(([v, a]) => [v, a.filter((r) => { const f = feat(r.b, g); return f && T.nota(f) < T.min; }).length]);
  // contínua a partir dos 3 s (10 blocos): moinhos cortados em alguma variante, outros apanhados antes do fim
  const runFlag = (B) => { for (let k = 10; k <= B.length; k++) { const f = feat(B.slice(0, k), g); if (f && T.nota(f) < T.min) return 0.3 + k * 0.256; } return null; };
  const gRun = items.filter((e) => e.kind === 'moinho' && runFlag(e.b) != null).length;
  const rRun = Object.entries(rob).map(([v, a]) => [v, a.filter((r) => runFlag(r.b) != null).length]);
  const oRun = items.filter((e) => e.kind === 'outro').map((e) => runFlag(e.b)).filter((x) => x != null);
  console.log(`\n${nm}  (K ${T.K.toFixed(1)}, limite ${T.min.toFixed(1)})`);
  console.log(`  no fim:    LODO moinhos perdidos ${fn}/80, outros aceites ${fpos}/45 | moinhos perdidos nas variantes: ${fin.map(([v, n]) => v + ' ' + n).join(', ')}`);
  console.log(`  contínua:  moinhos cortados ${gRun}/80 | variantes: ${rRun.map(([v, n]) => v + ' ' + n).join(', ')} | outros apanhados a meio ${oRun.length}/45`);
}
