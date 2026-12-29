// app.js — interface do Cronómetro do Moinho.
import * as D from './dsp.js?v=0.3.8';

const VERSION = '0.3.8';
const $ = (id) => document.getElementById(id);
const fmt = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d).replace('.', ',') : '–');
const fmtS = (x, d = 2) => `${fmt(x, d)} s`;
const pad = (n) => String(n).padStart(2, '0');
const dtf = new Intl.DateTimeFormat('pt-PT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const parseNum = (s) => { const v = parseFloat(String(s).replace(',', '.')); return Number.isFinite(v) ? v : null; };

const LABELS = {
  cafe: { name: 'Moinho com café', short: 'Com café', hint: 'Um café normal. Começa a gravar, carrega no botão da máquina e pára a gravação quando o moinho parar.' },
  vazio: { name: 'Moinho em vazio', short: 'Em vazio', hint: 'Tira o café em grão do depósito e pede um café: a máquina mói em vazio e depois avisa que falta café.' },
  misto: { name: 'Café acabou a meio', short: 'Acabou a meio', hint: 'Deixa só uns poucos grãos no depósito, para o café acabar a meio da moagem.' },
  ruido_cafe: { name: 'Moinho com ruído', short: 'Com ruído', hint: 'Um café normal com barulho na cozinha: conversa, rádio ou exaustor ligado.' },
  ruido: { name: 'Só ruído de fundo', short: 'Fundo', hint: 'Sem usar a máquina: a cozinha como costuma estar, com conversa ou rádio. Uns 15 segundos chegam.' },
  maquina: { name: 'Outros sons da máquina', short: 'Máquina', hint: 'Sons da máquina sem o moinho: enxaguamento ao ligar, água quente, vapor, ou um café de café já moído.' },
  medicao: { name: 'Medição', short: 'Medição' },
};
const ORDER = ['cafe', 'vazio', 'misto', 'ruido_cafe', 'ruido', 'maquina'];
const FP_LABELS = new Set(['cafe', 'vazio', 'ruido']);

// ------------------------------------------------------------ definições
const DEF_KEY = 'moinho.defs', FP_KEY = 'moinho.fp';
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sem armazenamento */ } },
};
// No GitHub Pages o endereço é <utilizador>.github.io: daí sai o utilizador por omissão.
const pagesOwner = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : '';
const defs = { owner: pagesOwner, repo: 'cronometro-moinho-dados', token: '', rawMic: true, keepAudio: true, label: 'cafe', ...ls.get(DEF_KEY, {}) };
const saveDefs = () => ls.set(DEF_KEY, defs);
let fingerprint = ls.get(FP_KEY, null);
const usableFp = () => (D.fingerprintUsable(fingerprint) ? fingerprint : null);
let lastMic = ls.get('moinho.mic', null);

