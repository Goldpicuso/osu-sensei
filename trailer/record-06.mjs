// Trailer de la actualización (0.4 → 0.6): graba las tomas nuevas de la página, cuadro por cuadro.
// Mismo método que record.mjs (reloj congelado, 30 cuadros por segundo), pero con la página en modo app
// (base de mapas publicada, con los tags votados por los jugadores) y el visor manejado desde acá.
// Necesita el servidor local: node tools/serve.js 5173
// Uso: node record-06.mjs v | h          (todas las tomas)
//      node record-06.mjs v aim          (solo una: pp, skill, dt, aim, mash, music, choke, bytype)
//      WIDE=1 node record-06.mjs v pp    (en vertical, las tomas pp, skill y dt se grabaron así, más anchas)
// Salida: rec06/<v|h>/<toma>/f_00000.jpg ... + meta.json
import { chromium } from 'playwright-core';
import { mkdir, writeFile, rm } from 'node:fs/promises';

const R = 'D:/osu!/Replays/';
const REPLAYS = {
  aim: R + 'Goldpicuso - LeaF - Paraclete [Another] (2026-06-22) Osu.osr', // salto curvo con miss (40% contra 9%)
  mash: R + "Goldpicuso - GALNERYUS - RAISE MY SWORD [AnimLoli's Expert] (2026-03-22) Osu.osr", // tecla 2: 11 ms tarde
  choke: R + 'Goldpicuso - Atarayo - Kyokuya [Moonlight] (2026-12-09) Osu.osr', // "You choked near the end"
};
const AIM_T = 104327; // el salto curvo (miss) de Paraclete
const MASH = [103493, 104716]; // stream de RAISE MY SWORD con un golpe de más
const URL = 'http://localhost:5173/';
const SITE = 'https://osu-coach.osucoach.workers.dev/';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const O = process.argv[2] || 'v';
const ONLY = process.argv[3];
const FPS = 30, STEP = 1000 / FPS;
const VIEW = O === 'v' ? { width: 400, height: 620, dsf: 2.5 } : { width: 1280, height: 720, dsf: 1.25 };
// WIDE=1: vertical más ancho (560 css). En 400 de ancho las tarjetas de "Para sumar pp" se enciman (pasa en la página).
if (O === 'v' && process.env.WIDE) Object.assign(VIEW, { width: 560, height: 868, dsf: 1.8 });
const OUT = `rec06/${O}`;
const want = (...names) => !ONLY || names.includes(ONLY);

const browser = await chromium.launch({ executablePath: CHROME, args: ['--hide-scrollbars', '--disable-gpu'] }); // sin la placa de video: cada captura tarda ~60 ms en vez de ~1,5 s
const ctx = await browser.newContext({ viewport: { width: VIEW.width, height: VIEW.height }, deviceScaleFactor: VIEW.dsf, colorScheme: 'dark' });
await ctx.addInitScript(() => {
  try {
    localStorage.setItem('osu-coach-lang', 'en');
    localStorage.setItem('osu-coach-volume', '0');
  } catch {}
  // guardar el visor que arma la página, para manejarlo desde la grabación
  let C = null;
  Object.defineProperty(window, 'ReplayViewer', {
    configurable: true,
    get: () => C,
    set: (K) => { C = class extends K { constructor(...a) { super(...a); window.__viewer = this; } }; },
  });
});
// Sin canciones (tienen dueño): ni la local ni la del espejo.
await ctx.route('**/api/audio/**', (r) => r.abort());
await ctx.route(/osu\.direct|catboy|nerinyan|beatconnect/, (r) => r.abort());
// Modo app: usa la base de mapas publicada (con tags) y la API local para todo lo demás.
await ctx.route('**/api/status', async (r) => { const j = await (await r.fetch()).json(); r.fulfill({ json: { ...j, desktop: true, osuDir: 'D:/osu!' } }); });
await ctx.route('**/api/latest', (r) => r.fulfill({ json: { replay: null } }));
await ctx.route('**/api/update', (r) => r.fulfill({ json: {} }));
await ctx.route('**/api/owned', (r) => r.fulfill({ json: { md5s: [] } }));
let mapsBody = null;
await ctx.route('**/data/maps.json', async (r) => {
  mapsBody ??= Buffer.from(await (await fetch(SITE + 'data/maps.json')).arrayBuffer());
  r.fulfill({ body: mapsBody, contentType: 'application/json' });
});
const page = await ctx.newPage();
if (process.env.DEBUG) page.on('console', (m) => console.log('[page]', m.text()));
page.on('pageerror', (e) => console.log('[error en la página]', e.message));
await page.clock.install();
page.on('load', () => page.addStyleTag({ content: '#navVol,#playCard{display:none!important} html{scroll-behavior:auto!important}' }).catch(() => {}));

