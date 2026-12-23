// Trailer de la actualización 0.7 → 0.9: graba las tomas de la página (web local en http://127.0.0.1:5173), cuadro por cuadro.
// Mismo método que record-07.mjs. Los datos son reales (replays y partidas de Goldpicuso); usa un navegador aparte (out/perfil09-*).
// Uso: node record-09.mjs h setup      (una vez: carga el perfil y analiza los últimos 50 replays; después se copia para v)
//      node record-09.mjs h|v [toma]   (todas, o una: snpick, sntries, sesiones, warm, nivel, plan, aim, favs, mods, bpm, fondo)
//      node record-09.mjs h ver '#/perfil'   (una foto de una pantalla, para mirar)
import { chromium } from 'playwright-core';
import { mkdir, writeFile, rm, readdir, stat, readFile, cp } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const R = 'D:/osu!/Replays/', DR = 'D:/osu!/Data/r/';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const O = process.argv[2] || 'h', ONLY = process.argv[3], ARG = process.argv[4];
const URL = 'http://127.0.0.1:5173/';
const FPS = 30, STEP = 1000 / FPS;
const VIEW = O === 'v' ? { width: 560, height: 868, dsf: 2.2 } : { width: 1280, height: 720, dsf: 1.6 };
const OUT = `rec09/${O}`;
const want = (n) => !ONLY || ONLY === n;
const NOW = Number(process.env.NOW) || Date.now();
// cada toma arranca de una copia limpia del perfil preparado: así se pueden grabar varias a la vez
const BASE = fileURLToPath(new global.URL('./out/perfil09', import.meta.url)), PROF = /^setup/.test(ONLY) ? BASE : `${BASE}-${O}-${ONLY || 'todas'}${process.env.NOW || ''}`;
if (ONLY === 'setup') await rm(BASE, { recursive: true, force: true });
else if (ONLY !== 'setup2') { await rm(PROF, { recursive: true, force: true }); await cp(BASE, PROF, { recursive: true }); }
const ctx = await chromium.launchPersistentContext(PROF, { executablePath: CHROME, headless: true, args: ['--hide-scrollbars', '--disable-gpu'], viewport: { width: VIEW.width, height: VIEW.height }, deviceScaleFactor: VIEW.dsf, colorScheme: 'dark', locale: 'en-US' });
await ctx.addInitScript(() => {
  try {
    localStorage.setItem('osu-coach-lang', 'en'); localStorage.setItem('osu-coach-volume', '0');
    localStorage.setItem('osu-coach-guides', JSON.stringify({ plan: 1, analizar: 1, snipe: 1, sesiones: 1 }));
    localStorage.setItem('osu-coach-news', '0.9'); localStorage.setItem('osu-coach-newweek-closed', '1');
  } catch {}
  let C = null;
  Object.defineProperty(window, 'ReplayViewer', { configurable: true, get: () => C, set: (K) => { C = class extends K { constructor(...a) { super(...a); window.__viewer = this; } }; } });
  // Las animaciones de CSS no siguen al reloj congelado: se avanzan a mano, un cuadro por vez.
  const at = new WeakMap();
  window.__step = (ms) => { for (const a of document.getAnimations()) {
    if (!at.has(a)) { at.set(a, a.currentTime ?? 0); a.pause(); continue; }
    const v = at.get(a) + ms, end = a.effect?.getComputedTiming().endTime; at.set(a, v);
    if (Number.isFinite(end) && v >= end) { try { a.finish(); } catch {} } else a.currentTime = v;
  } };
});
await ctx.route(/osu\.direct|catboy|nerinyan|beatconnect|b\.ppy\.sh\/preview/, (r) => r.abort()); // sin canciones: tienen dueño
// NOW: la página como estaba en otro momento (solo ve las partidas hasta ahí)
if (process.env.NOW) {
  await ctx.route('**/api/plays*', async (r) => { try { const j = await (await r.fetch()).json(); await r.fulfill({ json: { ...j, plays: j.plays.filter((p) => p[0] <= NOW) } }); } catch {} });
  await ctx.route('**/api/recent/*', async (r) => { try { const j = await (await r.fetch()).json(); await r.fulfill({ json: { ...j, plays: (j.plays ?? []).filter((p) => p[0] <= NOW) } }); } catch {} });
  await ctx.addInitScript((now) => { try { localStorage.setItem('osu-coach-history', JSON.stringify(JSON.parse(localStorage.getItem('osu-coach-history') || '[]').filter((e) => e.d <= now))); localStorage.setItem('osu-coach-plays', JSON.stringify(JSON.parse(localStorage.getItem('osu-coach-plays') || '[]').filter((e) => e[0] <= now))); } catch {} }, NOW);
}
const page = ctx.pages()[0] ?? await ctx.newPage();
page.on('pageerror', (e) => console.log('[error en la página]', e.message));
page.on('dialog', (d) => d.accept());
await page.clock.install({ time: new Date(NOW) });
page.on('load', () => page.addStyleTag({ content: '#navVol,.volfloat{display:none!important} html{scroll-behavior:auto!important}' }).catch(() => {}));

