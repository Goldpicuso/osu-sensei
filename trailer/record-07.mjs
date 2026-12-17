// Trailer de la actualización 0.6 → 0.7: graba las tomas de la página PUBLICADA, cuadro por cuadro.
// Mismo método que record.mjs (reloj congelado, 30 cuadros por segundo). Las animaciones que se suman
// (el gráfico que se dibuja, las tarjetas que caen) van con requestAnimationFrame, que sigue al reloj congelado.
// Uso: node record-07.mjs v | h          (todas las tomas)
//      node record-07.mjs v compare      (solo una: progress, compare, plan, newweek, start, keys, ru, linux)
//      node record-07.mjs v attempts     (intentos por mapa del plan, de la 0.7.1: se graba aparte, con la web local
//                                         en http://localhost:5173 —node tools/serve.js 5173— hasta que se publique)
// Salida: rec07/<v|h>/<toma>/f_00000.jpg ... + meta.json
import { chromium } from 'playwright-core';
import { mkdir, writeFile, rm, readdir, stat } from 'node:fs/promises';

const R = 'D:/osu!/Replays/';
const SMILE = R + 'Goldpicuso - ave;new feat. Sakura Saori - PistSMILE NonStoP!! ~Kagayake Ashita no Star Daisakusen~ (Short Ver.) [apoqalypse] (2026-12-15) Osu.osr';
const SMILE2 = SMILE.replace('Osu.osr', 'Osu-1.osr'); // la del minuto siguiente (15:16)
// "attempts" va sola: web local (todavía no publicada) y el reloj de la página el 25/5/2026, el día después del
// segundo intento real de Hoshi Syoko (así el plan "de esa semana" los cuenta).
const ATT = process.argv[3] === 'attempts';
const URL = ATT ? 'http://localhost:5173/' : process.env.SITE || 'https://osu-coach.osucoach.workers.dev/';
const HOSHI = ['2026-05-14', '2026-05-24'].map((d) => R + `Goldpicuso - Hoshi Syoko (CV Matsuda Satsumi) - Zettai Tokken Shuchou Shimasu! Hoshi Syoko Solo Remix (Cut Ver.) [Collab Expert!] (${d}) Osu.osr`);
const HOSHI_MD5 = '9f0a56c5dbdab7c2dab69489bbda26c6';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const O = process.argv[2] || 'v';
const ONLY = process.argv[3];
const FPS = 30, STEP = 1000 / FPS;
// vertical: 560x868 css (en 400 de ancho la página se ve apretada) · horizontal: 1280x720
const VIEW = O === 'v' ? { width: 560, height: 868, dsf: 1.8 } : { width: 1280, height: 720, dsf: 1.25 };
const OUT = `rec07/${O}`;
const want = (...names) => (!ONLY && !names.includes('attempts')) || names.includes(ONLY);

const browser = await chromium.launch({ executablePath: CHROME, args: ['--hide-scrollbars', '--disable-gpu'] }); // sin placa de video: capturas rápidas
const ctx = await browser.newContext({ viewport: { width: VIEW.width, height: VIEW.height }, deviceScaleFactor: VIEW.dsf, colorScheme: 'dark' });
await ctx.addInitScript(() => {
  try {
    if (!sessionStorage.getItem('rec-init')) {
      localStorage.setItem('osu-coach-lang', 'en');
      localStorage.setItem('osu-coach-newweek-closed', '1'); // la franja de nuevos arranca cerrada (se abre en la toma)
      sessionStorage.setItem('rec-init', '1');
    }
    localStorage.setItem('osu-coach-volume', '0');
  } catch {}
  let C = null; // el visor que arma la página, para manejarlo desde acá
  Object.defineProperty(window, 'ReplayViewer', { configurable: true, get: () => C, set: (K) => { C = class extends K { constructor(...a) { super(...a); window.__viewer = this; } }; } });
});
// Sin canciones (tienen dueño): ni la del espejo ni previews.
await ctx.route(/osu\.direct|catboy|nerinyan|beatconnect|b\.ppy\.sh\/preview/, (r) => r.abort());
const page = await ctx.newPage();
if (process.env.DEBUG) page.on('console', (m) => console.log('[page]', m.text()));
page.on('pageerror', (e) => console.log('[error en la página]', e.message));
await page.clock.install(ATT ? { time: new Date('2026-05-25T20:00:00') } : undefined);
page.on('load', () => page.addStyleTag({ content: '#navVol{display:none!important} html{scroll-behavior:auto!important}' }).catch(() => {}));