let cur = null;
async function frame() {
  await page.screenshot({ path: `${cur.dir}/f_${String(cur.n).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 93, caret: 'initial' });
  if (cur.vt) cur.vt.push(await page.evaluate(() => (window.__viewer ? Math.round(window.__viewer.now()) : null)));
  cur.n++;
  await page.clock.runFor(STEP);
}
async function wait(ms) {
  if (!cur) { await page.clock.runFor(ms); return; }
  const n = Math.round(ms / STEP);
  for (let i = 0; i < n; i++) await frame();
}
async function until(fn, max = 300000) {
  const t0 = Date.now();
  while (!(await fn())) {
    if (Date.now() - t0 > max) throw new Error('tiempo agotado');
    if (cur) await frame(); else await page.clock.runFor(STEP * 3);
    await new Promise((r) => setTimeout(r, 30));
  }
}
const measure = (sels) => page.evaluate((sels) => Object.fromEntries(sels.map((q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return [q, r && { x: r.x, y: r.y, w: r.width, h: r.height }]; })), sels);
async function start(name, sels = [], { vt = false, extra = {} } = {}) {
  const dir = `${OUT}/${name}`;
  if (ONLY && ONLY !== name) { cur = null; return; }
  await rm(dir, { recursive: true, force: true }); await mkdir(dir, { recursive: true });
  cur = { name, dir, n: 0, clicks: [], rects: await measure(sels), vt: vt ? [] : null, extra };
}
async function stop(sels = []) {
  if (!cur) return;
  const meta = { name: cur.name, fps: FPS, w: VIEW.width, h: VIEW.height, dsf: VIEW.dsf, frames: cur.n, clicks: cur.clicks, rects: cur.rects, rectsEnd: await measure(sels), vt: cur.vt, ...cur.extra };
  await writeFile(`${cur.dir}/meta.json`, JSON.stringify(meta));
  console.log(`${cur.name}: ${cur.n} cuadros (${(cur.n / FPS).toFixed(1)} s)`);
  cur = null;
}
async function tap(selector, { pause = 300 } = {}) {
  const el = page.locator(selector).first();
  const b = await el.boundingBox();
  if (cur && b) cur.clicks.push({ t: cur.n / FPS, x: b.x + b.width / 2, y: b.y + b.height / 2 });
  await wait(pause);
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
// pone un id a un elemento que tenga cierto texto (para medirlo o ir hasta él)
const mark = (sel, text, id) => page.evaluate(({ sel, text, id }) => { const el = [...document.querySelectorAll(sel)].find((x) => x.textContent.includes(text)); if (!el) return null; el.id = id; return '#' + id; }, { sel, text, id });
let paused = false;
async function go(hash) {
  await page.goto(URL + hash);
  if (!paused) { await page.clock.pauseAt(Date.now() + 1000); paused = true; }
  await page.clock.runFor(500);
  await page.waitForTimeout(1000);
  await page.evaluate(() => scrollTo(0, 0));
  await page.clock.runFor(1500);
}
const settle = (ms = 1000) => page.waitForTimeout(ms);
const analyzed = () => page.evaluate(() => !!document.querySelector('#a-result .viewer') && !document.querySelector('#a-result .loading') && !!window.__viewer);
async function openReplay(file) {
  await page.evaluate(() => { window.__viewer = null; });
  await page.setInputFiles('#osrInput', file);
  await until(analyzed);
  await settle(1200);
  await page.clock.runFor(1000);
  await page.evaluate(() => { Element.prototype.scrollIntoView = function () {}; window.__viewer.pause(); });
}
// el visor arriba de todo (en vertical, debajo de la barra de la página)
// (justo debajo de la barra de arriba de la página, que queda fija y si no tapa el visor)
const viewerTop = () => page.evaluate(() => {
  let bar = 0;
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if ((cs.position === 'sticky' || cs.position === 'fixed') && parseFloat(cs.top) === 0) { const r = el.getBoundingClientRect(); if (r.top <= 1 && r.width > innerWidth * 0.8) bar = Math.max(bar, r.bottom); }
  }
  const r = document.querySelector('.viewer').getBoundingClientRect(); scrollTo(0, r.top + scrollY - bar - 4);
});

// ---------- 1) perfil: "Para sumar pp" ----------
if (want('pp', 'skill', 'dt')) {
  await go('#/perfil');
  await page.fill('#uInput', 'Goldpicuso');
  await page.press('#uInput', 'Enter');
  await until(() => page.evaluate(() => [...document.querySelectorAll('h2')].some((h) => h.textContent.includes('To gain pp'))));
  await settle(3000); await page.clock.runFor(2000); await settle(1500);
  const ppH = await mark('h2', 'To gain pp', 'rec-pp');
  await page.evaluate(() => { const s = document.querySelector('#rec-pp').closest('section'); const m = s.querySelector('.map'); m.id = 'rec-ppcard'; m.querySelector('.voted').id = 'rec-ppnote'; });
  await jumpTo(ppH, O === 'v' ? -40 : -120); // un poco antes, para que se vea llegar
  await page.clock.runFor(500);
  const ppNote = await page.evaluate(() => document.querySelector('#rec-ppnote').innerText);
  await start('pp', [], { extra: { ppNote } });
  await wait(400);
  await glide(ppH, { offset: O === 'v' ? 66 : 70, ms: 1200 });
  await wait(4200);
  await stop(['#rec-ppcard', '#rec-ppnote']);
}

// ---------- 2) mapas por habilidad: "Quiero practicar" → AR bajo → tags ----------
if (want('skill', 'dt')) {
  await go('#/habilidad');
  await until(() => page.evaluate(() => document.querySelectorAll('#kSkills [data-skill]').length > 0));
  await settle(800);
  // las tarjetas caen en cascada al aparecer
  await page.addStyleTag({ content: '@keyframes recDrop{from{opacity:0;transform:translateY(-26px) scale(.96)}to{opacity:1;transform:none}} #k-result .map{animation:recDrop .45s cubic-bezier(.2,.9,.3,1.15) both}' });
  await page.evaluate(() => new MutationObserver(() => { document.querySelectorAll('#k-result .map').forEach((m, i) => { m.style.animationDelay = `${Math.min(i, 8) * 0.09}s`; }); }).observe(document.querySelector('#k-result'), { childList: true, subtree: true }));
  await page.evaluate((y) => { const r = document.querySelector('#kForm').getBoundingClientRect(); scrollTo(0, r.top + scrollY - y); }, O === 'v' ? 70 : 120);
  await page.clock.runFor(300);
  await start('skill', ['#kPick']);
  await wait(500);
  await tap('#kPick');
  await wait(1000);
  await tap('[data-skill="low-ar"]', { pause: 450 });
  await settle(1500); // la búsqueda (trabajo real)
  await wait(400);
  const res = O === 'v' ? '#k-result h2' : '#k-result h2';
  await glide(res, { offset: O === 'v' ? 62 : 80, ms: 1000 });
  await wait(1100);
  await page.evaluate(() => { document.querySelector('#k-result [data-tags]').id = 'rec-tags'; });
  await tap('#rec-tags', { pause: 350 });
  await wait(2600);
  await stop(['#rec-tags', '#k-result .map', '#mpop']); // #mpop: el cartelito de tags (para el zoom)
}
// ---------- 3) recomendaciones con DT ----------
if (want('dt')) {
  await page.mouse.click(2, 300); await page.mouse.move(2, 2); // cerrar los tags
  await page.evaluate(() => document.querySelector('#kMods [data-mod="dt"]').click());
  await settle(1500); await page.clock.runFor(1500);
  await jumpTo('#k-result h2', O === 'v' ? 62 : 80);
  await page.clock.runFor(300);
  await start('dt', ['#k-result .map .tag.mods']);
  await wait(2500);
  await stop();
}

// ---------- 4) aim curvo (Paraclete): la línea ideal y el camino real ----------
if (want('aim', 'mash', 'music', 'choke')) await go('#/analizar');
if (want('aim')) {
  await openReplay(REPLAYS.aim);
  await viewerTop();
  await page.clock.runFor(300);
  const info = await page.evaluate((T) => {
    const v = window.__viewer, objs = v.objs, i = objs.findIndex((o) => o.t === T), o = objs[i], p = objs[i - 1];
    const t0 = p.type === 'circle' && p.hit ? p.hit.t : (p.end ?? p.t), t1 = o.hit.t;
    const fi = v.frameAt(t0), a = { x: v.fx[fi], y: v.fy[fi] };
    const pts = [];
    for (let k = fi; k < v.ft.length && v.ft[k] <= t1; k++) pts.push({ t: v.ft[k], x: v.fx[k], y: v.fy[k] });
    pts.push({ t: t1, x: o.hit.x, y: o.hit.y });
    const b = { x: o.x, y: o.y }, L = Math.hypot(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / L, uy = (b.y - a.y) / L;
    for (const q of pts) q.d = Math.abs((q.x - a.x) * uy - (q.y - a.y) * ux);
    const maxD = Math.max(...pts.map((q) => q.d));
    const clamp = (x) => Math.max(0, Math.min(1, x));
    const draw = v.draw.bind(v);
    v.draw = (t) => {
      draw(t);
      const c = v.ctx, s = v.scale;
      const out = 1 - clamp((t - (t1 + 1500)) / 400);
      const fin = clamp((t - (t0 - 260)) / 260) * out;
      if (fin <= 0) return;
      c.save(); c.lineCap = 'round'; c.lineJoin = 'round';
      // línea recta ideal (punteada blanca)
      c.globalAlpha = 0.95 * fin; c.strokeStyle = '#fff'; c.lineWidth = 2.6 * s; c.setLineDash([7 * s, 6 * s]);
      c.beginPath(); c.moveTo(v.px(a.x), v.py(a.y)); c.lineTo(v.px(b.x), v.py(b.y)); c.stroke(); c.setLineDash([]);
      // zona de la curva en rojo (después del golpe)
      if (t > t1) {
        const k = clamp((t - t1) / 260) * out;
        c.globalAlpha = 0.6 * k; c.strokeStyle = '#ff5566'; c.lineWidth = 15 * s; c.shadowColor = '#ff5566'; c.shadowBlur = 18 * s;
        c.beginPath(); let on = false;
        for (const q of pts) { if (q.d >= maxD * 0.45) { if (!on) { c.moveTo(v.px(q.x), v.py(q.y)); on = true; } else c.lineTo(v.px(q.x), v.py(q.y)); } else on = false; }
        c.stroke(); c.shadowBlur = 0;
      }
      // camino real del cursor (rosa), se va dibujando
      c.globalAlpha = fin; c.strokeStyle = '#ff66aa'; c.lineWidth = 4.5 * s; c.shadowColor = 'rgba(255,102,170,.8)'; c.shadowBlur = 8 * s;
      c.beginPath(); let first = true;
      for (const q of pts) { if (q.t > t) break; if (first) { c.moveTo(v.px(q.x), v.py(q.y)); first = false; } else c.lineTo(v.px(q.x), v.py(q.y)); }
      c.stroke();
      c.restore();
    };
    const r = v.c.getBoundingClientRect(), kk = r.width / 640, pad = v.r * 1.7;
    const xs = [a.x, b.x, ...pts.map((q) => q.x)], ys = [a.y, b.y, ...pts.map((q) => q.y)];
    const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
    return { t0, t1, maxD, L, jump: { x: r.x + (64 + x0) * kk, y: r.y + (48 + y0) * kk, w: (x1 - x0) * kk, h: (y1 - y0) * kk }, canvas: { x: r.x, y: r.y, w: r.width, h: r.height } };
  }, AIM_T);
  console.log('salto:', JSON.stringify(info));
  await page.evaluate((t) => { const v = window.__viewer; v.setSpeed(0.25); v.seek(t); v.play(); }, info.t0 - 900);
  await page.clock.runFor(STEP);
  await start('aim', ['.viewer .stage', '.viewer', '.controls'], { vt: true, extra: { aim: info } });
  await wait(9500);
  await stop();
  await page.evaluate(() => window.__viewer.pause());
}

// ---------- 5) mashing y dedos (RAISE MY SWORD) ----------
if (want('mash')) {
  await openReplay(REPLAYS.mash);
  await viewerTop();
  const keys = await page.evaluate(([a, b]) => {
    const v = window.__viewer, from = a - 900, to = b + 600;
    const fr = [];
    for (let i = 0; i < v.ft.length; i++) if (v.ft[i] >= from && v.ft[i] <= to) fr.push([v.ft[i], v.fk[i]]);
    const hits = v.objs.filter((o) => o.hit && o.t >= from && o.t <= to).map((o) => ({ t: o.t, ht: o.hit.t, r: o.result, kind: o.kind }));
    return { from, to, fr, hits };
  }, MASH);
  await page.evaluate((t) => { const v = window.__viewer; v.setSpeed(0.5); v.seek(t); v.play(); }, keys.from);
  await page.clock.runFor(STEP);
  await start('mash', ['.viewer .stage', '.viewer', '.controls'], { vt: true, extra: { keys } });
  await wait(Math.round((keys.to - keys.from) / 0.5) + 300);
  await stop();
  await page.evaluate(() => window.__viewer.pause());
}

// ---------- 6) música en el visor + "You choked near the end" (Kyokuya) ----------
if (want('music', 'choke')) {
  await openReplay(REPLAYS.choke);
  if (want('music')) {
    await viewerTop();
    const t = await page.evaluate(() => { const v = window.__viewer; const o = v.objs[Math.floor(v.objs.length * 0.45)]; return o.t; });
    await page.evaluate((t) => { const v = window.__viewer; v.setSpeed(1); v.seek(t); v.play(); }, t);
    await page.clock.runFor(STEP);
    await start('music', ['.viewer .stage', '.viewer', '.controls'], { vt: true });
    await wait(3000);
    await stop();
    await page.evaluate(() => window.__viewer.pause());
  }
  if (want('choke')) {
    const f = await mark('.finding', 'choked near the end', 'rec-choke');
    await jumpTo(f, O === 'v' ? 150 : 220);
    await page.clock.runFor(300);
    await start('choke', ['#rec-choke']);
    await wait(2500);
    await stop(['#rec-choke']);
  }
}

// ---------- 7) análisis completo: según el tipo de mapa ----------
if (want('bytype')) {
  await go('#/completo');
  await page.locator('#cN >> text=50').first().evaluate((x) => x.click());
  await page.evaluate(() => document.querySelector('#cRun').click());
  await until(() => page.evaluate(() => [...document.querySelectorAll('h2')].some((h) => h.textContent.includes('By kind of map'))), 600000);
  await settle(2000); await page.clock.runFor(1500);
  const h = await mark('h2', 'By kind of map', 'rec-type');
  await page.evaluate(() => { const s = document.querySelector('#rec-type').parentElement; s.id = 'rec-typebox'; s.querySelector('table').id = 'rec-table'; });
  await jumpTo(h, O === 'v' ? -60 : -160);
  await page.clock.runFor(300);
  await start('bytype');
  await wait(300);
  await glide(h, { offset: O === 'v' ? 66 : 120, ms: 1100 });
  await wait(4500);
  const rows = await page.evaluate(() => [...document.querySelectorAll('#rec-table tbody tr')].map((tr) => [...tr.children].map((td) => td.innerText.trim())));
  const msg = await page.evaluate(() => document.querySelector('#rec-typebox p')?.innerText);
  cur && (cur.extra = { rows, msg });
  await stop(['#rec-typebox', '#rec-table']);
}

await browser.close();
