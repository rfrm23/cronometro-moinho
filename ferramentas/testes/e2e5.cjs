const { chromium } = require('playwright');
const fs = require('fs');
const SP = process.argv[2];
const fp = fs.readFileSync('/home/user/cronometro-moinho-dados/impressao-digital.json', 'utf8');
(async () => {
  fs.rmSync(`${SP}/profile3`, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(`${SP}/profile3`, {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${SP}/synth/${process.env.WAV || 'tosse_cafe'}.wav%noloop`, '--autoplay-policy=no-user-gesture-required'],
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['microphone'], colorScheme: 'light',
  });
  const errors = [];
  const page = ctx.pages()[0] || await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
  await page.goto('http://127.0.0.1:' + (process.env.PORT || 8123) + '/');
  await page.evaluate((f) => localStorage.setItem('moinho.fp', f), fp);
  await page.reload();
  await page.waitForTimeout(500);
  console.log('versão', await page.textContent('#ver').catch(() => '?'));
  await page.click('#c-arm');
  const t0 = Date.now();
  const seen = new Set();
  let shot = false;
  while (Date.now() - t0 < 75000) {
    const st = (await page.textContent('#c-state')).trim();
    const tm = (await page.textContent('#c-time')).trim();
    const key = st.replace(/[0-9,]+ s\)/, 'N s)');
    if (!seen.has(key)) { seen.add(key); console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(5), 's |', st, '|', tm); }
    if (st.includes('ignorei') && !shot) { await page.screenshot({ path: `${SP}/shots/ignorado.png` }); shot = true; }
    if (!(await page.isHidden('#c-after'))) break;
    await page.waitForTimeout(100);
  }
  console.log('resultado', (await page.textContent('#c-state')).trim(), '|', (await page.textContent('#c-time')).trim(), '| café', await page.textContent('#c-cafe'), '| vazio', await page.textContent('#c-vazio'));
  await page.click('#c-verdict label:nth-of-type(1)');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SP}/shots/veredito.png`, fullPage: true });
  const recs = await page.evaluate(async () => (await window.__moinho.idb.all()).map((r) => ({ label: r.label, verdict: r.verdict, det: r.detection, version: r.version })));
  console.log(JSON.stringify(recs));
  const b64 = await page.evaluate(async () => { const r = (await window.__moinho.idb.all()).at(-1); if (!r?.wav) return null; const u = new Uint8Array(await r.wav.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); });
  if (b64) { fs.writeFileSync(`${SP}/shots/captado.wav`, Buffer.from(b64, 'base64')); console.log('gravação captada guardada'); }
  console.log('histórico:', (await page.textContent('#c-hist')).trim());
  console.log('erros:', errors.length ? errors.join('\n') : 'nenhum');
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });
