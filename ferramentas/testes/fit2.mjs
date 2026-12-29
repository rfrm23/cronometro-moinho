// Regra em degraus: vazio se fd > A, ou se fd > B e tom > C. Parâmetros escolhidos nos dias de treino (perto pesa 2x).
import fs from 'node:fs';
const src = fs.readFileSync('fit.mjs', 'utf8');
const head = src.slice(0, src.indexOf('// regressão logística'));
const body = `
const H2 = H;
const As = [0.6, 0.8, 1.0, 1.2, 1.4, 1.6], Bs = [-1.0, -0.6, -0.3, 0, 0.3], Cs = [10, 11, 12, 13, 14, 15, 16];
const mkRule = (A, B, C) => (f) => f[0] > A || (f[0] > B && f[1] > C);
const cost = (rows, pr) => rows.reduce((s, r) => s + ((pr(r.f) !== !!r.y) ? (r.cat.endsWith('perto') ? 2 : 1) : 0), 0);
function best(rows) {
  let b = null;
  for (const A of As) for (const B of Bs) for (const C of Cs) { if (B >= A) continue; const c = cost(rows, mkRule(A, B, C)); if (!b || c < b.c) b = { A, B, C, c }; }
  return b;
}
const days = [...new Set(data.map((r) => r.day))];
const cats = ['c-perto', 'v-perto', 'c-longe', 'v-longe'];
const err = {}, tot = {}, first = {}, per = {}, chosen = [];
for (const day of days) {
  const b = best(data.filter((r) => r.day !== day)); chosen.push(\`\${day.slice(4)}:\${b.A}/\${b.B}/\${b.C}\`);
  const pr = mkRule(b.A, b.B, b.C);
  for (const r of data.filter((r) => r.day === day)) {
    tot[r.cat] = (tot[r.cat] || 0) + H2;
    if (pr(r.f) !== !!r.y) { err[r.cat] = (err[r.cat] || 0) + H2; per[r.id] = (per[r.id] || 0) + H2; if (r.t < 1) first[r.cat] = (first[r.cat] || 0) + H2; }
  }
}
console.log('degraus (LODO)    ' + cats.map((c) => \`\${c} \${(err[c] || 0).toFixed(1)}/\${(tot[c] || 0).toFixed(0)} s (1.º s: \${(first[c] || 0).toFixed(1)})\`).join(' | '));
console.log('   ', Object.entries(per).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => \`\${k.slice(4)}:\${v.toFixed(1)}\`).join(' '));
console.log('   escolhidos por dia:', chosen.join(' '));
const b = best(data); console.log('   com todos:', b);
`;
fs.writeFileSync('fit2_run.mjs', head + body);