let cur = null;
async function frame() {
  await page.screenshot({ path: `${cur.dir}/f_${String(cur.n).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 93, caret: 'initial' });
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
  if (!paused) { await page.clock.pauseAt(ATT ? new Date('2026-05-25T20:00:01') : Date.now() + 1000); paused = true; }
  await page.clock.runFor(500);
  await page.waitForTimeout(1200);
  await page.evaluate(() => scrollTo(0, 0));
  await page.clock.runFor(1500);
}
const settle = (ms = 1000) => page.waitForTimeout(ms);
const analyzed = () => page.evaluate(() => !!document.querySelector('#aCmp') && !!window.__viewer);

// ---------- 0) historial: el análisis completo de los últimos 50 replays (no se graba) ----------
if (want('progress', 'plan', 'newweek', 'compare')) {
  await go('#/completo');
  const files = (await Promise.all((await readdir(R)).filter((f) => f.endsWith('.osr')).map(async (f) => ({ f: R + f, m: (await stat(R + f)).mtimeMs })))).sort((a, b) => b.m - a.m).slice(0, 50).map((x) => x.f);
  await page.setInputFiles('#cFilesInput', files);
  await until(() => page.evaluate(() => (document.querySelector('#c-result')?.textContent.length ?? 0) > 300), 900000);
  await settle(2000); await page.clock.runFor(2000);
  console.log('historial:', await page.evaluate(() => JSON.parse(localStorage.getItem('osu-coach-history') || '[]').length), 'replays');
}

// ---------- 1) tu progreso: el gráfico se dibuja ----------
if (want('progress')) {
  await go('#/perfil');
  await until(() => page.evaluate(() => !!document.querySelector('#u-progress .progchart')));
  await settle(800);
  const h = await mark('#u-progress h2', 'Your progress', 'rec-prog');
  await jumpTo(h, O === 'v' ? 70 : 74);
  // esconder las líneas para dibujarlas en la toma
  await page.evaluate(() => {
    document.querySelectorAll('.progchart path').forEach((p) => { const L = p.getTotalLength(); p.style.strokeDasharray = L; p.style.strokeDashoffset = L; });
    document.querySelectorAll('.progchart circle').forEach((c) => { c.style.opacity = '0'; });
    document.querySelectorAll('#u-progress .trends li').forEach((li) => { li.style.opacity = '0'; });
  });
  await page.clock.runFor(200);
  const trends = await page.evaluate(() => [...document.querySelectorAll('#u-progress .trends li')].map((x) => x.innerText));
  await start('progress', ['#u-progress .progchart', '#u-progress .progcard'], { trends });
  await wait(400);
  await page.evaluate(() => {
    const paths = [...document.querySelectorAll('.progchart path')], dots = [...document.querySelectorAll('.progchart circle')], lis = [...document.querySelectorAll('#u-progress .trends li')];
    const t0 = performance.now(), ease = (x) => 1 - Math.pow(1 - x, 3);
    const f = (now) => {
      const k = (now - t0) / 1900;
      paths.forEach((p, i) => { const kk = Math.max(0, Math.min(1, k - i * 0.08)); p.style.strokeDashoffset = String(Number(p.style.strokeDasharray) * (1 - ease(kk))); });
      dots.forEach((d) => { d.style.opacity = k > 0.9 ? String(Math.min(1, (k - 0.9) * 5)) : '0'; });
      lis.forEach((li, i) => { li.style.opacity = String(Math.max(0, Math.min(1, (k - 1.05 - i * 0.12) * 4))); });
      if (k < 2) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
  await wait(4600);
  await stop(['#u-progress .progchart', '#u-progress .progcard']);
}

// ---------- 2) comparar dos replays: Antes → Ahora ----------
if (want('compare', 'keys')) {
  await go('#/analizar');
  await page.setInputFiles('#osrInput', SMILE);
  await until(analyzed);
  await settle(1500); await page.clock.runFor(1000);
  await page.evaluate(() => { Element.prototype.scrollIntoView = function () {}; window.__viewer.pause(); });
}
if (want('compare')) {
  // arranca mostrando el botón de comparar (y la línea "vs. tu promedio")
  await jumpTo('#aCmp', O === 'v' ? 520 : 400);
  await page.clock.runFor(300);
  const vsavg = await page.evaluate(() => document.querySelector('.vsavg')?.innerText ?? '');
  await start('compare', ['#aCmp', '.vsavg'], { vsavg });
  await wait(600);
  await tap('#aCmp', { pause: 400 });
  await wait(700);
  await tap('#cmpFile', { pause: 400, click: false }); // el botón abre el selector de archivos: el archivo se lo pasamos directo
  await page.setInputFiles('#cmpInput', SMILE2);
  await wait(300);
  await until(() => page.evaluate(() => !!document.querySelector('.cmptab')));
  await settle(800);
  await wait(300);
  await glide('.cmp', { offset: O === 'v' ? 66 : 74, ms: 900 });
  // filas que se prenden de a una
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.cmptab tbody tr')], lis = [...document.querySelectorAll('.cmp .trends li')];
    [...rows, ...lis].forEach((r) => { r.style.opacity = '0'; });
    const t0 = performance.now();
    const f = (now) => {
      const k = now - t0;
      rows.forEach((r, i) => { r.style.opacity = String(Math.max(0, Math.min(1, (k - i * 70) / 200))); });
      lis.forEach((r, i) => { r.style.opacity = String(Math.max(0, Math.min(1, (k - 900 - i * 250) / 250))); });
      if (k < 2000) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.cmptab tbody tr')];
    const ur = rows.find((r) => /Unstable rate/i.test(r.innerText)); if (ur) ur.id = 'rec-ur';
    const ms = rows.find((r) => /^Misses/i.test(r.innerText)); if (ms) ms.id = 'rec-miss';
    const li = document.querySelector('.cmp .trends li'); if (li) li.id = 'rec-say';
  });
  await wait(3600);
  const cmp = await page.evaluate(() => ({ rows: [...document.querySelectorAll('.cmptab tbody tr')].map((r) => [...r.children].map((c) => c.innerText.trim())), say: [...document.querySelectorAll('.cmp .trends li')].map((x) => x.innerText), summary: document.querySelector('.cmpsay b')?.innerText }));
  cur && Object.assign(cur.extra, { cmp });
  await stop(['.cmp', '.cmptab', '#rec-ur', '#rec-miss', '#rec-say']);
}

// ---------- 3) cuadro de teclas en vivo ----------
if (want('keys')) {
  await page.evaluate(() => { document.querySelector('#cmpClose')?.click(); });
  await jumpTo('.keys', O === 'v' ? 70 : 74);
  // en 16:9 las teclas van al lado del visor: que se vean los dos
  if (O === 'h') await page.evaluate(() => { const v = document.querySelector('.viewer').getBoundingClientRect(); scrollTo(0, v.top + scrollY - 70); });
  const t = await page.evaluate(() => { const v = window.__viewer; const o = v.objs[Math.floor(v.objs.length * 0.4)]; v.setSpeed(1); v.seek(o.t); v.play(); return o.t; });
  await page.clock.runFor(STEP);
  await start('keys', ['.keys', '.viewer .stage']);
  await wait(3000);
  await stop(['.keys', '.viewer .stage']);
  await page.evaluate(() => window.__viewer.pause());
}

// ---------- 4) plan de práctica: se arma la semana ----------
if (want('plan')) {
  await go('#/plan');
  await until(() => page.evaluate(() => !!document.querySelector('#planGo')));
  await settle(1000); await page.clock.runFor(500);
  await jumpTo('#plan-box', O === 'v' ? 80 : 90);
  await page.clock.runFor(300);
  await start('plan', ['#planGo', '#plan-box']);
  await wait(900);
  await tap('#planGo', { pause: 450 });
  await until(() => page.evaluate(() => document.querySelectorAll('.planday').length >= 5));
  await page.evaluate(() => scrollTo(0, document.querySelector('#plan-box').getBoundingClientRect().top + scrollY - 80)); // la página baja sola al plan
  await cascade('.plancard, .planday .focus-h, .planday .planitem', { step: 60 });
  await settle(600);
  await wait(1400);
  await glide('.planday:nth-of-type(2)', { offset: O === 'v' ? 70 : 80, ms: 1300 });
  await wait(900);
  const head = await page.evaluate(() => document.querySelector('.planhead b')?.innerText);
  cur && Object.assign(cur.extra, { head });
  await stop(['.plancard', '.planday']);
}

// ---------- 5) nuevos para vos esta semana ----------
if (want('newweek')) {
  await go('#/habilidad');
  await until(() => page.evaluate(() => !!document.querySelector('#nwToggle')));
  await settle(800); await page.clock.runFor(300);
  await jumpTo('#nwToggle', O === 'v' ? 80 : 90);
  await page.clock.runFor(200);
  await start('newweek', ['#nwToggle', '.newweek']);
  await wait(500);
  await tap('#nwToggle', { pause: 400 });
  await cascade('.nwrow > *', { step: 80 });
  await wait(2600);
  await stop(['.newweek', '.nwrow']);
}

// ---------- 6) empezando: el camino por escalones ----------
if (want('start')) {
  await go('#/empezar');
  await until(() => page.evaluate(() => !!document.querySelector('#startSteps [data-step]')));
  await settle(1000); await page.clock.runFor(500);
  await page.evaluate(() => { const n = document.querySelector('.newweek'); if (n) n.style.display = 'none'; }); // la franja de nuevos ya salió en su escena
  // el primer escalón que ya tiene mapas en la base (los más fáciles se siguen sumando de a poco)
  let step = 3;
  for (const k of [0, 1, 2, 3]) {
    await page.evaluate((k) => document.querySelector(`#startSteps [data-step="${k}"]`).click(), k);
    await settle(400); await page.clock.runFor(300);
    if (await page.evaluate(() => document.querySelectorAll('.startmaps .planitem').length >= 3)) { step = k; break; }
  }
  await page.evaluate((k) => document.querySelector(`#startSteps [data-step="${k}"]`).click(), step === 3 ? 2 : 3); // otro escalón, para tocar el elegido en la toma
  await settle(400); await page.clock.runFor(300);
  await jumpTo('#startSteps', O === 'v' ? 150 : 160);
  await page.clock.runFor(300);
  await start('start', ['#startSteps'], { step });
  await wait(400);
  await tap(`#startSteps [data-step="${step}"]`, { pause: 350 });
  await settle(500);
  await cascade('.startcard, .startmaps .planitem', { step: 70 });
  await wait(2300);
  await stop(['#startSteps', '.startcard']);
}

// ---------- 7) la app para Windows y Linux ----------
if (want('linux')) {
  await go('#/descargas');
  const h = await mark('#view-descargas h2', 'Linux', 'rec-app');
  await jumpTo(h, O === 'v' ? 80 : 90);
  await page.clock.runFor(300);
  await start('linux', [h]);
  await wait(2000);
  await stop([h]);
}

// ---------- 8) la página en ruso (al final: después la página queda en ruso) (traducción de qwizzy) ----------
if (want('ru')) {
  await go('#/perfil');
  await page.clock.runFor(500);
  await start('ru', ['#langSel']);
  await wait(400);
  await tap('#langSel [data-lang="ru"]', { pause: 350 });
  await wait(1700);
  await stop(['#langSel']);
  await page.evaluate(() => localStorage.setItem('osu-coach-lang', 'en'));
}

// ---------- 9) intentos por mapa del plan (0.7.1): 90.5% → 93.6% en Hoshi Syoko ----------
if (want('attempts')) {
  // los dos replays reales van al historial
  for (const f of HOSHI) {
    await go('#/analizar');
    await page.evaluate(() => { window.__viewer = null; });
    await page.setInputFiles('#osrInput', f);
    await until(() => page.evaluate(() => !!document.querySelector('#aCmp') && !!window.__viewer));
    await settle(800); await page.clock.runFor(500);
  }
  // se arma el plan y se pone a Hoshi Syoko como mapa del foco de la primera sesión, con el plan empezado el 13/5
  await go('#/plan');
  await until(() => page.evaluate(() => !!document.querySelector('#planGo')));
  // con dos replays solos no alcanza para proponer qué practicar: se eligen dos cosas a mano
  for (const id of ['jumps', 'consistency']) {
    if (await page.evaluate(() => document.querySelector('#planGo').disabled || document.querySelectorAll('#planSkills .btn.on').length < 2)) {
      await page.evaluate((id) => document.querySelector(`[data-pskill="${id}"]`)?.click(), id);
      await page.clock.runFor(200);
    }
  }
  await page.evaluate(() => document.querySelector('#planGo').click());
  await until(() => page.evaluate(() => document.querySelectorAll('.planday').length >= 5), 120000);
  await page.evaluate((md5) => {
    const p = JSON.parse(localStorage.getItem('osu-coach-plan'));
    p.start = new Date('2026-05-13T18:00:00').getTime();
    const d = p.days[0], i = Math.max(0, d.maps.findIndex((x) => x.r !== 'warm' && x.r !== 'challenge'));
    d.maps[i] = { ...d.maps[i], md5 };
    localStorage.setItem('osu-coach-plan', JSON.stringify(p));
  }, HOSHI_MD5);
  await page.reload(); // mismo link con otro # no recarga: hay que recargar para que lea el plan nuevo
  await page.clock.runFor(3000); await settle(3000);
  if (process.env.DEBUG) console.log(JSON.stringify(await page.evaluate((md5) => ({ hist: JSON.parse(localStorage.getItem('osu-coach-history') || '[]').map((e) => [e.md5, e.d, e.acc]), plan: JSON.parse(localStorage.getItem('osu-coach-plan')).days[0].maps, boxes: [...document.querySelectorAll('[data-trybox]')].map((b) => b.dataset.trybox).slice(0, 4), txt: document.querySelector('#plan-box')?.innerText.slice(0, 300) }), HOSHI_MD5)));
  await until(() => page.evaluate((md5) => !!document.querySelector(`[data-trybox="${md5}"] .tryrow`) && !!document.querySelector('.planreport'), HOSHI_MD5));
  await settle(800); await page.clock.runFor(500);
  await page.evaluate((md5) => { const b = document.querySelector(`[data-trybox="${md5}"]`); b.id = 'rec-try'; b.closest('.planitem').id = 'rec-tryitem'; document.querySelector('.planreport').id = 'rec-report'; }, HOSHI_MD5);
  await jumpTo('#rec-report', O === 'v' ? 90 : 100);
  await page.clock.runFor(300);
  const said = await page.evaluate(() => ({ line: document.querySelector('#rec-try .tryline')?.innerText, report: document.querySelector('#rec-report')?.innerText }));
  await start('attempts', ['#rec-report'], { said });
  await cascade('#rec-report .prt', { step: 140, dur: 380 });
  await wait(1700);
  await glide('#rec-tryitem', { offset: O === 'v' ? 160 : 200, ms: 1000 });
  await cascade('#rec-try .tryrow, #rec-try .tryline', { step: 160, dur: 380 });
  await wait(2400);
  await stop(['#rec-report', '#rec-try', '#rec-tryitem']);
}

await browser.close();
