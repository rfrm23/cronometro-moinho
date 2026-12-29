// Café/vazio: regra atual (forma) vs forma + tom do motor; validação deixando um dia de fora.
import fs from 'node:fs';
const F = JSON.parse(fs.readFileSync('feat.json', 'utf8'));
const FAR_C = ['20261220-090640', '20261223-120211', '20261223-120410', '20261229-112405', '20261229-112656', '20261215-135227', '20261218-065214'];
const FAR_V = ['20261229-112847', '20261229-113016'];
const H = 1024 / 48000;
const SH = +(process.env.SH ?? 12), W = Math.round(0.2 / H);
const lab = {};
for (const r of F) {
  const w = r.rows.filter((x) => x[0] >= r.start + 0.5 && x[0] <= r.end - 0.3);
  const fv = w.filter((x) => x[1] > 0).length / w.length;
  const idx = r.rows.indexOf(w[0]);
  const tn = w.map((_, k) => r.rows[idx + k + SH]?.[2]).filter((v) => v != null);
  const tv = tn.filter((v) => v > 14).length / tn.length;
  if (FAR_C.includes(r.id)) lab[r.id] = ['c', 'longe'];
  else if (FAR_V.includes(r.id)) lab[r.id] = ['v', 'longe'];
  else if (fv <= 0.05 && tv <= 0.05) lab[r.id] = ['c', 'perto'];
  else if (fv >= 0.9 && tv >= 0.3) lab[r.id] = ['v', 'perto'];
}
const CL = !!process.env.CL;
fs.writeFileSync('labels.json', JSON.stringify(lab));
const feats = (r, i, s0, e0) => {
  let s = 0, n = 0;
  const a = CL ? Math.max(s0, i - W) : Math.max(0, i - W), b = CL ? Math.min(e0, i + W) : Math.min(r.rows.length - 1, i + W);
  for (let k = a; k <= b; k++) { s += r.rows[k][1]; n++; }
  let j = Math.min(r.rows.length - 1, i + SH);
  if (CL) j = Math.max(Math.min(s0 + 25, e0), Math.min(e0, j));
  const t = r.rows[j][2];
  return [s / n, Math.min(+(process.env.CAP || 99), t ?? 0)];
};
// janelas da moagem (referência)
const data = [];
for (const r of F) {
  const L = lab[r.id];
  if (!L) continue;
  const s0 = r.rows.findIndex((x) => x[0] >= r.start), e0 = r.rows.length - 1 - [...r.rows].reverse().findIndex((x) => x[0] <= r.end);
  r.rows.forEach((x, i) => { if (x[0] >= r.start && x[0] <= r.end) data.push({ id: r.id, day: r.id.slice(0, 8), y: L[0] === 'v' ? 1 : 0, cat: L[0] + '-' + L[1], f: feats(r, i, s0, e0), t: x[0] - r.start, k: i - s0, te: r.end - x[0] }); });
}
// regressão logística (pesos equilibrados por classe)
function fitLR(rows, names) {
  const d = names.length; let w = new Array(d + 1).fill(0);
  const mu = names.map((_, j) => rows.reduce((a, r) => a + r.f[j], 0) / rows.length);
  const sd = names.map((_, j) => Math.sqrt(rows.reduce((a, r) => a + (r.f[j] - mu[j]) ** 2, 0) / rows.length) || 1);
  const n1 = rows.filter((r) => r.y).length, n0 = rows.length - n1;
  for (let it = 0; it < 400; it++) {
    const g = new Array(d + 1).fill(0);
    for (const r of rows) {
      const x = r.f.map((v, j) => (v - mu[j]) / sd[j]);
      const z = w[d] + x.reduce((a, v, j) => a + v * w[j], 0), p = 1 / (1 + Math.exp(-z));
      const wt = r.y ? 0.5 / n1 : 0.5 / n0;
      for (let j = 0; j < d; j++) g[j] += wt * (p - r.y) * x[j];
      g[d] += wt * (p - r.y);
    }
    w = w.map((v, j) => v - 2 * g[j]);
  }
  // em unidades originais: z = b + sum a_j f_j
  const a = w.slice(0, d).map((v, j) => v / sd[j]), b = w[d] - a.reduce((s, v, j) => s + v * mu[j], 0);
  return { a, b };
}
const rules = {
  'forma (atual)': () => (f) => f[0] > 0,
  'tom > 14 dB': () => (f) => f[1] > 14,
  'forma + tom (LR)': (train) => { const m = fitLR(train, ['fd', 'tom']); const fm = process.env.FDMIN != null ? +process.env.FDMIN : -99; return (f) => f[0] > fm && m.b + m.a[0] * f[0] + m.a[1] * f[1] > 0; },
};
const days = [...new Set(data.map((r) => r.day))];
const cats = ['c-perto', 'v-perto', 'c-longe', 'v-longe'];
for (const [name, mk] of Object.entries(rules)) {
  const err = {}, tot = {}, first = {}, per = {}, last = {};
  for (const day of days) {
    const pred0 = mk(data.filter((r) => r.day !== day));
    const SPIN = Math.round(+(process.env.SPIN || 0) / H);
    const test = data.filter((r) => r.day === day), inh = {};
    if (SPIN) for (const id of new Set(test.map((r) => r.id))) {
      const fr = test.filter((r) => r.id === id && r.k >= SPIN && r.k < 2 * SPIN);
      inh[id] = fr.filter((r) => pred0(r.f)).length * 2 > fr.length;
    }
    for (const r of test) {
      const pred = (f) => (SPIN && r.k < SPIN ? inh[r.id] : pred0(f));
      tot[r.cat] = (tot[r.cat] || 0) + H;
      const wrong = pred(r.f) !== !!r.y;
      if (wrong) { err[r.cat] = (err[r.cat] || 0) + H; per[r.id] = (per[r.id] || 0) + H; if (r.t < 1) first[r.cat] = (first[r.cat] || 0) + H; else if (r.te < 0.5) { last[r.cat] = (last[r.cat] || 0) + H; } }
    }
  }
  console.log(`${name.padEnd(18)} ` + cats.map((c) => `${c} ${(err[c] || 0).toFixed(1)}/${(tot[c] || 0).toFixed(0)} s (1.º s ${(first[c] || 0).toFixed(1)}, últ. 0,5 s ${(last[c] || 0).toFixed(1)})`).join(' | '));
  if (process.env.V) console.log('   ', Object.entries(per).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${k.slice(4)}:${v.toFixed(1)}`).join(' '));
}
const all = fitLR(data, ['fd', 'tom']);
console.log('LR com todos:', all.a.map((v) => v.toFixed(3)), all.b.toFixed(3), '| gravações rotuladas', Object.keys(lab).length, Object.entries(lab).reduce((o, [, v]) => { o[v.join('-')] = (o[v.join('-')] || 0) + 1; return o; }, {}));
