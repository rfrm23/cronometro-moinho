import fs from 'node:fs';
const ev = JSON.parse(fs.readFileSync('eventos2.json', 'utf8')).filter((e) => e.f);
const rob = JSON.parse(fs.readFileSync('robust2.json', 'utf8'));
const MARGIN = Number(process.env.M ?? 0.5);
const days = [...new Set(ev.map((e) => e.day))];
const F = ['tone', 'inst'];
function fit(X, y, wpos = 3, lam = 0.05, it = 3000, lr = 0.1) { const d = X[0].length; let w = new Array(d).fill(0), b = 0; for (let t = 0; t < it; t++) { const gw = new Array(d).fill(0); let gb = 0, ws = 0; for (let i = 0; i < X.length; i++) { const z = b + X[i].reduce((s, v, j) => s + v * w[j], 0), p = 1 / (1 + Math.exp(-z)), c = y[i] ? wpos : 1; for (let j = 0; j < d; j++) gw[j] += c * (p - y[i]) * X[i][j]; gb += c * (p - y[i]); ws += c; } for (let j = 0; j < d; j++) w[j] -= lr * (gw[j] / ws + lam * w[j]); b -= lr * gb / ws; } return { w, b }; }
// devolve K e limiar em unidades da app: nota = tom - K * inst >= min
function train(tr) {
  const mu = F.map((k) => tr.reduce((s, e) => s + e.f[k], 0) / tr.length), sd = F.map((k, j) => Math.sqrt(tr.reduce((s, e) => s + (e.f[k] - mu[j]) ** 2, 0) / tr.length) || 1);
  const m = fit(tr.map((e) => F.map((k, j) => (e.f[k] - mu[j]) / sd[j])), tr.map((e) => (e.kind === 'moinho' ? 1 : 0)));
  const a1 = m.w[0] / sd[0], a2 = m.w[1] / sd[1], K = -a2 / a1;
  const nota = (f) => f.tone - K * f.inst;
  const min = Math.min(...tr.filter((e) => e.kind === 'moinho').map((e) => nota(e.f))) - MARGIN / a1;
  return { K, min, a1, nota };
}
let fn = 0, fpos = 0; const miss = [], acc = [];
for (const d of days) {
  const t = train(ev.filter((e) => e.day !== d));
  for (const e of ev.filter((e) => e.day === d)) { const keep = t.nota(e.f) >= t.min; if (e.kind === 'moinho' && !keep) { fn++; miss.push(e.id.slice(4) + '@' + e.t0.toFixed(0)); } if (e.kind === 'outro' && keep) { fpos++; acc.push(e.id.slice(4) + '@' + e.t0.toFixed(0)); } }
}
const nG = ev.filter((e) => e.kind === 'moinho').length, nO = ev.filter((e) => e.kind === 'outro').length;
console.log(`deixa-um-dia-de-fora (margem ${MARGIN}): moinhos perdidos ${fn}/${nG} ${miss.join(' ')} | outros aceites ${fpos}/${nO}`);
const T = train(ev);
console.log(`final: K ${T.K.toFixed(2)} | limiar ${T.min.toFixed(2)} | margem em dB de nota ${(MARGIN / T.a1).toFixed(2)}`);
const q = (a) => { const v = a.slice().sort((x, y) => x - y); return [v[0], v[Math.floor(v.length / 2)], v[v.length - 1]].map((x) => x.toFixed(2)).join(' / '); };
for (const k of ['tone', 'inst']) console.log(`${k}: moinho ${q(ev.filter((e) => e.kind === 'moinho').map((e) => e.f[k]))} | outros ${q(ev.filter((e) => e.kind === 'outro').map((e) => e.f[k]))}`);
console.log(`nota: moinho ${q(ev.filter((e) => e.kind === 'moinho').map((e) => T.nota(e.f)))} | outros ${q(ev.filter((e) => e.kind === 'outro').map((e) => T.nota(e.f)))}`);
console.log('outros rejeitados (todos os dados):', ev.filter((e) => e.kind === 'outro' && T.nota(e.f) < T.min).length, '/', nO);
for (const [v, arr] of Object.entries(rob)) { const ok = arr.filter((e) => e.f), lost = ok.filter((e) => T.nota(e.f) < T.min); console.log(`robustez ${v}: moinhos perdidos ${lost.length}/${ok.length}${lost.length ? ' ' + lost.map((e) => e.id.slice(4) + ' ' + T.nota(e.f).toFixed(2)).join(', ') : ''} | nota mínima ${Math.min(...ok.map((e) => T.nota(e.f))).toFixed(2)}`); }
// por ganho, com os valores que a app calcula nesse ganho
console.log('ganho | v0.3.5: falsas / moinhos aceites | com a verificação: falsas / moinhos perdidos');
for (const G of [-6, -3, 0, 3, 6]) {
  const o = ev.filter((e) => e.kind === 'outro' && e.gains[G] === 'aceite'), g = ev.filter((e) => e.kind === 'moinho' && e.gains[G] === 'aceite');
  const ok = (e) => !e.ovG[G] || T.nota(e.ovG[G]) >= T.min;
  console.log(`${String(G).padStart(3)} dB | ${o.length} / ${g.length} | ${o.filter(ok).length} / ${g.filter((e) => !ok(e)).length}${g.filter((e) => !ok(e)).length ? ' ' + g.filter((e) => !ok(e)).map((e) => e.id.slice(4)).join(' ') : ''}`);
}
console.log('falsas que continuam:', ev.filter((e) => e.kind === 'outro' && Object.entries(e.gains).some(([G, w]) => w === 'aceite' && (!e.ovG[G] || T.nota(e.ovG[G]) >= T.min))).map((e) => `${e.id.slice(4)}@${e.t0.toFixed(1)}(${e.label}, ${Object.entries(e.gains).filter(([, w]) => w === 'aceite').map(([g]) => g).join('/')} dB, nota ${T.nota(e.f).toFixed(2)})`).join(', '));
console.log('moinhos mais perto do limiar:', ev.filter((e) => e.kind === 'moinho').sort((a, b) => T.nota(a.f) - T.nota(b.f)).slice(0, 4).map((e) => `${e.id.slice(4)} tom ${e.f.tone} inst ${e.f.inst} nota ${T.nota(e.f).toFixed(2)}`).join(', '));
