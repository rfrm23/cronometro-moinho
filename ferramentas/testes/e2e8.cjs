// Teste no browser (Chromium, microfone simulado com um WAV): estados do ecrã, resultado e erros.
// Uso: WAV=nome node e2e8.cjs <scratchpad>
const { chromium } = require('playwright');
const fs = require('fs');
const SP = process.argv[2];
const fp = fs.readFileSync('/home/user/cronometro-moinho-dados/impressao-digital.json', 'utf8');
(async () => {
  const prof = `${SP}/profile8-${process.env.WAV}`;
  fs.rmSync(prof, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(prof, {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${SP}/synth/${process.env.WAV}.wav%noloop`, '--autoplay-policy=no-user-gesture-required'],
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, permissions: ['microphone'],
  });
  const errors = [];
  const page = ctx.pages()[0] || await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message}`));
  await page.goto('http://127.0.0.1:' + (process.env.PORT || 8123) + '/');
  await page.evaluate((f) => localStorage.setItem('moinho.fp', f), fp);
  await page.reload();
  await page.waitForTimeout(500);
  const tab = await page.$('[data-tab="crono"], #tab-crono, nav button:first-child');
  if (tab) await tab.click().catch(() => {});
  const ver = await page.textContent('#ver').catch(() => '?');
  await page.click('#c-arm');
  const t0 = Date.now();
  let last = '';
  const log = [];
  while (Date.now() - t0 < 100000) {
    const st = (await page.textContent('#c-state')).trim();
    const tm = (await page.textContent('#c-time')).trim();
    const key = st.replace(/\([0-9,]+ s\)/, '(N s)');
    if (key !== last) { last = key; log.push(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s | ${st} | ${tm}`); }
    if (!(await page.isHidden('#c-after'))) break;
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(300);
  const res = `${(await page.textContent('#c-state')).trim()} | ${(await page.textContent('#c-time')).trim()} | café ${await page.textContent('#c-cafe')} | vazio ${await page.textContent('#c-vazio')}`;
  if (process.env.SHOT) await page.screenshot({ path: `${SP}/shots/${process.env.WAV}.png` });
  console.log(`== ${process.env.WAV} (${ver})\n${log.join('\n')}\nRESULTADO ${res}\nerros: ${errors.length ? errors.join(' / ') : 'nenhum'}`);
  await ctx.close();
})().catch((e) => { console.error(e); process.exit(1); });