// ------------------------------------------------------------ IndexedDB
const idb = {
  p: null,
  open() {
    return (this.p ||= new Promise((res, rej) => {
      const r = indexedDB.open('moinho', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('recs', { keyPath: 'id' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
  },
  async run(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction('recs', mode);
      const req = fn(t.objectStore('recs'));
      t.oncomplete = () => res(req ? req.result : undefined);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  },
  put: (rec) => idb.run('readwrite', (s) => s.put(rec)),
  get: (id) => idb.run('readonly', (s) => s.get(id)),
  del: (id) => idb.run('readwrite', (s) => s.delete(id)),
  all: async () => ((await idb.run('readonly', (s) => s.getAll())) || []).sort((a, b) => b.createdAt - a.createdAt),
};

// ------------------------------------------------------------ microfone
const TAP_WORKLET = `
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(1024); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i];
      if (this.n === 1024) { this.port.postMessage(this.buf, [this.buf.buffer]); this.buf = new Float32Array(1024); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('tap', Tap);`;

class Mic {
  async start(raw) {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw Object.assign(new Error('Este endereço não dá acesso ao microfone. Abre a app pelo endereço https no Safari.'), { code: 'nomic' });
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    this.ctx.resume?.().catch(() => {});
    const audio = raw
      ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 }
      : { channelCount: 1 };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
    } catch (e) {
      this.ctx.close().catch(() => {});
      throw e;
    }
    const track = this.stream.getAudioTracks()[0];
    this.settings = track?.getSettings ? { ...track.getSettings() } : {};
    delete this.settings.deviceId; delete this.settings.groupId;
    if (this.ctx.state !== 'running') { try { await this.ctx.resume(); } catch { /* segue */ } }
    this.ctx.onstatechange = () => { if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') this.ctx.resume().catch(() => {}); };
    this.sampleRate = this.ctx.sampleRate;
    const src = this.ctx.createMediaStreamSource(this.stream);
    let node;
    try {
      if (!this.ctx.audioWorklet || !window.AudioWorkletNode) throw new Error('sem worklet');
      const url = URL.createObjectURL(new Blob([TAP_WORKLET], { type: 'application/javascript' }));
      await this.ctx.audioWorklet.addModule(url);
      node = new AudioWorkletNode(this.ctx, 'tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      node.port.onmessage = (e) => this.onSamples?.(e.data);
      this.kind = 'worklet';
    } catch {
      node = this.ctx.createScriptProcessor(1024, 1, 1);
      node.onaudioprocess = (e) => this.onSamples?.(new Float32Array(e.inputBuffer.getChannelData(0)));
      this.kind = 'script';
    }
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    src.connect(node);
    node.connect(mute);
    mute.connect(this.ctx.destination);
    this.src = src;
    this.node = node;
  }
  stop() {
    try { this.node?.disconnect(); this.src?.disconnect(); } catch { /* já desligado */ }
    if (this.node?.port) this.node.port.onmessage = null;
    this.onSamples = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
  }
}

function micErrorText(e) {
  if (e?.code === 'nomic') return e.message;
  if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') {
    return 'O acesso ao microfone foi recusado. No Safari, abre o menu do site (à esquerda do endereço) › Definições do site › Microfone › Permitir, e tenta de novo.';
  }
  if (e?.name === 'NotFoundError') return 'Não encontrei nenhum microfone neste aparelho.';
  return `Não consegui abrir o microfone (${e?.name || ''} ${e?.message || e}).`;
}

// ------------------------------------------------------------ sessão ao vivo
class Live {
  constructor(onFrame, fp) {
    this.onFrame = onFrame;
    this.fp = fp;
    this.chunks = [];
    this.n = 0;
    this.tail = new Float32Array(0);
    this.mic = new Mic();
    this.det = null;
  }
  async start(raw) {
    this.mic.onSamples = (x) => this.feed(x);
    await this.mic.start(raw);
    this.init();
  }
  init() {
    if (this.an) return;
    // tudo a 48 kHz, como a calibração: se o microfone abrir noutra frequência, converte
    this.sr = D.RATE;
    this.rs = this.mic.sampleRate && this.mic.sampleRate !== D.RATE ? new D.Resampler(this.mic.sampleRate) : null;
    this.an = new D.Analyzer(this.sr);
    this.det = new D.Detector(this.sr, this.fp);
  }
  feed(x) {
    if (this.stopped) return;
    this.init();
    if (this.rs) x = this.rs.push(x);
    this.chunks.push(x);
    this.n += x.length;
    const t = new Float32Array(this.tail.length + x.length);
    t.set(this.tail);
    t.set(x, this.tail.length);
    this.tail = t;
    while (this.tail.length >= D.FFT_SIZE && !this.stopped) {
      const f = this.an.frame(this.tail, 0, true);
      this.tail = this.tail.slice(D.HOP);
      const r = this.det.push(f);
      this.onFrame(f, r, this);
    }
  }
  seconds() { return this.sr ? this.n / this.sr : 0; }
  samples() {
    const out = new Float32Array(this.n);
    let o = 0;
    for (const c of this.chunks) { out.set(c, o); o += c.length; }
    return out;
  }
  stop() {
    this.stopped = true;
    this.mic.stop();
    lastMic = { ...this.mic.settings, ctxRate: this.mic.sampleRate, via: this.mic.kind, raw: defs.rawMic, at: new Date().toISOString() };
    ls.set('moinho.mic', lastMic);
  }
}

// ------------------------------------------------------------ espectrograma ao vivo
function buildLut() {
  const stops = [[0, [12, 10, 8]], [0.2, [48, 18, 70]], [0.42, [124, 32, 96]], [0.62, [200, 64, 62]], [0.8, [240, 132, 42]], [0.93, [250, 204, 96]], [1, [255, 248, 222]]];
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let j = 0;
    while (j < stops.length - 2 && x > stops[j + 1][0]) j++;
    const [x0, c0] = stops[j], [x1, c1] = stops[j + 1];
    const t = Math.min(1, Math.max(0, (x - x0) / (x1 - x0)));
    for (let k = 0; k < 3; k++) lut[i * 3 + k] = c0[k] + (c1[k] - c0[k]) * t;
  }
  return lut;
}
const LUT = buildLut();
const STRIP = { cafe: [227, 163, 90], vazio: [139, 182, 220], moinho: [227, 163, 90] };
const SCOPE_BG = [12, 10, 8];
const FMIN_VIEW = 60;

function rowBins(Hs, sr) {
  const binHz = sr / D.FFT_SIZE, nb = D.FFT_SIZE / 2, fmax = sr / 2;
  const lr = Math.log(fmax / FMIN_VIEW);
  const k0 = new Int32Array(Hs), k1 = new Int32Array(Hs);
  for (let y = 0; y < Hs; y++) {
    const fHi = FMIN_VIEW * Math.exp(lr * (1 - y / Hs));
    const fLo = FMIN_VIEW * Math.exp(lr * (1 - (y + 1) / Hs));
    let a = Math.round(fLo / binHz), b = Math.round(fHi / binHz);
    a = Math.min(nb - 1, Math.max(1, a));
    b = Math.min(nb - 1, Math.max(a, b));
    k0[y] = a; k1[y] = b;
  }
  return { k0, k1, lr, fmax };
}
function specMedian(spec, sr) {
  const binHz = sr / D.FFT_SIZE;
  const a = Math.round(100 / binHz), b = Math.min(spec.length - 1, Math.round(16000 / binHz));
  const v = [];
  for (let k = a; k <= b; k += 3) v.push(spec[k]);
  v.sort((x, y) => x - y);
  return v[v.length >> 1];
}

class Scope {
  constructor(canvas, axis, empty) {
    this.c = canvas; this.axis = axis; this.empty = empty;
    this.ctx = canvas.getContext('2d');
    this.q = []; this.raf = 0;
  }
  reset(sr) {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const W = Math.max(60, Math.round(this.c.clientWidth * dpr));
    const H = Math.max(60, Math.round(this.c.clientHeight * dpr));
    this.c.width = W; this.c.height = H;
    Object.assign(this, { W, H, sr, strip: Math.round(6 * dpr), gap: Math.max(1, Math.round(dpr)) });
    this.Hs = H - this.strip - this.gap;
    Object.assign(this, rowBins(this.Hs, sr));
    this.ctx.fillStyle = 'rgb(12,10,8)';
    this.ctx.fillRect(0, 0, W, H);
    this.floor = null;
    this.q = [];
    this.axis.textContent = '';
    for (const [f, t] of [[100, '100'], [300, '300'], [1000, '1k'], [3000, '3k'], [10000, '10k Hz']]) {
      if (f >= this.fmax) continue;
      const s = document.createElement('span');
      s.textContent = t;
      s.style.top = `${((1 - Math.log(f / FMIN_VIEW) / this.lr) * this.Hs / H) * 100}%`;
      this.axis.append(s);
    }
    this.empty.hidden = true;
  }
  push(spec, det) {
    this.q.push([spec, det]);
    if (!this.raf) this.raf = requestAnimationFrame(() => this.draw());
  }
  draw() {
    this.raf = 0;
    const q = this.q;
    this.q = [];
    if (!q.length || !this.W) return;
    const { W, H, Hs, ctx, k0, k1 } = this;
    const n = Math.min(q.length, W);
    if (n < W) ctx.drawImage(this.c, n, 0, W - n, H, 0, 0, W - n, H);
    const img = ctx.createImageData(n, H);
    const d = img.data;
    for (let col = 0; col < n; col++) {
      const [spec, det] = q[q.length - n + col];
      const med = specMedian(spec, this.sr);
      if (this.floor == null) this.floor = med;
      else this.floor += (med < this.floor ? 0.08 : 0.001) * (med - this.floor);
      const lo = this.floor - 4, span = 62;
      for (let y = 0; y < Hs; y++) {
        let v = -200;
        for (let k = k0[y]; k <= k1[y]; k++) if (spec[k] > v) v = spec[k];
        let i = Math.round(((v - lo) / span) * 255);
        i = i < 0 ? 0 : i > 255 ? 255 : i;
        const p = (y * n + col) * 4;
        d[p] = LUT[i * 3]; d[p + 1] = LUT[i * 3 + 1]; d[p + 2] = LUT[i * 3 + 2]; d[p + 3] = 255;
      }
      const c = det && det.cls ? STRIP[det.cls] || STRIP.moinho : SCOPE_BG;
      for (let y = Hs; y < H; y++) {
        const p = (y * n + col) * 4;
        const cc = y >= H - this.strip ? c : SCOPE_BG;
        d[p] = cc[0]; d[p + 1] = cc[1]; d[p + 2] = cc[2]; d[p + 3] = 255;
      }
    }
    ctx.putImageData(img, W - n, 0);
  }
}

// Espectrograma de uma gravação inteira (com marcas por cima e deteção por baixo).
function drawRecording(canvas, an, sr, marks, frameCls) {
  const frames = an.frames;
  const W = Math.max(1, frames.length), H = 150, strip = 6, gap = 2;
  const Hs = H - 2 * (strip + gap);
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const { k0, k1 } = rowBins(Hs, sr);
  const meds = frames.map((f) => specMedian(f.spec, sr)).sort((a, b) => a - b);
  const lo = (meds[Math.floor(meds.length * 0.2)] ?? -100) - 4, span = 62;
  const set = (x, y, c) => { const p = (y * W + x) * 4; d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2]; d[p + 3] = 255; };
  for (let x = 0; x < frames.length; x++) {
    const spec = frames[x].spec;
    const t = D.frameTime(x, sr);
    const marked = marks.some(([s, e]) => t >= s && t <= e);
    for (let y = 0; y < H; y++) set(x, y, SCOPE_BG);
    for (let y = 0; y < strip; y++) set(x, y, marked ? [242, 235, 225] : SCOPE_BG);
    for (let y = 0; y < Hs; y++) {
      let v = -200;
      for (let k = k0[y]; k <= k1[y]; k++) if (spec[k] > v) v = spec[k];
      let i = Math.round(((v - lo) / span) * 255);
      i = i < 0 ? 0 : i > 255 ? 255 : i;
      set(x, y + strip + gap, [LUT[i * 3], LUT[i * 3 + 1], LUT[i * 3 + 2]]);
    }
    const cls = frameCls?.[x];
    if (cls) for (let y = H - strip; y < H; y++) set(x, y, STRIP[cls] || STRIP.moinho);
  }
  ctx.putImageData(img, 0, 0);
}

// ------------------------------------------------------------ utilidades de interface
let toastTimer = 0;
function toast(msg, ms = 2600) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
function showErr(id, msg) { const e = $(id); e.textContent = msg || ''; e.hidden = !msg; }
function setPill(s, text) {
  const p = $('c-state');
  p.dataset.s = s;
  p.lastElementChild.textContent = text;
}
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { wakeLock = null; }
}
let tabsLocked = false;
function lockTabs(on) {
  tabsLocked = on;
  document.querySelectorAll('nav.tabs button').forEach((b) => { b.disabled = on && b.getAttribute('aria-current') !== 'page'; });
}
function showView(id) {
  if (tabsLocked) return;
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== id; });
  document.querySelectorAll('nav.tabs button').forEach((b) => {
    if (b.dataset.view === id) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  ls.set('moinho.view', id);
  if (id === 'v-lista') renderList();
  if (id === 'v-defs') renderDefs();
  if (id === 'v-crono') renderHistory();
  window.scrollTo(0, 0);
}
function modeText(fp) {
  if (!fp) return 'modo básico';
  const c = fp.classes;
  return `calibrado: ${[c.cafe && 'café', c.vazio && 'vazio'].filter(Boolean).join(' + ')}`;
}
function scoreText(r, det) {
  if (!r) return '';
  if (det?.mode === 'calibrado') return `semelhança ${fmt(r.score, 2)}`;
  return Number.isFinite(r.score) ? `${r.score >= 0 ? '+' : ''}${fmt(r.score, 0)} dB` : '';
}
function newId(label, now) {
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${label}`;
}
function makeRec(live, label, extra = {}) {
  const now = new Date();
  const samples = live.samples();
  return {
    id: newId(label, now),
    label,
    createdAt: now.getTime(),
    sampleRate: live.sr,
    durationSec: samples.length / live.sr,
    wav: new Blob([D.encodeWav(samples, live.sr)], { type: 'audio/wav' }),
    sent: false,
    mic: { ...live.mic.settings, ctxRate: live.mic.sampleRate, via: live.mic.kind, raw: defs.rawMic },
    version: VERSION,
    marks: [],
    ...extra,
  };
}
let persistAsked = false;
async function askPersist() {
  if (persistAsked) return;
  persistAsked = true;
  try { await navigator.storage?.persist?.(); } catch { /* opcional */ }
}

// ------------------------------------------------------------ CRONÓMETRO
const scopeC = new Scope($('c-spec'), $('c-axis'), $('c-empty'));
const crono = { live: null, finishing: false, endAt: 0, recId: null, lastR: null, raf: 0, openHist: null };

const PILL_CLS = { cafe: ['cafe', 'A moer · com café'], vazio: ['vazio', 'A moer · em vazio'], moinho: ['moinho', 'A moer'] };

function cronoUi() {
  crono.raf = 0;
  const live = crono.live;
  if (!live || !live.det || crono.shown) return;
  const r = crono.lastR, det = live.det;
  if (det.state === 'moer' || det.pending()) {
    // mostra "a moer" logo que o som aparece; a confirmação (0,2 s) corre por trás
    const cls = r?.cls || det.frameCls.slice(-30).filter(Boolean).pop() || 'moinho';
    // o volume caiu (o moinho parou): o tempo já está parado; falta só confirmar que era o moinho (até 3 s)
    if (det.confirming?.()) setPill('moinho', 'O moinho parou · a confirmar…');
    else setPill(...(PILL_CLS[cls] || PILL_CLS.moinho));
    $('c-time').firstChild.nodeValue = fmt(det.elapsed(), 2);
  } else if (det.state === 'escuta') {
    const ig = det.ignored?.at(-1);
    setPill('escuta', ig ? `À escuta… ignorei um som ${{ graves: 'parecido, com graves a mais', forma: 'parecido, mas não era o moinho', geral: 'parecido, mas não era o moinho', bomba: 'parecido, mas era a bomba da máquina' }[ig.why] || 'curto'} (${fmtS(ig.totalSec, 1)})` : 'À escuta… carrega no botão do café');
    $('c-time').firstChild.nodeValue = '0,00';
  }
  $('c-score').textContent = scoreText(r, det);
}

function onCronoFrame(f, r, live) {
  scopeC.push(f.spec, r);
  crono.lastR = r;
  if (!crono.raf) crono.raf = requestAnimationFrame(cronoUi);
  if (r.state === 'fim' && !crono.finishing) {
    crono.finishing = true;
    if (live.det.reason === 'ok') {
      // resultado no ecrã já; continua a gravar 1,5 s em fundo (dados para afinar)
      showResult(live.det.result(), live.det.mode);
      crono.endAt = live.n + live.sr * 1.5;
      const b = $('c-arm');
      b.textContent = 'A terminar…';
      b.disabled = true;
    } else crono.endAt = live.n;
  }
  if ((crono.finishing && live.n >= crono.endAt) || live.seconds() > 150) finishTimer('auto');
}

// why: 'auto' (o detetor terminou ou passou o tempo limite), 'parado' (botão Parar),
// 'interrompido' (a app foi para segundo plano)
const CUT_TXT = { parado: 'Parado', interrompido: 'Interrompido' };
function showResult(res, mode, why = 'auto') {
  crono.shown = true;
  const cut = CUT_TXT[why];
  if (res.detected) {
    $('c-time').firstChild.nodeValue = fmt(res.totalSec, 2);
    if (mode === 'calibrado') {
      $('c-cafe').textContent = fmtS(res.cafeSec);
      $('c-vazio').textContent = fmtS(res.vazioSec);
      $('c-split').hidden = false;
    }
    const ranOut = res.vazioSec > 0.3 && res.cafeSec > 0.3;
    setPill('fim', cut && res.complete === false ? `${cut} a meio da moagem` : ranOut ? 'Terminado · o café acabou a meio' : res.vazioSec > 0.3 && res.cafeSec <= 0.3 ? 'Terminado · moeu em vazio' : 'Terminado');
  } else {
    $('c-time').firstChild.nodeValue = '0,00';
    $('c-split').hidden = true;
    setPill('erro', cut ? `${cut} · não ouvi o moinho` : 'Não ouvi o moinho');
  }
}

function resetArm(text = 'Armar') {
  const b = $('c-arm');
  b.textContent = text;
  b.disabled = false;
  b.classList.add('primary');
}

async function armToggle() {
  if (crono.live) { if (!crono.finishing) finishTimer('parado'); return; }
  showErr('c-err', '');
  $('c-after').hidden = true;
  $('c-split').hidden = true;
  $('c-time').firstChild.nodeValue = '0,00';
  $('c-score').textContent = '';
  setPill('escuta', 'A abrir o microfone…');
  const fp = usableFp();
  const live = new Live(onCronoFrame, fp);
  crono.live = live;
  crono.finishing = false;
  crono.shown = false;
  crono.recId = null;
  lockTabs(true);
  const b = $('c-arm');
  b.textContent = 'Parar';
  b.classList.remove('primary');
  try {
    await live.start(defs.rawMic);
  } catch (e) {
    if (crono.live !== live) return;
    crono.live = null;
    lockTabs(false);
    resetArm();
    setPill('erro', 'Sem microfone');
    showErr('c-err', micErrorText(e));
    return;
  }
  if (crono.live !== live) { live.stop(); return; }
  scopeC.reset(live.sr);
  $('c-mode').textContent = modeText(fp);
  keepAwake(true);
}

// Fica guardada no telemóvel como "não guardada": só passa para as Gravações
// quando é classificada, comentada ou se carrega em Guardar.
async function finishTimer(why = 'auto') {
  const live = crono.live;
  if (!live) return;
  crono.live = null;
  live.stop();
  keepAwake(false);
  lockTabs(false);
  resetArm('Armar de novo');
  const det = live.det;
  if (!det) { setPill(why === 'parado' ? 'pronto' : 'erro', why === 'parado' ? 'Parado' : 'Não chegou som do microfone'); return; }
  // o resultado não muda com os 1,5 s gravados a mais (o detetor já tinha terminado)
  const cut = why !== 'auto' && det.state !== 'fim' ? why : null;
  const res = det.result();
  if (cut) res.reason = cut;
  if (!crono.shown || cut) showResult(res, det.mode, cut || 'auto');
  const rec = makeRec(live, 'medicao', { detection: res, mode: det.mode, pending: true });
  if (!defs.keepAudio) rec.wav = null;
  try {
    await idb.put(rec);
    crono.recId = rec.id;
    showCard(rec);
    askPersist();
    await prunePending();
  } catch (e) {
    showErr('c-err', `Não consegui guardar a medição no telemóvel: ${e?.message || e}`);
  }
  renderHistory();
}

function showCard(rec) {
  const box = $('c-editor');
  box.textContent = '';
  box.append(recEditor(rec, { auto: true }));
  $('c-after').hidden = false;
}

// Só se guarda o som das últimas medições por guardar; as mais antigas ficam só com o tempo.
const PENDING_AUDIO = 10, PENDING_MAX = 50;
async function prunePending() {
  const pend = (await idb.all()).filter((r) => r.pending);
  for (const [i, r] of pend.entries()) {
    if (i >= PENDING_MAX) await idb.del(r.id);
    else if (i >= PENDING_AUDIO && r.wav) { r.wav = null; r.audioDropped = true; await idb.put(r); }
  }
}

// ------------------------------------------------------------ classificação e nota
const VERDICTS = { certo: 'certa', parou_cedo: 'parou antes do moinho', parou_tarde: 'continuou depois do moinho', comecou_cedo: 'começou antes do moinho', nao_moinho: 'não era o moinho', falhou: 'não ouviu o moinho' };
const OPTS_DET = [['certo', 'Certa'], ['parou_cedo', 'Parou antes do moinho'], ['parou_tarde', 'Continuou depois do moinho'], ['comecou_cedo', 'Começou antes do moinho'], ['nao_moinho', 'Não era o moinho']];
const OPTS_NODET = [['certo', 'Certa, não houve moagem'], ['falhou', 'O moinho trabalhou e não o ouviu']];
const verdictMark = (r) => (!r.verdict ? '' : r.verdict === 'certo' ? '✓ certa' : `✗ ${VERDICTS[r.verdict] || 'errada'}`);

// Avisa os outros sítios do ecrã que mostram a mesma gravação quando ela muda.
const watchers = new Map();
function watch(id, el, fn) {
  if (!watchers.has(id)) watchers.set(id, new Set());
  watchers.get(id).add({ el, fn });
}
function notify(rec, from) {
  const set = watchers.get(rec.id);
  if (!set) return;
  for (const w of [...set]) {
    if (!w.el.isConnected) { set.delete(w); continue; }
    if (w.el !== from) w.fn(rec);
  }
}

async function saveRec(id, patch) {
  const rec = await idb.get(id);
  if (!rec) return { gone: true };
  if (rec.sent) return { sent: true, rec };
  const wasPending = !!rec.pending;
  Object.assign(rec, patch);
  delete rec.pending;
  if (wasPending) rec.savedAt = Date.now();
  rec.sent = false;
  await idb.put(rec);
  askPersist();
  return { rec, wasPending };
}

function textField(text, placeholder, flex, decimal = false) {
  const label = document.createElement('label');
  label.className = 'field';
  label.style.flex = flex;
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = placeholder;
  input.autocomplete = 'off';
  if (decimal) input.inputMode = 'decimal';
  label.append(text, input);
  return { label, input };
}

// Classificação, tempo manual e nota de uma gravação.
// auto: guarda logo ao escolher a classificação ou ao sair de um campo (Cronómetro);
// sem auto: só guarda com o botão (Gravações).
let edSeq = 0;
function recEditor(rec, { auto = false } = {}) {
  const isMed = rec.label === 'medicao';
  const wrap = document.createElement('div');
  wrap.className = 'editor';
  const status = document.createElement('p');
  status.className = 'ed-status';
  wrap.append(status);
  const radios = [];
  let manual = null;
  if (isMed) {
    const fs = document.createElement('fieldset');
    fs.className = 'labels';
    const name = `verdict-${++edSeq}`;
    for (const [v, t] of rec.detection?.detected ? OPTS_DET : OPTS_NODET) {
      const l = document.createElement('label');
      const i = document.createElement('input');
      i.type = 'radio'; i.name = name; i.value = v;
      const sp = document.createElement('span');
      sp.textContent = t;
      l.append(i, sp);
      fs.append(l);
      radios.push(i);
    }
    wrap.append(fs);
  }
  const row = document.createElement('div');
  row.className = 'row';
  if (isMed) {
    const m = textField('Tempo manual (s)', 'ex.: 8,4', '1 1 110px', true);
    manual = m.input;
    row.append(m.label);
  }
  const n = textField('Nota', isMed ? 'ex.: longe, café' : 'ex.: tampa aberta', '2 1 180px');
  const note = n.input;
  row.append(n.label);
  wrap.append(row);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn';
  btn.textContent = auto ? 'Guardar' : 'Guardar alterações';
  wrap.append(btn);

  let cur = rec;
  const fill = (r) => {
    radios.forEach((i) => { i.checked = i.value === r.verdict; });
    if (manual && document.activeElement !== manual) manual.value = r.manualSec != null ? String(r.manualSec).replace('.', ',') : '';
    if (document.activeElement !== note) note.value = r.note || '';
  };
  const paint = (r) => {
    cur = r;
    [...radios, manual, note, btn].filter(Boolean).forEach((x) => { x.disabled = !!r.sent; });
    btn.hidden = !!r.sent;
    status.dataset.s = r.sent ? 'sent' : r.pending ? 'pending' : 'saved';
    status.textContent = r.sent ? 'Já foi enviada: não dá para alterar.'
      : r.pending ? `Ainda não guardada. Classifica, escreve uma nota ou carrega em Guardar.${r.wav ? '' : ' Sem som: só se guarda o som das últimas 10 por guardar.'}`
        : auto ? 'Guardada nas gravações.' : 'Por enviar: podes alterar.';
  };
  const values = () => {
    const p = { note: note.value.trim() };
    if (isMed) {
      const v = radios.find((i) => i.checked)?.value;
      if (v) p.verdict = v;
      const m = manual.value.trim();
      p.manualSec = m ? parseNum(m) : null;
    }
    return p;
  };
  const commit = async () => {
    const out = await saveRec(cur.id, values());
    if (out.gone) { toast('Esta gravação foi apagada'); return; }
    if (out.sent) { paint(out.rec); fill(out.rec); toast('Já foi enviada: não dá para alterar'); return; }
    paint(out.rec);
    toast(out.wasPending ? 'Guardada nas gravações' : 'Alteração guardada');
    notify(out.rec, wrap);
  };
  if (auto) {
    radios.forEach((i) => i.addEventListener('change', commit));
    [manual, note].filter(Boolean).forEach((x) => x.addEventListener('change', commit));
  }
  btn.addEventListener('click', commit);
  watch(rec.id, wrap, (r) => { paint(r); fill(r); });
  fill(rec);
  paint(rec);
  return wrap;
}

// ------------------------------------------------------------ últimas medições
function histSummary(r) {
  const det = r.detection || {};
  const cut = { parado: 'parada', interrompido: 'interrompida' }[det.reason];
  const parts = [];
  if (det.detected) {
    parts.push(r.mode === 'calibrado' ? `café ${fmtS(det.cafeSec)} · vazio ${fmtS(det.vazioSec)}` : 'modo básico');
    if (cut && det.complete === false) parts.push(`${cut} a meio`);
  } else parts.push(cut ? `${cut} · moinho não detetado` : 'moinho não detetado');
  if (r.manualSec != null) parts.push(`manual ${fmtS(r.manualSec)}`);
  const vm = verdictMark(r);
  if (vm) parts.push(vm);
  if (r.note) parts.push(r.note);
  return parts.join(' · ');
}

function histItem(r) {
  let cur = r;
  const li = document.createElement('li');
  const head = document.createElement('button');
  head.type = 'button';
  head.className = 'hist-head';
  head.setAttribute('aria-expanded', 'false');
  const d = document.createElement('span'); d.className = 'd';
  const t = document.createElement('span'); t.className = 't';
  const s = document.createElement('span'); s.className = 's';
  const paint = (x) => {
    cur = x;
    d.textContent = dtf.format(x.createdAt);
    if (x.pending) {
      const tg = document.createElement('span');
      tg.className = 'tag pending';
      tg.textContent = 'não guardada';
      d.append(' ', tg);
    }
    t.textContent = x.detection?.detected ? fmtS(x.detection.totalSec) : '—';
    s.textContent = histSummary(x);
  };
  paint(r);
  head.append(d, t, s);
  const body = document.createElement('div');
  body.className = 'hist-body';
  body.hidden = true;
  const open = (on) => {
    body.hidden = !on;
    head.setAttribute('aria-expanded', String(on));
    if (on) crono.openHist = cur.id;
    else if (crono.openHist === cur.id) crono.openHist = null;
    if (on && !body.firstChild) body.append(recEditor(cur, { auto: true }));
  };
  head.addEventListener('click', () => open(body.hidden));
  watch(r.id, head, paint);
  li.append(head, body);
  if (crono.openHist === r.id) open(true);
  return li;
}

async function renderHistory() {
  let recs = [];
  try { recs = (await idb.all()).filter((r) => r.label === 'medicao'); } catch { /* sem armazenamento */ }
  const ol = $('c-hist');
  ol.textContent = '';
  const ok = recs.filter((r) => r.detection?.detected && r.detection.reason === 'ok');
  if (ok.length >= 2) {
    const last = ok.slice(0, 5).map((r) => r.detection.totalSec);
    const mean = last.reduce((a, b) => a + b, 0) / last.length;
    const sd = Math.sqrt(last.reduce((a, b) => a + (b - mean) ** 2, 0) / last.length);
    $('c-summary').textContent = `Média das últimas ${last.length}: ${fmtS(mean)} (± ${fmt(sd, 2)} s)`;
  } else $('c-summary').textContent = recs.length ? '' : 'Ainda não há medições.';
  if (recs.some((r) => r.pending)) $('c-summary').textContent += `${$('c-summary').textContent ? ' · ' : ''}Toca numa medição para a classificar ou guardar.`;
  for (const r of recs.slice(0, 20)) ol.append(histItem(r));
}

// ------------------------------------------------------------ GRAVAR
const scopeG = new Scope($('g-spec'), $('g-axis'), $('g-empty'));
const grav = { live: null, marks: [], open: null, lastR: null, raf: 0 };

function renderLabels() {
  const fs = $('g-labels');
  for (const key of ORDER) {
    const l = document.createElement('label');
    const i = document.createElement('input');
    i.type = 'radio'; i.name = 'g-label'; i.value = key; i.id = `g-label-${key}`;
    i.checked = defs.label === key;
    i.addEventListener('change', () => { defs.label = key; saveDefs(); $('g-hint').textContent = LABELS[key].hint; });
    const s = document.createElement('span');
    s.textContent = LABELS[key].short;
    l.append(i, s);
    fs.append(l);
  }
  if (!LABELS[defs.label] || defs.label === 'medicao') defs.label = 'cafe';
  $('g-hint').textContent = LABELS[defs.label].hint;
}

function gravUi() {
  grav.raf = 0;
  const live = grav.live;
  if (!live) return;
  $('g-elapsed').textContent = fmtS(live.seconds(), 1);
  $('g-score').textContent = scoreText(grav.lastR, live.det);
}

function onRecFrame(f, r, live) {
  scopeG.push(f.spec, r);
  grav.lastR = r;
  if (!grav.raf) grav.raf = requestAnimationFrame(gravUi);
  if (live.seconds() >= 60) recStop();
}

function setRecUi(on) {
  $('g-rec').setAttribute('aria-pressed', String(on));
  $('g-rec').setAttribute('aria-label', on ? 'Parar e guardar' : 'Gravar');
  $('g-rec-hint').textContent = on ? 'A gravar… toca para parar e guardar' : 'Toca para gravar (máx. 60 s)';
  $('g-mark').disabled = !on;
  $('g-mark').setAttribute('aria-pressed', 'false');
  $('g-mark').textContent = 'Toca quando o moinho começar';
  document.querySelectorAll('#g-labels input').forEach((i) => { i.disabled = on; });
}

async function recToggle() {
  if (grav.live) { recStop(); return; }
  showErr('g-err', '');
  const fp = usableFp();
  const live = new Live(onRecFrame, fp);
  Object.assign(grav, { live, marks: [], open: null, lastR: null });
  lockTabs(true);
  setRecUi(true);
  $('g-elapsed').textContent = '0,0 s';
  try {
    await live.start(defs.rawMic);
  } catch (e) {
    grav.live = null;
    lockTabs(false);
    setRecUi(false);
    showErr('g-err', micErrorText(e));
    return;
  }
  if (grav.live !== live) return;
  scopeG.reset(live.sr);
  $('g-mode').textContent = modeText(fp);
  keepAwake(true);
}

function markToggle() {
  const live = grav.live;
  if (!live) return;
  const t = live.seconds();
  const b = $('g-mark');
  if (grav.open == null) {
    grav.open = t;
    b.setAttribute('aria-pressed', 'true');
    b.textContent = 'A moer… toca quando parar';
  } else {
    grav.marks.push([Math.round(grav.open * 1000) / 1000, Math.round(t * 1000) / 1000]);
    grav.open = null;
    b.setAttribute('aria-pressed', 'false');
    b.textContent = `Marcado ${fmt(grav.marks.at(-1)[1] - grav.marks.at(-1)[0], 1)} s · toca se voltar a moer`;
  }
}

async function recStop() {
  const live = grav.live;
  if (!live) return;
  grav.live = null;
  live.stop();
  keepAwake(false);
  lockTabs(false);
  if (grav.open != null) grav.marks.push([grav.open, live.seconds()]);
  grav.open = null;
  setRecUi(false);
  if (live.seconds() < 0.5 || !live.det) { toast('Gravação demasiado curta, não foi guardada'); return; }
  const label = defs.label;
  const rec = makeRec(live, label, { marks: grav.marks, detection: live.det.result(), mode: live.det.mode });
  try {
    await idb.put(rec);
    askPersist();
    toast(`Guardado: ${LABELS[label].name.toLowerCase()}, ${fmtS(rec.durationSec, 1)}`);
    if (FP_LABELS.has(label)) await rebuildFp();
  } catch (e) {
    showErr('g-err', `Não consegui guardar: ${e?.message || e}`);
  }
}

// ------------------------------------------------------------ impressão digital
async function decodeRec(rec) {
  const { samples, sampleRate } = D.decodeWav(await rec.wav.arrayBuffer());
  return { samples, sampleRate };
}
async function rebuildFp() {
  const recs = (await idb.all()).filter((r) => FP_LABELS.has(r.label) && r.wav);
  const items = [];
  for (const r of recs) {
    const { samples, sampleRate } = await decodeRec(r);
    items.push({ label: r.label, marks: r.marks || [], sampleRate, frames: D.analyzeSamples(samples, sampleRate).frames });
  }
  fingerprint = items.length ? D.buildFingerprint(items) : null;
  if (fingerprint) {
    fingerprint.sources = recs.map((r) => r.id);
    ls.set(FP_KEY, fingerprint);
  } else {
    try { localStorage.removeItem(FP_KEY); } catch { /* nada */ }
  }
  renderFp(recs);
}

function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

function renderFp(recs) {
  const fp = fingerprint;
  const st = $('fp-status');
  const cv = $('fp-chart');
  const ok = D.fingerprintUsable(fp);
  if (!ok) {
    st.textContent = 'Ainda sem impressão digital. Grava pelo menos 2 cafés normais e 1 em vazio. Até lá, o cronómetro usa o modo básico, que só deteta subidas de volume.';
  } else {
    const c = fp.classes;
    const part = (k, n) => (c[k] ? `${n}: ${c[k].nRecs} gravaç${c[k].nRecs === 1 ? 'ão' : 'ões'}, ${fmt(c[k].sec, 1)} s de moinho` : `${n}: falta`);
    st.textContent = `${part('cafe', 'Com café')} · ${part('vazio', 'Em vazio')}.${c.vazio ? '' : ' Sem exemplos em vazio, a app não distingue quando o café acaba.'}`;
  }
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  if (!fp || !fp.bg) return;
  const series = [['bg', fp.bg, cssVar('--muted')]];
  if (fp.classes.cafe) series.push(['cafe', fp.classes.cafe.mu, cssVar('--accent')]);
  if (fp.classes.vazio) series.push(['vazio', fp.classes.vazio.mu, cssVar('--vazio')]);
  const all = series.flatMap((s) => s[1]);
  const ymin = Math.floor(Math.min(...all) / 10) * 10, ymax = Math.ceil(Math.max(...all) / 10) * 10;
  const padL = 34 * dpr, padB = 18 * dpr, padT = 6 * dpr, padR = 6 * dpr;
  const n = fp.bg.length;
  const X = (k) => padL + (k / (n - 1)) * (W - padL - padR);
  const Y = (v) => padT + (1 - (v - ymin) / (ymax - ymin || 1)) * (H - padT - padB);
  ctx.font = `${10 * dpr}px ui-monospace, Menlo, monospace`;
  ctx.fillStyle = cssVar('--muted');
  ctx.strokeStyle = cssVar('--line');
  ctx.lineWidth = 1;
  // bandas características do café
  if (fp.classes.cafe) {
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = cssVar('--accent');
    for (const k of fp.classes.cafe.charBands) ctx.fillRect(X(k) - (W - padL - padR) / (2 * (n - 1)), padT, (W - padL - padR) / (n - 1), H - padT - padB);
    ctx.globalAlpha = 1;
    ctx.fillStyle = cssVar('--muted');
  }
  for (let v = ymin; v <= ymax; v += 10) {
    ctx.beginPath(); ctx.moveTo(padL, Y(v)); ctx.lineTo(W - padR, Y(v)); ctx.stroke();
    ctx.fillText(`${v}`, 2 * dpr, Y(v) + 3 * dpr);
  }
  const centers = fp.centers;
  for (const [f, t] of [[100, '100 Hz'], [1000, '1 kHz'], [10000, '10 kHz']]) {
    let k = 0;
    while (k < n - 1 && centers[k + 1] < f) k++;
    const frac = k + (Math.log(f) - Math.log(centers[k])) / (Math.log(centers[Math.min(n - 1, k + 1)]) - Math.log(centers[k]) || 1);
    const x = X(Math.min(n - 1, Math.max(0, frac)));
    ctx.fillText(t, Math.min(W - 40 * dpr, Math.max(padL, x - 12 * dpr)), H - 4 * dpr);
  }
  for (const [, ys, color] of series) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ys.forEach((v, k) => (k ? ctx.lineTo(X(k), Y(v)) : ctx.moveTo(X(k), Y(v))));
    ctx.stroke();
  }
}

// ------------------------------------------------------------ GRAVAÇÕES
async function renderList() {
  let recs = [];
  try { recs = (await idb.all()).filter((r) => !r.pending); } catch (e) { showErr('send-status', `Armazenamento indisponível: ${e?.message || e}`); }
  renderFp(recs);
  const ul = $('rec-list');
  ul.textContent = '';
  $('rec-empty').hidden = recs.length > 0;
  for (const r of recs) ul.append(recItem(r));
  renderSend(recs);
}

function recItem(r) {
  const li = document.createElement('li');
  const head = document.createElement('button');
  head.className = 'rec-head';
  head.setAttribute('aria-expanded', 'false');
  const tag = document.createElement('span');
  tag.className = `tag ${r.label === 'cafe' ? 'cafe' : r.label === 'vazio' ? 'vazio' : ''}`;
  tag.textContent = LABELS[r.label]?.short || r.label;
  const when = document.createElement('span');
  when.className = 'when';
  when.textContent = dtf.format(r.createdAt);
  const sm = document.createElement('small');
  const paintSmall = (x) => {
    const det = x.detection;
    sm.textContent = [
      `${fmtS(x.durationSec, 1)} gravados`,
      det?.detected && `moinho ${fmtS(det.totalSec)}`,
      x.marks?.length && `${x.marks.length} marca${x.marks.length > 1 ? 's' : ''}`,
      verdictMark(x),
      x.note,
    ].filter(Boolean).join(' · ');
  };
  paintSmall(r);
  watch(r.id, sm, paintSmall);
  when.append(sm);
  const st = document.createElement('span');
  st.className = `st ${r.sent ? 'sent' : ''}`;
  st.textContent = r.sent ? 'enviada' : 'por enviar';
  head.append(tag, when, st);
  const body = document.createElement('div');
  body.className = 'rec-body';
  body.hidden = true;
  head.addEventListener('click', () => {
    const open = body.hidden;
    body.hidden = !open;
    head.setAttribute('aria-expanded', String(open));
    if (open && !body.dataset.ready) { body.dataset.ready = '1'; fillRecBody(body, r, li); }
  });
  li.append(head, body);
  return li;
}

async function fillRecBody(body, r, li) {
  const facts = document.createElement('dl');
  facts.className = 'facts';
  const add = (k, v) => { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; facts.append(dt, dd); };
  add('Tipo', LABELS[r.label]?.name || r.label);
  add('Duração', fmtS(r.durationSec, 1));
  if (r.marks?.length) add('Marcado', r.marks.map(([s, e]) => `${fmt(s, 1)}–${fmt(e, 1)} s (${fmt(e - s, 1)} s)`).join(', '));
  if (r.detection) add('Deteção', r.detection.detected ? `${fmtS(r.detection.totalSec)}${r.mode === 'calibrado' ? ` (café ${fmtS(r.detection.cafeSec)}, vazio ${fmtS(r.detection.vazioSec)})` : ''} · ${r.mode}` : 'não detetado');
  if (r.sent) {
    if (r.manualSec != null) add('Manual', fmtS(r.manualSec));
    if (r.verdict) add('Avaliação', VERDICTS[r.verdict] || r.verdict);
    if (r.note) add('Nota', r.note);
  }
  const micBits = [r.mic?.ctxRate && `${r.mic.ctxRate} Hz`, r.mic?.noiseSuppression === false ? 'sem supressão' : r.mic?.noiseSuppression ? 'com supressão' : null].filter(Boolean);
  if (micBits.length) add('Microfone', micBits.join(' · '));
  if (r.wav) {
    const cv = document.createElement('canvas');
    body.append(cv);
    const audio = document.createElement('audio');
    audio.controls = true;
    audio.preload = 'none';
    audio.src = URL.createObjectURL(r.wav);
    body.append(audio);
    try {
      const { samples, sampleRate } = await decodeRec(r);
      const an = D.analyzeSamples(samples, sampleRate, { spec: true });
      const fp = usableFp();
      const off = D.detectOffline(an.frames, sampleRate, fp);
      drawRecording(cv, an, sampleRate, r.marks || [], off.frameCls);
      const res = off.result;
      add('Com a impressão atual', res.detected ? `${fmtS(res.totalSec)}${fp ? ` (café ${fmtS(res.cafeSec)}, vazio ${fmtS(res.vazioSec)})` : ''}` : 'não detetado');
    } catch (e) {
      add('Erro', String(e?.message || e));
    }
  }
  body.append(facts);
  if (!r.sent) body.append(recEditor(r));
  const row = document.createElement('div');
  row.className = 'row';
  if (r.wav && navigator.canShare) {
    const share = document.createElement('button');
    share.className = 'btn small';
    share.textContent = 'Partilhar ficheiro';
    const file = new File([r.wav], `${r.id}.wav`, { type: 'audio/wav' });
    share.addEventListener('click', () => {
      if (!navigator.canShare({ files: [file] })) { toast('Este aparelho não partilha ficheiros de áudio'); return; }
      navigator.share({ files: [file], title: r.id }).catch(() => {});
    });
    row.append(share);
  }
  const del = document.createElement('button');
  del.className = 'btn small danger';
  del.textContent = 'Apagar';
  const no = document.createElement('button');
  no.className = 'btn small';
  no.textContent = 'Não';
  no.hidden = true;
  no.addEventListener('click', () => { delete del.dataset.confirm; del.textContent = 'Apagar'; no.hidden = true; });
  del.addEventListener('click', async () => {
    if (!del.dataset.confirm) { del.dataset.confirm = '1'; del.textContent = 'Apagar mesmo'; no.hidden = false; return; }
    await idb.del(r.id);
    li.remove();
    toast('Gravação apagada');
    if (FP_LABELS.has(r.label)) await rebuildFp();
    renderSend((await idb.all()).filter((x) => !x.pending));
  });
  row.append(del, no);
  body.append(row);
}

function renderSend(recs) {
  const pending = recs.filter((r) => !r.sent).length;
  const configured = defs.owner && defs.repo && defs.token;
  $('send-btn').disabled = !configured || !pending || sending;
  $('send-status').textContent = !configured
    ? 'Configura o envio no separador Definições.'
    : pending ? `${pending} gravaç${pending === 1 ? 'ão' : 'ões'} por enviar para ${defs.owner}/${defs.repo}.` : 'Está tudo enviado.';
}

// ------------------------------------------------------------ GitHub
async function gh(path, { method = 'GET', body } = {}) {
  const r = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${defs.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) {
    let msg = '';
    try { msg = (await r.json()).message || ''; } catch { /* sem corpo */ }
    throw Object.assign(new Error(`GitHub ${r.status}${msg ? `: ${msg}` : ''}`), { status: r.status });
  }
  return r.status === 204 ? null : r.json();
}
const utf8b64 = (s) => btoa(unescape(encodeURIComponent(s)));
function blobB64(blob) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(',')[1] || '');
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(blob);
  });
}
function ghErrorText(e) {
  if (e?.status === 401) return 'O token não é válido ou expirou. Cria um novo em Definições.';
  if (e?.status === 403) return 'O token não tem permissão de escrita (Contents: Read and write).';
  if (e?.status === 404) return 'Repositório não encontrado, ou o token não tem acesso a ele.';
  if (e instanceof TypeError) return 'Sem ligação à internet.';
  return e?.message || String(e);
}

let sending = false;
async function sendAll() {
  if (sending) return;
  const { owner, repo } = defs;
  const recs = (await idb.all()).filter((r) => !r.sent && !r.pending).reverse();
  if (!recs.length) return;
  sending = true;
  $('send-btn').disabled = true;
  const prog = $('send-prog');
  prog.hidden = false;
  prog.max = recs.length + 2;
  prog.value = 0;
  try {
    const R = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const info = await gh(R);
    const branch = info.default_branch || 'main';
    let ref;
    try {
      ref = await gh(`${R}/git/ref/heads/${branch}`);
    } catch (e) {
      if (e.status !== 409 && e.status !== 404) throw e;
      await gh(`${R}/contents/README.md`, { method: 'PUT', body: { message: 'Início', content: utf8b64('# Gravações do Cronómetro do Moinho\n'), branch } });
      ref = await gh(`${R}/git/ref/heads/${branch}`);
    }
    const parent = ref.object.sha;
    const baseTree = (await gh(`${R}/git/commits/${parent}`)).tree.sha;
    prog.value = 1;
    const tree = [];
    for (const r of recs) {
      const d = new Date(r.createdAt);
      const dir = `gravacoes/${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const base = `${dir}/${r.id}`;
      if (r.wav) {
        $('send-status').textContent = `A enviar ${r.id}…`;
        const blob = await gh(`${R}/git/blobs`, { method: 'POST', body: { content: await blobB64(r.wav), encoding: 'base64' } });
        tree.push({ path: `${base}.wav`, mode: '100644', type: 'blob', sha: blob.sha });
      }
      const { wav, ...meta } = r;
      meta.labelName = LABELS[r.label]?.name;
      meta.createdAtIso = d.toISOString();
      tree.push({ path: `${base}.json`, mode: '100644', type: 'blob', content: `${JSON.stringify(meta, null, 2)}\n` });
      prog.value += 1;
    }
    if (fingerprint) tree.push({ path: 'impressao-digital.json', mode: '100644', type: 'blob', content: `${JSON.stringify(fingerprint)}\n` });
    tree.push({ path: 'dispositivo.json', mode: '100644', type: 'blob', content: `${JSON.stringify({ app: VERSION, ua: navigator.userAgent, mic: lastMic }, null, 2)}\n` });
    const t = await gh(`${R}/git/trees`, { method: 'POST', body: { base_tree: baseTree, tree } });
    const counts = {};
    for (const r of recs) counts[r.label] = (counts[r.label] || 0) + 1;
    const msg = `${recs.length} gravaç${recs.length === 1 ? 'ão' : 'ões'}: ${Object.entries(counts).map(([k, n]) => `${n} ${LABELS[k]?.short.toLowerCase() || k}`).join(', ')}`;
    const commit = await gh(`${R}/git/commits`, { method: 'POST', body: { message: msg, tree: t.sha, parents: [parent] } });
    await gh(`${R}/git/refs/heads/${branch}`, { method: 'PATCH', body: { sha: commit.sha } });
    for (const r of recs) { r.sent = true; r.sentAt = Date.now(); await idb.put(r); }
    prog.value = prog.max;
    toast(`Enviadas ${recs.length} gravaç${recs.length === 1 ? 'ão' : 'ões'}`);
  } catch (e) {
    toast(ghErrorText(e), 5000);
  } finally {
    sending = false;
    prog.hidden = true;
    renderList();
  }
}

// ------------------------------------------------------------ DEFINIÇÕES
function tokenLink() {
  const p = new URLSearchParams({ name: 'Cronómetro do Moinho', description: 'Enviar gravações da app', expires_in: '90', contents: 'write' });
  if (defs.owner) p.set('target_name', defs.owner);
  return `https://github.com/settings/personal-access-tokens/new?${p}`;
}
async function renderDefs() {
  $('d-owner').value = defs.owner;
  $('d-repo').value = defs.repo;
  $('d-token').value = defs.token;
  $('d-raw').checked = defs.rawMic;
  $('d-keep').checked = defs.keepAudio;
  $('d-token-link').href = tokenLink();
  let usage = '';
  try {
    const est = await navigator.storage?.estimate?.();
    if (est) usage = `${fmt(est.usage / 1048576, 1)} MB usados`;
    const persisted = await navigator.storage?.persisted?.();
    if (persisted != null) usage += persisted ? ' · persistente' : ' · pode ser limpo pelo sistema';
  } catch { /* opcional */ }
  let n = 0, np = 0;
  try { const all = await idb.all(); np = all.filter((r) => r.pending).length; n = all.length - np; } catch { /* nada */ }
  const m = lastMic;
  $('d-diag').textContent = [
    `versão ${VERSION}`,
    `gravações ${n} · medições por guardar ${np}${usage ? ` · ${usage}` : ''}`,
    m ? `microfone: ${m.ctxRate} Hz · via ${m.via} · eco ${m.echoCancellation ?? '?'} · supressão ${m.noiseSuppression ?? '?'} · ganho auto ${m.autoGainControl ?? '?'}` : 'microfone: ainda não usado',
    `impressão digital: ${D.fingerprintUsable(fingerprint) ? Object.keys(fingerprint.classes).join(' + ') : 'nenhuma'}`,
    navigator.userAgent,
  ].join('\n');
}
function saveDefsFromForm() {
  defs.owner = $('d-owner').value.trim() || pagesOwner;
  defs.repo = $('d-repo').value.trim() || 'cronometro-moinho-dados';
  defs.token = $('d-token').value.trim();
  defs.rawMic = $('d-raw').checked;
  defs.keepAudio = $('d-keep').checked;
  saveDefs();
  $('d-token-link').href = tokenLink();
}
async function testGh() {
  saveDefsFromForm();
  const out = $('d-test-out');
  if (!defs.owner || !defs.token) { out.textContent = 'Preenche o utilizador e o token.'; return; }
  out.textContent = 'A testar…';
  try {
    const info = await gh(`/repos/${encodeURIComponent(defs.owner)}/${encodeURIComponent(defs.repo)}`);
    const canPush = info.permissions ? info.permissions.push : null;
    out.textContent = `Ligação OK: ${info.full_name} (${info.private ? 'privado' : 'público'})${canPush === false ? ', mas o token não pode escrever.' : '.'}${info.private ? '' : ' Atenção: este repositório é público e as gravações ficariam visíveis.'}`;
  } catch (e) {
    out.textContent = ghErrorText(e);
  }
}

// ------------------------------------------------------------ arranque
function init() {
  $('ver').textContent = `v${VERSION}`;
  document.querySelectorAll('nav.tabs button').forEach((b) => b.addEventListener('click', () => {
    if (tabsLocked && b.getAttribute('aria-current') !== 'page') { toast('Termina primeiro a gravação ou a medição'); return; }
    showView(b.dataset.view);
  }));
  $('c-arm').addEventListener('click', armToggle);
  $('g-rec').addEventListener('click', recToggle);
  $('g-mark').addEventListener('click', markToggle);
  $('fp-rebuild').addEventListener('click', async () => { $('fp-status').textContent = 'A calcular…'; await rebuildFp(); toast('Impressão digital recalculada'); });
  $('send-btn').addEventListener('click', sendAll);
  $('d-save').addEventListener('click', () => { saveDefsFromForm(); toast('Definições guardadas'); });
  $('d-test').addEventListener('click', testGh);
  $('d-raw').addEventListener('change', saveDefsFromForm);
  $('d-keep').addEventListener('change', saveDefsFromForm);
  renderLabels();
  $('c-mode').textContent = modeText(usableFp());
  $('g-mode').textContent = modeText(usableFp());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    if (crono.live) finishTimer('interrompido');
    if (grav.live) recStop();
  });
  const v = ls.get('moinho.view', 'v-crono');
  showView(document.getElementById(v) ? v : 'v-crono');
}
init();

// acesso para testes automáticos
window.__moinho = { D, idb, defs, rebuildFp, get fingerprint() { return fingerprint; } };