let cur = null;
async function frame() {
  await page.screenshot({ path: `${cur.dir}/f_${String(cur.n).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 93, caret: 'initial' });
  cur.n++;
  await page.clock.runFor(STEP);
  await page.evaluate((ms) => window.__step?.(ms), STEP);
}
async function wait(ms) {
  if (!cur) { await page.clock.runFor(ms); return; }
  const n = Math.round(ms / STEP);
  for (let i = 0; i < n; i++) await frame();
}
async function until(fn, max = 90000) {
  const t0 = Date.now();
  while (!(await fn())) {
    if (Date.now() - t0 > max) throw new Error('tiempo agotado');
    if (cur) await frame(); else await page.clock.runFor(STEP * 3);
    await new Promise((r) => setTimeout(r, 30));
  }
}
const measure = (sels) => page.evaluate((sels) => Object.fromEntries(sels.map((q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return [q, r && { x: r.x, y: r.y, w: r.width, h: r.height }]; })), sels);
async function start(name, sels = [], extra = {}) {
  const dir = `${OUT}/${name}`;
  if (ONLY && ONLY !== name) { cur = null; return; }
  await rm(dir, { recursive: true, force: true }); await mkdir(dir, { recursive: true });
  cur = { name, dir, n: 0, clicks: [], rects: await measure(sels), extra };
}
async function stop(sels = []) {
  if (!cur) return;
  const meta = { name: cur.name, fps: FPS, w: VIEW.width, h: VIEW.height, dsf: VIEW.dsf, frames: cur.n, clicks: cur.clicks, rects: cur.rects, rectsEnd: await measure(sels), ...cur.extra };
  await writeFile(`${cur.dir}/meta.json`, JSON.stringify(meta));
  console.log(`${cur.name}: ${cur.n} cuadros (${(cur.n / FPS).toFixed(1)} s)`);
  cur = null;
}
async function tap(selector, { pause = 300, click = true } = {}) {
  const el = page.locator(selector).first();
  const b = await el.boundingBox();
  if (cur && b) cur.clicks.push({ t: cur.n / FPS, x: b.x + b.width / 2, y: b.y + b.height / 2 });
  await wait(pause);
  if (!click) return;
  const visible = b && b.y >= 0 && b.y + b.height <= VIEW.height;
  if (visible) await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  else await el.evaluate((x) => x.click());
  await page.mouse.move(2, 2);
}
async function glide(selector, { offset = 12, ms = 1100 } = {}) {
  const p = page.evaluate(async ({ selector, offset, ms }) => {
    const el = document.querySelector(selector);
    const to = Math.min(document.documentElement.scrollHeight - innerHeight, el.getBoundingClientRect().top + scrollY - offset);
    const from = scrollY, t0 = performance.now();
    const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
    await new Promise((res) => { const f = (now) => { const k = Math.min(1, (now - t0) / ms); scrollTo(0, from + (to - from) * ease(k)); k < 1 ? requestAnimationFrame(f) : res(); }; requestAnimationFrame(f); });
  }, { selector, offset, ms });
  await wait(ms + STEP * 3);
  await p;
}
const jumpTo = (selector, offset = 12) => page.evaluate(({ selector, offset }) => { const el = document.querySelector(selector); scrollTo(0, el.getBoundingClientRect().top + scrollY - offset); }, { selector, offset });
const mark = (sel, text, id) => page.evaluate(({ sel, text, id }) => { const el = [...document.querySelectorAll(sel)].find((x) => x.textContent.includes(text)); if (!el) return null; el.id = id; return '#' + id; }, { sel, text, id });
// Tarjetas que caen en cascada (con requestAnimationFrame: sigue al reloj de la grabación)
const cascade = (sel, { step = 70, dur = 420, max = 14 } = {}) => page.evaluate(({ sel, step, dur, max }) => {
  const els = [...document.querySelectorAll(sel)];
  els.forEach((e) => { e.style.opacity = '0'; e.style.transform = 'translateY(-22px) scale(.97)'; });
  const t0 = performance.now(), back = (x) => 1 + 2.2 * Math.pow(x - 1, 3) + 1.2 * Math.pow(x - 1, 2);
  const f = (now) => {
    let busy = false;
    els.forEach((e, i) => {
      const k = Math.max(0, Math.min(1, (now - t0 - Math.min(i, max) * step) / dur));
      if (k < 1) busy = true;
      e.style.opacity = String(Math.min(1, k * 2)); e.style.transform = k >= 1 ? '' : `translateY(${(-22 * (1 - back(k))).toFixed(1)}px) scale(${(0.97 + 0.03 * k).toFixed(3)})`;
    });
    if (busy) requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
}, { sel, step, dur, max });
let paused = false;
async function go(hash) {
  await page.goto(URL + hash);
  if (!paused) { await page.clock.pauseAt(NOW + 1000); paused = true; }
  await page.clock.runFor(500);
  await page.waitForTimeout(1200);
  await page.evaluate(() => scrollTo(0, 0));
  await page.clock.runFor(1500);
}
const settle = (ms = 1000) => page.waitForTimeout(ms);

// ---------- preparar: tu perfil y los últimos 50 replays analizados (no se graba) ----------
if (ONLY === 'setup') {
  await go('#/completo');
  const files = (await Promise.all((await readdir(R)).filter((f) => f.endsWith('.osr')).map(async (f) => ({ f: R + f, m: (await stat(R + f)).mtimeMs })))).sort((a, b) => b.m - a.m).slice(0, 50).map((x) => x.f);
  await page.setInputFiles('#cFilesInput', files);
  await until(() => page.evaluate(() => (document.querySelector('#c-result')?.textContent.length ?? 0) > 300), 900000);
  await settle(1500); await page.clock.runFor(2000);
  console.log('historial:', await page.evaluate(() => JSON.parse(localStorage.getItem('osu-coach-history') || '[]').length), 'replays');
  await go('#/perfil/analisis');
  await page.fill('#uSearch input', 'Goldpicuso'); await page.keyboard.press('Enter');
  await until(() => page.evaluate(() => /206pp|Goldpicuso/.test(document.querySelector('#view-perfil').innerText) && document.querySelector('#view-perfil').innerText.length > 1500), 60000);
  await settle(1500); await page.clock.runFor(1000);
  await page.screenshot({ path: 'shots/ver09-setup.jpg', type: 'jpeg', quality: 80 });
  console.log(await page.evaluate(() => [...document.querySelectorAll('#view-perfil button')].map((b) => b.textContent.trim()).filter(Boolean).slice(0, 30)));
}
if (ONLY === 'ver') { await go(ARG); if (/sesiones/.test(ARG)) await until(() => page.evaluate(() => !!document.querySelector('.sesbars.big')), 60000); await settle(2500); await page.clock.runFor(1500); console.log(await page.evaluate(() => document.querySelector('.snburn')?.innerText ?? '')); await page.screenshot({ path: process.env.FOTO || 'shots/ver09.jpg', type: 'jpeg', quality: 80, fullPage: !!process.argv[5] }); }
//TOMAS
const tapQuiet = (sel) => page.evaluate((q) => { const b = document.querySelector(q); if (!b) throw new Error('no está ' + q); b.click(); }, sel);
const V = O === 'v', TOP = V ? 78 : 84;
const JUL = +new Date('2026-07-01T00:00:00'), COIN = 'bafed6c637393bfbfefa8cc5b180238c';
const coinFiles = async () => (await readdir(DR)).filter((f) => f.startsWith(COIN) && f.endsWith('.osr')).sort().map((f) => DR + f);
const has = (sel) => page.evaluate((s) => !!document.querySelector(s), sel);
const show = (fn, arg) => page.evaluate(fn, arg);
// barras que crecen de a una (con requestAnimationFrame: sigue al reloj de la grabación)
const grow = (sel, { step = 90, dur = 320, origin = 'bottom' } = {}) => page.evaluate(({ sel, step, dur, origin }) => {
  const els = [...document.querySelectorAll(sel)], t0 = performance.now();
  els.forEach((e) => { e.style.transformOrigin = origin; e.style.transform = 'scaleY(0)'; });
  const f = (now) => { let busy = false; els.forEach((e, i) => { const k = Math.max(0, Math.min(1, (now - t0 - i * step) / dur)), b = 1 + 2.4 * Math.pow(k - 1, 3) + 1.4 * Math.pow(k - 1, 2); if (k < 1) busy = true; e.style.transform = k >= 1 ? '' : `scaleY(${Math.max(0, b)})`; }); if (busy) requestAnimationFrame(f); };
  requestAnimationFrame(f);
}, { sel, step, dur, origin });
async function pickCoin() {
  await go('#/perfil/snipe');
  await until(() => has('#snFind'));
  await page.fill('#snFind', 'insert coin'); await page.clock.runFor(600);
  await until(() => has(`#snHits [data-snipe="${COIN}"]`), 60000);
  await settle(1200);
}

// ---------- segunda parte de la preparación: el snipe con los 10 primeros tries reales (jul–sep) ----------
if (ONLY === 'setup2') {
  await pickCoin();
  await show((m) => document.querySelector(`#snHits [data-snipe="${m}"]`).click(), COIN); await page.clock.runFor(300);
  await page.evaluate(() => document.querySelector('#mpop [data-g="S"]').click()); await settle(800); await page.clock.runFor(500);
  await show((d) => { const s = JSON.parse(localStorage.getItem('osu-coach-snipes')); s.list[0].start = d; s.scan = Date.now(); localStorage.setItem('osu-coach-snipes', JSON.stringify(s)); }, JUL);
  await page.reload(); await settle(1500); await page.clock.runFor(1000);
  for (const f of (await coinFiles()).slice(0, 10)) {
    await go('#/analizar'); await page.evaluate(() => { window.__viewer = null; });
    await page.setInputFiles('#osrInput', f);
    await until(() => page.evaluate(() => !!document.querySelector('#aCmp') && !!window.__viewer), 90000);
    await page.clock.runFor(500);
  }
  console.log(await page.evaluate(() => JSON.parse(localStorage.getItem('osu-coach-snipes')).list.map((s) => [s.m.title, s.goal, s.tries.map((x) => `${x.acc}/${x.mi}`).join(' '), s.done])));
}

// ---------- 1) snipe: elegir mapa y objetivo ----------
if (want('snpick')) {
  await go('#/perfil/snipe'); await show(() => localStorage.removeItem('osu-coach-snipes')); await page.reload(); await settle(800); await page.clock.runFor(500);
  await pickCoin();
  await show((m) => { const b = document.querySelector(`#snHits [data-snipe="${m}"]`); b.id = 'rec-sn'; b.closest('.map').id = 'rec-map'; }, COIN);
  await jumpTo('#rec-map', V ? 300 : 230);
  await start('snpick', ['#rec-map']);
  await wait(500);
  await tap('#rec-sn', { pause: 350 });
  await wait(700);
  await tap('#mpop [data-g="S"]', { pause: 400 });
  await until(() => has('.snbox')); await settle(900); await page.evaluate(() => scrollTo(0, 0)); await jumpTo('.snbox', TOP); await page.clock.runFor(400);
  cur.extra.cut = cur.n / FPS; // desde acá se ve el snipe creado
  await wait(1200);
  await stop(['.snbox']);
}

// ---------- 2) snipe: los tries, uno por uno, y la S ----------
if (want('sntries')) {
  await go('#/perfil/snipe');
  await until(() => has('.snchart')); await settle(1500); await page.clock.runFor(1500);
  await jumpTo('.snbox', TOP);
  await show(() => document.querySelectorAll('.snchart button').forEach((e) => { e.style.transform = 'scaleY(0)'; }));
  await start('sntries', ['.snbox', '.snchart', '.snvs']);
  await grow('.snchart button', { step: 110 });
  await wait(1900);
  await glide('.snchart', { offset: V ? 150 : 170, ms: 800 });
  await wait(1100);
  cur.extra.cut = cur.n / FPS; // desde acá: el try 11
  cur.extra.scrolled = await measure(['.snbox', '.snchart', '.snvs']);
  const last = (await coinFiles())[10];
  const ch = page.waitForEvent('filechooser');
  await page.evaluate(() => document.querySelector('[data-snup]').click());
  await (await ch).setFiles(last);
  const keep = cur; cur = null; // analizar no se graba
  await until(() => has('.snwin'), 90000); await settle(1500); await page.clock.runFor(6000);
  await show(() => { document.querySelector('.snwin').style.opacity = 0; }); await jumpTo('.snwin', V ? 160 : 170);
  cur = keep;
  await show(() => { document.querySelector('.snwin').style.opacity = ''; });
  await cascade('.snwin', { dur: 500 });
  await wait(2600);
  await stop(['.snwin', '.sntro']);
}

// ---------- 3) sesiones: barras, tarjetita y hábitos ----------
if (want('sesiones')) {
  await go('#/perfil/sesiones');
  await until(() => has('.sesbars.big'), 60000); await settle(2500); await page.clock.runFor(1500);
  await show(() => document.querySelector('.sesbars.big').closest('.panel').setAttribute('id', 'rec-ses'));
  await jumpTo('#rec-ses', TOP);
  await show(() => document.querySelectorAll('.sesbars.big b').forEach((e) => { e.style.transform = 'scaleY(0)'; }));
  await start('sesiones', ['#rec-ses', '.sesbars.big', '.snburn']);
  await grow('.sesbars.big b', { step: 60, origin: 'center' });
  await wait(1500);
  const bars = page.locator('.sesbars.big [data-sesbar]'), n = await bars.count(), k = await show(() => [...document.querySelectorAll('.sesbars.big b')].findLastIndex((b) => b.classList.contains('up')));
  const b = await bars.nth(k < 0 ? n - 1 : k).boundingBox();
  cur.clicks.push({ t: cur.n / FPS, x: b.x + b.width / 2, y: b.y + b.height * 0.5 });
  await wait(350); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await wait(1700); await page.mouse.move(2, 2); await wait(200);
  await glide('.habits', { offset: V ? 150 : 160, ms: 800 });
  await cascade('.habit', { step: 110 });
  await wait(2000);
  await stop(['.habits', '#rec-ses']);
}

// ---------- 4) entrar en calor ----------
if (want('warm')) {
  await go('#/perfil/sesiones');
  await until(() => has('.sesbars.big')); await settle(800);
  await tapQuiet('[data-warm], .warmgo, .warmrow .btn');
  await page.clock.runFor(100);
  await start('warm', ['#guide .guide']);
  for (let i = 0; i < 3; i++) { await settle(100); await wait(1150); await page.evaluate(() => document.querySelector('#guide [data-g=next]')?.click()); await wait(50); }
  await wait(1100);
  await stop(['#guide .guide']);
}

// ---------- 5) tu nivel por habilidad ----------
if (want('nivel')) {
  await go('#/habilidad');
  await until(() => has('#sklvToggle')); await settle(1000); await page.clock.runFor(500);
  await jumpTo('#skillLv', TOP);
  await start('nivel', ['#skillLv']);
  await wait(300);
  await tap('#sklvToggle', { pause: 350 });
  await cascade('.sk-tile, .sk-base', { step: 45, max: 20 });
  await wait(2900);
  await stop(['#skillLv', '.sk-grid']);
}

// ---------- 6) plan de práctica con mods, sesión por sesión ----------
if (want('plan')) {
  await go('#/plan');
  await until(() => has('#planGo')); await settle(1000); await page.clock.runFor(500);
  await jumpTo('#plan-box', V ? 90 : 90);
  await start('plan', ['#plan-box']);
  await wait(450);
  await tap('#planMods [data-pmod="hd"]', { pause: 350 });
  await wait(300);
  await tap('#planGo', { pause: 350 });
  await until(() => page.evaluate(() => document.querySelectorAll('.planday').length >= 5));
  await show(() => scrollTo(0, document.querySelector('#plan-box').getBoundingClientRect().top + scrollY - 80));
  await cascade('.plancard, .planday .focus-h, .planday .planitem', { step: 60 });
  await wait(900);
  await glide('.planday', { offset: TOP, ms: 900 });
  await wait(900);
  await glide('.planday .planitem:nth-child(3)', { offset: V ? 160 : 120, ms: 700 });
  await wait(1200);
  await stop(['.plancard', '.planday']);
}

// ---------- 7) aim y ritmo en Analizar ----------
if (want('aim')) {
  await go('#/analizar');
  await page.setInputFiles('#osrInput', R + (await readdir(R)).find((f) => /Cyberia Lyr3 \[expert\] \(2026-12-23\)/.test(f)));
  await until(() => page.evaluate(() => !!document.querySelector('#aCmp') && !!window.__viewer)); await settle(1500); await page.clock.runFor(1000);
  await show(() => { Element.prototype.scrollIntoView = function () {}; window.__viewer.pause(); document.querySelectorAll('#a-result details.fold').forEach((d) => { d.open = false; }); });
  const id = await show(() => { const f = [...document.querySelectorAll('#a-result details.fold')], a = f.find((d) => d.querySelector('.ar-aim')), h = f.find((d) => d.querySelector('.ar-hist')); if (a) a.id = 'rec-aim'; if (h) h.id = 'rec-hist'; return [!!a, !!h, f.map((x) => x.querySelector('summary').innerText)]; });
  console.log(JSON.stringify(id));
  await page.clock.runFor(500);
  await jumpTo('#rec-aim', V ? 230 : 240);
  await start('aim', ['#rec-aim', '#rec-hist']);
  await wait(300);
  await tap('#rec-aim summary', { pause: 300 });
  await cascade('.ar-aim circle:not([class])', { step: 5, dur: 200, max: 200 });
  await wait(1700);
  await tap('#rec-hist summary', { pause: 300 });
  await grow('.ar-hist .bar', { step: 25 });
  await glide('#rec-hist', { offset: V ? 230 : 190, ms: 600 });
  await wait(1300);
  await stop(['#rec-aim', '#rec-hist']);
}

// ---------- 8) favoritos y colecciones ----------
if (want('favs')) {
  await go('#/habilidad');
  await until(() => has('#kForm')); await settle(800);
  await page.evaluate(() => document.querySelector('#kForm button[type=submit]').click());
  await until(() => page.evaluate(() => document.querySelectorAll('#k-result [data-fav]').length >= 4)); await settle(1000);
  await show(() => [...document.querySelectorAll('#k-result [data-fav]')].slice(0, -1).forEach((b) => b.click()));
  await page.clock.runFor(500);
  // el corazón de uno más, en la toma
  await show(() => { const b = [...document.querySelectorAll('#k-result [data-fav]')].at(-1); b.id = 'rec-fav'; b.closest('.map').id = 'rec-favmap'; });
  await jumpTo('#rec-favmap', V ? 330 : 260);
  await start('favs', ['#rec-favmap']);
  await wait(300);
  await tap('#rec-fav', { pause: 320 });
  await wait(500);
  const keep = cur; cur = null;
  await go('#/perfil/favoritos'); await until(() => has('.favitem'));
  for (const [name, idx] of [['Speed', [0, 2, 3, 5]], ['Warm-up', [1]], ['Tech', [4]]]) for (const i of idx) {
    if (i >= await show(() => document.querySelectorAll('[data-favcol]').length)) continue;
    await show((i) => document.querySelectorAll('[data-favcol]')[i].click(), i); await page.clock.runFor(200);
    await show((name) => { const l = [...document.querySelectorAll('#mpop .colpick label')].find((x) => x.innerText.trim() === name); if (l) l.querySelector('input').click(); else { const f = document.querySelector('#mpop form'); f.querySelector('input').value = name; f.requestSubmit(); } }, name);
    await page.clock.runFor(200);
    await page.evaluate(() => document.body.click()); await page.clock.runFor(200);
  }
  await settle(1000); await page.clock.runFor(4000); await jumpTo('#favCols', V ? 100 : 100);
  await show(() => { [...document.querySelectorAll('#favCols [data-col]')].forEach((b, i) => { b.id = 'rec-col' + i; }); });
  cur = keep; cur.extra.cut = cur.n / FPS;
  await cascade('.favitem', { step: 70 });
  await wait(900);
  await tap('#rec-col1', { pause: 320 });
  await cascade('.favitem', { step: 70 });
  await wait(1500);
  await stop(['#favCols', '#favBody']);
}

// ---------- 9) mods en las recomendaciones ----------
if (want('mods')) {
  await go('#/habilidad');
  await until(() => has('#kForm')); await settle(800);
  await page.evaluate(() => document.querySelector('#kForm button[type=submit]').click());
  await until(() => page.evaluate(() => document.querySelectorAll('#k-result .map').length >= 4)); await settle(800); await page.clock.runFor(1000);
  await jumpTo('#kForm', V ? 110 : 130);
  await start('mods', ['#kMods']);
  await wait(100);
  await tap('#kMods [data-mod="hr"]', { pause: 200 });
  await until(() => page.evaluate(() => document.querySelectorAll('#k-result .map').length >= 2)); await settle(600);
  await cascade('#k-result .map', { step: 50 });
  await wait(1500);
  await stop(['#kMods', '#k-result']);
}

// ---------- 10) tu velocidad ----------
if (want('bpm')) {
  await go('#/perfil');
  await until(() => has('#sub-resumen .spbox .spi'), 60000); await settle(800); await page.clock.runFor(1500);
  await show(() => { document.querySelector('#sub-resumen .spbox').closest('section').id = 'rec-sp'; });
  await jumpTo('#rec-sp', V ? 260 : 240);
  await start('bpm', ['#rec-sp']);
  await cascade('#rec-sp .spi', { step: 120 });
  await wait(1700);
  await stop(['#rec-sp']);
}

// ---------- 11) la app de Windows en segundo plano ----------
if (want('fondo')) {
  await go('#/perfil/sesiones');
  await until(() => has('.sesbars.big')); await settle(1500); await page.clock.runFor(1000);
  await ctx.route('**/api/window/**', (r) => r.fulfill({ json: {} }));
  await page.evaluate(() => window.osuClosing()); await page.clock.runFor(50);
  await start('fondo', ['#closeAsk .guide']);
  await wait(900);
  await tap('#closeAsk [data-c="tray"]', { pause: 350, click: false });
  await wait(900);
  await stop(['#closeAsk .guide']);
}

await ctx.close();
