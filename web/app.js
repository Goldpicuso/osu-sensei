// osu!sensei — interfaz. Todo el análisis corre en el navegador (lib.js); el servidor local solo
// entrega archivos que el navegador no puede leer por su cuenta (mapas, música, tus replays, base ranked).
(function () {
  // Si lib.js no cargó, se prueba una vez más; si tampoco, todo lo que la use muestra un mensaje que se entiende.
  const LIB_RETRY = 'oc-lib-retry';
  try {
    if (window.CoachLib) sessionStorage.removeItem(LIB_RETRY);
    else if (!sessionStorage.getItem(LIB_RETRY)) { sessionStorage.setItem(LIB_RETRY, '1'); location.reload(); return; }
  } catch { /* sin sessionStorage no se reintenta */ }
  const L = window.CoachLib ?? new Proxy({}, { get() { throw new Error(libFailMsg()); } });
  const libFailMsg = () => window.I18N.t('No se pudo cargar el analizador. Cerrá y volvé a abrir osu!sensei; si sigue igual, avisanos en el Discord con este detalle: {e}', { e: window.libError || 'lib.js' });
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Idioma (web/i18n.js): t('texto en español', { valores }) devuelve el texto en el idioma elegido.
  // Los valores van adentro tal cual: lo que venga de afuera tiene que pasar antes por esc().
  const t = window.I18N.t;
  const err = window.I18N.err; // mensajes de error que mandan los servidores
  I18N.apply();
  // Las conclusiones del análisis traen [plantilla, valores]; las palabras sueltas (tipo de patrón, ángulo) también se traducen.
  const tr = (x) => (Array.isArray(x) ? t(x[0], Object.fromEntries(Object.entries(x[1]).map(([k, v]) => [k, typeof v === 'string' && /[a-z]/i.test(v) ? t(v) : v]))) : t(x ?? ''));
  const f1 = (n) => (n ?? 0).toFixed(1), f2 = (n) => (n ?? 0).toFixed(2);
  // Plural ruso para contar plays: 1 плей, 2 плея, 5 плеев.
  const ruPlural = (n, one, few, many) => {
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    if (b === 1) return one;
    return many;
  };
  const playsLabel = (n) => (window.I18N.lang === 'ru' ? `${n} ${ruPlural(n, 'плей', 'плея', 'плеев')}` : `${n} plays`);
  const mmss = (x, s = Math.round(x)) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const cover = (set, kind = 'cover') => (set ? `https://assets.ppy.sh/beatmaps/${set}/covers/${kind}.jpg` : '');
  // Descargas desde un espejo (osu.direct): no hace falta iniciar sesión en osu! y tiene también qualified/pending.
  const mirror = (setId) => `https://osu.direct/api/d/${setId}`;
  // Invitación al Discord del proyecto: cuando exista, poné el enlace acá y aparece el botón en el pie.
  const DISCORD = 'https://discord.gg/hcRPJT7tSR';
  if (DISCORD) Object.assign($('#discordLink'), { href: DISCORD, hidden: false });
  // Aviso chico abajo al centro (descargas, inicio de sesión, ...)
  function notify(msg, ms = 3500) {
    let el = $('#notify');
    if (!el) { el = document.createElement('div'); el.id = 'notify'; document.body.appendChild(el); }
    el.textContent = msg; el.classList.add('on');
    clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('on'), ms);
  }
  const POST = { method: 'POST' }; // para lo que hace algo en la app (ver api() en main.rs)
  // App de escritorio: los ⬇ .osz se bajan acá y se le pasan a osu!, que los importa solo.
  async function desktopDownload(setId) {
    notify(t('Bajando el mapa…'), 60000);
    const r = await fetch(apiUrl(`download/${setId}`), POST).then((x) => x.json()).catch(() => ({ error: t('No hay conexión.') }));
    notify(r.copied ? t('✓ Copiado a tu carpeta Songs: si osu! está abierto, apretá F5 en la lista de mapas') : r.ok ? t('✓ Listo: osu! lo está importando') : err(r.error) || t('No se pudo bajar el mapa.'), 5000);
    return !!r.ok;
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="https://osu.direct/api/d/"]');
    if (!a || !state.desktop) return;
    e.preventDefault();
    desktopDownload(a.href.split('/').pop());
  }, true);
  // App de escritorio: los demás links de afuera (Discord, Ko-fi, osu.ppy.sh...) se abren en tu navegador.
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="http"]');
    if (!a || !state.desktop || e.defaultPrevented || a.dataset.sheet) return; // los que abren la ficha no salen de la app
    e.preventDefault();
    fetch(apiUrl(`open?url=${encodeURIComponent(a.href)}`), POST).then((r) => r.json())
      .then((r) => { if (!r.ok) notify(err(r.error) || t('No se pudo abrir el link.')); })
      .catch(() => notify(t('No se pudo abrir el link.')));
  }, true);
  const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] ?? 0; };
  const tick = () => new Promise((r) => setTimeout(r, 0));

  function starColor(s) {
    const stops = [[0, '#4290fb'], [2, '#4fc0ff'], [2.5, '#4fffd5'], [3.3, '#7cff4f'], [4.2, '#f6f05c'], [4.9, '#ff8068'], [5.8, '#ff4e6f'], [6.7, '#c645b8'], [7.7, '#6563de'], [9, '#18158e']];
    let c = stops[0][1];
    for (const [v, col] of stops) if (s >= v) c = col;
    return c;
  }
  const starBadge = (s) => `<span class="star" style="background:${starColor(s)};color:${s >= 6.5 ? '#fff' : '#111'}">★ ${f2(s)}</span>`;
  const grade = (acc, misses) => (acc === 1 ? 'SS' : acc > 0.95 && misses === 0 ? 'S' : acc > 0.9 ? 'A' : acc > 0.8 ? 'B' : acc > 0.7 ? 'C' : 'D');

  // ---------- servidor (local en tu PC, o el Worker cuando está publicado) y base de mapas ----------
  // config.js (solo en la versión publicada) define window.COACH_API con la dirección del Worker.
  const API = (window.COACH_API || '').replace(/\/$/, '');
  const apiUrl = (p) => `${API}/api/${p}`;
  // osu! a veces frena los pedidos de nuestro servidor (429: comparte dirección con otros servidores de Cloudflare).
  // Se reintenta solo, esperando cada vez más (2, 4 y 8 segundos); onWait avisa para mostrar "osu! está ocupado…".
  async function fetchOsu(p, onWait) {
    for (let i = 0; ; i++) {
      let r = await fetch(apiUrl(p)).catch(() => null);
      // Servidor de repuesto (config.js: COACH_API_BACKUP) si el de Cloudflare no contesta o da error
      if ((!r || r.status >= 500) && window.COACH_API_BACKUP) r = await fetch(`${window.COACH_API_BACKUP.replace(/\/$/, '')}/api/${p}`).catch(() => r);
      if (!r) throw new Error(t('No hay conexión.'));
      if (r.status !== 502 || i >= 3) return r;
      const j = await r.clone().json().catch(() => ({}));
      if (!/429/.test(j.error ?? '')) return r;
      onWait?.(i + 1);
      await new Promise((ok) => setTimeout(ok, 2000 * 2 ** i + Math.random() * 1000));
    }
  }
  const STABLE = new Set(['ranked', 'approved', 'loved']);
  // Menos de 3.5★: mapas para los que recién empiezan (modo "Empezando"). Se comparan entre ellos.
  const LOW = 3.5;
  const isLow = (m) => (m.nm ?? m).stars < LOW;
  // Percentil de cada rasgo, aparte para los mapas fáciles y para el resto: "más streams que el 90%" de los de su grupo.
  // Se calculan recién cuando hacen falta, y los del resto no se repiten cuando llegan los fáciles (tarda medio segundo).
  let pctHi = null;
  function bandPct(list) {
    const lo = list.filter(isLow), hi = list.filter((m) => !isLow(m)), keep = pctHi;
    let a = keep?.n === hi.length && keep.first === hi[0] ? keep.map : null, b = null;
    const get = (m) => {
      if (isLow(m)) { if (!lo.length) return undefined; return (b ??= L.buildPercentiles(lo)).get(m); }
      if (!a) { a = L.buildPercentiles(hi); pctHi = { n: hi.length, first: hi[0], map: a }; }
      return a.get(m);
    };
    return { get, has: (m) => get(m) !== undefined };
  }
  // local: hay acceso a tu carpeta de osu! (serve.js o la app de escritorio). desktop: es la app de escritorio,
  // que usa la base publicada y los servidores publicados para lo que no está en tu PC.
  const state = { local: false, desktop: false, online: false, db: null, beatmaps: new Map(), viewer: null, viewerCtl: null, replays: new Map() };

  async function checkLocal() {
    try {
      const j = await (await fetch(apiUrl('status'))).json();
      state.local = !!j.local; state.desktop = !!j.desktop; state.onClose = j.onClose ?? null; state.osuDir = j.osuDir ?? null; state.lazerDir = j.lazerDir ?? null; state.online = true;
    } catch { state.local = false; state.desktop = false; state.online = false; }
  }

  // La base viene en dos copias: data/maps-100.json… por columnas (pesa menos) y data/maps.json… por filas (la de
  // siempre, para las apps viejas). Se usa la de columnas; si no está, la otra.
  // Una sola descarga aunque la pidan varias partes a la vez (Mapas, Plan, Empezando); si falla, se puede volver a pedir.
  // La base publicada (formato 'cols-v2': por columnas, ver src/partRows.js) trae aparte los mapas de principiantes
  // (menos de 3.5★, en `low`): se bajan solo si hacen falta (needLow), así la primera visita baja casi la mitad.
  let dbLoading = null, lowLoading = null;
  const LOW_NEED = 4.2; // con un nivel de menos de esto se recomiendan mapas de menos de 3.5★
  const autoLow = () => { const lv = baseLevel(); return !!lv && !hasDT(lvMods(lv)) && lv.stars < LOW_NEED; };
  function loadDb(needLow = autoLow()) {
    const ready = state.db ? Promise.resolve(state.db) : (dbLoading ??= loadDbOnce().finally(() => { dbLoading = null; }));
    return needLow ? ready.then(loadLow) : ready;
  }
  // Si la caché del navegador falla (pasa con archivos grandes), se pide de nuevo sin caché.
  const getJson = (p) => fetch(p).then((r) => r.json()).catch(() => fetch(p, { cache: 'no-store' }).then((r) => r.json()));
  async function loadDbOnce() {
    let ranked, localOnly = [], tagNames = {};
    if (state.local && !state.desktop) {
      const j = await (await fetch(apiUrl('maps'))).json();
      ranked = j.maps; localOnly = j.localOnly; tagNames = j.tagNames ?? {};
    } else {
      let maps = await getJson('data/maps-100.json').catch(() => null);
      if (!maps?.cols) maps = await getJson('data/maps.json');
      // La base viene partida (Cloudflare no sube archivos de más de 25 MB): `more` lista las otras partes.
      const low = new Set(maps.low ?? []);
      maps.maps = L.partRows(maps, maps.fields);
      for (const part of await Promise.all((maps.more ?? []).filter((p) => !low.has(p)).map(getJson))) maps.maps.push(...L.partRows(part, maps.fields));
      state.lowParts = [...low];
      state.dbMeta = { fields: maps.fields, style: maps.style };
      ranked = L.decodeMaps(maps);
      tagNames = maps.tagNames ?? {}; // tags de osu! votados por jugadores (si la base ya los tiene)
      if (state.desktop) { // marca los mapas que ya tenés en tu carpeta Songs
        // La primera vez la app tarda minutos en revisar Songs: se espera un poco y, si no llegó, se marcan después.
        const own = fetch(apiUrl('owned')).then((r) => r.json()).then((j) => { state.ownedMd5 = new Set(j.md5s); }).catch(() => {});
        await Promise.race([own, new Promise((r) => setTimeout(r, 3000))]);
        if (state.ownedMd5) for (const m of ranked) m.owned = state.ownedMd5.has(m.md5);
        else own.then(() => { if (state.ownedMd5 && state.db) for (const m of state.db.all) if ((m.owned = state.ownedMd5.has(m.md5))) state.db.owned.add(m.md5); });
      }
    }
    return buildDb(ranked, localOnly, tagNames);
  }
  // Los mapas de principiantes, cuando hacen falta (Empezando, un nivel bajo, buscar en Parecidos).
  function loadLow() {
    if (!state.lowParts?.length) return Promise.resolve(state.db);
    return (lowLoading ??= (async () => {
      const rows = [];
      for (const part of await Promise.all(state.lowParts.map(getJson))) rows.push(...L.partRows(part, state.dbMeta.fields));
      const extra = L.decodeMaps({ ...state.dbMeta, maps: rows });
      if (state.ownedMd5) for (const m of extra) m.owned = state.ownedMd5.has(m.md5);
      state.lowParts = [];
      buildDb([...state.db.ranked, ...extra], state.db.localOnly, state.db.tagNames);
      if (similarState.ready) { similarState.pool = state.db.all; similarState.pools = {}; }
      return state.db;
    })().finally(() => { lowLoading = null; }));
  }
  function buildDb(ranked, localOnly, tagNames) {
    const all = [...ranked, ...localOnly];
    for (const m of ranked) m.status ??= 'ranked';
    // Recomendaciones: solo mapas que ya no cambian (qualified/pending todavía pueden editarse o desaparecer).
    const stable = ranked.filter((m) => STABLE.has(m.status));
    const recDb = stable.length ? stable : all;
    const owned = new Set(all.filter((m) => m.owned).map((m) => m.md5));
    const byMd5 = new Map(all.map((m) => [m.md5, m]));
    const byId = new Map(all.filter((m) => m.beatmapId).map((m) => [m.beatmapId, m]));
    // main: los mapas de 3.5★ para arriba (lo que tenía la base antes de sumar los de principiantes). Los promedios y
    // las comparaciones ("tu top tiene mucho de…", parecidos) se siguen haciendo con esos, así no cambian para nadie.
    const main = recDb.filter((m) => !isLow(m)), low = recDb.filter(isLow);
    state.db = { ranked, localOnly, all, recDb, main: main.length ? main : recDb, low, owned, byMd5, byId, tagNames, pct: bandPct(recDb) };
    return state.db;
  }

  async function getBeatmap(md5) {
    if (state.beatmaps.has(md5)) return state.beatmaps.get(md5);
    const r = await fetchOsu(`beatmap/${md5}`);
    const j = await r.json();
    if (!r.ok) throw new Error(err(j.error) || t('No encontré el mapa'));
    state.beatmaps.set(md5, j);
    return j;
  }

  // ---------- navegación ----------
  let routed = false;
  function route() {
    let tab = (location.hash.match(/#\/(\w+)/) || [])[1] || 'perfil';
    // La ficha de un mapa se abre encima de la sección en la que estás (o de Tu perfil, si entraste por el link).
    if (tab === 'mapa') { sheetFromHash(); if (routed) return; tab = 'perfil'; } else lastHash = location.hash;
    routed = true;
    // "Mapas" tiene dos partes: #/habilidad y #/parecidos. #/mapas elige una: por habilidad si ya hay un nivel tuyo guardado.
    if (tab === 'mapas') {
      const sub = localStorage.getItem('osu-coach-level') ? 'habilidad' : 'parecidos';
      history.replaceState(null, '', `#/${sub}`);
      tab = sub;
    }
    const sub = ['habilidad', 'parecidos', 'plan', 'empezar'].includes(tab) ? tab : null;
    if (sub) {
      tab = 'mapas';
      $$('#mapTabs [data-sub]').forEach((a) => a.classList.toggle('on', a.dataset.sub === sub));
      $('#sub-habilidad').hidden = sub !== 'habilidad';
      $('#sub-parecidos').hidden = sub !== 'parecidos';
      $('#sub-plan').hidden = sub !== 'plan';
      $('#sub-empezar').hidden = sub !== 'empezar';
      if (sub === 'plan') renderPlan(true);
      if (sub === 'empezar') renderStart(true);
    }
    $$('.view').forEach((v) => (v.hidden = v.id !== `view-${tab}`));
    $$('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
    if (tab === 'mapas') { initSimilar(); renderNewWeek(); renderSkillLv(); }
    if (tab === 'perfil') {
      const p = (location.hash.match(/#\/perfil\/(\w+)/) || [])[1];
      psub = PSUBS.includes(p) ? p : 'resumen';
      renderMine(); renderProgress();
      const g = $('#psubHelp');
      g.hidden = !GUIDES[psub]; g.onclick = () => showGuide(psub);
      if (GUIDES[psub]) firstGuide(psub, `#sub-${psub}`);
    }
    if (tab === 'descargas') renderPack();
    if (tab === 'pack') renderShared();
    if (tab !== 'analizar') state.viewer?.pause();
    $('nav').classList.remove('open'); // menú de pantallas chicas
  }
  window.addEventListener('hashchange', () => { $('#guide [data-g=close]')?.click(); if (!sheetBack()) route(); }); // al cambiar de sección se cierra la guía de la anterior
  $('#navToggle').onclick = () => $('nav').classList.toggle('open');

  // ---------- volumen de las canciones (previews y visor), se recuerda ----------
  let volume = Number(localStorage.getItem('osu-coach-volume') ?? 0.3);
  if (!(volume >= 0 && volume <= 1)) volume = 0.3;
  function setVolume(v, from) {
    volume = v;
    localStorage.setItem('osu-coach-volume', String(v));
    if (preview) preview.volume = v;
    state.viewer?.setVolume(v);
    if (from !== 'nav') $('#volAll').value = v;
    const vv = $('#vol'); if (vv && from !== 'viewer') vv.value = v;
    $('#volPct').textContent = `${Math.round(v * 100)}%`;
    $('#volBtn').textContent = v === 0 ? '🔇' : v < 0.4 ? '🔉' : '🔊';
  }
  $('#volAll').oninput = (e) => setVolume(Number(e.target.value), 'nav');
  $('#volBtn').onclick = (e) => { e.stopPropagation(); const p = $('.volpop'); p.hidden = !p.hidden; };
  document.addEventListener('click', (e) => { if (!e.target.closest('#navVol')) $('.volpop').hidden = true; });
  // Se arrastra desde ⠿ y recuerda dónde lo dejaste (por defecto: abajo a la izquierda).
  {
    const box = $('#navVol'), grip = $('#volGrip');
    const place = (x, y) => {
      x = Math.max(8, Math.min(innerWidth - box.offsetWidth - 8, x));
      y = Math.max(8, Math.min(innerHeight - box.offsetHeight - 8, y));
      box.style.left = `${x}px`; box.style.top = `${y}px`; box.style.bottom = 'auto';
      return [x, y];
    };
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('osu-coach-volpos') || 'null'); } catch { saved = null; }
    if (saved) requestAnimationFrame(() => place(saved[0], saved[1]));
    const keepIn = () => { if (box.style.top) place(box.offsetLeft, box.offsetTop); };
    addEventListener('resize', keepIn);
    $('#volBtn').addEventListener('click', () => requestAnimationFrame(keepIn)); // al abrirse crece: que no se salga
    grip.onpointerdown = (e) => {
      e.preventDefault(); grip.setPointerCapture(e.pointerId); box.classList.add('drag');
      const dx = e.clientX - box.offsetLeft, dy = e.clientY - box.offsetTop;
      grip.onpointermove = (m) => place(m.clientX - dx, m.clientY - dy);
      grip.onpointerup = () => {
        grip.onpointermove = grip.onpointerup = null; box.classList.remove('drag');
        localStorage.setItem('osu-coach-volpos', JSON.stringify([box.offsetLeft, box.offsetTop]));
      };
    };
  }

  // Números que suben al aparecer: <span data-count="1234" data-dec="0" data-pre="#" data-suf="%">
  const cnt = (v, dec = 0, pre = '', suf = '') => (v == null || !isFinite(v) ? '—'
    : `<span data-count="${v}" data-dec="${dec}" data-pre="${esc(pre)}" data-suf="${esc(suf)}">${esc(pre)}${Number(v).toLocaleString(undefined, { minimumFractionDigits: dec, maximumFractionDigits: dec })}${esc(suf)}</span>`);
  function countUp(root) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const el of root.querySelectorAll('[data-count]')) {
      const to = Number(el.dataset.count), dec = Number(el.dataset.dec), pre = el.dataset.pre, suf = el.dataset.suf;
      const t0 = performance.now(), dur = 900;
      const step = (now) => {
        const k = Math.min(1, (now - t0) / dur), e = 1 - (1 - k) ** 3;
        el.textContent = pre + (to * e).toLocaleString(undefined, { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suf;
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  }

  // Tarjetas "fantasma" mientras carga
  const skeletonCards = (n = 6) => `<div class="maps">${Array.from({ length: n }, () => '<div class="map skel"><div class="cv"></div><div class="info"><i></i><i></i><i></i></div></div>').join('')}</div>`;

  // ---------- modo liviano (sin animaciones ni desenfoques, para compus flojas) ----------
  const liteBtn = $('#liteBtn');
  const showLite = () => {
    const on = document.documentElement.classList.contains('lite');
    liteBtn.textContent = on ? t('Modo liviano: prendido') : t('Modo liviano: apagado');
    liteBtn.setAttribute('aria-pressed', on);
  };
  liteBtn.onclick = () => {
    const on = document.documentElement.classList.toggle('lite');
    try { localStorage.setItem('osu-coach-lite', on ? '1' : '0'); } catch { /* no pasa nada */ }
    showLite();
  };
  showLite();

  // Sin WebAssembly no hay pp aproximado (y las estrellas salen un poco distintas): se avisa una vez, para que no parezca un error.
  if (window.osuSenseiNoPP) {
    try { if (!sessionStorage.getItem('oc-nopp')) { sessionStorage.setItem('oc-nopp', '1'); setTimeout(() => notify(t('En esta compu no se puede calcular el pp aproximado: el resto anda igual, y las estrellas pueden variar un poco.'), 9000), 1500); } } catch { /* no pasa nada */ }
  }

  // ---------- novedades: una tarjeta que aparece una sola vez por versión ----------
  // Para la próxima versión: cambiá NEWS_V y la lista NEWS (y sus traducciones).
  const NEWS_V = '0.9.5', NEWS_KEY = 'osu-coach-news';
  const NEWS = [
    ['🗺️', 'Tocá el título de un mapa y se abre su ficha: vista previa con música, qué entrena y si es para vos.'],
    ['🔎', 'Todos los mapas: lo más nuevo de osu! apenas entrás, con buscador y filtros.'],
    ['🎲', 'Sorprendeme: un mapa al azar de tu nivel.'],
    ['⚡', 'HR y DT juntos en todos los buscadores, en tu perfil y en el plan.'],
    ['🐧', 'La app anda más fluida y segura, sobre todo en Linux. ¡Gracias, Dominiozzz y Guareni!'],
  ];
  function showNews() {
    let seen = null;
    try { seen = localStorage.getItem(NEWS_KEY); localStorage.setItem(NEWS_KEY, NEWS_V); } catch { return; }
    if (seen === NEWS_V) return;
    document.body.insertAdjacentHTML('beforeend', `<div id="news" class="news" role="dialog" aria-labelledby="newsH">
      <button class="x" title="${t('Cerrar')}">✕</button>
      <h3 id="newsH">${t('Novedades de osu!sensei {v}', { v: NEWS_V })}</h3>
      <ul>${NEWS.map(([i, x]) => `<li><span>${i}</span>${t(x)}</li>`).join('')}</ul>
      <div class="news-b"><a class="btn pri" href="#/parecidos" data-newsgo>${t('Ver los mapas')}</a><button class="btn" data-newsok>${t('Entendido')}</button></div>
    </div>`);
    const box = $('#news'), close = () => box.remove();
    $('.x', box).onclick = close; $('[data-newsok]', box).onclick = close; $('[data-newsgo]', box).onclick = close;
  }
  setTimeout(showNews, document.documentElement.classList.contains('intro-on') ? 2300 : 800);

  // ---------- guías: una ventana con pasos que aparece la primera vez que entrás a una sección ----------
  // Se vuelve a ver con el botón "?" del título. Para otra sección: sumá sus pasos a GUIDES y llamá a helpButton + showGuide.
  const GUIDES = {
    plan: [
      ['week', 'Qué es', 'Una semana de práctica: 5 sesiones cortas con mapas elegidos para lo que más te cuesta.'],
      ['setup', 'Armarlo', 'Elegí hasta 3 cosas para practicar (si analizaste replays, te las propongo yo), tu nivel, los mods si querés y cuántos mapas por sesión.'],
      ['play', 'Jugarlo', 'Cada sesión trae un mapa para calentar, los del foco del día y un desafío un poco más difícil. Jugalos en orden y tildá cada uno al terminarlo, aunque no lo pases.'],
      ['progress', 'Ver si mejorás', 'Tocá 🔍 analizar en cada mapa (o anotá el intento a mano). Arriba vas a ver el informe de la semana, y tu nivel por habilidad se ajusta solo.'],
    ],
    analizar: [
      ['rmain', 'Lo más importante', 'Arriba va lo que más te costó en esta partida y qué hacer. Tocá ▶ y vas justo al momento donde pasó.'],
      ['rview', 'Mirá cada error', 'En tu replay, los botones de error te llevan de uno a otro. Bajá la velocidad para verlo en cámara lenta.'],
      ['rfolds', 'Los detalles', 'Cada tarjeta se abre con un clic. Las rojas son para trabajar y las verdes ya te salen bien.'],
      ['rrecs', 'Practicalo', 'Al final hay mapas elegidos según lo que te falló. ¿Este mapa se te resiste? Tocá 🎯 snipe y no lo sueltes.'],
    ],
    snipe: [
      ['snpick', 'Elegí un mapa', 'Tocá 🎯 snipe en un mapa que no te sale y elegí tu objetivo: pasarlo, sacarle S o SS, o pasarlo con mods.'],
      ['sntries', 'Sumá tries', 'Cada barra es un try: tocala y ves el replay. Si fallás, apretá F2 en la pantalla de fail para guardarlo. La app lo anota sola; en la web lo subís vos.'],
      ['snbetter', 'Mirá qué mejoraste', 'Comparo tu último try con los anteriores: qué mejoró, qué falta y en qué parte del mapa te trabás.'],
      ['sntro', 'Ganate el trofeo', 'Cuando lo lográs, el mapa va a tu vitrina con un trofeo. Desde ahí podés ir por un objetivo más difícil.'],
    ],
    sesiones: [
      ['sesbar', 'Tu sesión', 'Cada barra es una partida. Verde: mejor que lo tuyo. Amarillo: peor. Rojo: fail. Tocá una para ver el replay.'],
      ['seshab', 'Tus hábitos', 'Con tus partidas te muestro cuándo te cansás, a qué hora jugás mejor y si te sirve repetir un mapa.'],
      ['sesbrk', 'El descanso', 'Si venís bajando, te aviso para que cortes un rato. La app te lo muestra apenas terminás un mapa, y lo podés apagar en esta pestaña.'],
    ],
  };
  // Escenas de las guías: una maqueta chiquita de la app que se mueve sola (CSS, en bucle). Con modo liviano o
  // "reducir movimiento" se ve quieta, en su estado final. Los textos se traducen como el resto.
  const CURSOR = '<svg class="gs-cur" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3l14 8-6 1.6L10 19z" fill="#fff" stroke="#131118" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  const SCENES = {
    week: () => `<div class="gs gs-week">${['🎯', '🌊', '🎯', '🌊', '🎯'].map((e, i) => `<div class="d" style="--i:${i}"><small>${t('Sesión {n}', { n: i + 1 })}</small><span>${e}</span><i></i></div>`).join('')}</div>`,
    setup: () => `<div class="gs gs-setup">
        <div class="chips">${[t('Saltos'), t('Streams'), t('Sliders'), t('Tech')].map((x, i) => `<span class="c c${i}">${esc(x)}</span>`).join('')}</div>
        <div class="mods"><span class="c m0">HD</span><span class="c m1">HR</span><span class="c m2">DT</span><span class="lv">★ 5.8</span></div>
        <div class="go">${t('Armar mi plan de la semana')}</div>${CURSOR}</div>`,
    play: () => `<div class="gs gs-play">${[['warm', '#4fc0ff', 4.9], ['focus', '#ff66aa', 5.6], ['push', '#c645b8', 6.3]].map(([r, col, s], i) => `
        <div class="row r${i}"><span class="ck"><b>✓</b></span><span class="cv" style="background:${col}"></span>
          <span class="tx"><i></i><i></i></span><span class="tg tg-${r}">${t(PLAN_ROLES[r])}</span>${starBadge(s)}</div>`).join('')}</div>`,
    progress: () => `<div class="gs gs-prog">
        <div class="card"><span class="cv"></span><span class="tx"><i></i><i></i></span><span class="an">🔍 ${t('analizar')}</span></div>
        <div class="res"><b>96.2%</b> · 2✕ · <span>${t('Rompés sliders')}</span></div>
        <div class="lvl"><span>${t('Sliders')}</span><div class="bar"><i></i></div><b>★6.1 → ★6.3</b></div>${CURSOR}</div>`,
    // analizar
    rmain: () => `<div class="gs gs-rmain"><div class="card"><small>${t('Lo más importante')}</small><b>${t('Rompés sliders')}</b><span class="tx"><i></i><i></i></span><span class="go">▶ ${t('Ver en {t}', { t: '1:12' })}</span></div>
        <div class="line"><i class="e" style="left:22%"></i><i class="e" style="left:48%"></i><i class="e on" style="left:71%"></i><b></b></div>${CURSOR}</div>`,
    rview: () => `<div class="gs gs-rview"><div class="st"><u></u><em></em><s></s><strong>✕</strong></div>
        <div class="ct"><span>${t('◀ error')}</span><span class="nx">${t('error ▶')}</span><span class="on">0.25x</span></div>${CURSOR}</div>`,
    rfolds: () => `<div class="gs gs-rfolds">${[['bad', 'Para trabajar', 'wave'], ['ok', 'Bien', 'aim'], ['', 'Normal', 'clock']].map(([c, x, k], i) => `<div class="f f${i}">${icon(k)}<span class="tx"><i></i><i></i></span><span class="ftag ${c}">${t(x)}</span>${i ? '' : '<div class="in"><i></i><i></i><i></i></div>'}</div>`).join('')}${CURSOR}</div>`,
    rrecs: () => `<div class="gs gs-play gs-rrecs">${[['#4fc0ff', 4.9], ['#ff66aa', 5.2], ['#c645b8', 5.4]].map(([c, s], i) => `<div class="row" style="--i:${i}"><span class="cv" style="background:${c}"></span><span class="tx"><i></i><i></i></span><span class="sn">🎯 snipe</span>${starBadge(s)}</div>`).join('')}</div>`,
    // snipe
    snpick: () => `<div class="gs gs-snpick"><div class="card"><span class="cv"></span><span class="tx"><i></i><i></i></span><span class="go">🎯 snipe</span></div>
        <div class="gl"><span class="c g0">${t('Pasarlo')}</span><span class="c">${t('Sacarle S')}</span><span class="c">${t('Sacarle SS')}</span></div>${CURSOR}</div>`,
    sntries: () => `<div class="gs gs-bars gs-sntries"><div class="bs">${[28, 36, 32, 48, 44, 60, 56, 74, 92].map((h, i) => `<i style="--i:${i};height:${h}px" class="${i === 8 ? 'g' : ''}"></i>`).join('')}</div><kbd>F2</kbd></div>`,
    snbetter: () => `<div class="gs gs-snbetter"><div class="cs"><div><b>${t('Qué mejoraste')}</b><p class="g">✓<i></i></p><p class="g">✓<i style="width:52%"></i></p></div><div><b>${t('Para trabajar')}</b><p class="r">✗<i></i></p></div></div>
        <div class="line"><i class="hot"></i><small>1:03</small></div></div>`,
    sntro: () => `<div class="gs gs-sntro"><div class="cup">🏆</div>${[0, 1, 3, 4, 5, 7].map((i) => `<i class="cf" style="--i:${i};--a:${i * 45}deg"></i>`).join('')}<span class="nxg">${t('Sacarle S')} →</span></div>`,
    // sesiones
    sesbar: () => `<div class="gs gs-sesbar">${[[34, 'g'], [20, 'g'], [-26, 'y'], [44, 'g'], [-44, 'r'], [16, 'g'], [-18, 'y'], [30, 'g']].map(([h, c], i) => `<i class="${c}" style="--i:${i};left:${14 + i * 40}px;height:${Math.abs(h)}px;${h > 0 ? `top:${62 - h}px` : 'top:62px'}"></i>`).join('')}<div class="pop"><span class="cv"></span><span class="tx"><i></i><i></i></span><b>96.2%</b></div>${CURSOR}</div>`,
    seshab: () => `<div class="gs gs-bars gs-seshab"><div class="bs">${[78, 84, 80, 62, 48, 34].map((h, i) => `<i style="--i:${i};height:${h}px" class="${i < 3 ? 'g' : 'y'}"></i>`).join('')}</div><span class="cut">25 min</span></div>`,
    sesbrk: () => `<div class="gs gs-sesbrk"><div class="scr"><i></i><i></i><i></i></div><div class="tst"><small>${t('¿Un descanso?')}</small><span class="tx"><i></i><i></i></span></div></div>`,
  };
  const GUIDE_KEY = 'osu-coach-guides';
  const guideSeen = (id) => { try { return JSON.parse(localStorage.getItem(GUIDE_KEY) || '{}')[id]; } catch { return true; } };
  const guideMark = (id) => { try { const g = JSON.parse(localStorage.getItem(GUIDE_KEY) || '{}'); g[id] = 1; localStorage.setItem(GUIDE_KEY, JSON.stringify(g)); } catch { /* no pasa nada */ } };
  function showGuide(id) {
    const steps = GUIDES[id];
    if (!steps || $('#guide')) return;
    guideMark(id);
    let i = 0;
    document.body.insertAdjacentHTML('beforeend', `<div id="guide" class="guide-bg"><div class="guide" role="dialog" aria-modal="true" aria-labelledby="guideH"></div></div>`);
    const bg = $('#guide'), box = $('.guide', bg);
    const close = () => { bg.remove(); document.removeEventListener('keydown', key); };
    const draw = () => {
      const [scene, title, text] = steps[i], last = i === steps.length - 1;
      box.innerHTML = `<button class="x" data-g="close" title="${t('Cerrar')}">✕</button>
        <div class="gscene">${SCENES[scene]?.() ?? ''}</div>
        <small class="guide-n">${t('Paso {a} de {b}', { a: i + 1, b: steps.length })}</small>
        <h3 id="guideH">${t(title)}</h3><p>${t(text)}</p>
        <div class="guide-dots">${steps.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>
        <div class="guide-b">${last ? '' : `<button class="btn linkbtn" data-g="close">${t('Saltar')}</button>`}<span></span>
          ${i ? `<button class="btn" data-g="prev">${t('Anterior')}</button>` : ''}<button class="btn pri" data-g="${last ? 'close' : 'next'}">${last ? t('¡Listo!') : t('Siguiente')}</button></div>`;
      $('.btn.pri', box).focus();
    };
    const key = (e) => { if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight' && i < steps.length - 1) { i++; draw(); } else if (e.key === 'ArrowLeft' && i) { i--; draw(); } };
    document.addEventListener('keydown', key);
    bg.onclick = (e) => {
      if (e.target === bg) return close();
      const g = e.target.closest('[data-g]')?.dataset.g;
      if (g === 'close') close(); else if (g === 'next') { i++; draw(); } else if (g === 'prev') { i--; draw(); }
    };
    draw();
  }
  // ---------- entrada en calor: 8 ejercicios suaves con contador y, al final, foco y postura ----------
  // Pasa sola de uno a otro, así no hace falta tocar nada con las manos ocupadas.
  const WARM_KEY = 'osu-coach-warm', WARM_S = 25, WARM_FRESH = 2 * 36e5; // WARM_KEY: cuándo la terminaste por última vez
  const WARM_VIDEO = 'https://www.youtube.com/watch?v=H6y0D_8kRoU';
  const handArt = (cls) => `<g class="wh ${cls}"><rect x="68" y="88" width="64" height="62" rx="20"/>${[[76, 46], [92, 34], [108, 38], [124, 54]].map(([x, y], i) => `<line class="f f${i}" x1="${x}" y1="98" x2="${x}" y2="${y}"/>`).join('')}<line class="th" x1="76" y1="134" x2="76" y2="97"/></g>`;
  // La misma mano de costado: los tres huesitos del dedo doblan uno dentro del otro.
  const sideArt = (cls) => `<g class="${cls}"><line class="arm" x1="101" y1="200" x2="101" y2="150"/><rect x="88" y="88" width="27" height="68" rx="13"/><g class="j1"><line x1="101" y1="96" x2="101" y2="70"/><g class="j2"><line x1="101" y1="70" x2="101" y2="50"/><g class="j3"><line class="nail" x1="101" y1="50" x2="101" y2="34"/></g></g></g><line class="ths" x1="96" y1="138" x2="74" y2="116"/></g>`;
  const WARM = [
    ['Abrí y cerrá las manos', 'Cerrá el puño suave y después estirá bien los dedos. Con las dos manos, despacio.', false, () => handArt('w-open'), () => sideArt('s-open')],
    ['El pulgar con cada dedo', 'Tocá con el pulgar la punta de cada dedo, de ida y de vuelta. Con las dos manos.', false, () => handArt('w-tap')],
    ['Solo las puntas (Tip Clenches)', 'Separá bien los dedos y después cerralos usando solo las puntas, como un gancho. Con las dos manos, a buen ritmo y sin forzar.', false, () => `<g class="wh w-tips"><rect x="68" y="88" width="64" height="62" rx="20"/>${[[76, 46, 72, -16], [92, 34, 66, -5], [108, 38, 68, 6], [124, 54, 76, 17]].map(([x, y, m, a]) => `<g class="sp" style="--r:${a}deg;transform-origin:${x}px 98px"><line x1="${x}" y1="98" x2="${x}" y2="${m}"/><line class="tip" style="transform-origin:0 ${m}px" x1="${x}" y1="${m}" x2="${x}" y2="${y}"/></g>`).join('')}<line class="th" x1="76" y1="134" x2="76" y2="97"/></g>`, () => sideArt('s-tips')],
    ['Dedos que caminan (Walker Extenders)', 'Con la mano cerrada, estirá el índice y andá cambiando: mayor, anular y meñique. El meñique ayuda a subir el anular. Buscá ritmo, sin forzar.', false, () => handArt('w-walk')],
    ['Círculos con la muñeca', 'Girá la muñeca despacio, haciendo círculos grandes.', true, () => `<line class="arm" x1="100" y1="196" x2="100" y2="146"/>${handArt('w-wrist')}`],
    ['Soltá los hombros', 'Subí los hombros, aguantá un segundo y dejalos caer. Respirá hondo.', false, () => '<path class="skin2" d="M86 70h28v50h-28z"/><g class="w-shrug"><path class="shirt" d="M22 240v-78q0-34 34-42l28-8q16 12 32 0l28 8q34 8 34 42v78z"/><path class="seam" d="M54 164v60M146 164v60"/></g><ellipse class="head" cx="100" cy="52" rx="25" ry="30"/><path class="cue" d="M12 124v-28m-8 8 8-8 8 8M188 124v-28m-8 8 8-8 8 8"/>'],
    ['Estirá el antebrazo', 'Con el brazo al frente, llevá los dedos hacia abajo con la otra mano. Tiene que tirar apenas, nunca doler.', true, () => '<path class="shirt" d="M-6 40h50v56h-50z"/><path class="skin" d="M40 46 116 54q12 2 12 14t-12 14L40 90z"/><g class="w-bend"><path class="skin" d="M112 55q30-4 46 4l34 3q7 1 7 7t-7 7l-36 2q-20 6-44 4z"/><path class="seam" d="M126 72q14 4 26-3"/><g class="grip"><rect x="148" y="48" width="10" height="40" rx="5"/><rect x="159" y="46" width="10" height="43" rx="5"/><rect x="170" y="47" width="10" height="41" rx="5"/><rect x="181" y="50" width="9" height="35" rx="4.5"/></g></g><path class="cue" d="M192 104q-4 40-36 58m3-13-4 14 14 2"/>'],
    ['Estiramiento final', 'Juntá las palmas frente al pecho y bajá las manos despacio, con los codos hacia afuera. Aguantá ahí y respirá hondo.', false, () => { const arm = '<line class="pf" x1="18" y1="158" x2="90" y2="114"/>', flip = 'transform="translate(200 0) scale(-1 1)"'; return `<path class="skin2" d="M88 60h24v46h-24z"/><path class="shirt" d="M26 210v-66q0-32 32-40l30-8q12 8 24 0l30 8q32 8 32 40v66z"/><path class="sleeve" d="M38 134 40 186M162 134 160 186"/><ellipse class="head" cx="100" cy="42" rx="23" ry="28"/><g transform="translate(27 72) scale(.73)">${arm}<g ${flip}>${arm}</g><g class="ph"><path class="skin" d="M100 42q-11 0-12 14l-5 36q-2 26 12 30h10q14-4 12-30l-5-36q-1-14-12-14z"/><path class="seam" d="M100 46v74"/></g></g>`; }],
  ];
  const WARM_FOCUS = ['Hombros sueltos y espalda apoyada', 'El lápiz o el mouse, sin apretar', 'La vista en los círculos, no en el cursor', 'Agua cerca y notificaciones apagadas'];
  const warmFresh = () => Date.now() - (Number(localStorage.getItem(WARM_KEY)) || 0) < WARM_FRESH;
  const warmInner = () => `${icon('flame')}<span><b>${warmFresh() ? t('Ya entraste en calor') : t('Entrá en calor')}</b><small>${t('3 minutos y medio de manos, hombros y foco')}</small></span><button type="button" class="btn${warmFresh() ? '' : ' pri'}" data-warm>${warmFresh() ? t('Hacerla de nuevo') : t('▶ Empezar')}</button>`;
  // Botón de la barra de arriba: rosa si todavía no entraste en calor, apagado si ya está.
  const warmNav = () => { const b = $('#navWarm'); b.innerHTML = `${icon('flame')}<span>${warmFresh() ? t('En calor') : t('Calentar')}</span>`; b.classList.toggle('ok', warmFresh()); b.title = warmFresh() ? t('Ya entraste en calor') : t('3 minutos y medio de manos, hombros y foco'); b.setAttribute('aria-label', t('Entrá en calor')); };
  const warmRow = () => `<div class="warmrow">${warmInner()}</div>`;
  // En el plan va solo en la sesión que te toca: la primera que no terminaste.
  function warmPlace() {
    const days = $$('#plan-box .planday'), next = days.find((d) => $('[data-plandone]:not(:checked)', d));
    for (const d of days) { const r = $('.warmrow', d); if (r) r.hidden = d !== next; }
  }
  function showWarm() {
    if ($('#guide')) return;
    const back = document.activeElement, n = WARM.length;
    let i = 0, left = WARM_S, last = Date.now(), on = true;
    document.body.insertAdjacentHTML('beforeend', '<div id="guide" class="guide-bg"><div class="guide warm" role="dialog" aria-modal="true" aria-labelledby="guideH"></div></div>');
    const bg = $('#guide'), box = $('.guide', bg);
    const close = () => { clearInterval(timer); bg.remove(); document.removeEventListener('keydown', key); if (back?.isConnected) back.focus({ preventScroll: true }); };
    const draw = () => {
      left = WARM_S; last = Date.now(); on = true;
      const end = i === n, [title, text, , art, side] = WARM[i] ?? ['Foco y postura', 'Diez segundos antes de jugar:'];
      box.innerHTML = `<button class="x" data-g="close" title="${t('Cerrar')}" aria-label="${t('Cerrar')}">✕</button>
        ${end ? '' : `<div class="wart${side ? ' two' : ''}">${[art, side].filter(Boolean).map((a, k) => `<figure><svg viewBox="${side ? '28 18 144 144' : '0 0 200 200'}" aria-hidden="true">${a()}</svg>${side ? `<figcaption>${k ? t('De costado') : t('De frente')}</figcaption>` : ''}</figure>`).join('')}</div>`}
        <small class="guide-n">${t('Paso {a} de {b}', { a: i + 1, b: n + 1 })}</small>
        <h3 id="guideH">${t(title)}</h3><p>${t(text)}</p>
        ${end ? `<div class="wfocus">${WARM_FOCUS.map((x) => `<label class="check"><input type="checkbox"> ${t(x)}</label>`).join('')}</div>`
          : `<div class="wtime"><b id="wLeft">${WARM_S}</b><span id="wSwap"></span></div><div class="planbar"><i id="wBar" style="width:0%"></i></div>`}
        <div class="guide-b">${i ? `<button class="btn" data-g="prev">${t('Anterior')}</button>` : ''}<span></span>
          ${end ? `<button class="btn pri" data-g="done">${t('¡A jugar!')}</button>` : `<button class="btn" data-g="pause">${t('Pausar')}</button><button class="btn pri" data-g="next">${t('Siguiente')}</button>`}</div>
        <p class="wnote">${end ? `${t('Más ejercicios en video:')} <a href="${WARM_VIDEO}" target="_blank" rel="noopener">Hand Exercises for Gamers</a>, ${t('de {x}', { x: 'Tykato Fitness' })}` : t('Suave y sin apuro. Si algo te duele, pará.')}</p>`;
      $('.btn.pri', box).focus({ preventScroll: true });
    };
    const go = (d) => { if (i + d >= 0 && i + d <= n) { i += d; draw(); } };
    const timer = setInterval(() => {
      const now = Date.now(), dt = Math.min(1500, now - last); // si la compu se durmió, no se saltea todo
      last = now;
      if (!on || i === n) return;
      left -= dt / 1000;
      if (left <= 0) { go(1); return; }
      $('#wLeft').textContent = Math.ceil(left);
      $('#wBar').style.width = `${100 - (left / WARM_S) * 100}%`;
      $('#wSwap').textContent = WARM[i][2] && left <= WARM_S / 2 ? t('Ahora la otra mano') : '';
    }, 200);
    const pause = () => { on = !on; last = Date.now(); box.classList.toggle('paused', !on); $('[data-g=pause]', box).textContent = on ? t('Pausar') : t('Seguir'); };
    const key = (e) => { if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1); };
    document.addEventListener('keydown', key);
    bg.onclick = (e) => {
      const g = e.target.closest('[data-g]')?.dataset.g;
      if (g === 'close') close(); else if (g === 'next') go(1); else if (g === 'prev') go(-1); else if (g === 'pause') pause();
      else if (g === 'done') {
        try { localStorage.setItem(WARM_KEY, String(Date.now())); } catch { /* sin lugar: no se recuerda */ }
        $$('.warmrow').forEach((r) => { r.innerHTML = warmInner(); });
        warmNav();
        close();
      }
    };
    draw();
  }
  document.addEventListener('click', (e) => { if (e.target.closest('[data-warm]')) showWarm(); });
  window.addEventListener('hashchange', warmNav); // al rato vuelve a ofrecerse
  setTimeout(warmNav);

  // La guía sale sola la primera vez, y solo si la sección sigue a la vista y no hay otra ventana abierta.
  const firstGuide = (id, sel) => { if (!guideSeen(id)) setTimeout(() => { if ($(sel)?.offsetParent && !$('#guide') && !$('#closeAsk')) showGuide(id); }, 500); };
  // Botón "?" al final de un título, para volver a ver la guía.
  function helpButton(sel, id) {
    const h = $(sel);
    if (!h || $('.helpbtn', h)) return;
    h.insertAdjacentHTML('beforeend', `<button type="button" class="helpbtn" title="${t('Cómo funciona')}" aria-label="${t('Cómo funciona')}">?</button>`);
    $('.helpbtn', h).onclick = () => showGuide(id);
  }

  // ---------- exportar / importar tus datos (historial, plan, nivel, marcas, pack...) ----------
  // Todo vive en este navegador o en la app; con esto se pasa de uno a otro, o a otra compu. Nada va a ningún servidor.
  const DATA_PREFIX = 'osu-coach-';
  const ownData = (k) => k.startsWith(DATA_PREFIX) && !k.startsWith('osu-coach-login');
  // Lo importado termina dentro del HTML: solo los textos que pasan por esc() pueden traer <, >, comillas o &.
  const FREE_TEXT = new Set(['title', 'artist', 'version', 'creator', 'name', 'text', 'username', 'fi']);
  const plain = (v, k, note) => (typeof v === 'string' ? (FREE_TEXT.has(k) || (note && k === 'n') ? v : v.replace(/[<>"'`&]/g, ''))
    : Array.isArray(v) ? v.map((x) => plain(x, '', note))
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([p, x]) => [plain(p), plain(x, p, note)])) : v);
  const cleanData = (k, s) => {
    let v = null;
    try { v = JSON.parse(s); } catch { /* texto suelto */ }
    return v && typeof v === 'object' ? JSON.stringify(plain(v, '', k === FAV_KEY)) : plain(String(s));
  };
  $('#dataExport').onclick = async () => {
    const data = {};
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (ownData(k)) data[k] = localStorage.getItem(k); }
    const body = JSON.stringify({ app: 'osu!sensei', version: 1, date: new Date().toISOString(), data });
    if (state.desktop) { // la app no baja archivos como un navegador: elige dónde guardarlo
      const r = await fetch(apiUrl('savedata'), { method: 'POST', body }).then((x) => x.json()).catch(() => ({}));
      if (r.ok) notify(t('Listo: guardé tus datos.')); else if (r.error) notify(err(r.error), 6000);
      return;
    }
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([body], { type: 'application/json' })), download: 'osu-sensei-mis-datos.json' });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    notify(t('Listo: guardé tus datos.'));
  };
  $('#dataImport').onclick = () => $('#dataFile').click();
  $('#dataFile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    let j = null;
    try { j = JSON.parse(await f.text()); } catch { /* no es JSON */ }
    if (j?.app !== 'osu!sensei' || !j.data || typeof j.data !== 'object') { notify(t('Ese archivo no es de osu!sensei.'), 5000); return; }
    const keys = Object.keys(j.data).filter(ownData);
    if (!confirm(t('Esto reemplaza tus datos de acá (historial, plan, nivel y marcas) por los del archivo del {d}. ¿Seguimos?', { d: new Date(j.date).toLocaleDateString(window.I18N.lang) }))) return;
    const old = Object.keys(localStorage).filter(ownData).map((k) => [k, localStorage.getItem(k)]);
    try {
      for (const [k] of old) if (k !== 'osu-coach-lang') localStorage.removeItem(k);
      for (const k of keys) localStorage.setItem(k, cleanData(k, j.data[k]));
    } catch { // sin lugar: vuelve todo a como estaba
      for (const k of keys) localStorage.removeItem(k);
      for (const [k, v] of old) localStorage.setItem(k, v);
      notify(t('No hay lugar para importar esos datos: quedó todo como estaba.'), 6000);
      return;
    }
    location.reload();
  };

  // ---------- abrir replays ----------
  const osrInput = $('#osrInput');
  $('#navOpen').onclick = () => osrInput.click();
  $('#dropzone').onclick = () => osrInput.click();
  osrInput.onchange = async (e) => { const f = e.target.files[0]; if (f) openReplay(await f.arrayBuffer(), f.name); osrInput.value = ''; };
  document.addEventListener('dragover', (e) => { if ([...e.dataTransfer.items].some((i) => i.kind === 'file')) { e.preventDefault(); $('#dropzone').classList.add('over'); } });
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('#dropzone').classList.remove('over'); });
  document.addEventListener('drop', async (e) => {
    $('#dropzone').classList.remove('over');
    if (e.target.closest('.stage')) return; // los .osk sobre el visor los maneja el visor
    const f = [...e.dataTransfer.files].find((x) => /\.osr$/i.test(x.name));
    if (!f) {
      if (e.dataTransfer.files.length && !e.defaultPrevented) { e.preventDefault(); notify(t('Ese archivo no es un replay: soltá un .osr.')); }
      return;
    }
    e.preventDefault();
    openReplay(await f.arrayBuffer(), f.name);
  });

  async function loadRecent() {
    if (!state.local) return;
    const { replays } = await (await fetch(apiUrl('replays?limit=12'))).json();
    if (!replays.length) return;
    $('#recentBox').hidden = false;
    $('#recent').innerHTML = replays.map((r) => {
      const d = new Date(r.mtime);
      return `<div class="ritem" data-id="${r.id}"><span class="n">${esc(r.name)}</span><span class="d">${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}</span></div>`;
    }).join('');
    $('#recent').onclick = async (e) => {
      const it = e.target.closest('.ritem'); if (!it) return;
      openReplay(await (await fetch(apiUrl(`replay/${it.dataset.id}`))).arrayBuffer(), it.querySelector('.n').textContent);
    };
  }

  async function readAndAnalyze(bytes) {
    const say = (e) => { throw new Error(e.tr ? tr(e.tr) : t(e.message)); };
    const rep = await L.readReplay(bytes).catch(say);
    if (rep.ruleset !== 0) throw new Error(t('Por ahora solo se pueden analizar replays de osu!standard.'));
    if (!rep.score.replay?.frames?.length) throw new Error(t('Este replay no tiene datos del cursor (pasa con scores bajados sin replay).'));
    const bm = await getBeatmap(rep.md5).catch((e) => { throw new Error(state.online ? e.message : t('no hay conexión con el servidor')); });
    await tick();
    let r;
    try { r = L.analyzeReplay(rep, bm.osu); } catch (e) { say(e); }
    if (!r.analysis.map.setId && bm.setId) r.analysis.map.setId = bm.setId;
    rep.raw = bytes; // el archivo tal cual: si es un try de un snipe, se guarda para poder volver a verlo
    return { rep, bm, ...r };
  }

  let openSeq = 0; // solo se muestra el último replay que se pidió abrir
  async function openReplay(bytes, label = '') {
    const seq = ++openSeq;
    if (location.hash !== '#/analizar') location.hash = '#/analizar';
    state.viewer?.destroy(); state.viewer = null;
    const out = $('#a-result');
    $('#a-start').hidden = true;
    out.innerHTML = `<div class="loading"><div class="spin"></div>${t('Analizando {x}…', { x: esc(label) })}</div>`;
    window.scrollTo({ top: 0 });
    loadDb().catch(() => {}); // que la base se vaya cargando mientras se analiza
    try {
      const { rep, bm, analysis, viewer, audioFile } = await readAndAnalyze(bytes);
      viewer.audio = bm.audio ? (bm.audio.startsWith('/') ? API + bm.audio : bm.audio) : null;
      // Sin la música en tu PC (web, o lazer): se baja el mapa del espejo y se saca la canción de ahí.
      viewer.setId = analysis.map.setId; viewer.audioFile = audioFile;
      const db = await loadDb(L.playerLevel(analysis).stars < LOW_NEED || autoLow());
      // Jugado con mods (DT, HR, HD): el nivel ya sale con esos mods (estrellas y BPM), así que se recomiendan mapas para jugar con ellos.
      const sections = recs(db, L.collectWeaknesses([analysis]), { ...L.playerLevel(analysis), sp: isMe(rep.player) ? mySp() : null, own: isMe(rep.player) }, [analysis.md5], true, null, normMods(analysis.map.rate > 1 ? 'DT' + (analysis.map.mods ?? '') : analysis.map.mods));
      const vs = vsAverage(rep, analysis); // antes de guardarlo, así no se compara consigo mismo
      histAdd([[rep, analysis]]);
      if (seq !== openSeq) return false;
      renderAnalysis({ analysis, viewer, sections, vs, rep });
      return true;
    } catch (e) {
      if (seq !== openSeq) return false;
      out.innerHTML = `<div class="error">${t('No pude analizar este replay: {x}', { x: esc(e.message) })}</div><p style="text-align:center"><button class="btn" id="aBack">${t('← Abrir otro')}</button></p>`;
      $('#aBack').onclick = () => { out.innerHTML = ''; $('#a-start').hidden = false; };
      console.error(e);
      return false;
    }
  }

  // ---------- tu progreso (se guarda solo en este dispositivo: nada va a ningún servidor) ----------
  // Un resumen chico por replay analizado (Analizar y Completo). Con eso se arma la evolución semana a semana
  // en Perfil y la línea "vs. tu promedio" en Analizar. La fecha es la de la partida, no la del análisis:
  // así, analizando tu carpeta de replays en Completo ya ves las semanas de antes.
  const HIST_KEY = 'osu-coach-history', HIST_MAX = 1000;
  // Puntaje de 0 a 100 por habilidad (más alto = mejor), con lo que el análisis ya mide.
  const PROG_SKILLS = [
    { id: 'aim', label: 'Aim', color: '#ff66aa', up: 'Tu aim mejoró {n}% en el último mes', down: 'Tu aim bajó {n}% en el último mes', flat: 'Tu aim se estancó (igual que los meses anteriores)' },
    { id: 'streams', label: 'Streams', color: '#66ccff', up: 'Tus streams mejoraron {n}% en el último mes', down: 'Tus streams bajaron {n}% en el último mes', flat: 'Tus streams se estancaron (igual que los meses anteriores)' },
    { id: 'acc', label: 'Precisión', color: '#88dd55', up: 'Tu precisión mejoró {n}% en el último mes', down: 'Tu precisión bajó {n}% en el último mes', flat: 'Tu precisión se estancó (igual que los meses anteriores)' },
    { id: 'sliders', label: 'Sliders', color: '#b388ff', up: 'Tus sliders mejoraron {n}% en el último mes', down: 'Tus sliders bajaron {n}% en el último mes', flat: 'Tus sliders se estancaron (igual que los meses anteriores)' },
  ];
  const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
  function skillScores(A) {
    // % de notas sin error (ni miss ni 100/50) en esos patrones; con pocas notas no dice nada
    const clean = (gs) => { const n = gs.reduce((s, g) => s + (g?.n ?? 0), 0); return n >= 8 ? 100 * (1 - gs.reduce((s, g) => s + (g?.miss ?? 0) + (g?.meh ?? 0), 0) / n) : null; };
    const k = A.byKind, sliders = A.objects.filter((o) => o.slider).length;
    return {
      aim: r1(clean([k.salto, k['salto grande']])),
      streams: r1(clean([k.burst, k['stream largo']])),
      acc: r1(A.score.accuracy * 100),
      sliders: sliders >= 10 ? r1(100 * (1 - A.simulated.sliderBreaks / sliders)) : null,
    };
  }
  let hist = null;
  const histLoad = () => (hist ??= (() => { try { const h = JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); return Array.isArray(h) ? h : []; } catch { return []; } })());
  // La misma partida puede llegar dos veces (Data\r y exportada en Replays, o abierta otra vez): se guarda una sola.
  const histKey = (rep) => `${rep.md5}|${rep.player}|${rep.score.info.totalScore}|${+new Date(rep.score.info.date)}`;
  function histAdd(pairs) {
    const h = histLoad(), have = new Set(h.map((e) => e.k));
    let added = 0;
    for (const [rep, A] of pairs) {
      const k = histKey(rep);
      snTry(rep, A); // ¿es de un mapa que estás snipeando?
      if (have.has(k)) { const e = h.find((x) => x.k === k); if (e && !e.sr) { e.sr = L.streamBins(A.timing.streams); added++; } continue; } // de antes de guardar los streams
      have.add(k); added++;
      h.push({ sr: L.streamBins(A.timing.streams), k, d: +new Date(rep.score.info.date) || Date.now(), md5: A.md5, id: A.map.beatmapId ?? null, st: r1(A.map.stars), b: A.map.bpm, mods: A.map.mods, acc: r1(A.score.accuracy * 100), mi: A.score.misses, c: A.score.maxCombo, fc: A.score.fullCombo, ...(A.score.failedAt != null ? { f: 1 } : {}), p: rep.player, s: skillScores(A), w: [...new Set((A.findings ?? []).map((f) => f.id).filter((id) => id && L.FOCUS[id]))], fw: [...new Set((A.findings ?? []).map((f) => f.id).filter(Boolean))] });
    }
    if (!added) return;
    h.sort((a, b) => a.d - b.d);
    if (h.length > HIST_MAX) h.splice(0, h.length - HIST_MAX); // se van los más viejos
    try { localStorage.setItem(HIST_KEY, JSON.stringify(h)); } catch { /* sin lugar: no pasa nada, el análisis sigue */ }
  }
  const pctCh = (now, before) => (before ? ((now - before) / before) * 100 : 0);
  // Este replay contra tus otros replays (del mismo jugador), mejor si son de estrellas parecidas (±1★).
  function vsAverage(rep, A) {
    const k = histKey(rep), cur = skillScores(A);
    const mine = histLoad().filter((e) => e.p === rep.player && e.k !== k);
    const near = mine.filter((e) => Math.abs(e.st - A.map.stars) <= 1);
    const pool = near.length >= 3 ? near : mine;
    const parts = [];
    for (const sk of PROG_SKILLS) {
      const v = pool.map((e) => e.s?.[sk.id]).filter((x) => x != null);
      if (cur[sk.id] == null || v.length < 3) continue;
      parts.push({ sk, d: Math.round(pctCh(cur[sk.id], avg(v))) });
    }
    return parts.length ? { parts, n: pool.length, near: pool === near } : null;
  }
  const signed = (d) => (d > 0 ? `+${d}%` : d < 0 ? `−${-d}%` : '±0%');
  function vsHtml(vs) {
    if (!vs) return '';
    const col = (d) => (d >= 1 ? 'var(--ok)' : d <= -1 ? 'var(--miss)' : 'var(--muted)');
    return `<div class="vsavg" title="${esc(vs.near ? t('comparado con {n} replays tuyos de estrellas parecidas', { n: vs.n }) : t('comparado con {n} replays tuyos', { n: vs.n }))}">${t('vs. tu promedio:')} ${vs.parts.map((p) => `<span>${esc(t(p.sk.label).toLowerCase())} <b style="color:${col(p.d)}">${signed(p.d)}</b></span>`).join(', ')}</div>`;
  }
  // Lunes de la semana de esa fecha
  const weekOf = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return +x; };
  function weekly(entries) {
    const by = new Map();
    for (const e of entries) { const w = weekOf(e.d); if (!by.has(w)) by.set(w, []); by.get(w).push(e); }
    return [...by].sort((a, b) => a[0] - b[0]).slice(-12).map(([w, es]) => ({
      w, n: es.length,
      s: Object.fromEntries(PROG_SKILLS.map((sk) => { const v = es.map((e) => e.s?.[sk.id]).filter((x) => x != null); return [sk.id, v.length ? avg(v) : null]; })),
    }));
  }
  function progressChart(weeks) {
    const W = 640, H = 220, padL = 34, padR = 12, padT = 12, padB = 26;
    const vals = weeks.flatMap((w) => PROG_SKILLS.map((sk) => w.s[sk.id])).filter((x) => x != null);
    let lo = Math.max(0, Math.floor((Math.min(...vals) - 3) / 5) * 5), hi = Math.min(100, Math.ceil((Math.max(...vals) + 3) / 5) * 5);
    if (hi - lo < 10) lo = Math.max(0, hi - 10);
    const x = (i) => (weeks.length === 1 ? (padL + W - padR) / 2 : padL + (i * (W - padL - padR)) / (weeks.length - 1));
    const y = (v) => padT + ((hi - v) * (H - padT - padB)) / (hi - lo);
    const grid = [lo, (lo + hi) / 2, hi].map((v) => `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" stroke="#ffffff14"/><text x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${Math.round(v)}</text>`).join('');
    const every = Math.ceil(weeks.length / 8);
    const lang = window.I18N.lang;
    const labels = weeks.map((w, i) => (i % every === 0 || i === weeks.length - 1 ? `<text x="${x(i)}" y="${H - 6}" text-anchor="${weeks.length > 1 && i === 0 ? 'start' : weeks.length > 1 && i === weeks.length - 1 ? 'end' : 'middle'}">${new Date(w.w).toLocaleDateString(lang, { day: 'numeric', month: 'short' })}</text>` : '')).join('');
    const lines = PROG_SKILLS.map((sk) => {
      let d = '', pen = false;
      // una semana sin datos de esa habilidad no corta la línea: se une con la siguiente que tenga
      weeks.forEach((w, i) => { const v = w.s[sk.id]; if (v == null) return; d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
      const dots = weeks.map((w, i) => (w.s[sk.id] == null ? '' : `<circle cx="${x(i).toFixed(1)}" cy="${y(w.s[sk.id]).toFixed(1)}" r="3.5" fill="${sk.color}"><title>${esc(t(sk.label))}: ${f1(w.s[sk.id])} · ${w.n} replays</title></circle>`)).join('');
      return `<path d="${d}" fill="none" stroke="${sk.color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>${dots}`;
    }).join('');
    return `<svg class="progchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('Tu progreso'))}">${grid}${labels}${lines}</svg>`;
  }
  // Frases: el último mes contra los dos meses de antes (contando desde tu replay más nuevo).
  // El último mes contra los dos de antes. Si alcanza, solo con partidas de dificultad parecida (±0,5★ de lo que
  // jugás ahora): así jugar mapas más difíciles no parece que empeoraste, ni jugar más fáciles que mejoraste.
  function trendLines(entries) {
    const end = entries.at(-1).d, M = 30 * 864e5, D = 864e5;
    const out = [];
    const win = (a, b) => entries.filter((e) => e.d > a && e.d <= b);
    const nowE = win(end - M, end), befE = win(end - 3 * M, end - M);
    const mid = median(nowE.map((e) => e.st).filter(Boolean));
    const near = (es) => es.filter((e) => e.st && Math.abs(e.st - mid) <= 0.5);
    const same = near(nowE).length >= 5 && near(befE).length >= 5;
    const [A1, B1] = same ? [near(nowE), near(befE)] : [nowE, befE];
    for (const sk of PROG_SKILLS) {
      const vals = (es) => es.map((e) => e.s?.[sk.id]).filter((v) => v != null);
      const now = vals(A1), before = vals(B1);
      if (now.length < 3 || before.length < 3) continue;
      const ch = Math.round(pctCh(avg(now), avg(before)));
      if (ch >= 3) out.push(`<li class="up">📈 ${t(sk.up, { n: ch })}</li>`);
      else if (ch <= -3) out.push(`<li class="down">📉 ${t(sk.down, { n: -ch })}</li>`);
      else out.push(`<li>➖ ${t(sk.flat)}</li>`);
    }
    if (out.length && same) out.push(`<li class="note">${t('Comparado a dificultad parecida (★{a} a ★{b}): un mapa más difícil no te baja los números.', { a: f1(mid - 0.5), b: f1(mid + 0.5) })}</li>`);
    // ¿Jugás siempre lo mismo? Estrellas (y BPM) parecidas semana a semana en las últimas 6 semanas.
    const wk = new Map();
    for (const e of win(end - 42 * D, end)) if (e.st) { const w = weekOf(e.d); if (!wk.has(w)) wk.set(w, []); wk.get(w).push(e); }
    const meds = [...wk.values()].filter((es) => es.length >= 3).map((es) => median(es.map((e) => e.st)));
    if (meds.length >= 4 && Math.max(...meds) - Math.min(...meds) <= 0.35) {
      const recent = win(end - 42 * D, end), bpms = recent.map((e) => e.b).filter(Boolean);
      out.push(`<li class="tip">💡 ${t('Hace {n} semanas que jugás mapas de ★{s}{b}. Si te salen cada vez mejor, es momento de subir un poco.', { n: meds.length, s: f1(median(recent.map((e) => e.st).filter(Boolean))), b: bpms.length >= 5 ? t(' y ~{x} BPM', { x: Math.round(median(bpms)) }) : '' })}</li>`);
    }
    return out;
  }
  // Cómo te va con cada mod: tu precisión con ese mod contra sin mods, en mapas de estrellas parecidas (±0,5★).
  // Las partidas falladas no cuentan. Devuelve [{ mk, d (puntos de precisión), n }], lo peor primero.
  function modStats(entries) {
    const ok = entries.slice(-150).filter((e) => !e.f && e.acc != null && e.st && !/EZ|HT|FL/.test(e.mods ?? ''));
    const nm = ok.filter((e) => !normMods(e.mods));
    const by = {};
    for (const e of ok) { const mk = normMods(e.mods); if (mk) (by[mk] ??= []).push(e); }
    const out = [];
    for (const [mk, es] of Object.entries(by)) {
      const ds = es.map((e) => { const m = nm.filter((x) => Math.abs(x.st - e.st) <= 0.5); return m.length >= 2 ? e.acc - avg(m.map((x) => x.acc)) : null; }).filter((v) => v != null);
      if (es.length >= 5 && ds.length >= 4) out.push({ mk, d: avg(ds), n: es.length });
    }
    return out.sort((a, b) => a.d - b.d);
  }
  const modLines = (entries) => modStats(entries).map(({ mk, d, n }) => (Math.abs(d) < 1
    ? `<li>🎭 ${t('Con {m} te va igual que sin mods ({n} partidas, a estrellas parecidas).', { m: mk, n })}</li>`
    : `<li class="${d < 0 ? 'down' : 'up'}">🎭 ${t(d < 0 ? 'Con {m} tu precisión es {x}% más baja que sin mods, a estrellas parecidas ({n} partidas).' : 'Con {m} tu precisión es {x}% más alta que sin mods, a estrellas parecidas ({n} partidas).', { m: mk, x: f1(Math.abs(d)), n })}</li>`));
  // Solo tus replays: los del jugador que más aparece (en Analizar se pueden abrir replays de otros)
  function myHist() {
    const all = histLoad();
    if (!all.length) return { me: null, mine: [] };
    const cnt = {};
    for (const e of all) cnt[e.p] = (cnt[e.p] || 0) + 1;
    const me = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0];
    return { me, mine: all.filter((e) => e.p === me) };
  }
  function renderProgress() {
    const box = $('#u-progress');
    if (!box) return;
    const { me, mine } = myHist();
    if (!mine.length) {
      box.innerHTML = `<section><div class="panel progcard"><h2>${t('Tu progreso')}</h2>
        <div class="empty" style="background:none;padding:10px 0 4px">${t('Todavía no analizaste replays. Abrí uno en Analizar (o tu carpeta entera en Completo) y acá vas a ver cómo cambia cada habilidad semana a semana.')}</div>
        <p style="text-align:center;margin:6px 0 0"><a class="btn pri" href="#/analizar">${t('Analizar replay')}</a> <a class="btn" href="#/completo">${t('Análisis completo')}</a></p></div></section>`;
      return;
    }
    const weeks = weekly(mine);
    const trends = [...trendLines(mine), ...modLines(mine)];
    const lastDays = Math.floor((Date.now() - mine.at(-1).d) / 864e5);
    box.innerHTML = `<section><div class="panel progcard">
      <h2>${t('Tu progreso')} <small>${t('{p} · {n} replays analizados · promedio por semana', { p: esc(me), n: mine.length })}</small></h2>
      ${progressChart(weeks)}
      <div class="legend">${PROG_SKILLS.map((sk) => `<span><i style="background:${sk.color}"></i>${esc(t(sk.label))}</span>`).join('')}</div>
      <p class="muted" style="font-size:12px;margin:6px 0 0">${t('Aim y Streams: % de saltos y de streams sin errores · Precisión: tu acc · Sliders: % de sliders sin romper. Un mapa más difícil baja los números: mirá la tendencia, no una semana sola.')}</p>
      ${weeks.length < 2 ? `<p class="muted" style="font-weight:700">${t('Con replays de más de una semana vas a ver las líneas.')}</p>` : ''}
      ${trends.length ? `<ul class="trends">${trends.join('')}</ul>` : `<p class="muted" style="font-weight:700">${t('Todavía no hay un mes anterior para comparar: seguí analizando replays y acá aparecen frases como “tu aim mejoró 12%”.')}</p>`}
      ${lastDays > 30 ? `<p class="muted" style="font-size:13px">${t('Tu replay más nuevo es de hace {n} días.', { n: lastDays })}</p>` : ''}
      <p class="muted" style="font-size:12px;margin:10px 0 0">${t('Se guarda solo en este dispositivo.')} <button class="linkbtn" id="progClear">${t('Borrar historial')}</button></p>
    </div></section>`;
    $('#progClear').onclick = () => {
      if (!confirm(t('¿Borrar todo tu historial de progreso? No se puede deshacer.'))) return;
      hist = [];
      localStorage.removeItem(HIST_KEY);
      renderProgress();
    };
  }

  // ---------- tarjetas de mapa ----------
  // ---------- pack de mapas (se guarda en el navegador) ----------
  const cardMaps = new Map(); // md5 -> mapa (para los botones de las tarjetas)
  let pack = [];
  try { pack = JSON.parse(localStorage.getItem('osu-coach-pack') || '[]').filter((p) => p?.setId); } catch { /* dañado: se empieza de nuevo */ }
  const packHas = (m) => pack.some((p) => p.setId === m.setId);
  function savePack() {
    localStorage.setItem('osu-coach-pack', JSON.stringify(pack));
    const c = $('#packCount'); c.hidden = !pack.length; c.textContent = pack.length;
    $$('[data-pack]').forEach((b) => { const m = cardMaps.get(b.dataset.pack); if (m) b.textContent = packHas(m) ? t('✓ en el pack') : t('+ pack'); });
    if (!$('#view-descargas').hidden) renderPack();
  }
  function addToPack(maps) {
    for (const x of maps) {
      const m = x?.nm ?? x; // las tarjetas con DT guardan el mapa original en .nm
      if (!m?.setId || packHas(m)) continue;
      pack.push({ setId: m.setId, beatmapId: m.beatmapId, artist: m.artist, title: m.title, version: m.version, stars: m.stars, md5: m.md5 });
    }
    savePack();
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pack]');
    if (b) {
      const m = cardMaps.get(b.dataset.pack);
      if (!m) return;
      if (packHas(m)) pack = pack.filter((p) => p.setId !== m.setId); else addToPack([m]);
      savePack();
      return;
    }
    const all = e.target.closest('[data-packall]');
    if (all) { addToPack($$('.map[data-md5]', all.closest('.focus')).map((c) => cardMaps.get(c.dataset.md5))); all.textContent = t('✓ agregados al pack'); }
  });

  function renderPack() {
    const box = $('#packBox');
    if (!pack.length) {
      box.innerHTML = `<div class="empty">${t('Tu pack está vacío. Tocá "+ pack" en cualquier mapa recomendado (o "agregar todos" en una sección).')}</div>`;
      return;
    }
    box.innerHTML = `
      <div class="note">${t('Los mapas se bajan de <b>osu.direct</b> (un espejo de osu!): no hace falta iniciar sesión. Si el navegador pregunta si permitís varias descargas, decile que sí.')}</div>
      <div class="packbar">
        <button class="btn pri" id="packAll">${t('⬇ Descargar todos ({n})', { n: pack.length })}</button>
        <button class="btn" id="packShare">${t('🔗 Compartir pack')}</button>
        <button class="btn" id="packCopy">${t('Copiar links')}</button>
        <button class="btn" id="packClear">${t('Vaciar pack')}</button>
        <span class="muted" id="packStatus" style="font-weight:700"></span>
      </div>
      ${pack.map((p, i) => `
        <div class="pitem" data-i="${i}">
          <div class="cv" style="background-image:url('${cover(p.setId, 'list')}')"></div>
          <div style="min-width:0">${packLabel(p)}</div>
          <div></div>
          <div class="acts">
            <a href="${mirror(p.setId)}" data-dl="${i}">⬇ .osz</a>
            ${p.beatmapId ? `<a href="osu://b/${p.beatmapId}">osu!direct</a>` : ''}
            <button data-rm="${i}">✕</button>
          </div>
        </div>`).join('')}`;
    $('#packClear').onclick = () => { if (confirm(t('¿Vaciar el pack?'))) { pack = []; savePack(); } };
    $('#packCopy').onclick = async () => {
      await navigator.clipboard.writeText(pack.map((p) => `https://osu.ppy.sh/beatmapsets/${p.setId}`).join('\n'));
      $('#packStatus').textContent = t('Links copiados ✓');
    };
    box.onclick = (e) => {
      const rm = e.target.closest('[data-rm]');
      if (rm) { pack.splice(Number(rm.dataset.rm), 1); savePack(); return; }
      const dl = e.target.closest('[data-dl]');
      if (dl) dl.closest('.pitem').classList.add('done');
    };
    $('#packAll').onclick = () => downloadAll(pack, box, $('#packAll'), $('#packStatus'));
    $('#packShare').onclick = () => sharePack(pack);
  }

  // Descarga en tanda: un iframe oculto por mapa, de a uno cada 2.5 s (para no saturar a osu!)
  async function downloadAll(list, box, btn, status) {
    btn.disabled = true;
    for (let i = 0; i < list.length; i++) {
      status.textContent = t('Bajando {i} de {n}…', { i: i + 1, n: list.length });
      if (state.desktop) { // la app los baja uno por uno y osu! los importa
        if (await desktopDownload(list[i].setId)) $(`.pitem[data-i="${i}"]`, box)?.classList.add('done');
        continue;
      }
      const f = document.createElement('iframe');
      f.style.display = 'none';
      f.src = mirror(list[i].setId);
      document.body.appendChild(f);
      setTimeout(() => f.remove(), 60000);
      $(`.pitem[data-i="${i}"]`, box)?.classList.add('done');
      await new Promise((r) => setTimeout(r, 2500));
    }
    status.textContent = t('Listo. Si alguno no bajó, tocá su ⬇ .osz.');
    btn.disabled = false;
  }

  // Nombre de un mapa del pack; si no lo conocemos (no está en la base), al menos su número.
  const packLabel = (p) => (p.title
    ? `<div class="t">${esc(p.artist)} - ${esc(p.title)}</div><div class="v">[${esc(p.version)}] · ★${f2(p.stars)}</div>`
    : `<div class="t">${t('Mapa #{x}', { x: esc(p.setId) })}</div><div class="v">${t('no está en la base de osu!sensei')}</div>`);

  // ---------- pack compartido por link: #/pack?m=<set>-<mapa>.<set>-<mapa>... (números en base 36) ----------
  // Todo va adentro del link: sin cuentas ni servidor. Quien lo abre ve los mapas y puede bajarlos.
  const SITE = 'https://osu-coach.osucoach.workers.dev/';
  const MAX_SHARED = 300;
  function packLink(list) {
    const code = list.map((p) => p.setId.toString(36) + (p.beatmapId ? `-${Number(p.beatmapId).toString(36)}` : '')).join('.');
    // En la página (publicada o local) el link apunta a ella misma; en la app, a la página publicada.
    const base = /^https?:$/.test(location.protocol) && !state.desktop ? location.origin + location.pathname : SITE;
    return `${base}#/pack?m=${code}`;
  }
  async function sharePack(list, name = '') {
    const url = packLink(list) + (name ? `&n=${encodeURIComponent(name)}` : '');
    try { await navigator.clipboard.writeText(url); notify(t('🔗 Link del pack copiado: pegalo donde quieras')); }
    catch { prompt(t('Copiá este link:'), url); }
  }
  // Lee el link: solo números (base 36), nada más. Devuelve [{ setId, beatmapId }], uno por set (diffs: todas las dificultades).
  function readPackLink(diffs = false) {
    const code = (location.hash.match(/[?&]m=([0-9a-z.-]*)/i) || [])[1] || '';
    const out = [], seen = new Set();
    for (const tok of code.toLowerCase().split('.').slice(0, MAX_SHARED)) {
      const mm = tok.match(/^([0-9a-z]{1,8})(?:-([0-9a-z]{1,8}))?$/);
      if (!mm) continue;
      const setId = parseInt(mm[1], 36), beatmapId = mm[2] ? parseInt(mm[2], 36) : null;
      if (!Number.isSafeInteger(setId) || setId <= 0 || seen.has(diffs ? tok : setId)) continue;
      if (beatmapId != null && !(Number.isSafeInteger(beatmapId) && beatmapId > 0)) continue;
      seen.add(diffs ? tok : setId); out.push({ setId, beatmapId });
    }
    return out;
  }
  async function renderShared() {
    const box = $('#sharedBox');
    const ids = readPackLink();
    let name = ''; // si es una colección, trae su nombre
    try { name = colName(decodeURIComponent((location.hash.match(/[?&]n=([^&]*)/) || [])[1] || '')); } catch { /* nombre mal escrito: queda como pack */ }
    if (!ids.length) { box.innerHTML = `<div class="empty">${t('Este link no tiene mapas (o está cortado).')}</div>`; return; }
    box.innerHTML = skeletonCards(3);
    let db = null;
    try { db = await loadDb(); } catch (e) { console.error(e); }
    const bySet = db ? new Map(db.all.map((m) => [m.setId, m])) : new Map();
    const list = ids.map(({ setId, beatmapId }) => {
      const m = (beatmapId && db?.byId.get(beatmapId)) || bySet.get(setId);
      return m && m.setId === setId
        ? { setId, beatmapId: m.beatmapId ?? beatmapId, artist: m.artist, title: m.title, version: m.version, stars: m.stars, md5: m.md5 }
        : { setId, beatmapId };
    });
    box.innerHTML = `
      <div class="note">${name ? t('Alguien te pasó la colección <b>{x}</b>. Podés guardarla en tus favoritos o bajar todos los mapas juntos.', { x: esc(name) }) : t('Alguien te pasó este pack. Podés bajar todos los mapas juntos o sumarlos a tu propio pack.')}</div>
      <div class="packbar">
        <button class="btn pri" id="sharedAll">${t('⬇ Descargar todos ({n})', { n: list.length })}</button>
        ${name ? `<button class="btn" id="sharedCol">${t('♥ Guardar la colección')}</button>` : ''}
        <button class="btn" id="sharedAdd">${t('+ Agregar a mi pack')}</button>
        <span class="muted" id="sharedStatus" style="font-weight:700"></span>
      </div>
      ${list.map((p, i) => `
        <div class="pitem" data-i="${i}">
          <div class="cv" style="background-image:url('${cover(p.setId, 'list')}')"></div>
          <div style="min-width:0">${packLabel(p)}</div>
          <div></div>
          <div class="acts">
            <a href="${mirror(p.setId)}" data-dl="${i}">⬇ .osz</a>
            ${p.beatmapId ? `<a href="osu://b/${p.beatmapId}">osu!direct</a>` : ''}
          </div>
        </div>`).join('')}`;
    box.onclick = (e) => { const dl = e.target.closest('[data-dl]'); if (dl) dl.closest('.pitem').classList.add('done'); };
    $('#sharedAll').onclick = () => downloadAll(list, box, $('#sharedAll'), $('#sharedStatus'));
    if (name) $('#sharedCol').onclick = async (e) => {
      e.target.disabled = true;
      const all = await loadDb(true).catch(() => null);
      const maps = readPackLink(true).map((x) => all?.byId.get(x.beatmapId)).filter(Boolean);
      e.target.disabled = false;
      if (!maps.length) { notify(t('Esos mapas no están en la base de osu!sensei, así que no los puedo guardar.'), 5000); return; }
      const c = colFor(name), n = fillCol(c, maps);
      if (!n && !inCol(c.id).length) return;
      showFavCount(); favState.col = c.id; location.hash = '#/perfil/favoritos';
      notify(t('✓ Colección guardada: {n} mapas nuevos', { n }));
    };
    $('#sharedAdd').onclick = () => {
      const before = pack.length;
      addToPack(list);
      const n = pack.length - before;
      notify(n > 1 ? t('✓ {n} mapas agregados a tu pack', { n }) : n ? t('✓ 1 mapa agregado a tu pack') : t('Ya tenías todos estos mapas en tu pack'));
    };
  }

  // "Nuevo" = rankeado hace menos de 30 días
  const NEW_MS = 30 * 24 * 3600 * 1000;
  const isNew = (m) => !!m.rankedDate && Date.now() - Date.parse(m.rankedDate) < NEW_MS;
  // Etiqueta por estado del mapa en osu!
  function statusTag(m) {
    const st = m.status ?? 'ranked', d = m.rankedDate ? new Date(m.rankedDate).toLocaleDateString() : '';
    const year = m.rankedDate ? m.rankedDate.slice(0, 4) : '';
    if (st === 'loved') return `<span class="tag loved" title="${d ? t('Loved el {d}: no da pp', { d }) : t('Loved: no da pp')}">LOVED ♥${year ? ` ${year}` : ''}</span>`;
    if (st === 'qualified') return `<span class="tag qualified" title="${d ? t('Qualified el {d}: se rankea en unos días si nadie lo objeta', { d }) : t('Qualified: se rankea en unos días si nadie lo objeta')}">QUALIFIED</span>`;
    if (st === 'pending' || st === 'wip') return `<span class="tag pending" title="${t('Pending: todavía no está rankeado y puede cambiar')}">PENDING</span>`;
    if (isNew(m)) return `<span class="tag nuevo" title="${t('Rankeado el {d}', { d })}">${t('✦ NUEVO')}</span>`;
    return year ? `<span class="tag ranked">${st === 'approved' ? t('APPROVED') : t('RANKED')} ${year}</span>` : '';
  }

  // fb: botones "ya lo jugué / muy difícil / muy fácil" (solo en las recomendaciones)
  // voted: tag de osu! que confirma la habilidad (lo votaron jugadores); se muestra como "✓ votado: …"
  // note: línea corta extra (por ejemplo "+12pp a tu total"), en el mismo lugar que "✓ votado"
  function mapCard(m, { score, label = t('encaja'), ppKey = 'nm', fb = false, voted = null, note = null } = {}) {
    const set = m.setId, id = m.beatmapId;
    if (m.md5) cardMaps.set(m.md5, m);
    return `
    <div class="map" data-md5="${m.md5 ?? ''}" data-mods="${modTag(m)}">
      <div class="cv" style="background-image:url('${cover(set, 'list@2x')}')">${set ? `<div class="play" data-set="${set}" title="${t('Escuchar')}">▶</div>` : ''}${m.md5 ? favBtn(m.md5) : ''}</div>
      <div class="info">
        ${m.md5 ? `<button type="button" class="t" data-sheet="${m.md5}" title="${t('Ver la ficha del mapa')}">${esc(m.title)}</button>` : `<div class="t">${esc(m.title)}</div>`}
        <div class="a">${esc(m.artist)}</div>
        <div class="v">[${esc(m.version)}]</div>
        <div class="badges">${modTag(m) ? `<span class="tag mods" title="${esc(t('Estrellas, BPM, AR, OD y CS con {m}', { m: modTag(m) }))}">${modTag(m)}</span>` : ''}${starBadge(m.stars)}${statusTag(m)}${m.owned ? `<span class="tag owned">${t('✓ LO TENÉS')}</span>` : ''}</div>
      </div>
      <div class="mid">
        ${score != null ? `<div class="fit">${Math.round(score)}% ${esc(label)}</div>` : ''}
        <div class="by">${t('mapeado por <b>{x}</b>', { x: esc(m.creator) })}</div>
        <div class="by">${mmss(m.length)} · ${Math.round(m.bpm)} BPM</div>
        ${note ? `<div class="voted">${esc(note)}</div>` : ''}
        ${voted ? `<div class="voted" title="${t('Los jugadores de osu! votaron este mapa con ese tag')}">${t('✓ votado: {x}', { x: esc(voted.split('/').pop()) })}</div>` : ''}
        ${m.pp?.[ppKey] ? `<div class="pp" title="${t('pp aproximado · sin mods: SS {a}pp / 98% {b}pp · con DT: SS {c}pp / 98% {d}pp', { a: m.pp.nm?.ss, b: m.pp.nm?.[98], c: m.pp.dt?.ss ?? '?', d: m.pp.dt?.[98] ?? '?' })}">≈ <b>${m.pp[ppKey].ss}pp</b> SS${m.pp[ppKey][98] != null ? ` · ${m.pp[ppKey][98]}pp 98%` : ''}${ppKey !== 'nm' ? ` (${ppKey === 'hrdt' ? 'DT+HR' : ppKey.toUpperCase()})` : ''}</div>` : ''}
      </div>
      <div class="stats"><span>AR</span>${f1(m.ar)}<span>CS</span>${f1(m.cs)}<span>OD</span>${f1(m.od)}<span>HP</span>${f1(m.hp)}</div>
      <div class="actions">
        ${id ? `<a href="https://osu.ppy.sh/b/${id}" target="_blank" rel="noopener">${t('abrir en osu!')}</a>` : ''}
        ${id ? `<a href="osu://b/${id}" title="${t('Requiere osu!supporter')}">osu!direct</a>` : ''}
        ${set ? `<a href="${mirror(set)}" title="${t('Descarga desde osu.direct (sin iniciar sesión)')}">⬇ .osz</a>` : ''}
        <button data-similar="${m.md5 ?? ''}" data-similar-mods="${modTag(m)}">${t('parecidos')}</button>
        ${set && m.md5 ? `<button data-pack="${m.md5}">${packHas(m) ? t('✓ en el pack') : t('+ pack')}</button>` : ''}
        ${m.md5 ? `<button data-snipe="${m.md5}" title="${t('Snipear: marcarlo hasta cumplir tu objetivo')}">🎯 snipe</button>` : ''}
      </div>
      ${(fb && m.md5) || m.tags?.length ? `<div class="mtools">
        ${m.tags?.length ? `<button data-tags title="${t('Tags votados por jugadores en osu!')}">🏷 ${m.tags.length}</button>` : ''}
        ${fb && m.md5 ? `<button data-fbmenu title="${t('¿Ya lo jugaste? ¿Muy difícil o muy fácil?')}">⋯</button>` : ''}
      </div>` : ''}
    </div>`;
  }

  // ---------- mapas favoritos (♥ en cada tarjeta; se guardan en este dispositivo) ----------
  // Cada uno: los datos del mapa sin mods (por si no está en la base), d: cuándo lo agregaste, n: tu nota.
  const FAV_KEY = 'osu-coach-favs', FAV_STEP = 20, FAV_NOTE = 140;
  let favs = [];
  try { favs = JSON.parse(localStorage.getItem(FAV_KEY) || '[]'); if (!Array.isArray(favs)) favs = []; } catch { favs = []; }
  const favGone = new Map(); // los que sacaste recién: si volvés a tocar el ♥, vuelven con su nota y su fecha
  const favOf = (md5) => favs.find((f) => f.md5 === md5);
  const favTitle = (on) => (on ? t('Sacar de favoritos') : t('Agregar a favoritos'));
  const favBtn = (md5, cls = '') => { const on = !!favOf(md5); return `<button type="button" class="fav ${cls}${on ? ' on' : ''}" data-fav="${esc(md5)}" aria-pressed="${on}" title="${favTitle(on)}" aria-label="${favTitle(on)}">${on ? '♥' : '♡'}</button>`; };
  const writeFavs = () => { try { localStorage.setItem(FAV_KEY, JSON.stringify(favs)); return true; } catch { notify(t('No hay lugar para guardar más favoritos en este navegador.'), 6000); return false; } };
  // El mapa sin mods: de la base, de la tarjeta, o calculado de su .osu (uno que analizaste y no está en la base).
  async function favMap(md5) {
    const c = cardMaps.get(md5), db = state.db ?? (c ? null : await loadDb().catch(() => null)), m = db?.byMd5.get(md5) ?? c?.nm ?? c;
    if (m) return m;
    const b = await getBeatmap(md5);
    return L.mapInfoFromOsu(b.osu, { md5, beatmapId: b.beatmapId, setId: b.setId });
  }
  const favSnap = (m, md5 = m.md5) => {
    const f = { md5, d: Date.now() };
    for (const k of ['beatmapId', 'setId', 'artist', 'title', 'version', 'creator', 'stars', 'bpm', 'length', 'ar', 'cs', 'od', 'hp', 'rankedDate', 'status']) if (m[k] != null) f[k] = m[k];
    return f;
  };
  const favBusy = new Set();
  async function toggleFav(md5) {
    if (favBusy.has(md5)) return;
    const old = favOf(md5);
    if (old) { favGone.set(md5, old); favs = favs.filter((f) => f !== old); } else {
      let f = favGone.get(md5);
      if (!f) {
        favBusy.add(md5);
        const m = await favMap(md5).catch(() => null);
        favBusy.delete(md5);
        if (!m) { notify(t('No pude guardar este mapa. Probá de nuevo en un rato.'), 5000); return; }
        f = favSnap(m, md5);
      }
      favs.push(f); favs.sort((a, b) => a.d - b.d);
      if (!writeFavs()) { favs = favs.filter((x) => x !== f); return; }
    }
    writeFavs();
    for (const b of $$(`[data-fav="${CSS.escape(md5)}"]`)) {
      const on = !old;
      b.classList.toggle('on', on); b.textContent = on ? '♥' : '♡'; b.setAttribute('aria-pressed', on); b.title = favTitle(on); b.setAttribute('aria-label', b.title);
      b.closest('.favitem')?.classList.toggle('gone', !on);
    }
    showFavCount();
    if ($('#favCols') && !$('#sub-favoritos').hidden) drawCols();
  }
  const showFavCount = () => { const n = $('#snCount'), k = snActive().length; if (n) { n.hidden = !k; n.textContent = k; } const c = $('#favCount'); if (c) { c.hidden = !favs.length; c.textContent = favs.length; } };
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-fav]'); if (b) toggleFav(b.dataset.fav); });

  // ---------- colecciones de favoritos ----------
  // cols: [{ id, name }]; cada favorito guarda en .c las suyas (puede estar en varias).
  const COL_KEY = 'osu-coach-cols', COL_NAME = 40, FAV_MAX = 3000;
  let cols = [];
  try { cols = JSON.parse(localStorage.getItem(COL_KEY) || '[]'); if (!Array.isArray(cols)) cols = []; } catch { cols = []; }
  const writeCols = () => { try { localStorage.setItem(COL_KEY, JSON.stringify(cols)); } catch { /* sin lugar: vale hasta que cierres */ } };
  const colName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, COL_NAME);
  const inCol = (id) => favs.filter((f) => f.c?.includes(id));
  // La colección con ese nombre (si no está, la crea).
  function colFor(name) {
    const n = colName(name);
    if (!n) return null;
    let c = cols.find((x) => x.name.toLowerCase() === n.toLowerCase());
    if (!c) { c = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: n }; cols.push(c); writeCols(); }
    return c;
  }
  function setCol(f, id, on) {
    const c = new Set(f.c ?? []);
    if (on) c.add(id); else c.delete(id);
    if (c.size) f.c = [...c]; else delete f.c;
  }
  // Suma varios mapas a una colección (los que no eran favoritos pasan a serlo). Devuelve cuántos entraron nuevos.
  function fillCol(col, maps) {
    const have = new Map(favs.map((f) => [f.md5, f])), undo = favs.map((f) => [f, f.c]), n0 = favs.length;
    let n = 0, full = false;
    for (const m of maps) {
      let f = have.get(m.md5);
      if (!f) {
        if (favs.length >= FAV_MAX) { full = true; continue; }
        f = favSnap(m); favs.push(f); have.set(m.md5, f);
      }
      if (!f.c?.includes(col.id)) { setCol(f, col.id, true); n++; }
    }
    if (!writeFavs()) { favs.length = n0; for (const [f, c] of undo) { if (c) f.c = c; else delete f.c; } return 0; }
    if (full) notify(t('Llegaste al máximo de {n} favoritos: los demás no entraron.', { n: FAV_MAX }), 6000);
    return n;
  }
  // collection.db de osu!stable: versión, cantidad, y por cada una su nombre y los md5 de sus mapas.
  function readCollectionDb(buf) {
    const v = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder();
    let p = 0;
    const int = () => { const x = v.getInt32(p, true); p += 4; return x; };
    const str = () => {
      const k = u8[p++];
      if (k === 0) return '';
      if (k !== 0x0b) throw new Error('collection.db');
      let len = 0, sh = 0, b;
      do { b = u8[p++]; if (b === undefined || sh > 28) throw new Error('collection.db'); len |= (b & 127) << sh; sh += 7; } while (b & 128);
      if (len < 0 || p + len > u8.length) throw new Error('collection.db');
      const s = dec.decode(u8.subarray(p, p + len)); p += len;
      return s;
    };
    int();
    const n = int(), out = [];
    if (n < 0 || n > 10000) throw new Error('collection.db');
    for (let i = 0; i < n; i++) { const name = str(), k = int(), md5s = []; for (let j = 0; j < k; j++) md5s.push(str()); out.push({ name, md5s: [...new Set(md5s.filter((x) => /^[0-9a-f]{32}$/i.test(x)))] }); }
    return out;
  }
  const colFile = Object.assign(document.createElement('input'), { type: 'file', accept: '.db', hidden: true });
  document.body.appendChild(colFile);
  colFile.onchange = async () => {
    const file = colFile.files[0]; colFile.value = '';
    if (!file) return;
    let list;
    try { list = readCollectionDb(await file.arrayBuffer()).filter((c) => colName(c.name) && c.md5s.length); } catch { notify(t('Ese archivo no es el collection.db de osu!.'), 6000); return; }
    const box = $('#colImp');
    if (!list.length) { notify(t('No hay colecciones con mapas en ese archivo.'), 5000); return; }
    box.innerHTML = `<div class="note">${t('Leyendo tus colecciones…')}</div>`;
    const db = await loadDb(true).catch(() => null);
    if (!db) { box.innerHTML = ''; notify(t('No pude cargar la base de mapas. Probá de nuevo en un rato.'), 5000); return; }
    for (const c of list) c.maps = c.md5s.map((x) => db.byMd5.get(x.toLowerCase())).filter(Boolean);
    box.innerHTML = `<div class="panel colimp"><b>${t('¿Cuáles traemos?')}</b>
      <p class="muted">${t('Solo entran los mapas que están en la base de osu!sensei. En tu osu! no cambia nada.')}</p>
      ${list.map((c, i) => `<label class="check"><input type="checkbox" data-ci="${i}"${c.maps.length ? ' checked' : ' disabled'}> <span>${esc(c.name)} <small>${t('{a} de {b} mapas', { a: c.maps.length, b: c.md5s.length })}</small></span></label>`).join('')}
      <div class="colbtns"><button class="btn pri" data-cimp>${t('Traer colecciones')}</button><button class="btn" data-ccancel>${t('Cancelar')}</button></div></div>`;
    box.onclick = (e) => {
      if (e.target.closest('[data-ccancel]')) { box.innerHTML = ''; return; }
      if (!e.target.closest('[data-cimp]')) return;
      let n = 0, k = 0;
      for (const cb of $$('[data-ci]:checked', box)) { const c = list[cb.dataset.ci]; n += fillCol(colFor(c.name), c.maps); k++; }
      if (!k) return;
      renderFavs(); showFavCount();
      notify(t('✓ Listo: {k} colecciones, {n} mapas sumados', { k, n }), 5000);
    };
  };
  const colLabel = (f) => { const n = cols.filter((c) => f.c?.includes(c.id)).map((c) => c.name); return `📁 ${n.length ? esc(n.join(', ')) : t('Colección')}`; };
  function drawCols() {
    const S = favState, chip = (id, name, n) => `<button type="button" class="btn${S.col === id ? ' on' : ''}" data-col="${id}">${name} <small>${n}</small></button>`;
    $('#favCols').innerHTML = chip('', t('Todos'), favs.length) + cols.map((c) => chip(c.id, esc(c.name), inCol(c.id).length)).join('')
      + `<button type="button" class="btn colnew" data-colnew>${t('+ Nueva colección')}</button><button type="button" class="btn colnew" data-colosu title="${t('Elegí el archivo collection.db de tu carpeta de osu! (stable)')}">${t('⬇ Traer de osu!')}</button>`;
  }
  // Ventanita de un favorito: tildar sus colecciones o crear una.
  function openColPop(btn, f) {
    openMapPop(btn, `<div class="mpop-h">${t('¿En qué colecciones va?')}</div>
      <div class="colpick">${cols.map((c) => `<label class="check"><input type="checkbox" data-colset="${c.id}"${f.c?.includes(c.id) ? ' checked' : ''}> <span>${esc(c.name)}</span></label>`).join('')}</div>
      <form class="coladd"><input maxlength="${COL_NAME}" placeholder="${t('Nueva colección…')}" aria-label="${t('Nueva colección…')}"><button class="btn">+</button></form>`);
    const pop = $('#mpop'), save = () => { writeFavs(); btn.innerHTML = colLabel(f); drawCols(); };
    pop.onchange = (e) => { if (e.target.dataset.colset) { setCol(f, e.target.dataset.colset, e.target.checked); save(); } };
    $('form', pop).onsubmit = (e) => { e.preventDefault(); const c = colFor($('form input', pop).value); if (!c) return; setCol(f, c.id, true); save(); closeMapPop(); };
  }

  const favState = { filters: {}, style: '', sort: 'new', text: '', shown: FAV_STEP, col: '' };
  const FAV_SORTS = [
    ['new', 'Agregados hace poco', (a, b) => b.f.d - a.f.d], ['old', 'Agregados primero', (a, b) => a.f.d - b.f.d],
    ['stars-', '★ de más a menos', (a, b) => b.m.stars - a.m.stars], ['stars', '★ de menos a más', (a, b) => a.m.stars - b.m.stars],
    ['bpm-', 'BPM de más a menos', (a, b) => b.m.bpm - a.m.bpm], ['bpm', 'BPM de menos a más', (a, b) => a.m.bpm - b.m.bpm],
  ];
  // De qué es un mapa: según los tags que votaron los jugadores; si no tiene, según nuestras medidas (lo que más tiene).
  function favStyles(m, db) {
    const sh = commShares(m, db?.tagNames ?? {});
    if (sh) return COMM.filter((_, i) => sh[i] >= 0.25).map((c) => c.focus);
    const p = db?.pct.get(m);
    if (!p) return [];
    const fit = COMM.map((c) => { const tw = Object.entries(L.FOCUS[c.focus]?.traits ?? {}); return { id: c.focus, v: tw.reduce((s, [k, w]) => s + w * (p[k] ?? 0), 0) / (tw.reduce((s, [, w]) => s + w, 0) || 1) }; });
    const best = fit.reduce((a, b) => (b.v > a.v ? b : a));
    return best.v >= 0.6 ? [best.id] : [];
  }
  const favList = () => favs.map((f) => ({ f, m: state.db?.byMd5.get(f.md5) ?? f }));
  function favShown() {
    const S = favState, words = wordsOf(S.text), by = FAV_SORTS.find(([k]) => k === S.sort)[2];
    return favList().filter(({ f, m }) => (!S.col || f.c?.includes(S.col)) && ['stars', 'bpm'].every((k) => inRange(m[k], S.filters[k]))
      && (!S.style || favStyles(m, state.db).includes(S.style))
      && (!words.length || words.every((w) => fold(`${m.artist} ${m.title} ${m.version} ${m.creator} ${f.n ?? ''}`).includes(w)))).sort(by);
  }
  function renderFavs() {
    const box = $('#favBox');
    favGone.clear();
    if (!cols.some((c) => c.id === favState.col)) favState.col = '';
    box.innerHTML = '<div class="seg" id="favCols"></div><div id="colImp"></div><div id="favBody"></div>';
    drawCols();
    $('#favCols').onclick = (e) => {
      const c = e.target.closest('[data-col]');
      if (c) { favState.col = c.dataset.col; favState.shown = FAV_STEP; renderFavs(); return; }
      if (e.target.closest('[data-colosu]')) { colFile.click(); return; }
      const nw = e.target.closest('[data-colnew]');
      if (!nw) return;
      const inp = Object.assign(document.createElement('input'), { className: 'colinput', maxLength: COL_NAME, placeholder: t('Nombre…') });
      nw.replaceWith(inp); inp.focus();
      let done = false;
      const end = (ok) => { if (done) return; done = true; const x = ok && colFor(inp.value); if (x) { favState.col = x.id; renderFavs(); } else drawCols(); };
      inp.onkeydown = (ev) => { if (ev.key === 'Enter') end(true); else if (ev.key === 'Escape') end(false); };
      inp.onblur = () => end(true);
    };
    const body = $('#favBody');
    if (!favs.length) {
      body.innerHTML = `<div class="empty">${t('Todavía no tenés favoritos. Tocá el ♡ en la tapa de cualquier mapa y aparece acá.')}<p style="margin:12px 0 0"><a class="btn pri" href="#/mapas">${t('Buscar mapas')}</a></p></div>`;
      return;
    }
    const S = favState, col = cols.find((c) => c.id === S.col);
    body.innerHTML = `
      ${col ? `<div class="colbar"><input id="colName" class="colinput" maxlength="${COL_NAME}" value="${esc(col.name)}" title="${t('Cambiar el nombre')}" aria-label="${t('Cambiar el nombre')}"><button class="btn" id="colShare">${t('🔗 Compartir colección')}</button><button class="btn" id="colDel">${t('Borrar colección')}</button></div>` : ''}
      <div class="searchbar textfilter"><span aria-hidden="true">🔎</span><input id="favText" placeholder="${t('Buscá por nombre, mapper o nota…')}" value="${esc(S.text)}" autocomplete="off"></div>
      <div class="filters favbar">
        ${['stars', 'bpm'].map((k) => { const f = FILTERS.find((x) => x.key === k), v = S.filters[k]; return `<div class="fbox"><div class="filter${v ? ' set' : ''}" data-f="${k}">${f.label} ${v ? `<b>${f.fmt(v[0])} – ${fmtHi(f, v[1])}</b><span class="x" data-clear="${k}">✕</span>` : '—'}</div></div>`; }).join('')}
        <select id="favStyle" aria-label="${t('Estilo')}"><option value="">${t('Todos los estilos')}</option>${COMM.map((c) => `<option value="${c.focus}"${S.style === c.focus ? ' selected' : ''}>${t(c.label)}</option>`).join('')}</select>
        <select id="favSort" aria-label="${t('Ordenar')}">${FAV_SORTS.map(([k, l]) => `<option value="${k}"${S.sort === k ? ' selected' : ''}>${t(l)}</option>`).join('')}</select>
        <span class="favacts"><button class="btn" id="favSim" title="${t('Busca mapas parecidos a los que estás viendo (usa hasta 10)')}">${t('🔍 Buscar parecidos')}</button><button class="btn" id="favPack">${t('+ agregar todos al pack')}</button></span>
      </div>
      <div id="favList"></div>`;
    const redo = () => { S.shown = FAV_STEP; drawFavs(); };
    if (col) {
      $('#colName').onchange = (e) => { const n = colName(e.target.value); if (n && !cols.some((c) => c !== col && c.name.toLowerCase() === n.toLowerCase())) { col.name = n; writeCols(); } renderFavs(); };
      $('#colShare').onclick = () => {
        const list = inCol(col.id).filter((f) => f.setId);
        if (!list.length) { notify(t('Esta colección todavía no tiene mapas.')); return; }
        if (list.length > MAX_SHARED) notify(t('El link lleva los primeros {n} mapas.', { n: MAX_SHARED }), 5000);
        sharePack(list.slice(0, MAX_SHARED), col.name);
      };
      $('#colDel').onclick = () => {
        if (!confirm(t('¿Borrar la colección "{x}"? Los mapas siguen en tus favoritos.', { x: col.name }))) return;
        for (const f of [...favs, ...favGone.values()]) setCol(f, col.id, false);
        cols = cols.filter((c) => c !== col); writeCols(); writeFavs(); renderFavs();
      };
    }
    let timer;
    $('#favText').oninput = (e) => { clearTimeout(timer); timer = setTimeout(() => { S.text = e.target.value; redo(); }, 200); };
    $('#favStyle').onchange = (e) => { S.style = e.target.value; redo(); };
    $('#favSort').onchange = (e) => { S.sort = e.target.value; redo(); };
    $('.favbar', box).onclick = (e) => {
      const c = e.target.closest('[data-clear]');
      if (c) { delete S.filters[c.dataset.clear]; S.shown = FAV_STEP; renderFavs(); return; }
      const fl = e.target.closest('[data-f]');
      if (fl && !e.target.closest('.pop')) openPop(fl.parentElement, FILTERS.find((x) => x.key === fl.dataset.f), S.filters, redo, favList().map((x) => x.m));
    };
    $('#favPack').onclick = () => {
      const before = pack.length;
      addToPack(favShown().map((x) => x.m));
      const n = pack.length - before;
      notify(n > 1 ? t('✓ {n} mapas agregados a tu pack', { n }) : n ? t('✓ 1 mapa agregado a tu pack') : t('Ya tenías todos estos mapas en tu pack'));
    };
    $('#favSim').onclick = async () => {
      const db = await loadDb(true).catch(() => null);
      const refs = favShown().map((x) => db?.byMd5.get(x.f.md5)).filter(Boolean).slice(0, 10);
      if (!refs.length) { notify(t('Esos mapas no están en la base, así que no puedo buscar parecidos.'), 5000); return; }
      setSimMods('');
      const st = refs.map((m) => m.stars);
      similarState.refs = refs; similarState.text = $('#pText').value = '';
      similarState.filters.stars = [Math.max(0, r1(Math.min(...st) - 0.3)), r1(Math.max(...st) + 0.3)];
      if (similarState.ready) renderFilters();
      location.hash = '#/parecidos';
    };
    $('#favList').oninput = (e) => {
      const f = e.target.dataset.favnote && favOf(e.target.dataset.favnote);
      if (!f) return;
      if (e.target.value.trim()) f.n = e.target.value.trim(); else delete f.n;
      writeFavs();
    };
    $('#favList').onclick = (e) => {
      const cb = e.target.closest('[data-favcol]'), f = cb && (favOf(cb.dataset.favcol));
      if (f) { e.stopPropagation(); openColPop(cb, f); return; } // sin esto, el clic que la abre también la cierra
      if (e.target.closest('#favMore')) { S.shown += FAV_STEP; drawFavs(); }
    };
    drawFavs();
    // Al llegar la base se completan los datos (pp, tags, si lo tenés) y los estilos; no si estás escribiendo una nota.
    const low = favs.some((f) => f.stars < LOW);
    if (!state.db || (low && state.lowParts?.length)) loadDb(low).then(() => { if (!$('#sub-favoritos').hidden && !document.activeElement?.dataset.favnote) drawFavs(); }).catch(() => {});
  }
  function drawFavs() {
    const list = favShown(), S = favState;
    for (const id of ['#favPack', '#favSim']) $(id).disabled = !list.length;
    $('#favList').innerHTML = list.length
      ? `<div class="maps">${list.slice(0, S.shown).map(({ f, m }) => `<div class="favitem">${mapCard(m)}<div class="favrow"><input class="favnote" data-favnote="${esc(f.md5)}" maxlength="${FAV_NOTE}" placeholder="${t('✎ Tu nota: por ejemplo, practicar el final')}" aria-label="${t('Tu nota')}" value="${esc(f.n ?? '')}"><button type="button" class="favcol" data-favcol="${esc(f.md5)}">${colLabel(f)}</button></div></div>`).join('')}</div>
        ${list.length > S.shown ? `<div class="more"><button type="button" class="btn" id="favMore">${t('Mostrar más')}</button></div>` : ''}`
      : `<div class="empty">${S.col && !inCol(S.col).length ? t('Colección vacía: en "Todos", tocá 📁 en un mapa para sumarlo.') : t('Ningún favorito con esos filtros.')}</div>`;
  }

  // ---------- SNIPE: un mapa y un objetivo, hasta cumplirlo ----------
  // sn.list: { id, md5, m (datos del mapa), goal, mods, text, start, tries, man, last, done }.
  //   tries: con replay { k, d, acc, mi, c, p (% del mapa al que llegaste), f (fail), e (segundo donde moriste), x (segundos con error), mods, r (rango), s (habilidades) }
  //   man: fechas de los tries anotados con +1 (sin replay) · last: lo que salió del último análisis · done: cuándo lo lograste
  const SN_KEY = 'osu-coach-snipes', SN_MAX = 3, SN_TRIES = 400, SN_TEXT = 80, SN_V = 3; // SN_V: subir cuando el análisis diga cosas nuevas, así el último try se vuelve a mirar
  const SN_NEXT = { pass: 'S', S: 'SS' }, SN_EASY = ['NF', 'EZ', 'HT', 'DC', 'RX', 'AP', 'SO', 'AT'];
  let sn = null, snOpen = null, snParty = null;
  try { sn = JSON.parse(localStorage.getItem(SN_KEY) || 'null'); } catch { sn = null; }
  if (!Array.isArray(sn?.list)) sn = { list: [], scan: 0 };
  const saveSn = () => { showFavCount(); try { localStorage.setItem(SN_KEY, JSON.stringify(sn)); } catch { notify(t('No hay lugar para guardar tus snipes en este navegador.'), 6000); } };
  const snActive = () => sn.list.filter((s) => !s.done), snTrophies = () => sn.list.filter((s) => s.done).sort((a, b) => b.done - a.done);
  const snGoal = (s) => (s.goal === 'custom' ? s.text : s.goal === 'mods' ? t('Pasarlo con {m}', { m: s.mods }) : t({ pass: 'Pasarlo', S: 'Sacarle S', SS: 'Sacarle SS' }[s.goal]));
  const modList = (m) => (String(m ?? '').replace(/\(.*?\)/g, '').match(/.{2}/g) ?? []).map((x) => (x === 'NC' ? 'DT' : x === 'PF' ? 'SD' : x));
  const snDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return +x; };
  const snCount = (s) => s.tries.length + s.man.length;
  const snDays = (s) => new Set([...s.tries.map((x) => x.d), ...s.man].map(snDay)).size;
  // Los tries que cuentan para el récord: si el objetivo es con mods, solo los que los tenían puestos.
  const snRel = (s) => (s.goal === 'mods' ? s.tries.filter((x) => modList(s.mods).every((m) => modList(x.mods).includes(m))) : s.tries);
  const snByAcc = (s) => s.goal === 'S' || s.goal === 'SS';
  // Yendo por S o SS, un fail vale su precisión por lo que llegó a jugar: 10 segundos perfectos no son un récord.
  const snVal = (s, x) => (snByAcc(s) ? (x.f ? r1((x.acc * x.p) / 100) : x.acc) : x.p);
  // S como en el juego: stable pide 90% de 300 y casi nada de 50; lazer, 95% de precisión. Los dos, sin misses.
  function snRank(A) {
    const c = A.score, n = c.count300 + c.count100 + c.count50 + c.misses;
    if (c.accuracy >= 1) return 'SS';
    if (c.misses || !n) return '';
    return (/^lazer/.test(A.client) ? c.accuracy >= 0.95 : c.count300 / n > 0.9 && c.count50 / n <= 0.01) ? 'S' : '';
  }
  function snMet(s, x) {
    const mods = modList(x.mods);
    if (x.f || s.goal === 'custom' || mods.some((m) => SN_EASY.includes(m))) return false;
    if (s.goal === 'mods') return modList(s.mods).every((m) => mods.includes(m));
    return s.goal === 'pass' || (s.goal === 'S' ? !!x.r : x.r === 'SS');
  }
  // Lo que se guarda del análisis del último try.
  function snLast(A) {
    const weak = L.collectWeaknesses([A]).slice(0, 4).map((w) => ({ id: w.id, weight: w.weight, count: w.count, findings: [{ title: w.findings[0].title }] }));
    return { weak, level: L.playerLevel(A), mods: normMods(A.map.rate > 1 ? 'DT' + (A.map.mods ?? '') : A.map.mods), fi: (A.findings ?? []).slice(0, 3).map((g) => ({ t: g.tr?.title ?? g.title, d: g.tr?.detail ?? g.detail })), v: SN_V };
  }
  const snRedone = new Set();
  async function snRedo(s) {
    const x = s.tries.at(-1);
    if (!x || x.auto || s.last?.v === SN_V || snRedone.has(x.k)) return;
    snRedone.add(x.k);
    const bytes = await rpFind(s, x);
    if (bytes) { const { rep, analysis } = await readAndAnalyze(bytes); snTry(rep, analysis); }
  }
  // Un replay analizado (Analizar, Plan, Completo o el que encontró la app): si es de un snipe tuyo, es un try.
  function snTry(rep, A) {
    const mine = me?.username ?? card?.user?.username;
    if (mine && rep.player && !sameName(mine, rep.player)) return;
    const d = +new Date(rep.score.info.date) || Date.now(), k = histKey(rep);
    for (const s of snActive()) {
      if (s.md5 === A.md5 && s.tries.at(-1)?.k === k) { s.last = snLast(A); saveSn(); continue; } // ya estaba: solo se actualiza qué te falló
      if (s.md5 !== A.md5 || d < snDay(s.start) || d <= (s.from ?? 0) || s.tries.some((x) => x.k === k)) continue;
      const [t0, t1] = A.map.span, f = A.score.failedAt != null || !A.score.fullyPlayed, end = A.score.failedAt ?? A.objects.at(-1)?.t ?? t0;
      const before = snRel(s), best = before.length ? Math.max(...before.map((x) => snVal(s, x))) : null;
      const x = { k, d, acc: r1(A.score.accuracy * 100), mi: A.score.misses, c: A.score.maxCombo, p: f ? Math.max(0, Math.min(99, Math.round((100 * (end - t0)) / Math.max(1, t1 - t0)))) : 100,
        mods: A.map.mods, s: skillScores(A), ...(f && { f: 1, e: Math.round(end / 1000) }), ...(snRank(A) && !f && { r: snRank(A) }),
        x: [...new Set(A.objects.filter((o) => o.result === 0 || o.sliderBreak).map((o) => Math.round(o.t / 1000)))].slice(0, 40) };
      s.len ??= [Math.round(t0 / 1000), Math.round(t1 / 1000)];
      s.tries = s.tries.filter((y) => !(y.auto && Math.abs(y.d - d) < 18e4 && y.mi === x.mi)); // ya estaba, sin análisis: queda este
      s.tries.push(x); s.tries.sort((a, b) => a.d - b.d);
      if (rep.raw) rpSave(k, rep.raw);
      if (s.tries.length > SN_TRIES) s.tries.shift();
      if (s.tries.at(-1) === x) {
        s.last = snLast(A);
      }
      if (d >= s.start && snMet(s, x)) { snWin(s, d); continue; } // lo de más temprano ese día es un try, pero no lo cumple
      saveSn();
      const rec = best != null && snRel(s).includes(x) && snVal(s, x) > best;
      notify(`🎯 ${rec ? t('¡Récord! Try {n}: {x}', { n: snCount(s), x: snTryText(s, x) }) : t('Try {n} anotado: {x}', { n: snCount(s), x: snTryText(s, x) })}`, 5000);
    }
    snRefresh();
  }
  const snTryText = (s, x) => (x.f ? t('llegaste al {p}%', { p: x.p }) : `${f1(x.acc)}% · ${x.mi}✕`);
  function snWin(s, d = Date.now()) {
    s.done = d; snParty = s.id;
    if (snOpen === s.id) snOpen = null;
    const tro = snTrophies();
    if (tro.length > 200) sn.list = sn.list.filter((x) => x !== tro.at(-1));
    saveSn();
    notify(`🏆 ${t('¡Snipe cumplido! {g}: {x}', { g: snGoal(s), x: s.m.title })}`, 7000);
  }
  function snRefresh() {
    if ($('#view-perfil').hidden) return;
    if (psub === 'snipe') renderSnipes(); else if (psub === 'resumen') renderResumen();
  }
  function snNew(m, goal, extra = {}) {
    if (snActive().length >= SN_MAX) { notify(t('Ya tenés {n} snipes activos. Terminá o dejá uno para empezar otro.', { n: SN_MAX }), 5000); return false; }
    if (snActive().some((s) => s.md5 === m.md5)) return false;
    const { md5, d, ...info } = favSnap(m);
    const s = { id: Date.now().toString(36), md5, m: info, goal, ...extra, start: d, tries: [], man: [] };
    sn.list.push(s); sn.scan = 0; snOpen = s.id; snParty = null;
    saveSn();
    if (location.hash === '#/perfil/snipe') { renderSnipes(); snCatch(); } else location.hash = '#/perfil/snipe';
    return true;
  }
  // ---------- volver a ver un try ----------
  // El replay de cada try queda en este navegador (IndexedDB), con la misma clave que el try (k).
  const rpStore = (mode, go) => new Promise((ok, no) => {
    const o = indexedDB.open('osu-coach-replays', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('r');
    o.onerror = () => no(o.error);
    o.onsuccess = () => {
      const tx = o.result.transaction('r', mode), r = go(tx.objectStore('r'));
      tx.oncomplete = () => { o.result.close(); ok(r?.result); };
      tx.onerror = tx.onabort = () => { o.result.close(); no(tx.error); };
    };
  });
  const rpSave = (k, bytes) => rpStore('readwrite', (s) => s.put(bytes, k)).catch(() => {}); // sin lugar: el try queda igual, sin replay
  // Borra los replays de tries que ya no están (snipe dejado, trofeo sacado).
  async function rpPrune() {
    const keep = new Set(sn.list.flatMap((s) => s.tries.map((x) => x.k)));
    for (const k of (await rpStore('readonly', (s) => s.getAllKeys())) ?? []) if (!keep.has(k)) await rpStore('readwrite', (s) => s.delete(k));
  }
  async function rpFind(s, x) {
    const own = await rpStore('readonly', (st) => st.get(x.k)).catch(() => null);
    const bytes = own ?? await rpFolder(s.md5, s.m.version, x);
    if (!own && bytes) rpSave(x.k, bytes);
    return bytes;
  }
  // Una partida { d, mi } de ese mapa en tu carpeta de osu!.
  async function rpFolder(md5, version, x) {
    if (!state.local) return null;
    // No está guardado (try de antes de esta función, o importado): se busca en tu carpeta de osu!.
    const { replays = [] } = await fetch(apiUrl(`replays?limit=5000&md5=${md5}`)).then((r) => r.json()).catch(() => ({}));
    const near = replays.filter((r) => (r.md5 ? r.md5 === md5 && Math.abs(r.mtime - x.d) < 18e4 : r.mtime > x.d - 18e4 && r.name.toLowerCase().includes((version ?? '').toLowerCase().replace(/[\\/:*?"<>|]/g, '')))).slice(0, 60);
    for (const r of near) {
      const bytes = await fetch(apiUrl(`replay/${r.id}`)).then((q) => q.arrayBuffer()).catch(() => null), rep = bytes && await L.readReplay(bytes).catch(() => null);
      if (rep && rep.md5 === md5 && Math.abs(+new Date(rep.score.info.date) - x.d) < 18e4 && (rep.score.info.countMiss ?? 0) === x.mi) return bytes;
    }
    return null;
  }
  async function snWatch(id, k) {
    const s = sn.list.find((y) => y.id === id), x = s?.tries.find((y) => y.k === k);
    if (!x) return;
    const bytes = await rpFind(s, x);
    if (!bytes) { notify(x.auto ? t('De este try no hay replay: osu! solo me dio el resultado. La próxima guardalo con F2.') : t('No encontré el replay de este try. Si lo tenés, subilo de nuevo.'), 5000); return; }
    await rpOpen(bytes, s.m.title, x.e, 'snipe', t('← Volver al snipe'));
  }
  async function rpOpen(bytes, title, dead, back, label) {
    if (!(await openReplay(bytes, title)) || $('#view-analizar').hidden) return;
    const v = state.viewer, box = $('#a-result .viewer');
    if (!v || !box) return;
    box.insertAdjacentHTML('beforebegin', `<div class="colbar snback"><a class="btn" href="#/perfil/${back}">${label}</a>${dead != null ? `<button class="btn" id="snDeath">💀 ${t('Ver dónde morí')}</button>` : ''}</div>`);
    if (dead != null) $('#snDeath').onclick = () => { v.seek(dead * 1000 - 6000); v.play(); };
    $('.snback').scrollIntoView({ block: 'start' });
    v.play();
  }

  // ---------- buscar tries en la carpeta de osu! (app) ----------
  // Las partidas terminadas quedan en Data\r (el nombre trae el mapa); los fails que guardás con F2, en Replays o en exports de lazer.
  async function snRead(r) {
    const bytes = await (await fetch(apiUrl(`replay/${r.id}`))).arrayBuffer();
    const rep = await L.readReplay(bytes);
    if (rep.ruleset !== 0 || !snActive().some((s) => s.md5 === rep.md5)) return;
    const { rep: full, analysis } = await readAndAnalyze(bytes);
    histAdd([[full, analysis]]);
  }
  let snBusy = false;
  async function snCatch() {
    if (!state.local || snBusy || !snActive().length) return;
    snBusy = true;
    try {
      const { replays = [] } = await fetch(apiUrl('replays?limit=300')).then((r) => r.json()).catch(() => ({}));
      const from = Math.max(sn.scan, snDay(Math.min(...snActive().map((s) => s.start)))), ids = new Set(snActive().map((s) => s.md5));
      const todo = replays.filter((r) => r.mtime > from && (!r.md5 || ids.has(r.md5))).slice(0, 40).reverse();
      for (const r of todo) await snRead(r).catch(() => {});
      if (replays[0]) { sn.scan = Math.max(sn.scan, replays[0].mtime); saveSn(); }
    } finally { snBusy = false; }
  }
  // Recién apareció un replay (watchPlays). Si todavía se está escribiendo, se prueba una vez más.
  const snLive = (r) => { if (snActive().length) snRead(r).catch(() => setTimeout(() => snRead(r).catch(() => {}), 2500)); };

  // ---------- qué decir de un snipe ----------
  // ¿Te estás quemando? Mira la tanda de ahora: tries con menos de 45 minutos entre uno y otro.
  function snBurn(s) {
    const all = [...s.tries.map((x) => x.d), ...s.man].sort((a, b) => a - b), GAP = 45 * 6e4;
    if (!all.length || Date.now() - all.at(-1) > GAP) return null;
    let i = all.length - 1;
    while (i > 0 && all[i] - all[i - 1] < GAP) i--;
    const n = all.length - i, v = snRel(s).filter((x) => x.d >= all[i]).map((x) => snVal(s, x));
    if (n >= 8 && v.length >= 6 && avg(v.slice(-3)) < avg(v.slice(-8, -3)) - (snByAcc(s) ? 1 : 5)) return t('Llevás {n} tries seguidos y venís bajando: te estás quemando. Cortá 10 minutos o jugá un mapa escalón y volvé.', { n });
    if (n >= 15) return t('Llevás {n} tries seguidos. Aunque quieras seguir, tomate un descanso: volvés mejor.', { n });
    return null;
  }
  function snStuck(s) {
    const r = snRel(s);
    if (r.length < 25 || snDays(s) < 2) return null;
    const v = r.map((x) => snVal(s, x));
    return Math.max(...v.slice(-20)) <= Math.max(...v.slice(0, -20)) ? t('Hace 20 tries que no mejorás tu récord: dale unos días y practicá con los mapas escalón.') : null;
  }
  // Dónde se te complica: la ventana de 6 segundos donde más tries mueren (o fallan, si el objetivo es S o SS).
  function snSpot(s) {
    const byDeath = !snByAcc(s), r = snRel(s), pts = r.map((x) => (byDeath ? (x.f && x.e != null ? [x.e] : []) : x.x ?? [])), n = pts.filter((p) => p.length).length;
    if (n < 3) return null;
    let best = { n: 0 };
    for (const a of new Set(pts.flat())) { const hit = pts.map((p) => p.filter((v) => v >= a && v < a + 6)).filter((p) => p.length); if (hit.length > best.n) best = { n: hit.length, at: Math.round(avg(hit.flat())) }; }
    return best.n >= 3 && best.n / n >= 0.3 ? { ...best, of: n, byDeath } : null;
  }
  // El último try contra los anteriores que llegaron a una parte parecida del mapa (si no, no se pueden comparar).
  function snCompare(s) {
    const r = snRel(s), x = r.at(-1), good = [], bad = [];
    if (!x) return { good, bad };
    const old = r.slice(0, -1), oks = old.filter((y) => !y.f), far = Math.max(...old.map((y) => y.p)), top = Math.max(...oks.map((y) => y.acc));
    if (old.length) {
      if (x.f) { if (x.p > far) good.push(t('Récord: llegaste al {a}% (antes {b}%)', { a: x.p, b: far })); }
      else if (!oks.length) good.push(t('¡Lo terminaste!'));
      else if (x.acc > top) good.push(t('Récord de precisión: {a}% (antes {b}%)', { a: f1(x.acc), b: f1(top) }));
    }
    const near = old.filter((y) => Math.abs(y.p - x.p) <= 20).slice(-5);
    if (near.length >= 2) {
      for (const sk of PROG_SKILLS) {
        const v = near.map((y) => y.s?.[sk.id]).filter((z) => z != null), now = x.s?.[sk.id];
        if (now == null || v.length < 2) continue;
        const dif = r1(now - avg(v));
        if (dif >= 2) good.push(t('{s}: +{x} puntos contra tus últimos tries', { s: t(sk.label), x: f1(dif) })); else if (dif <= -2) bad.push(t('{s}: −{x} puntos contra tus últimos tries', { s: t(sk.label), x: f1(-dif) }));
      }
    }
    const sp = snSpot(s);
    if (sp) bad.push(sp.byDeath ? t('Morís seguido cerca de {t}: {a} de {b} fails', { t: mmss(sp.at), a: sp.n, b: sp.of }) : t('Casi siempre fallás cerca de {t}: en {a} de {b} tries', { t: mmss(sp.at), a: sp.n, b: sp.of }));
    if (s.tries.at(-1) === x && !x.auto) for (const f of s.last?.fi ?? []) if (bad.length < 4) bad.push(f.t ? [tr(f.t), tr(f.d)] : tr(f));
    return { good, bad };
  }

  // ---------- pantalla ----------
  const snCover = (m) => `background-image:url('${cover(m.setId, 'list@2x')}')`;
  const snRecord = (s) => {
    const r = snRel(s), ok = r.filter((x) => !x.f);
    if (!r.length) return '—';
    if (ok.length) return `${f1(Math.max(...ok.map((x) => x.acc)))}%`;
    return t('{p}% del mapa', { p: Math.max(...r.map((x) => x.p)) });
  };
  const snMini = (s) => `<a class="snmini" href="#/perfil/snipe" data-snopen="${s.id}"><span class="cv" style="${snCover(s.m)}"></span><span class="tx"><b>${esc(s.m.title)}</b><small>🎯 ${esc(snGoal(s))} · ${t('tries: {n}', { n: snCount(s) })}</small></span></a>`;
  const snTrophy = (s) => {
    const n = snCount(s), next = SN_NEXT[s.goal], last = s.tries.filter((x) => snMet(s, x)).at(-1);
    const can = next && !(next === 'S' ? last?.r : last?.r === 'SS') && !sn.list.some((x) => x.md5 === s.md5 && x.goal === next);
    return `<div class="sntro"><span class="cv" style="${snCover(s.m)}"><i>🏆</i></span><span class="tx"><b title="${esc(`${s.m.artist} - ${s.m.title} [${s.m.version}]`)}">${esc(s.m.title)}</b>
      <small>${starBadge(s.m.stars)} ${esc(snGoal(s))}</small><small>${n ? t('tries: {n} · días: {d}', { n, d: snDays(s) }) : ''} · ${new Date(s.done).toLocaleDateString(window.I18N.lang)}</small></span>
      <span class="b">${can ? `<button type="button" class="btn" data-snnext="${s.id}">${t('Seguir: {g}', { g: snGoal({ goal: next }) })}</button>` : ''}<button type="button" class="linkbtn" data-sndrop="${s.id}" title="${t('Sacar de la vitrina')}" aria-label="${t('Sacar de la vitrina')}">✕</button></span></div>`;
  };
  // Una barra por try (los últimos 50): altura = hasta dónde llegaste, o tu precisión si vas por S o SS.
  function snChart(s) {
    const ev = [...s.tries.map((x) => ({ d: x.d, x })), ...s.man.map((d) => ({ d }))].sort((a, b) => a.d - b.d).slice(-50), acc = snByAcc(s);
    const lo = acc ? Math.min(90, ...s.tries.map((x) => snVal(s, x))) - 2 : 0, best = Math.max(-1, ...snRel(s).map((x) => snVal(s, x)));
    const bar = (e) => {
      const day = new Date(e.d).toLocaleString(window.I18N.lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      if (!e.x) return `<i class="m" style="height:8%" title="${esc(`${day}: ${t('sin replay')}`)}"></i>`;
      const v = snVal(s, e.x);
      return `<button type="button" data-sntry="${esc(e.x.k)}" data-snof="${s.id}" class="${e.x.f ? 'f' : 'ok'}${v === best ? ' best' : ''}" style="height:${Math.max(6, ((v - lo) / (100 - lo)) * 100)}%" title="${esc(`${day}: ${snTryText(s, e.x)}${e.x.mods && e.x.mods !== 'NM' ? ` · ${e.x.mods}` : ''}${e.x.auto ? '' : ` · ${t('tocá para ver el replay')}`}`)}"></button>`;
    };
    return `<div class="snchart" role="group" aria-label="${t('Progreso por try')}">${ev.map(bar).join('')}</div>
      <div class="legend"><span><i style="background:var(--miss)"></i>${t('fail')}</span><span><i style="background:var(--ok)"></i>${t('pasado')}</span>${s.man.length ? `<span><i style="background:var(--dim)"></i>${t('sin replay')}</span>` : ''}<span class="muted">${acc ? t('altura: tu precisión') : t('altura: hasta dónde llegaste')} · ${t('tocá una barra para ver el replay')}</span></div>`;
  }
  // El mapa de punta a punta: una marca roja donde moriste y una suave donde fallaste.
  function snStrip(s) {
    if (!s.len) return '';
    const [a, b] = s.len, at = (v) => Math.max(0, Math.min(100, ((v - a) / Math.max(1, b - a)) * 100)).toFixed(1), r = snRel(s).slice(-60);
    const sp = snSpot(s);
    return `<div class="snstrip" role="img" aria-label="${t('Dónde se te complica en el mapa')}">${r.flatMap((x) => (x.x ?? []).map((v) => `<i style="left:${at(v)}%"></i>`)).join('')}${r.filter((x) => x.f && x.e != null).map((x) => `<i class="d" style="left:${at(x.e)}%"></i>`).join('')}${sp ? `<b style="left:${at(sp.at)}%">${mmss(sp.at)}</b>` : ''}</div>
      <div class="sntk"><span>${mmss(a)}</span><span class="muted">${t('rojo: donde morís · claro: donde fallás')}</span><span>${mmss(b)}</span></div>`;
  }
  function snDetail(s) {
    const n = snCount(s), burn = snBurn(s) ?? (state.db && sesText(sesNow(sesData(state.db))) ? esc(sesText(sesNow(sesData(state.db)))) : null), stuck = !burn && snStuck(s), { good, bad } = snCompare(s), x = snRel(s).at(-1);
    const how = state.desktop ? t('Las partidas que terminás se anotan solas. Si fallás, apretá <b>F2</b> en la pantalla de fail (en stable y en lazer) y también se anota sola.')
      : t('Si fallás, apretá <b>F2</b> en la pantalla de fail (en stable y en lazer): guarda el replay. Después subilo acá. Con la app se anota solo.');
    return `<div class="panel snbox">
      <div class="snhead"><span class="cv" style="${snCover(s.m)}"></span>
        <div class="tx"><h3>${esc(s.m.title)}</h3><div class="muted">${esc(s.m.artist)} · [${esc(s.m.version)}]</div>
          <div class="chips">${starBadge(s.m.stars)}<span class="chip"><b>${t('OBJETIVO')}</b>${esc(snGoal(s))}</span><span class="chip"><b>${t('TRIES')}</b>${n}</span><span class="chip"><b>${t('DÍAS')}</b>${snDays(s)}</span><span class="chip"><b>${t('RÉCORD')}</b>${snRecord(s)}</span></div></div></div>
      <div class="colbar snacts"><button class="btn pri" data-snup>${t('🔍 Subir replay')}</button>${state.local ? `<button class="btn" data-snscan>${t('Buscar mis tries')}</button>` : ''}<button class="btn" data-snplus title="${t('Un try sin replay, por ejemplo si reiniciaste rápido')}">${t('+1 try')}</button>${s.man.length ? `<button class="btn" data-snminus title="${t('Sacar el último try sin replay')}">−1</button>` : ''}
        <span class="favacts"><button class="btn" data-sndone>${t('✓ Lo logré')}</button><button class="btn" data-sndrop="${s.id}">${t('Dejarlo')}</button></span></div>
      <p class="muted snhow">${how}</p>
      ${burn ? `<div class="note snburn">🔥 ${burn}</div>` : stuck ? `<div class="note snburn">🧱 ${stuck}</div>` : ''}
      ${n ? snChart(s) : ''}${s.tries.length ? snStrip(s) : ''}
      ${x ? `<h4>${t('Último try')} <small>${snTryText(s, x)} · ${esc(x.mods || 'NM')}</small></h4>
        <div class="snvs"><div><h5>${t('Qué mejoraste')}</h5><ul class="good">${good.map((g) => `<li>${esc(g)}</li>`).join('') || `<li class="muted">${snRel(s).length < 3 ? t('Con un par de tries más te digo qué mejoraste.') : t('Salió parecido a los anteriores.')}</li>`}</ul></div>
        <div><h5>${t('Para trabajar')}</h5><ul class="bad">${bad.map((g) => (Array.isArray(g) ? `<li><details><summary>${esc(g[0])}<i class="chev" aria-hidden="true"></i></summary><p>${esc(g[1])}</p></details></li>` : `<li>${esc(g)}</li>`)).join('') || `<li class="muted">${x.auto ? t('osu! registró este try, pero sin el replay no puedo decirte qué falló. La próxima guardalo con F2.') : t('¡Nada fuera de lo normal en este replay! 🎉')}</li>`}</ul></div></div>` : ''}
    </div><div id="snRecs"></div>`;
  }
  async function snRecs(s) {
    const box = $('#snRecs');
    if (!box) return;
    box.innerHTML = `<section>${skeletonCards(2)}</section>`;
    const db = await loadDb(s.m.stars < LOW_NEED || autoLow()).catch(() => null);
    const base = db && (db.byMd5.get(s.md5) ?? await favMap(s.md5).catch(() => null));
    if (!box.isConnected) return;
    if (!db) { box.innerHTML = ''; return; }
    let html = '';
    if (base?.style) {
      const mk = s.goal === 'mods' ? normMods(s.mods) : '', key = mk.replace('HD', ''), pool = poolFor(db, key).recDb, target = mapFor(base, key) ?? base;
      if (!farmScales.has(key)) { const b = pool.filter((m) => !isLow(m)); farmScales.set(key, L.buildScales(b.length ? b : pool)); }
      const list = L.findSimilar(pool, L.averageVector([target]), { filters: { stars: [target.stars - 1, target.stars - 0.25], exclude: new Set([s.md5]) }, limit: 4, scales: farmScales.get(key) }).sort((a, b) => a.map.stars - b.map.stars);
      if (list.length) html += `<section>${foldBox({ id: 'snstep', ico: 'chart', name: t('Mapas escalón'), sum: t('parecidos pero más fáciles, de menor a mayor'), open: true, body: `<div class="maps">${list.map((r) => mapCard({ ...withHD(r.map, mk), owned: db.owned.has(r.map.md5) }, { score: r.match, label: t('parecido'), ppKey: ppKeyOf(r.map) })).join('')}</div>` })}</section>`;
    }
    if (s.last?.weak.length) html += recSections(recs(db, s.last.weak, { ...s.last.level, sp: mySp(), own: true }, [s.md5], false, null, s.last.mods), t('Para practicar'), t('según lo que te falló en el último try'), undefined, []);
    box.innerHTML = html;
  }
  function renderSnipes() {
    const box = $('#snBox'), act = snActive(), tro = snTrophies();
    if (!act.some((s) => s.id === snOpen)) snOpen = act[0]?.id ?? null;
    const cur = act.find((s) => s.id === snOpen), won = tro.find((s) => s.id === snParty);
    box.innerHTML = `${won ? `<div class="snwin"><h3>🏆 ${t('¡Snipe cumplido!')}</h3>${snTrophy(won)}</div>` : ''}
      ${act.length ? `<div class="seg sntabs">${act.map((s) => `<button type="button" class="btn${s === cur ? ' on' : ''}" data-snopen="${s.id}">🎯 ${esc(s.m.title)} <small>${snCount(s)}</small></button>`).join('')}</div>` : ''}
      ${cur ? snDetail(cur) : ''}
      ${act.length < SN_MAX ? `<section class="snnew">${act.length ? `<details class="fold" data-fold="snnew"${folds.snnew ? ' open' : ''}><summary>${icon('aim')}<span class="ft"><b>${t('Otro snipe')}</b><small>${t('buscalo acá o tocá 🎯 en cualquier mapa')}</small></span><i class="chev" aria-hidden="true"></i></summary><div class="fin">` : `<h2>${t('Elegí un mapa')} <small>${t('buscalo acá o tocá 🎯 en cualquier mapa')}</small></h2>
        <p class="muted">${t('Snipear es marcar un mapa que no te sale y no soltarlo hasta cumplir tu objetivo. Yo te voy contando los tries, qué mejoraste y dónde te trabás.')}</p>`}
        <div class="searchbar"><input id="snFind" placeholder="${t('Buscá un mapa por nombre, artista o dificultad…')}" autocomplete="off"></div><div id="snHits"></div>${act.length ? '</div></details>' : ''}</section>` : ''}
      ${tro.length ? `<section><h2>${t('Vitrina de trofeos')} <small>${t('snipes cumplidos: {n}', { n: tro.length })}</small></h2><div class="sntros">${tro.map(snTrophy).join('')}</div></section>` : ''}`;
    if (cur) { snRecs(cur); snRedo(cur).catch(() => {}); }
    const find = $('#snFind');
    let timer;
    if (find) find.oninput = () => { clearTimeout(timer); timer = setTimeout(async () => {
      const words = wordsOf(find.value), out = $('#snHits');
      if (!words.length) { out.innerHTML = ''; return; }
      const db = await loadDb().catch(() => null);
      if (!db || !out.isConnected) return;
      const hits = db.all.filter((m) => textOk(m, words)).sort((a, b) => (b.playcount ?? 0) - (a.playcount ?? 0)).slice(0, 8);
      out.innerHTML = hits.length ? `<div class="maps">${hits.map((m) => mapCard(m)).join('')}</div>` : `<div class="empty">${t('No encontré ese mapa en la base.')}</div>`;
    }, 250); };
  }
  document.addEventListener('click', async (e) => {
    const on = (a) => e.target.closest(`[data-${a}]`), cur = () => snActive().find((s) => s.id === snOpen);
    let b;
    if ((b = on('snopen'))) { snOpen = b.dataset.snopen; if (psub === 'snipe' && !$('#view-perfil').hidden) renderSnipes(); return; }
    if ((b = on('snnext'))) { const s = sn.list.find((x) => x.id === b.dataset.snnext); if (s) snNew({ ...s.m, md5: s.md5 }, SN_NEXT[s.goal], { from: s.done }); return; }
    if ((b = on('sndrop'))) {
      const s = sn.list.find((x) => x.id === b.dataset.sndrop);
      if (!s || !confirm(s.done ? t('¿Sacar este trofeo de la vitrina? No se puede deshacer.') : t('¿Dejar este snipe? Se borran sus tries.'))) return;
      sn.list = sn.list.filter((x) => x !== s); saveSn(); rpPrune().catch(() => {}); snRefresh(); return;
    }
    if ((b = on('sntry'))) { b.disabled = true; snWatch(b.dataset.snof, b.dataset.sntry).catch(() => notify(t('No pude abrir ese replay.'))).finally(() => { b.disabled = false; }); return; }
    if ((b = on('sesplay'))) { b.disabled = true; sesWatch(Number(b.dataset.sesplay), b.dataset.sesmap).catch(() => notify(t('No pude abrir ese replay.'))).finally(() => { b.disabled = false; }); return; }
    if (on('snplus')) { const s = cur(); if (s) { s.man.push(Date.now()); saveSn(); renderSnipes(); } return; }
    if (on('snminus')) { const s = cur(); if (s) { s.man.pop(); saveSn(); renderSnipes(); } return; }
    if (on('sndone')) { const s = cur(); if (s && confirm(t('¿Marcar como cumplido? Va a tu vitrina.'))) { snWin(s); renderSnipes(); } return; }
    if ((b = on('snscan'))) {
      const n = snActive().reduce((a, s) => a + s.tries.length, 0), k = sn.list.filter((s) => s.done).length;
      b.disabled = true; b.textContent = t('Buscando…'); sn.scan = 0;
      await snCatch();
      if (n === snActive().reduce((a, s) => a + s.tries.length, 0) && k === sn.list.filter((s) => s.done).length) notify(t('No encontré tries nuevos de tus snipes.'));
      snRefresh(); return;
    }
    if ((b = on('snup'))) {
      const s = cur(), f = await pickOsr();
      if (!s || !f) return;
      b.disabled = true; b.textContent = t('Analizando {x}…', { x: f.name });
      try {
        const { rep, analysis } = await readAndAnalyze(await f.arrayBuffer()), n = s.tries.length, mine = me?.username ?? card?.user?.username;
        histAdd([[rep, analysis]]);
        if (s.tries.length === n && !s.done) notify(rep.md5 !== s.md5 ? t('Ese replay es de otro mapa: {x}.', { x: analysis.map.title }) : mine && !sameName(mine, rep.player) ? t('Ese replay es de {x}, no tuyo.', { x: rep.player }) : s.tries.some((x) => x.k === histKey(rep)) ? t('Ese try ya estaba anotado.') : t('Ese replay es de antes de empezar el snipe: no cuenta como try.'), 6000);
      } catch (er) { notify(t('No pude analizar este replay: {x}', { x: er.message }), 6000); }
      snRefresh(); return;
    }
    // 🎯 en una tarjeta: elegir el objetivo. Se abre después de este clic, si no el mismo clic la cierra.
    if ((b = on('snipe'))) {
      const s = snActive().find((x) => x.md5 === b.dataset.snipe);
      if (s) { snOpen = s.id; if (location.hash === '#/perfil/snipe') { renderSnipes(); scrollTo({ top: 0 }); } else location.hash = '#/perfil/snipe'; return; }
      setTimeout(() => snPick(b, b.dataset.snipe));
    }
  });
  function snPick(btn, md5) {
    const mods = new Set();
    openMapPop(btn, `<div class="mpop-h">🎯 ${t('¿Cuál es tu objetivo?')}</div><div class="mpop-btns">
      <button data-g="pass">${t('Pasarlo')}</button><button data-g="S">${t('Sacarle S')}</button><button data-g="SS">${t('Sacarle SS')}</button></div>
      <div class="snmods"><span>${t('Pasarlo con mods')}</span>${['HD', 'HR', 'DT'].map((m) => `<button type="button" class="btn" data-gm="${m}">${m}</button>`).join('')}<button type="button" class="btn pri" data-g="mods" disabled>${t('Dale')}</button></div>
      <form class="coladd"><input maxlength="${SN_TEXT}" placeholder="${t('Otro: escribí tu objetivo')}" aria-label="${t('Otro: escribí tu objetivo')}"><button class="btn">${t('Dale')}</button></form>
      <p class="muted snrule">${t('Con NF, EZ o HT no cuenta como pasado.')}</p>`);
    const pop = $('#mpop');
    const go = async (goal, extra) => {
      closeMapPop();
      const m = await favMap(md5).catch(() => null);
      if (!m) { notify(t('No pude guardar este mapa. Probá de nuevo en un rato.'), 5000); return; }
      snNew(m, goal, extra);
    };
    pop.onclick = (e) => {
      const gm = e.target.closest('[data-gm]');
      if (gm) { const k = gm.dataset.gm; if (mods.has(k)) mods.delete(k); else mods.add(k); gm.classList.toggle('on', mods.has(k)); $('[data-g=mods]', pop).disabled = !mods.size; return; }
      const g = e.target.closest('[data-g]')?.dataset.g;
      if (g) go(g, g === 'mods' ? { mods: ['HD', 'HR', 'DT'].filter((x) => mods.has(x)).join('') } : {});
    };
    $('form', pop).onsubmit = (e) => { e.preventDefault(); const text = $('input', pop).value.trim(); if (text) go('custom', { text }); };
  }

  // ---------- sesiones: cuándo jugás, cómo rendís y cuándo conviene cortar ----------
  // Partidas guardadas: [fecha, md5, precisión, misses, mods, fail, % del mapa, estrellas sin mods]. Salen de tu carpeta de osu!
  // (app: las terminadas) y de osu! (últimas 24 h, con fails; por eso se van juntando acá).
  const PL_KEY = 'osu-coach-plays', PL_MAX = 3000, SES_OFF = 'osu-coach-seswarn-off', SES_TIP = 'osu-coach-sestip';
  let plays = null, plVer = 0, plBusy = null, sesMemo = null, sesShown = 10, sesWarned = 0, recentAt = 0;
  const playsLoad = () => (plays ??= (() => { try { const p = JSON.parse(localStorage.getItem(PL_KEY) || '[]'); return Array.isArray(p) ? p : []; } catch { return []; } })());
  // La misma partida puede venir de los dos lados con unos segundos de diferencia.
  const samePlay = (a, b, tol = 0.02) => a[1] === b[1] && a[3] === b[3] && Math.abs(a[0] - b[0]) < 18e4 && Math.abs(a[2] - b[2]) <= tol;
  function addPlays(rows) {
    const all = playsLoad(), by = new Map(), fresh = [];
    for (const p of all) { const v = by.get(p[1]); if (v) v.push(p); else by.set(p[1], [p]); }
    for (const p of rows) {
      const v = by.get(p[1]) ?? [];
      if (!p[0] || !/^[0-9a-f]{32}$/i.test(p[1]) || v.some((q) => samePlay(p, q))) continue;
      v.push(p); by.set(p[1], v); all.push(p); fresh.push(p);
    }
    if (!fresh.length) return fresh;
    all.sort((a, b) => a[0] - b[0]);
    if (all.length > PL_MAX) all.splice(0, all.length - PL_MAX);
    plVer++;
    try { localStorage.setItem(PL_KEY, JSON.stringify(all)); } catch { /* sin lugar: se usan igual hasta que cierres */ }
    snAuto(fresh);
    return fresh;
  }
  const BITS = [[1, 'NF'], [2, 'EZ'], [8, 'HD'], [16, 'HR'], [32, 'SD'], [64, 'DT'], [256, 'HT'], [1024, 'FL'], [4096, 'SO']];
  const myName = () => me?.username ?? card?.user?.username ?? null;
  // Trae lo nuevo: de la carpeta (rápido) y de osu! (como mucho cada `every` ms, para no cargar al servidor).
  function syncPlays(every = 6e4) {
    return (plBusy ??= (async () => {
      const got = [];
      let upTo = 0;
      if (state.local) {
        const have = playsLoad(), from = Number(localStorage.getItem('osu-coach-plays-at')) || 0;
        const { plays: rows = [] } = await fetch(apiUrl(`plays?since=${have.length ? from : 0}`)).then((r) => r.json()).catch(() => ({}));
        // En una compu pueden jugar varios: si no sabemos quién sos, el que más partidas tiene.
        const n = {};
        for (const r of rows) n[r[2].toLowerCase()] = (n[r[2].toLowerCase()] ?? 0) + 1;
        const who = (myName() ?? Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '').toLowerCase();
        got.push(...rows.filter((r) => r[2].toLowerCase() === who && r[3] + r[4] + r[5] + r[6] > 0).map(([d, md5, , a, b, c, x, mods]) =>
          [d, md5, Math.round((1e4 * (6 * a + 2 * b + c)) / (6 * (a + b + c + x))) / 100, x, BITS.filter(([k]) => mods & k).map(([, m]) => m).join(''), 0, 100, null]));
        if (rows.length) upTo = Math.max(...rows.map((r) => r[0]));
      }
      const id = me?.id ?? card?.user?.id ?? myName();
      if (id && Date.now() - recentAt > every) {
        recentAt = Date.now();
        const j = await fetch(apiUrl(`recent/${encodeURIComponent(id)}`)).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        if (j?.plays) {
          // El reloj de tu compu puede no coincidir con el de osu!: se corrige con las partidas que están en los dos lados.
          const mine = [...playsLoad(), ...got].filter((q) => q[0] > Date.now() - 48 * 36e5);
          const dif = j.plays.flatMap((p) => { const q = p[5] ? null : mine.find((x) => !x[5] && x[1] === p[1] && x[3] === p[3] && Math.abs(x[2] - p[2]) <= 0.02 && Math.abs(x[0] - p[0]) < 36e5); return q ? [q[0] - p[0]] : []; }).sort((a, b) => a - b);
          const skew = dif[dif.length >> 1] ?? 0;
          got.push(...j.plays.map((p) => [p[0] + skew, ...p.slice(1)]));
        }
      }
      const fresh = addPlays(got);
      if (upTo) localStorage.setItem('osu-coach-plays-at', String(upTo)); // recién ahora: si se cierra antes, se vuelven a leer
      return fresh;
    })().finally(() => { plBusy = null; }));
  }
  // Los fails que osu! registró en un mapa que estás snipeando suman como try (sin análisis: para eso hace falta el replay).
  // En la app, las partidas terminadas llegan con su replay; en la web cuentan también desde acá.
  function snAuto(rows) {
    let any = false;
    for (const [d, md5, acc, mi, mods, f, p] of rows) {
      if (!f && state.local) continue;
      const s = snActive().find((x) => x.md5 === md5);
      if (!s || d < s.start || d <= (s.from ?? 0) || s.tries.some((x) => Math.abs(x.d - d) < 18e4 && x.mi === mi)) continue;
      const i = s.man.findIndex((m) => Math.abs(m - d) < 18e4);
      if (i >= 0) s.man.splice(i, 1); // ya lo habías anotado con +1
      const c = f || mi ? '' : acc >= 100 ? 'SS' : acc >= 95 ? 'S' : '';
      const x = { k: `osu|${d}`, d, acc: r1(acc), mi, p: f ? p : 100, mods: mods || 'NM', auto: 1, ...(f && { f: 1 }), ...(c && { r: c }), x: [] };
      s.tries.push(x); s.tries.sort((a, b) => a.d - b.d);
      if (s.tries.length > SN_TRIES) s.tries.shift();
      any = true;
      if (snMet(s, x)) snWin(s, d);
    }
    if (any) { saveSn(); snRefresh(); }
  }

  // Todo junto, con estrellas y comparado con lo tuyo. Se guarda hasta que haya partidas nuevas.
  function sesData(db) {
    const h = histLoad(), key = `${plVer}|${h.length}|${db.all.length}`;
    if (sesMemo?.key === key) return sesMemo;
    const seen = new Map(), rows = [...playsLoad()];
    for (const p of rows) { const v = seen.get(p[1]); if (v) v.push(p); else seen.set(p[1], [p]); }
    const own = new Map(); // estrellas de lo que analizaste (sirve para mapas que no están en la base)
    for (const e of h) {
      if (e.md5 && e.st) own.set(`${e.md5}|${normMods(e.mods)}`, e.st);
      if (!isMe(e.p ?? '')) continue;
      const p = [e.d, e.md5, e.acc, e.mi, e.mods === 'NM' ? '' : e.mods ?? '', e.f ? 1 : 0, 100, null];
      if (!(seen.get(e.md5) ?? []).some((q) => samePlay(p, q, 0.06))) rows.push(p);
    }
    const list = rows.map(([d, md5, acc, mi, mods, f, p, st0]) => {
      const m = db.byMd5.get(md5), mk = normMods(mods), odd = /EZ|HT/.test(mods);
      const st = odd ? null : (m && mapFor(m, mk)?.stars) ?? own.get(`${md5}|${mk}`) ?? (hasDT(mk) || hasHR(mk) ? null : st0);
      return { d, md5, acc, mi, mods, f, p, st, m };
    });
    const sessions = L.splitSessions(L.ratePlays(list));
    return (sesMemo = { key, sessions, habits: L.habits(sessions), n: list.length });
  }
  const sesTitle = (p) => (p.m ? `${p.m.title} [${p.m.version}]` : t('un mapa que no está en la base'));
  function sesText(w) {
    if (!w) return '';
    if (w.id === 'repeat') return t('Jugaste {x} {n} veces seguidas y venís bajando. Cambiá de mapa o cortá 10 minutos.', { x: sesTitle(w.play), n: w.n });
    if (w.id === 'fails') return t('Fallaste {n} de tus últimos {m} mapas. Tomate un descanso o bajá un poco la dificultad.', { n: w.n, m: w.of });
    if (w.id === 'worse') return t('Tus últimos mapas salieron {x} puntos de precisión por debajo de lo tuyo. Buen momento para cortar.', { x: f1(w.drop) });
    return w.at ? t('Llevás {n} minutos. Vos solés empezar a bajar cerca de los {m}: cortá mientras venís bien.', { n: w.min, m: w.at }) : t('Llevás {n} minutos seguidos. Pará un rato: tomá agua y estirá las manos.', { n: w.min });
  }
  const sesNow = (D) => L.sessionWarning(D.sessions.at(-1), D.habits, Date.now());
  // Cartel suave (app): después de un mapa, como mucho uno cada 30 minutos.
  // En segundo plano es una notificación de Windows, y solo si recién terminaste un mapa: nunca en medio de uno.
  async function sesCheck(justPlayed = false) {
    if (state.bg && !justPlayed) return;
    if (localStorage.getItem(SES_OFF) || Date.now() - sesWarned < 30 * 6e4) return;
    const db = await loadDb().catch(() => null), w = db && sesNow(sesData(db));
    if (!w) return;
    sesWarned = Date.now();
    if (state.bg) { winDo('notify', { title: t('¿Un descanso?'), text: sesText(w) }); return; }
    $('#sesWarn')?.remove();
    document.body.insertAdjacentHTML('beforeend', `<div id="sesWarn" class="playcard seswarn" role="status"><button class="x" title="${t('Cerrar')}" aria-label="${t('Cerrar')}">✕</button>
      <small>${t('¿Un descanso?')}</small><p>${esc(sesText(w))}</p><div class="colbar"><a class="btn" href="#/perfil/sesiones">${t('Ver mi sesión')}</a><button class="linkbtn off">${t('No avisarme más')}</button></div></div>`);
    const c = $('#sesWarn');
    c.onclick = (e) => {
      if (e.target.closest('.off')) { localStorage.setItem(SES_OFF, '1'); notify(t('Listo. Lo podés volver a prender en Perfil → Sesiones.'), 5000); if (psub === 'sesiones') renderSessions(); }
      if (e.target.closest('.off,.x,a')) c.remove();
    };
    setTimeout(() => c.remove(), 30000);
  }
  // La app mira cada tanto si osu! registró algo nuevo (los fails no dejan replay): seguido si estás jugando, si no cada 15 minutos.
  function watchSessions() {
    const last = playsLoad().at(-1)?.[0] ?? 0;
    setTimeout(async () => {
      if ((await syncPlays(15e4).catch(() => [])).length) { sesCheck().catch(() => {}); sesRefresh(); }
      watchSessions();
    }, Date.now() - last < 40 * 6e4 ? 3 * 6e4 : 15 * 6e4);
  }
  const sesRefresh = () => { if (!$('#view-perfil').hidden && psub === 'sesiones') renderSessions(); };

  const sesPts = (x) => (x == null ? '—' : `${x >= 0 ? '+' : '−'}${f1(Math.abs(x))}`);
  // El replay de una partida: si es de un snipe, el guardado; si no, el de tu carpeta de osu!.
  const sesTry = (d, md5, mi) => { for (const s of sn.list) if (s.md5 === md5) { const x = s.tries.find((y) => !y.auto && y.mi === mi && Math.abs(y.d - d) < 18e4); if (x) return { s, x }; } return null; };
  async function sesWatch(d, md5) {
    const p = sesMemo?.sessions.flatMap((s) => s.plays).find((x) => x.d === d && x.md5 === md5);
    if (!p) return;
    const own = sesTry(d, md5, p.mi), bytes = own ? await rpFind(own.s, own.x) : await rpFolder(md5, p.m?.version, p);
    if (!bytes) { notify(p.f ? t('De este fail no hay replay: osu! solo me dio el resultado. La próxima guardalo con F2.') : t('No encontré el replay de esta partida en tu carpeta de osu!.'), 5000); return; }
    await rpOpen(bytes, sesTitle(p), own?.x.e, 'sesiones', t('← Volver a Sesiones'));
  }
  // Una barra por partida: para arriba, mejor que lo tuyo; para abajo, peor. Fail: rojo entero.
  const sesBars = (s, big) => `<div class="sesbars${big ? ' big' : ''}">${s.plays.slice(-60).map((p) => {
    const h = p.f ? 50 : p.r == null ? 4 : Math.max(5, (Math.min(6, Math.abs(p.r)) / 6) * 50), up = !p.f && p.r > 0;
    const tip = `${new Date(p.d).toLocaleTimeString(window.I18N.lang, { hour: '2-digit', minute: '2-digit' })} · ${sesTitle(p)}${p.st ? ` ★${f1(p.st)}` : ''}${p.mods ? ` ${p.mods}` : ''} · ${p.f ? t('fail al {p}%', { p: p.p }) : `${f1(p.acc)}% · ${p.mi}✕`}${p.r == null ? '' : ` · ${sesPts(p.r)}`}`;
    const go = state.local || sesTry(p.d, p.md5, p.mi), el = go ? 'button' : 'i';
    return `<${el}${go ? ` type="button" data-sesplay="${p.d}" data-sesmap="${esc(p.md5)}"` : ''} data-sesbar="${esc(`${p.d}|${p.md5}`)}" aria-label="${esc(tip)}"><b class="${p.f ? 'f' : p.r == null ? 'na' : up ? 'up' : 'dn'}" style="height:${h}%;${up ? 'bottom' : 'top'}:50%"></b></${el}>`;
  }).join('')}</div>`;
  // La tarjetita de una barra: el mapa, cómo te fue y sus datos (con los mods que usaste).
  function sesPop(bar) {
    $('#sesPop')?.remove();
    const [d, md5] = bar?.dataset.sesbar.split('|') ?? [], p = bar && sesMemo?.sessions.flatMap((s) => s.plays).find((x) => x.d === Number(d) && x.md5 === md5);
    if (!p) return;
    const m = p.m && (mapFor(p.m, normMods(p.mods)) ?? p.m), odd = /EZ|HT/.test(p.mods), col = p.r == null ? 'text' : p.r > 0 ? 'ok' : 'meh';
    const cell = (v, k, c = 'text') => `<span><b style="color:var(--${c})">${v}</b><small>${k}</small></span>`;
    document.body.insertAdjacentHTML('beforeend', `<div id="sesPop" class="sespop" aria-hidden="true">
      <div class="top"${p.m?.setId ? ` style="background-image:url('${cover(p.m.setId)}')"` : ''}><div class="bd">${p.st ? starBadge(p.st) : ''}${p.mods ? `<span class="tag mods">${esc(p.mods)}</span>` : ''}<time>${new Date(p.d).toLocaleTimeString(window.I18N.lang, { hour: '2-digit', minute: '2-digit' })}</time></div>
        <b class="tt">${esc(p.m?.title ?? sesTitle(p))}</b>${p.m ? `<small>${esc(p.m.artist)} · [${esc(p.m.version)}]</small>` : ''}</div>
      <div class="res">${p.f ? cell(t('Fail'), t('al {p}% del mapa', { p: p.p }), 'miss') : cell(`${f1(p.acc)}%`, t('precisión'))}${cell(p.mi, t('misses'))}${p.f ? '' : cell(sesPts(p.r), t('contra lo tuyo'), col)}</div>
      ${m && !odd ? `<div class="dat"><span>${mmss(m.length)}</span><span>${Math.round(m.bpm)} BPM</span><span>AR ${f1(m.ar)}</span><span>CS ${f1(m.cs)}</span><span>OD ${f1(m.od)}</span></div>` : ''}
      ${bar.dataset.sesplay ? `<div class="go">▶ ${matchMedia('(hover: none)').matches ? t('Tocá de nuevo para ver el replay') : t('Clic para ver el replay')}${p.f ? ` ${t('(si lo guardaste)')}` : ''}</div>` : ''}</div>`);
    const el = $('#sesPop'), b = bar.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = `${Math.max(10, Math.min(document.documentElement.clientWidth - w - 10, b.left + b.width / 2 - w / 2))}px`;
    el.style.top = `${b.bottom + 10 + h < innerHeight ? b.bottom + 10 : Math.max(10, b.top - h - 10)}px`;
    el.dataset.of = bar.dataset.sesbar;
  }
  const barOf = (e) => e.target.closest?.('[data-sesbar]');
  document.addEventListener('pointerover', (e) => { if (e.pointerType === 'touch') return; const b = barOf(e); if (b ? $('#sesPop')?.dataset.of !== b.dataset.sesbar : $('#sesPop')) sesPop(b); });
  document.addEventListener('focusin', (e) => { const b = barOf(e); if (b?.matches(':focus-visible')) sesPop(b); });
  document.addEventListener('focusout', (e) => { if (barOf(e)) sesPop(); });
  // En el celu no hay "pasar por arriba": el primer toque muestra la tarjetita y el segundo abre el replay.
  document.addEventListener('click', (e) => {
    const b = barOf(e), seen = b && $('#sesPop')?.dataset.of === b.dataset.sesbar;
    if (b && !seen && matchMedia('(hover: none)').matches) { e.stopPropagation(); sesPop(b); } else sesPop();
  }, true);
  window.addEventListener('scroll', () => sesPop(), { passive: true });
  window.addEventListener('hashchange', () => sesPop());
  const sesDur = (m) => (m >= 60 ? t('{h} h {m} min', { h: Math.floor(m / 60), m: m % 60 }) : t('{m} min', { m }));
  function sesHabits(h) {
    const total = h.bins.reduce((a, b) => a + b.n, 0), few = total < 100, rep = h.repeat[0], rep2 = h.repeat[1];
    const long = h.bins.filter((b) => b.n >= 20).at(-1), part = (p) => t({ madrugada: 'a la madrugada', mañana: 'a la mañana', tarde: 'a la tarde', noche: 'a la noche' }[p]);
    const wait = t('Todavía son pocas partidas para saberlo.');
    const box = (ic, title, text, extra = '') => `<div class="habit">${icon(ic)}<div><h4>${title}</h4><p>${text}</p>${extra}</div></div>`;
    const mx = Math.max(1, ...h.bins.filter((b) => b.n >= 20).map((b) => Math.abs(b.r)));
    const bins = few ? '' : `<div class="hbins">${h.bins.filter((b) => b.n >= 20).map((b) => `<span title="${esc(t('{n} partidas', { n: b.n }))}: ${sesPts(b.r)}"><i><b class="${b.r >= 0 ? 'up' : 'dn'}" style="height:${Math.max(4, (Math.abs(b.r) / mx) * 48)}%;${b.r >= 0 ? 'bottom' : 'top'}:50%"></b></i><small>${b.to > 1e6 ? `${b.from}+` : `${b.from}-${b.to}`}</small></span>`).join('')}</div><small class="muted">${t('minutos desde que empezaste')}</small>`;
    return `<div class="panel habits">
      ${box('tired', t('Cansancio'), few ? wait : h.tired ? t('Después de los <b>{m} minutos</b> tu precisión baja {x} puntos. Conviene cortar cerca de ahí.', { m: h.tired.min, x: f1(h.tired.drop) }) : t('No se nota que te canses: rendís parecido hasta los {m} minutos, por lo menos.', { m: long?.to > 1e6 ? long.from : long?.to ?? 0 }), bins)}
      ${box('flame', t('Entrar en calor'), few ? wait : h.warm ? t('Tus <b>2 primeros mapas</b> salen {x} puntos peor que el resto. Empezá con algo fácil antes de ir a lo tuyo.', { x: f1(h.warm.drop) }) : t('Arrancás bien desde el primer mapa: no se ve diferencia con el resto de la sesión.'))}
      ${box('clock', t('Horario'), few ? wait : h.hour ? t('Rendís mejor <b>{a}</b>: {x} puntos más que {b}.', { a: part(h.hour.best), b: part(h.hour.worst), x: f1(h.hour.diff) }) : t('No hay un horario que te rinda claramente mejor.'))}
      ${box('repeat', t('Repetir un mapa'), rep.n < 20 ? wait : rep.r > 2 * rep.se && rep.r >= 0.3 ? t('Te sirve: al 2º y 3er intento seguido sacás <b>{x} puntos más</b> que en el primero.', { x: f1(rep.r) }) + (rep2.n >= 20 ? ` ${t('Del 4º al 6º, {x} puntos.', { x: sesPts(rep2.r) })}` : '') : rep.r < -2 * rep.se ? t('No te sirve: al repetir enseguida sacás {x} puntos menos que en el primero.', { x: f1(-rep.r) }) : t('Repetir enseguida no te cambia la precisión: probá alternar con otro mapa.'))}
    </div>`;
  }
  async function renderSessions() {
    const box = $('#sesBox');
    if (!box.innerHTML) box.innerHTML = skeletonCards(2);
    const db = await loadDb().catch(() => null);
    if (!db) { box.innerHTML = `<div class="empty">${t('No pude cargar la base de mapas. Probá de nuevo en un rato.')}</div>`; return; }
    const { sessions, habits, n } = sesData(db), s = sessions.at(-1);
    const src = state.local ? (myName() ? '' : t('Buscá tu usuario en Análisis o iniciá sesión: así también cuento tus fails.'))
      : myName() ? t('En la web se anotan tus partidas de las últimas 24 horas, también los fails que osu! registre. Entrá seguido para no perderlas, o usá la app: lee las que tenés guardadas en tu compu.')
      : t('Iniciá sesión con osu! y acá aparecen tus partidas de las últimas 24 horas, con fails. La app lee todas las que tenés guardadas en tu compu.');
    // En la web, el aviso va arriba y a la vista hasta que lo cierres; después queda en la letra chica de abajo.
    const tip = s && !state.local && myName() && !localStorage.getItem(SES_TIP) ? `<div class="note sestip"><span>🌐 ${src}</span><button type="button" class="x" id="sesTipX" title="${t('Cerrar')}" aria-label="${t('Cerrar')}">✕</button></div>` : '';
    if (!s) { box.innerHTML = `${warmRow()}<div class="empty">${plBusy ? t('Leyendo tus partidas…') : `${t('Todavía no hay partidas para mostrar.')} ${src}`}</div>`; return; }
    const live = Date.now() - s.end < L.SESSION_GAP, w = live && sesNow({ sessions, habits }), day = (d) => new Date(d).toLocaleDateString(window.I18N.lang, { weekday: 'short', day: 'numeric', month: 'short' });
    const hm = (d) => new Date(d).toLocaleTimeString(window.I18N.lang, { hour: '2-digit', minute: '2-digit' });
    const row = (x) => `<div class="sesrow"><span class="when"><b>${day(x.start)}</b><small>${hm(x.start)} · ${sesDur(x.min)}</small></span><span class="n">${t('mapas: {n}', { n: x.plays.length })}${x.fails ? `<small>${t('fails: {n}', { n: x.fails })}</small>` : ''}</span>${sesBars(x)}<b class="r ${x.r > 0.3 ? 'up' : x.r < -0.3 ? 'dn' : ''}" title="${t('Puntos de precisión contra lo que solés sacar')}">${sesPts(x.r)}</b></div>`;
    const old = sessions.slice(0, -1).reverse();
    box.innerHTML = `${warmRow()}${tip}<div class="panel"><div class="farmh"><h2>${live ? t('Tu sesión de ahora') : t('Tu última sesión')} <small>${day(s.start)} · ${hm(s.start)}</small></h2></div>
        <div class="chips"><span class="chip"><b>${t('TIEMPO')}</b>${sesDur(s.min)}</span><span class="chip"><b>${t('MAPAS')}</b>${s.plays.length}</span><span class="chip"><b>${t('FAILS')}</b>${s.fails}</span><span class="chip" title="${t('Puntos de precisión contra lo que solés sacar')}"><b>${t('CONTRA LO TUYO')}</b>${sesPts(s.r)}</span></div>
        ${w ? `<div class="note snburn" style="margin-top:14px">⏸️ ${esc(sesText(w))}</div>` : ''}${sesBars(s, true)}
        <div class="legend"><span><i style="background:var(--ok)"></i>${t('mejor que lo tuyo')}</span><span><i style="background:var(--meh)"></i>${t('peor que lo tuyo')}</span><span><i style="background:var(--miss)"></i>${t('fail')}</span></div>
        <p class="muted snhow">${t('Cada barra es una partida, comparada con lo que solés sacar en mapas de estrellas parecidas.')} ${state.local ? t('Tocá una para ver el replay.') : ''} ${tip ? '' : src}</p></div>
      <section><h2>${t('Tus hábitos')} <small>${t('con {n} partidas', { n })}</small></h2>${sesHabits(habits)}</section>
      ${state.desktop ? `<label class="seswitch"><input type="checkbox" id="sesOn"${localStorage.getItem(SES_OFF) ? '' : ' checked'}> ${t('Avisarme cuando convenga cortar (como mucho cada 30 minutos)')}</label>` : ''}
      ${old.length ? `<section>${foldBox({ id: 'sesold', ico: 'chart', name: t('Sesiones anteriores'), tag: ['', old.length], open: true, body: `<div class="seslist">${old.slice(0, sesShown).map(row).join('')}</div>${old.length > sesShown ? `<div class="more"><button class="btn" id="sesMore">${t('Mostrar más')}</button></div>` : ''}` })}</section>` : ''}`;
    if (tip) $('#sesTipX').onclick = () => { try { localStorage.setItem(SES_TIP, '1'); } catch { /* sin lugar: vuelve a salir */ } renderSessions(); };
    if ($('#sesMore')) $('#sesMore').onclick = () => { sesShown += 20; renderSessions(); };
    if ($('#sesOn')) $('#sesOn').onchange = (e) => { if (e.target.checked) localStorage.removeItem(SES_OFF); else localStorage.setItem(SES_OFF, '1'); };
  }

  // ---------- tu perfil: cabecera y resumen ----------
  // La cabecera sale de la última vez que se cargó TU perfil, así aparece al toque y también sin conexión.
  const CARD_KEY = 'osu-coach-mycard', PSUBS = ['resumen', 'analisis', 'favoritos', 'snipe', 'sesiones'];
  let card = null, psub = 'resumen', seenUser = null; // seenUser: el jugador que se ve en Análisis
  try { card = JSON.parse(localStorage.getItem(CARD_KEY) || 'null'); } catch { card = null; }
  const sameName = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
  const myCard = () => (card?.user && (!me || sameName(me.username, card.user.username)) ? card : null);
  const isMe = (name) => (me?.username ? sameName(me.username, name) : sameName(myHist().me, name) || sameName(card?.user?.username, name));
  function saveCard(user, scores) {
    const pick = (o, ks) => Object.fromEntries(ks.map((k) => [k, o[k]]));
    card = { user: pick(user, ['id', 'username', 'avatar', 'cover', 'pp', 'rank', 'country', 'countryRank', 'acc', 'playcount']),
      top: scores.slice(0, 5).map((s) => ({ ...pick(s, ['artist', 'title', 'version', 'stars', 'acc', 'misses', 'pp', 'setId', 'beatmapId']), stars: playStars(s), mods: modsOf(s), md5: s.map?.md5 ?? s.md5 })) };
    try { localStorage.setItem(CARD_KEY, JSON.stringify(card)); } catch { /* sin lugar: se ve igual hasta que cierres */ }
  }
  const heroHtml = (user, top, lv = null) => `
    <div class="hero" style="margin-top:20px">
      <div class="bg" style="background-image:url('${esc(user.cover)}')"></div>
      <div class="in" style="grid-template-columns:auto 1fr auto">
        <div class="thumb" style="width:130px;border-radius:50%;background-image:url('${esc(user.avatar)}')"></div>
        <div>
          <h1>${esc(user.username)}</h1>
          <div class="chips">
            <span class="chip"><b>PP</b>${cnt(Math.round(user.pp))}</span>
            <span class="chip"><b>${t('RANK')}</b>${cnt(user.rank, 0, '#')}</span>
            <span class="chip"><b>${esc(user.country)}</b>${cnt(user.countryRank, 0, '#')}</span>
            <span class="chip"><b>${t('PRECISIÓN')}</b>${cnt(user.acc, 2, '', '%')}</span>
            <span class="chip"><b>${t('PARTIDAS')}</b>${cnt(user.playcount)}</span>
            ${lv ? `<span class="chip"><b>${t('TU NIVEL')}</b>★${f1(lv)}</span>` : ''}
          </div>
        </div>
        ${top ? `<div class="result"><div class="muted" style="font-weight:800">${t('Top play')}</div><div class="acc">${cnt(Math.round(top.pp), 0, '', 'pp')}</div><div class="combo">${esc(top.title)}</div></div>` : ''}
      </div>
    </div>`;
  function renderMine(fresh = false) {
    const c = myCard(), head = $('#uHead');
    // En Análisis, si estás mirando a otro jugador, arriba va el suyo (lo pone renderProfile).
    head.hidden = !c || (psub === 'analisis' && !!seenUser && !isMe(seenUser));
    head.innerHTML = c ? heroHtml(c.user, c.top[0], baseLevel()?.stars) : '';
    if (c && fresh) countUp(head);
    $('#uSearch').hidden = psub === 'favoritos' || psub === 'snipe' || psub === 'sesiones' || (psub === 'resumen' && !!c);
    $('#uSearch h2').hidden = !!c;
    for (const s of PSUBS) $(`#sub-${s}`).hidden = s !== psub;
    $$('#profTabs [data-psub]').forEach((a) => a.classList.toggle('on', a.dataset.psub === psub));
    showFavCount();
    if (psub === 'resumen') renderResumen();
    if (psub === 'favoritos') renderFavs();
    if (psub === 'snipe') { renderSnipes(); if (!state.db && snActive().length) loadDb().then(snRefresh).catch(() => {}); snCatch(); syncPlays().catch(() => {}); }
    if (psub === 'sesiones') { const p = syncPlays().catch(() => []); renderSessions(); p.then(() => sesRefresh()); }
  }
  // Tu BPM por estilo (src/speed.js): sale solo de tu top 100 y se puede corregir. { u, auto: { tap, jump }, man: { tap, jump } }
  const SP_KEY = 'osu-coach-bpm';
  let sp = null;
  try { sp = JSON.parse(localStorage.getItem(SP_KEY) || 'null'); } catch { sp = null; }
  const spStore = () => { try { localStorage.setItem(SP_KEY, JSON.stringify(sp)); } catch { /* sin lugar: vale hasta que cierres */ } };
  function spSave(u, auto) { if (auto) { sp = { u, auto, man: sameName(sp?.u, u) ? sp.man ?? {} : {} }; spStore(); } }
  // Lo que usan las recomendaciones. Si corregiste los saltos, se corre igual con y sin DT.
  const spUse = (auto, man = {}) => (auto ? { tap: man.tap ?? auto.tap.v, nm: auto.jump.nm, dt: auto.jump.dt, k: man.jump ? man.jump / auto.jump.v : 1 } : null);
  const mySp = () => (sp && (!me || sameName(me.username, sp.u)) ? spUse(sp.auto, sp.man) : null);
  // Si todavía no hay (nunca abriste tu Análisis con esta versión), se calcula solo al entrar a Resumen. Una vez por visita.
  let spTried = null;
  async function spAuto() {
    const u = myCard()?.user;
    if (!u || mySp() || spTried === u.username || !state.online) return;
    spTried = u.username;
    const r = await fetchOsu(`user/${encodeURIComponent(u.username)}`, () => {});
    if (!r.ok) return;
    const [{ scores }, db] = [await r.json(), await loadDb()];
    const rows = scores.map((s) => ({ m: db.byId.get(s.beatmapId) ?? db.byMd5.get(s.md5), s })).filter((x) => x.m?.style);
    if (mySp() || !sameName(myCard()?.user?.username, u.username)) return; // mientras tanto se cargó tu Análisis o cambiaste de cuenta
    spSave(u.username, L.styleBpm(rows.map(({ m, s }) => ({ bpm: m.bpm, rate: rateOf(modsOf(s)), style: m.style }))));
    fillLevel(); spShow(); spRecs();
  }
  // Una fila finita. full (Resumen): dice también de dónde sale cada número.
  function spInner(full) {
    if (!mySp()) { spAuto().catch(() => {}); return ''; }
    const lim = full && L.streamLimit(myHist().mine.map((e) => e.sr));
    const one = (k, name) => {
      const a = sp.auto[k], m = sp.man[k], v = m ?? a.v, dt = t('con DT, mapas de ~{b}', { b: Math.round((k === 'tap' ? v : bpmFor('jumps', { bpm: a.v, sp: mySp() }, 'DT')) / 1.5) });
      const from = m ? t('lo pusiste vos') : a.est ? t('estimado: hay pocos mapas así en tu top ({n})', { n: a.n }) : t('de {n} mapas de tu top', { n: a.n });
      return `<div class="spi" title="${esc(`${from} · ${dt}`)}"><span class="k">${name}</span><button type="button" data-spd="${k}:-1" aria-label="${esc(t('Bajar el BPM'))}">−</button><b>${v}</b><button type="button" data-spd="${k}:1" aria-label="${esc(t('Subir el BPM'))}">+</button>${m ? `<button type="button" class="linkb" data-spd="${k}:0">${t('volver a {b}', { b: a.v })}</button>` : ''}${full ? `<small>${from} · ${dt}</small>` : ''}</div>`;
    };
    return `<div class="spbar${full ? ' full' : ''}">${full ? '' : `<span class="spt">${t('Tu velocidad')} <small>BPM</small></span>`}${one('jump', t('Saltos'))}${one('tap', t('Streams y bursts'))}${lim ? `<p class="lim">${t('Desde los {b} BPM te vas quedando atrás ({a} de {n} streams)', { b: lim.bpm, a: lim.behind, n: lim.n })}</p>` : ''}</div>`;
  }
  const spBox = (full = false) => `<div class="spbox" data-full="${full ? 1 : ''}">${spInner(full)}</div>`;
  const spShow = () => { $$('.spbox').forEach((x) => { x.innerHTML = spInner(!!x.dataset.full); }); if (!$('#sub-resumen').hidden && !$('.spbox', $('#sub-resumen'))) renderResumen(); };
  // Cambió tu BPM: se rearman tus listas de mapas que ya están en pantalla (level.own), con los mods y las cartillas como estaban.
  function spRecs() {
    for (const sec of new Set($$('.focus[data-rec]').map((f) => f.closest('section')))) {
      const block = recBlocks[Number($('.focus', sec).dataset.rec.split(':')[0])], base = block.orig ?? block;
      if (!base.level.own) continue;
      Object.assign(base, { fresh: true }).level.sp = mySp();
      const was = $$('.focus', sec).flatMap((f, i) => (f.open ? [i] : [])), at = sec.contains(document.activeElement) && document.activeElement.dataset.spd;
      const list = recsWith(block, block.mods), box = sec.parentElement, i = [...box.children].indexOf(sec);
      if (!list.length) continue;
      list[0].block.onMods = block.onMods;
      sec.outerHTML = recSections(list, block.title, block.sub, block.emptyMsg, was);
      if (at) $(`[data-spd="${at}"]`, box.children[i])?.focus({ preventScroll: true }); // para seguir con el teclado
    }
  }
  let spTimer = null;
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-spd]');
    if (!b || !sp) return;
    const [k, d] = b.dataset.spd.split(':'), a = sp.auto[k].v, v = sp.man[k] ?? a, up = Number(d), box = b.closest('.spbox');
    const next = !up ? a : Math.max(60, Math.min(400, up > 0 ? Math.floor(v / 5) * 5 + 5 : Math.ceil(v / 5) * 5 - 5)); // de a 5, en números redondos
    if (next === a) delete sp.man[k]; else sp.man[k] = next;
    spStore(); spShow(); fillLevel();
    $(`[data-spd="${b.dataset.spd}"]`, box)?.focus({ preventScroll: true });
    clearTimeout(spTimer); spTimer = setTimeout(spRecs, 350); // si tocás varias veces seguidas, una sola vuelta
  });
  function renderResumen() {
    const c = myCard(), last = favList().reverse().slice(0, 4);
    if (favs.length && !state.db) loadDb().then(() => { if (!$('#sub-resumen').hidden) renderResumen(); }).catch(() => {});
    const row = (s) => `<tr><td class="ttl">${esc(s.artist)} - ${esc(s.title)} <span class="muted">[${esc(s.version)}]</span></td><td>${esc(s.mods.join('') || 'NM')}</td><td>${f2(s.stars)}</td>
      <td>${(s.acc * 100).toFixed(2)}%</td><td style="color:${s.misses ? 'var(--miss)' : 'var(--ok)'}">${s.misses}</td><td style="color:var(--pink);font-weight:900">${Math.round(s.pp)}</td><td>${s.md5 ? favBtn(s.md5, 'inrow') : ''}</td></tr>`;
    const act = snActive(), tro = snTrophies();
    $('#sub-resumen').innerHTML = `
      <section><div class="farmh"><h2>${t('Tus snipes')} <small>${t('los mapas que no soltás hasta cumplir')}</small></h2><a class="btn" href="#/perfil/snipe">${act.length ? t('Ver tus snipes') : t('🎯 Empezar uno')}</a></div>
        ${act.length ? `<div class="snminis">${act.map(snMini).join('')}</div>` : ''}${tro.length ? `<div class="sntros">${tro.slice(0, 3).map(snTrophy).join('')}</div>` : ''}${act.length || tro.length ? '' : `<div class="empty">${t('Marcá un mapa que no te sale y no lo sueltes hasta pasarlo.')}</div>`}</section>
      <section><div class="farmh"><h2>${t('Mapas favoritos')} <small>${t('los últimos que agregaste')}</small></h2>${favs.length ? `<a class="btn" href="#/perfil/favoritos">${t('Ver todos ({n})', { n: favs.length })}</a>` : ''}</div>
        ${last.length ? `<div class="maps">${last.map(({ m }) => mapCard(m)).join('')}</div>` : `<div class="empty">${t('Todavía no tenés favoritos. Tocá el ♡ en la tapa de cualquier mapa y aparece acá.')}</div>`}</section>
      ${mySp() ? `<section><h2>${t('Tu velocidad')} <small>${t('cada recomendación usa la suya')}</small></h2>${spBox(true)}</section>` : (spAuto().catch(() => {}), '')}
      ${c?.top.length ? `<section><div class="farmh"><h2>${t('Tus mejores jugadas')}</h2><a class="btn" href="#/perfil/analisis">${t('Ver tu análisis')}</a></div>
        <div class="panel" style="padding:8px 12px"><table class="rtab"><thead><tr><th>${t('Mapa')}</th><th>${t('Mods')}</th><th>★</th><th>${t('Precisión')}</th><th>${t('Misses')}</th><th>pp</th><th></th></tr></thead><tbody>${c.top.map(row).join('')}</tbody></table></div></section>` : ''}`;
  }

  // Previews de audio y "parecidos" desde cualquier tarjeta
  let preview = null;
  const stopPreview = () => { preview?.pause(); preview = null; $$('.play').forEach((b) => { b.textContent = '▶'; b.classList.remove('on'); }); };
  document.addEventListener('click', (e) => {
    const p = e.target.closest('.play');
    if (p) {
      const same = preview?.dataset.set === p.dataset.set;
      if (preview) { preview.pause(); $$('.play').forEach((b) => { b.textContent = '▶'; b.classList.remove('on'); }); }
      preview = null;
      if (same) return;
      preview = new Audio(`https://b.ppy.sh/preview/${p.dataset.set}.mp3`);
      preview.dataset.set = p.dataset.set; preview.volume = volume; preview.play().catch(() => {});
      preview.onended = () => { p.textContent = '▶'; p.classList.remove('on'); };
      p.textContent = '❚❚'; p.classList.add('on');
      return;
    }
    const s = e.target.closest('[data-similar]');
    if (s && s.dataset.similar) { similarState.refs = []; setSimMods(s.dataset.similarMods); location.hash = '#/parecidos'; loadDb().then((db) => { const m = db.byMd5.get(s.dataset.similar); if (m) addRef(m); }); }
    const si = e.target.closest('[data-similar-id]');
    if (si) { similarState.refs = []; setSimMods(si.dataset.similarMods); location.hash = '#/parecidos'; loadDb().then((db) => { const m = db.byId.get(Number(si.dataset.similarId)); if (m) addRef(m); else { similarState.missing = true; renderSimilar(); } }); }
  });

  // ---------- render del análisis ----------
  // ---------- aim y ritmo: siempre a la vista, aunque no llegue a ser un problema ----------
  // 1) dónde golpeás en los saltos (la flecha es la dirección del salto), 2) temprano o tarde, 3) cómo tocás en los streams.
  // ---------- cartillas: secciones que se abren y se cierran ----------
  // Cerradas ya dicen el resultado (sum y tag). Las que abrís o cerrás a mano quedan así la próxima vez.
  const ICONS = {
    wave: '<path d="M2 12c2-7 4-7 6.5 0s4.5 7 6.5 0 4-7 6.5 0"/>', hand: '<path d="M5 3l14 8-6 1.6L10 19z"/>', aim: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>', chart: '<path d="M3 20h18M6 16v-5M12 16V5M18 16v-8"/>', slider: '<circle cx="6" cy="17" r="3"/><path d="M9 17h7a4 4 0 0 0 0-8H8"/><path d="M11 6L8 9l3 3"/>',
    pause: '<path d="M9 6v12M15 6v12"/>', tired: '<rect x="3" y="8" width="15" height="8" rx="2"/><path d="M21 11v2M6.5 11v2"/>', usual: '<path d="M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5"/>',
    flame: '<path d="M12 3c.5 4 5 6 5 11a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 .8 3 2 3 1-3-1-6 1-9.5z"/>', repeat: '<path d="M4 11V9a3 3 0 0 1 3-3h12M16 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3"/>',
    music: '<circle cx="7" cy="18" r="2.5"/><circle cx="17" cy="16" r="2.5"/><path d="M9.5 18V6l10-2v12"/>', alert: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5.5M12 16v.3"/>',
  };
  const icon = (k) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONS[k] ?? ICONS.alert}</svg>`;
  const FOLD_KEY = 'osu-coach-folds';
  let folds = {};
  try { folds = JSON.parse(localStorage.getItem(FOLD_KEY) || '{}') || {}; } catch { folds = {}; }
  // id: para recordarla (sin id no se recuerda). tag: [clase, texto] · bad, mid, ok o ''.
  const foldBox = ({ id = '', ico, name, sum = '', tag = null, open = false, body, cls = '', attrs = '' }) => `<details class="fold ${cls}"${id ? ` data-fold="${id}"` : ''}${attrs}${(id && id in folds ? folds[id] : open) ? ' open' : ''}>
      <summary>${icon(ico)}<span class="ft"><b>${name}</b>${sum ? `<small>${sum}</small>` : ''}</span>${tag ? `<span class="ftag ${tag[0]}">${tag[1]}</span>` : ''}<i class="chev" aria-hidden="true"></i></summary>
      <div class="fin">${body}</div></details>`;
  document.addEventListener('click', (e) => {
    const d = e.target.closest('summary')?.parentElement;
    if (!d?.dataset.fold) return;
    folds[d.dataset.fold] = d.open ? 0 : 1; // el clic todavía no la abrió
    try { localStorage.setItem(FOLD_KEY, JSON.stringify(folds)); } catch { /* sin lugar: no se recuerda */ }
  });

  // Un stream: cada punto es un golpe (arriba tarde, abajo temprano). La línea rosa es hacia dónde te corriste.
  function streamSvg(A, s) {
    const w = (A.timing.windows?.w300 ?? 40) / (A.map.rate || 1), M = Math.max(60, w * 1.6);
    const X = (i) => 8 + (i / (s.n - 1)) * 184, Y = (v) => 40 + (Math.max(-M, Math.min(M, v)) / M) * -34, xs = s.errs.map((e, i) => [i, e]).filter(([, e]) => e != null);
    const mid = avg(xs.map((x) => x[1])), mx = avg(xs.map((x) => x[0])), k = s.drift / (s.n - 1), L0 = (i) => Y(mid + k * (i - mx));
    return `<svg viewBox="0 0 200 80" aria-hidden="true"><rect x="0" width="200" y="${Y(w).toFixed(1)}" height="${(Y(-w) - Y(w)).toFixed(1)}" rx="8" class="band"/><line x1="0" x2="200" y1="40" y2="40" class="zero"/>${xs.map(([i, e]) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(e).toFixed(1)}" r="3"${Math.abs(e) > w ? ' class="bad"' : ''}/>`).join('')}${s.off ? `<line x1="8" x2="192" y1="${L0(0).toFixed(1)}" y2="${L0(s.n - 1).toFixed(1)}" class="trend"/>` : ''}</svg>`;
  }
  // La mano contra las notas: arriba las notas, abajo en qué momento pasó tu mano por cada una (a la izquierda es antes).
  function handSvg(h) {
    const sh = Math.max(-1.15, Math.min(1.15, h.lead / h.gap)) * 32, xs = [0, 1, 2, 3, 4].map((i) => 36 + i * 32);
    return `<svg class="handsvg" viewBox="0 0 200 80" aria-hidden="true">${xs.map((x) => `<line x1="${x}" y1="24" x2="${(x + sh).toFixed(1)}" y2="58" class="trend"/>`).join('')}${xs.map((x) => `<circle cx="${x}" cy="24" r="9" class="note"/><circle cx="${(x + sh).toFixed(1)}" cy="58" r="4" class="bad"/>`).join('')}</svg>`;
  }
  const spotBtn = (at, off, svg, head, foot) => `<button type="button" class="srh${off ? ' off' : ''}" data-goto="${at}" title="${esc(t('Verlo en el replay'))}">${svg}<b>${mmss(at / 1000)}</b> <small>${head}</small><span>${foot}</span></button>`;
  function streamRhythmHtml(A) {
    const all = A.timing.streams ?? [];
    if (!all.length) return '';
    const top = [...all].sort((a, b) => b.off - a.off || Math.abs(b.drift) - Math.abs(a.drift)).slice(0, 8).sort((a, b) => a.t - b.t);
    return `<p class="muted">${t('Arriba de la línea es tarde, abajo es temprano. Tocá uno para verlo en el replay.')}</p><div class="srhg">${top.map((s) => spotBtn(s.t, s.off, streamSvg(A, s), t('{n} notas · {b} BPM', { n: s.n, b: s.bpm }),
      s.off ? t(s.drift < 0 ? 'Te adelantás {d} ms: tocás a {x} BPM' : 'Te atrasás {d} ms: tocás a {x} BPM', { d: Math.abs(s.drift), x: s.tap }) : t('Parejo'))).join('')}</div>`;
  }
  const handText = (h) => t(h.lead < 0 ? 'La mano va hasta {d} ms adelantada' : 'La mano va hasta {d} ms atrasada', { d: Math.abs(h.lead) });
  const handHtml = (H) => `<p class="muted">${t('Acá tocaste a tiempo, pero el cursor no iba con la canción. Arriba, las notas; abajo, en qué momento pasó tu mano por cada una (a la izquierda es antes). Tocá para verlo en el replay.')}</p><div class="srhg">${H.slice(0, 8).map((h) => spotBtn(h.t, true, handSvg(h), t('misses: {n}', { n: h.miss }), handText(h))).join('')}</div>`;
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-goto]'), v = state.viewer;
    if (!b || !v) return;
    v.seek(Number(b.dataset.goto) - 1500); v.play();
    $('#a-result .viewer canvas')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  function detailHtml(A) {
    const lim = (v) => Math.max(-2.3, Math.min(2.3, v));
    const dotCol = (r) => (r === 300 ? 'var(--great)' : r === 100 ? 'var(--ok)' : r === 50 ? 'var(--meh)' : 'var(--miss)');
    const pts = A.aim?.points ?? [];
    const BAD = ['bad', t('Para trabajar')], MID = ['', t('Normal')], OK = ['ok', t('Bien')];
    let aim, aimSum = '', aimTag = null;
    if (pts.length >= 8) {
      const R = 44, C = 115, mf = avg(pts.map((p) => p[0])), ms = avg(pts.map((p) => Math.abs(p[1])));
      const dots = pts.map(([f, s, r]) => `<circle cx="${(C + lim(f) * R).toFixed(1)}" cy="${(C + lim(s) * R).toFixed(1)}" r="3.2" fill="${dotCol(r)}" opacity=".75"/>`).join('');
      const pct = Math.round(Math.abs(mf) * 100);
      const msg = pct < 10 ? t('Golpeás centrado en los saltos.')
        : mf > 0 ? t('Te pasás: en promedio golpeás {p}% de un radio más allá del centro.', { p: pct })
        : t('No llegás: en promedio golpeás {p}% de un radio antes del centro.', { p: pct });
      aim = `<div class="two"><svg class="ar-aim" viewBox="0 0 230 230" role="img" aria-label="${esc(msg)}">
          <circle cx="${C}" cy="${C}" r="${R * 2}" class="ring2"/><circle cx="${C}" cy="${C}" r="${R}" class="ring"/>
          <line x1="${C - R * 2.3}" y1="${C}" x2="${C + R * 2.3}" y2="${C}" class="axis"/><line x1="${C}" y1="${C - R * 2.3}" x2="${C}" y2="${C + R * 2.3}" class="axis"/>
          ${dots}
          <circle cx="${(C + lim(mf) * R).toFixed(1)}" cy="${C}" r="7" class="mean"/>
          <path d="M${C + R * 2.05} 14 h22 m-7 -6 l7 6 l-7 6" class="arrow"/><text x="${C + R * 2.05 - 4}" y="18" class="lbl" text-anchor="end">${t('dirección del salto')}</text>
        </svg>
        <div><div class="legend"><span><i style="background:var(--great)"></i>300</span><span><i style="background:var(--ok)"></i>100</span><span><i style="background:var(--meh)"></i>50</span><span><i style="background:var(--miss)"></i>${t('miss')}</span><span><i style="background:none;border:2px solid var(--pink)"></i>${t('promedio')}</span></div>
        <p>${msg} ${t('De costado: {s}%.', { s: Math.round(ms * 100) })}</p></div></div>`;
      aimSum = pct < 10 ? t('Golpeás centrado') : t(mf > 0 ? 'Te pasás un {p}%' : 'No llegás por un {p}%', { p: pct });
      aimTag = pct < 10 ? OK : pct >= 25 ? BAD : MID;
    } else aim = `<p class="muted">${t('Este mapa casi no tiene saltos.')}</p>`;

    const errs = A.objects.map((o) => o.err).filter((e) => e != null);
    const w = A.timing.windows ?? {};
    // ancho del gráfico: lo que ocupan tus golpes (sin los 2% más lejos), con un poco de aire
    const abs = errs.map(Math.abs).sort((a, b) => a - b), W = Math.max(25, Math.min(w.w50 ?? 150, Math.round((abs[Math.floor(abs.length * 0.98)] ?? 60) * 1.25)));
    let rhythm;
    if (errs.length >= 20) {
      const B = 25, bins = Array(B).fill(0);
      for (const e of errs) bins[Math.max(0, Math.min(B - 1, Math.floor(((e + W) / (2 * W)) * B)))]++;
      const mx = Math.max(...bins), X = (ms) => 10 + ((ms + W) / (2 * W)) * 240, me = A.timing.meanError;
      const band = w.w300 ? `<rect x="${X(-w.w300)}" y="6" width="${X(w.w300) - X(-w.w300)}" height="84" class="band"/>` : '';
      const bars = bins.map((n, i) => `<rect x="${(10 + (i * 240) / B + 1).toFixed(1)}" y="${(90 - (n / mx) * 80).toFixed(1)}" width="${(240 / B - 2).toFixed(1)}" height="${((n / mx) * 80).toFixed(1)}" rx="2" class="bar"/>`).join('');
      const kinds = Object.entries(A.timing.byKind ?? {}).filter(([, g]) => g.n >= 15)
        .map(([k, g]) => [t(k), g]).map(([k, g]) => `<span class="chip ${Math.abs(g.mean) < 3 ? '' : g.mean < 0 ? 'early' : 'late'}">${esc(k.charAt(0).toUpperCase() + k.slice(1))}: ${Math.abs(g.mean) < 3 ? t('a tiempo') : t(g.mean < 0 ? '{ms} ms temprano' : '{ms} ms tarde', { ms: Math.abs(g.mean).toFixed(0) })}</span>`).join('');
      rhythm = `<div class="two"><svg class="ar-hist" viewBox="0 0 260 112" role="img" aria-label="${esc(t('Tus golpes: temprano a la izquierda, tarde a la derecha'))}">
          ${band}${bars}<line x1="${X(0)}" y1="4" x2="${X(0)}" y2="92" class="zero"/><line x1="${X(Math.max(-W, Math.min(W, me)))}" y1="4" x2="${X(Math.max(-W, Math.min(W, me)))}" y2="92" class="meanl"/>
          <text x="10" y="108" class="lbl">${t('temprano')}</text><text x="250" y="108" class="lbl" text-anchor="end">${t('tarde')}</text>
        </svg>
        <div><p>${Math.abs(me) < 2 ? t('En promedio tocás a tiempo.') : t(me < 0 ? 'En promedio tocás {ms} ms temprano.' : 'En promedio tocás {ms} ms tarde.', { ms: Math.abs(me).toFixed(1) })} UR ${f1(A.timing.unstableRate)}.</p>
        ${kinds ? `<div class="ar-chips">${kinds}</div>` : ''}</div></div>`;
    } else rhythm = `<p class="muted">${t('Pocos golpes para medir el ritmo.')}</p>`;

    const tp = A.tapping ?? {}, sh = A.timing.streamHalves ?? [];
    let streams;
    if ((tp.streamNotes ?? 0) >= 30) {
      const d = sh[0]?.n >= 15 && sh[1]?.n >= 15 ? sh[1].mean - sh[0].mean : null;
      const speed = d == null ? ['—', t('streams muy cortos para medirlo')]
        : d <= -5 ? [t('Te acelerás'), t('al final del stream tocás {ms} ms antes', { ms: Math.abs(d).toFixed(0) })]
        : d >= 5 ? [t('Te frenás'), t('al final del stream tocás {ms} ms después', { ms: d.toFixed(0) })]
        : [t('Parejo'), t('mantenés la velocidad de principio a fin')];
      const ex = Math.round((tp.extra ?? 0) * 100);
      streams = `<div class="tiles ar-tiles">
          ${A.timing.streams?.length ? '' : `<div class="tile${d != null && Math.abs(d) >= 5 ? ' warn' : ''}"><div class="k">${t('Velocidad')}</div><div class="v">${speed[0]}</div><div class="s">${speed[1]}</div></div>`}
          <div class="tile${ex >= 10 ? ' warn' : ''}"><div class="k">${t('Golpes de más')}</div><div class="v">${tp.extraPresses ?? 0}</div><div class="s">${t('{p}% de las notas de stream (overtap)', { p: ex })}</div></div>
          <div class="tile${(tp.noTap ?? 0) >= 3 ? ' warn' : ''}"><div class="k">${t('Notas sin tocar')}</div><div class="v">${tp.noTap ?? 0}</div><div class="s">${t('en los streams (undertap)')}</div></div>
        </div>`;
    } else streams = `<p class="muted">${t('Este mapa casi no tiene streams.')}</p>`;

    const ST = A.timing.streams ?? [], off = ST.filter((x) => x.off).length, H = A.timing.hand ?? [], me = A.timing.meanError;
    const bad = Object.entries(A.byKind).filter(([, g]) => g.n >= 20 && g.badRate > 0).sort((a, b) => b[1].badRate - a[1].badRate)[0];
    const list = [
      (ST.length || (tp.streamNotes ?? 0) >= 30) && { id: 'streams', ico: 'wave', name: t('Ritmo en los streams'), sum: off ? t('Te corrés del ritmo en {a} de {b}.', { a: off, b: ST.length }) : ST.length ? t('No te corrés del ritmo en ninguno.') : t('streams muy cortos para medirlo'),
        tag: off >= 2 && off >= ST.length * 0.2 ? BAD : off ? MID : ST.length ? OK : null, body: streamRhythmHtml(A) + ((tp.streamNotes ?? 0) >= 30 ? streams : '') },
      H.length && { id: 'hand', ico: 'hand', name: t('Tu mano contra la canción'), sum: handText(H.reduce((a, b) => (Math.abs(b.lead) > Math.abs(a.lead) ? b : a))), tag: BAD, body: handHtml(H) },
      pts.length >= 8 && { id: 'aim', ico: 'aim', name: t('Puntería en los saltos'), sum: aimSum, tag: aimTag, body: aim },
      errs.length >= 20 && { id: 'timing', ico: 'clock', name: t('Temprano o tarde'), sum: `${Math.abs(me) < 2 ? t('a tiempo') : t(me < 0 ? '{ms} ms temprano' : '{ms} ms tarde', { ms: Math.abs(me).toFixed(1) })} · UR ${f1(A.timing.unstableRate)}`,
        tag: A.findings.some((f) => f.id === 'offset') ? BAD : Math.abs(me) < 5 ? OK : MID, body: rhythm },
      { id: 'map', ico: 'chart', name: t('Errores a lo largo del mapa'), sum: bad ? t('Lo que más te falla: {k} ({p}%)', { k: esc(t(bad[0])), p: bad[1].badRate }) : '', tag: ['', t('misses: {n}', { n: A.simulated.misses })], body: `
        <div id="timeline" class="timeline"></div>
        <div class="legend">
          <span><i style="background:var(--ok)"></i>100</span><span><i style="background:var(--meh)"></i>50</span>
          <span><i style="background:var(--miss)"></i>${t('miss')}</span><span><i style="background:var(--break)"></i>${t('slider roto')}</span>
          <span><i style="background:#ffffff22"></i>${t('streams')}</span>
        </div>
        <div class="two even"><div><h4>${t('Por tipo de patrón')} <small>${t('% de notas con error')}</small></h4>${kindBars(A.byKind)}
          ${A.streamHalf.final.n >= 10 ? `<p class="muted">${t('En la segunda mitad de los streams largos: <b style="color:var(--miss)">{a}%</b> de errores, contra <b style="color:var(--great)">{b}%</b> en la primera.', { a: A.streamHalf.final.badRate, b: A.streamHalf.inicio.badRate })}</p>` : ''}</div>
        <div class="tiles">
          <div class="tile"><div class="k">${t('Unstable rate')}</div><div class="v">${f1(A.timing.unstableRate)}</div><div class="s">${t('qué tan parejo tocás')}</div></div>
          <div class="tile"><div class="k">${t('Error medio')}</div><div class="v">${me > 0 ? '+' : ''}${f1(me)} ms</div><div class="s">${me < 0 ? t('tocás temprano') : t('tocás tarde')}</div></div>
          <div class="tile"><div class="k">${t('Misses de aim')}</div><div class="v">${A.missKinds.aim ?? 0}/${A.simulated.misses}</div><div class="s">${t('cursor fuera del círculo')}</div></div>
          <div class="tile"><div class="k">${t('Sliders rotos')}</div><div class="v">${A.simulated.sliderBreaks}</div><div class="s">${t('tecla o cursor')}</div></div>
        </div></div>` },
    ].filter(Boolean);
    const first = list.find((x) => x.tag === BAD); // se abre sola una: la primera con un problema
    return `<section><h2>${t('Para mirar en detalle')}</h2><div class="folds">${list.map((x) => foldBox({ ...x, open: x === first })).join('')}</div></section>`;
  }

  // "Qué te falló", comparado con vos: lo que te marca en casi todos tus replays ("lo de siempre") va aparte y cerrado,
  // así arriba queda lo que esta partida tuvo distinto. Sin suficientes replays tuyos se muestra todo como antes.
  const USUAL_MIN = 8, USUAL_N = 15, USUAL_FREQ = 0.6;
  function findingsHtml(A, rep) {
    const k = rep ? histKey(rep) : null;
    const mine = rep ? histLoad().filter((e) => e.p?.toLowerCase() === rep.player?.toLowerCase() && e.k !== k).slice(-USUAL_N) : [];
    const freq = (id) => mine.filter((e) => (e.fw ?? e.w ?? []).includes(id)).length;
    const usual = mine.length >= USUAL_MIN ? A.findings.filter((f) => freq(f.id) / mine.length >= USUAL_FREQ) : [];
    const fresh = A.findings.filter((f) => !usual.includes(f));
    const real = (l) => { const x = l.find((f) => f.severity !== 'info'); return l.find((f) => f.id === 'hand-timing' && f.severity === x?.severity) ?? x; }; // la mano dice el momento y la causa: si empata, va primero
    const main = real(fresh) ?? real(usual) ?? A.findings[0]; // lo primero, lo propio de esta partida; si no hay, lo de siempre
    const rest = fresh.filter((f) => f !== main), old = usual.filter((f) => f !== main);
    const sev = { alta: ['bad', t('prioridad alta')], media: ['mid', t('prioridad media')], baja: ['', t('detalle')], info: ['', t('dato')] };
    const txt = (f, k) => esc(tr(f.tr?.[k] ?? f[k]));
    const go = (f, cls = '') => { const at = spotOf(f, A); return at == null ? '' : `<button type="button" class="btn ${cls}" data-goto="${at}">▶ ${t('Ver en {t}', { t: mmss(at / 1000) })}</button>`; };
    if (!main) return { top: `<div class="mainf good">${icon('aim')}<div class="mt"><h2>${t('¡Nada fuera de lo normal en este replay! 🎉')}</h2></div></div>`, more: '' };
    const top = `<div class="mainf">${mainArt(main, A)}<div class="mt"><span class="ftag pink">${t('Lo más importante')}</span>${usual.includes(main) ? ` <span class="ftag">${t('{a} de {b} replays', { a: freq(main.id), b: mine.length })}</span>` : ''}
      <h2>${txt(main, 'title')}</h2><p class="muted">${txt(main, 'detail')}</p>${main.tip ? `<p class="do">${txt(main, 'tip')}</p>` : ''}</div>${go(main, 'pri')}</div>`;
    const cards = rest.map((f) => foldBox({ ico: findIcon(f.id), name: txt(f, 'title'), sum: txt(f, 'detail'), tag: sev[f.severity], cls: 'ff', body: `<p>${txt(f, 'detail')}</p>${f.tip ? `<p class="do">${txt(f, 'tip')}</p>` : ''}${go(f)}` }));
    if (old.length) cards.push(foldBox({ id: 'usual', ico: 'usual', name: t('Lo de siempre ({n})', { n: old.length }), sum: t('te pasa en casi todos tus últimos {m} replays: es lo que más conviene practicar, no algo de esta partida', { m: mine.length }),
      body: `<ul class="oldf">${old.map((f) => `<li><b>${txt(f, 'title')}</b> <span class="ftag">${t('{a} de {b} replays', { a: freq(f.id), b: mine.length })}</span><p>${txt(f, 'detail')}</p>${f.tip ? `<p class="do">${txt(f, 'tip')}</p>` : ''}</li>`).join('')}</ul>` }));
    return { top, more: cards.length ? `<section><h2>${t('Qué más te falló')} <small>${t('tocá una para ver qué hacer')}</small></h2><div class="folds">${cards.join('')}</div></section>` : '' };
  }
  const FIND_ICONS = { wave: ['streams', 'stream-speed', 'bursts', 'alt', 'finger-control'], tired: ['stamina', 'endurance'], hand: ['hand-timing'], pause: ['after-break'], slider: ['sliders'], clock: ['timing-100', 'offset', 'consistency', 'rhythm-misses'],
    aim: ['jumps', 'big-jumps', 'sharp-angles', 'wide-angles', 'mid-angles', 'overaim', 'underaim', 'aim-control', 'aim-misses', 'precision'] };
  const findIcon = (id) => Object.keys(FIND_ICONS).find((k) => FIND_ICONS[k].includes(id)) ?? 'alert';
  const biggest = (l, k) => l.reduce((a, b) => (Math.abs(b[k]) > Math.abs(a[k]) ? b : a));
  const isDrift = (f, A) => f.id === 'streams' && f.tr?.detail?.[1]?.x != null && A.timing.streams?.some((s) => s.off); // "te corrés del ritmo", no "problemas en streams"
  const mainArt = (f, A) => (f.id === 'hand-timing' && A.timing.hand?.length ? `<div class="art srh">${handSvg(biggest(A.timing.hand, 'lead'))}</div>`
    : isDrift(f, A) ? `<div class="art srh">${streamSvg(A, biggest(A.timing.streams.filter((s) => s.off), 'drift'))}</div>` : icon(findIcon(f.id)));
  // En qué momento del replay se ve mejor (ms): donde más se repite en 5 segundos. null si no es de un momento.
  const SPOT_KIND = { streams: 'stream largo', stamina: 'stream largo', 'stream-speed': 'stream largo', bursts: 'burst', jumps: 'salto', 'big-jumps': 'salto grande' };
  function spotOf(f, A) {
    if (f.id === 'hand-timing') return biggest(A.timing.hand, 'lead').t;
    if (isDrift(f, A)) return biggest(A.timing.streams.filter((s) => s.off), 'drift').t;
    const kind = SPOT_KIND[f.id];
    const ts = A.objects.filter((o) => (f.id === 'sliders' ? o.sliderBreak : f.id === 'aim-misses' ? o.missKind === 'aim' : kind && o.kind === kind && o.result !== 300)).map((o) => o.t);
    let best = null, n = 0;
    ts.forEach((x, i) => { let j = i; while (ts[j + 1] <= x + 5000) j++; if (j - i + 1 > n) { n = j - i + 1; best = x; } });
    return best;
  }

  function renderAnalysis(D) {
    const A = D.analysis, sc = A.score;
    const [artist, ...rest] = A.map.title.split(' - ');
    const restS = rest.join(' - ');
    const title = restS.replace(/ \[[^\]]*\]$/, ''), version = restS.match(/\[([^\]]*)\]$/)?.[1];
    const setId = A.map.setId, fnd = findingsHtml(A, D.rep);
    $('#a-result').innerHTML = `
    <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:18px"><button type="button" class="helpbtn" id="aHelp" title="${t('Cómo funciona')}" aria-label="${t('Cómo funciona')}">?</button><button class="btn" id="aCmp">${t('⚖ Comparar con otro replay')}</button><button class="btn" id="aNew">${t('← Analizar otro replay')}</button></div>
    <div class="hero ahero" style="margin-top:10px">
      <div class="bg" style="background-image:url('${cover(setId)}')"></div>
      <div class="in">
        <div class="thumb" style="background-image:url('${cover(setId, 'list@2x')}')"></div>
        <div>
          <h1>${esc(title)}</h1>
          <div class="artist">${esc(artist)}</div>
          <div class="ver">[${esc(version)}] <small>${t('mapeado por {x}', { x: esc(A.map.mapper) })}</small></div>
          <div class="chips">
            ${starBadge(A.map.stars)}
            <span class="chip"><b>BPM</b>${A.map.bpm}</span>
            <span class="chip"><b>AR</b>${f1(A.map.ar)}</span>
            <span class="chip"><b>OD</b>${f1(A.map.od)}</span>
            <span class="chip"><b>CS</b>${f1(A.map.cs)}</span>
            <span class="chip"><b>${t('NOTAS')}</b>${A.map.objects}</span>
            <span class="tag mods">${esc(A.map.mods)}</span>
            <span class="tag client">${esc(A.client.toUpperCase())}</span>
          </div>
          ${A.map.beatmapId ? `<button class="btn simbtn" data-similar-id="${A.map.beatmapId}" data-similar-mods="${normMods(A.map.rate > 1 ? 'DT' + (A.map.mods ?? '') : A.map.mods)}">${t('🔍 Mapas parecidos')}</button>` : ''}
          ${A.md5 ? `<button class="btn simbtn" data-snipe="${esc(A.md5)}" title="${t('Snipear: marcarlo hasta cumplir tu objetivo')}">🎯 snipe</button>${favBtn(A.md5, 'inhero')}` : ''}
        </div>
        <div class="result">
          <div class="grade">${grade(sc.accuracy, sc.misses)}</div>
          <div class="acc">${(sc.accuracy * 100).toFixed(2)}%</div>
          <div class="counts">
            <span style="color:var(--great)">${sc.count300}</span><span style="color:var(--ok)">${sc.count100}</span>
            <span style="color:var(--meh)">${sc.count50}</span><span style="color:var(--miss)">${sc.misses}✕</span>
          </div>
          <div class="combo">${t('combo')} ${sc.maxCombo}x / ${sc.fullCombo}x · ${esc(sc.player)}${sc.failedAt != null ? ` · ${t('fail')}` : ''}</div>
          ${A.pp ? `<div class="pplay" title="${t('pp aproximado (puede diferir un poco del oficial)')}">≈ <b>${A.pp.pp}pp</b>${A.pp.fcPp > A.pp.pp ? t(' · con FC: {x}pp', { x: A.pp.fcPp }) : ''}${A.pp.failed ? t(' · (si lo pasabas)') : ''}</div>` : ''}
        </div>
      </div>
    </div>
    ${vsHtml(D.vs)}
    <div id="cmpBox"></div>
    ${fnd.top}

    <section>
      <h2>${t('Tu replay')} <small>${t('mirá cada error en cámara lenta')}</small></h2>
      <div class="viewer">
        <div>
          <div class="stage">
            <canvas id="cv"></canvas>
            <div class="bigplay" id="bigplay"><span>▶</span></div>
          </div>
          <div class="scrub" id="scrub"><div class="prog" id="prog"></div><div class="head" id="head"></div></div>
          <div class="controls">
            <button class="btn pri" id="pp">▶</button>
            <button class="btn" id="prevE" title="${t('Error anterior (A)')}">${t('◀ error')}</button>
            <button class="btn" id="nextE" title="${t('Error siguiente (D)')}">${t('error ▶')}</button>
            <span class="clock" id="clock">0:00</span>
            <div class="seg" id="speeds">${[0.25, 0.5, 0.75, 1].map((s) => `<button class="btn${s === 1 ? ' on' : ''}" data-s="${s}">${s}x</button>`).join('')}</div>
            <div class="skinbox">
              <button class="btn" id="skinBtn">🎨 ${t('Skin:')} <b id="skinName">${t('por defecto')}</b></button>
              <div class="menu" id="skinMenu">
                <div class="grp">${t('Tus skins de osu!')}</div>
                <div class="local" id="skinLocal"><button disabled>${t('Buscando…')}</button></div>
                <div class="grp">${t('Cargar otro')}</div>
                <button id="skinFolder">${t('📁 Elegir carpeta del skin…')}</button>
                <button id="skinOsk">${t('📦 Abrir archivo .osk…')}</button>
                <button id="skinDefault">${t('✨ Aspecto por defecto')}</button>
                <label><input type="checkbox" id="skinColors" checked> ${t('Usar colores de combo del skin')}</label>
              </div>
              <input type="file" id="skinDirInput" webkitdirectory hidden>
              <input type="file" id="skinOskInput" accept=".osk,.zip" hidden>
            </div>
            <span style="margin-left:auto;color:var(--muted);font-weight:800">🔊</span><input class="vol" id="vol" type="range" min="0" max="1" step="0.05" value="0.35">
          </div>
          <div class="hint">${t('Espacio: play/pausa · ← →: 2 segundos · A / D: error anterior / siguiente · la ✕ y la línea punteada muestran dónde tocaste')}<span id="musicHint">${D.viewer.audio ? '' : D.viewer.setId && D.viewer.audioFile ? t(' · cargando la música…') : t(' · este mapa no tiene música disponible')}</span></div>
        </div>
        <div class="side">
        <div class="errs">
          <h3>${t('Errores')}</h3>
          <div class="seg" id="efilter"><button class="btn on" data-f="miss">${t('Misses')}</button><button class="btn" data-f="meh">100 / 50</button><button class="btn" data-f="sb">${t('Sliders')}</button></div>
          <div class="list" id="elist"></div>
        </div>
        ${keysPanel(A)}
        </div>
      </div>
    </section>

    ${fnd.more}
    ${detailHtml(A)}

    ${recSections(D.sections, t('Mapas para practicar'), t('elegidos según lo que te falló, un poco más fáciles que este'))}`;

    setupCompare(D);
    $('#aHelp').onclick = () => showGuide('analizar'); firstGuide('analizar', '#aHelp');
    $('#aNew').onclick = () => { openSeq++; state.viewer?.destroy(); state.viewer = null; $('#a-result').innerHTML = ''; $('#a-start').hidden = false; };
    drawTimeline(A);
    setupViewer(D.viewer, A);
  }

  // ---------- comparar dos replays (Analizar) ----------
  // El que estás viendo contra otro (ideal: del mismo mapa). Se ordenan por fecha: antes → ahora.
  // better: 'up' (más es mejor), 'down' (menos es mejor), 'zero' (más cerca de 0 es mejor). sc: cuánto cambio "importa".
  const CMP_ROWS = [
    { id: 'acc', label: 'Precisión', get: (x) => x.A.score.accuracy * 100, fmt: (v) => `${f2(v)}%`, dfmt: (d) => f2(d), better: 'up', sc: 0.5, up: 'Mejoraste la precisión: {a} → {b}', down: 'Bajó tu precisión: {a} → {b}' },
    { id: 'miss', label: 'Misses', get: (x) => x.A.score.misses, fmt: String, dfmt: String, better: 'down', sc: 2, up: 'Menos misses: {a} → {b}', down: 'Más misses: {a} → {b}' },
    { id: 'n100', label: '100s', get: (x) => x.A.score.count100, fmt: String, dfmt: String, better: 'down', sc: 6, up: 'Menos 100s: {a} → {b}', down: 'Más 100s: {a} → {b}' },
    { id: 'n50', label: '50s', get: (x) => x.A.score.count50, fmt: String, dfmt: String, better: 'down', sc: 3, up: 'Menos 50s: {a} → {b}', down: 'Más 50s: {a} → {b}' },
    { id: 'sb', label: 'Sliders rotos', get: (x) => x.A.simulated.sliderBreaks, fmt: String, dfmt: String, better: 'down', sc: 2, up: 'Rompiste menos sliders: {a} → {b}', down: 'Se te rompieron más sliders: {a} → {b}' },
    { id: 'combo', label: 'Combo máximo', get: (x) => x.A.score.maxCombo, fmt: (v) => `${v}x`, dfmt: String, better: 'up', sc: 0, up: 'Llegaste más lejos sin cortar: combo {a} → {b}', down: 'Cortaste el combo antes: {a} → {b}' },
    { id: 'ur', label: 'Unstable rate', get: (x) => x.A.timing.unstableRate, fmt: f1, dfmt: f1, better: 'down', sc: 8, up: 'Tocás más parejo: UR {a} → {b}', down: 'Tocás menos parejo: UR {a} → {b}' },
    { id: 'me', label: 'Error medio', get: (x) => x.A.timing.meanError, fmt: (v) => `${v > 0 ? '+' : ''}${f1(v)} ms`, dfmt: f1, better: 'zero', sc: 4, up: 'Tu timing está más centrado: error medio {a} → {b}', down: 'Se te corrió el timing: error medio {a} → {b}' },
    { id: 'aim', label: 'Aim', get: (x) => x.s.aim, fmt: (v) => `${f1(v)}%`, dfmt: f1, better: 'up', sc: 3, up: 'Mejor en los saltos: {a} → {b} sin errores', down: 'Peor en los saltos: {a} → {b} sin errores' },
    { id: 'streams', label: 'Streams', get: (x) => x.s.streams, fmt: (v) => `${f1(v)}%`, dfmt: f1, better: 'up', sc: 3, up: 'Mejor en los streams: {a} → {b} sin errores', down: 'Peor en los streams: {a} → {b} sin errores' },
    { id: 'sliders', label: 'Sliders', get: (x) => x.s.sliders, fmt: (v) => `${f1(v)}%`, dfmt: f1, better: 'up', sc: 2, up: 'Sostenés mejor los sliders: {a} → {b} sin romper', down: 'Sostenés peor los sliders: {a} → {b} sin romper' },
  ];
  const cmpSide = (rep, A) => ({ rep, A, s: skillScores(A), d: +new Date(rep.score.info.date) || 0 });
  function compareHtml(cur, other) {
    const [a, b] = other.d <= cur.d ? [other, cur] : [cur, other]; // antes, ahora
    const same = a.A.md5 === b.A.md5;
    const lang = window.I18N.lang;
    const sameDay = new Date(a.d).toDateString() === new Date(b.d).toDateString();
    const when = (x) => (x.d ? new Date(x.d).toLocaleString(lang, sameDay ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', year: 'numeric' }) : '?');
    const head = (x) => `<div class="cmpwho"><b>${when(x)}</b>${x === cur ? ` <span class="tag cmpthis">${t('este')}</span>` : ''}<small>${esc(x.A.score.player)} · ${esc(x.A.map.mods)}</small></div>`;
    const rows = [], moves = [];
    for (const r of CMP_ROWS) {
      const va = r.get(a), vb = r.get(b);
      if (va == null && vb == null) continue;
      let cls = '', dTxt = '—';
      if (va != null && vb != null) {
        const d = vb - va, gain = r.better === 'up' ? d : r.better === 'down' ? -d : Math.abs(va) - Math.abs(vb);
        const sc = r.id === 'combo' ? Math.max(20, (b.A.score.fullCombo || 0) * 0.1) : r.sc;
        const k = gain / sc;
        cls = k >= 0.25 ? 'up' : k <= -0.25 ? 'down' : '';
        dTxt = d === 0 ? '=' : `${d > 0 ? '+' : '−'}${r.dfmt(Math.abs(d))}`;
        if (Math.abs(k) >= 1 && (same || r.id !== 'combo')) moves.push({ r, k, a: r.fmt(va), b: r.fmt(vb) });
      }
      rows.push(`<tr class="${cls}"><th>${esc(t(r.label))}</th><td>${va == null ? '—' : r.fmt(va)}</td><td>${vb == null ? '—' : r.fmt(vb)}</td><td class="cd">${dTxt}</td></tr>`);
    }
    moves.sort((x, y) => Math.abs(y.k) - Math.abs(x.k));
    const ups = moves.filter((m) => m.k > 0).length, downs = moves.length - ups;
    const lines = moves.slice(0, 4).map((m) => `<li class="${m.k > 0 ? 'up' : 'down'}">${m.k > 0 ? '📈' : '📉'} ${t(m.k > 0 ? m.r.up : m.r.down, { a: m.a, b: m.b })}</li>`);
    const summary = !moves.length ? t('Están muy parejos: no hay cambios grandes entre los dos.')
      : ups && !downs ? t('Vas para arriba: lo que más cambió, cambió para bien.')
      : downs && !ups ? t('Lo que más cambió, cambió para peor. Pasa: mirá qué se cayó.')
      : t('Cosas que mejoraron: {n} · que empeoraron: {m}.', { n: ups, m: downs });
    const warn = !same ? `<div class="cmpwarn">${t('Ojo: son mapas distintos. Los números se comparan igual, pero tomalo como orientativo: un mapa más difícil baja todo.')}<small>${t('Antes:')} ${esc(a.A.map.title)} · ★${f2(a.A.map.stars)}<br>${t('Ahora:')} ${esc(b.A.map.title)} · ★${f2(b.A.map.stars)}</small></div>`
      : a.A.map.mods !== b.A.map.mods ? `<div class="cmpwarn">${t('Ojo: uno es con {a} y el otro con {b}, así que no es la misma dificultad.', { a: esc(a.A.map.mods), b: esc(b.A.map.mods) })}</div>` : '';
    return `<section class="panel cmp">
      <div class="cmph"><h2>${t('Antes → Ahora')} <small>${same ? t('mismo mapa') : t('otro mapa')}</small></h2>
        <button class="btn" id="cmpOther">${t('Comparar con otro')}</button><button class="btn" id="cmpClose" title="${t('Cerrar')}">✕</button></div>
      ${warn}
      <div class="cmpgrid">
        <div class="cmpwrap"><table class="cmptab"><thead><tr><th></th><th>${head(a)}</th><th>${head(b)}</th><th>${t('Cambio')}</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
        <div class="cmpsay"><p><b>${summary}</b></p>${lines.length ? `<ul class="trends">${lines.join('')}</ul>` : ''}
          <p class="muted" style="font-size:12px">${t('Aim, Streams y Sliders: % de saltos, streams y sliders sin errores (como en Tu progreso).')}</p></div>
      </div>
    </section>`;
  }
  function setupCompare(D) {
    const box = $('#cmpBox'), btn = $('#aCmp');
    if (!box || !D.rep) { btn?.remove(); return; }
    const cur = cmpSide(D.rep, D.analysis);
    const norm = (x) => (x || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); // los nombres de archivo pierden * ? : etc.
    const key = norm(D.analysis.map.title);
    const close = () => { box.innerHTML = ''; };
    async function pick() {
      box.innerHTML = `<section class="panel cmp"><div class="cmph"><h2>${t('Comparar con otro replay')} <small>${t('ideal: del mismo mapa, para ver qué mejoró')}</small></h2><button class="btn" id="cmpClose" title="${t('Cerrar')}">✕</button></div>
        <div class="ctrlrow"><button class="btn pri" id="cmpFile">${t('Elegir archivo .osr…')}</button><input type="file" id="cmpInput" accept=".osr" hidden>
        <span class="muted" style="font-weight:700">${state.local ? t('o uno de tus últimos replays:') : t('o soltalo en este cuadro')}</span></div>
        <div class="rlist cmplist" id="cmpList"></div></section>`;
      $('#cmpClose').onclick = close;
      $('#cmpFile').onclick = () => $('#cmpInput').click();
      $('#cmpInput').onchange = async (e) => { const fl = e.target.files[0]; if (fl) run(await fl.arrayBuffer()); };
      const sec = $('.cmp', box);
      sec.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); });
      sec.addEventListener('drop', async (e) => { const fl = [...e.dataTransfer.files].find((x) => /\.osr$/i.test(x.name)); if (!fl) return; e.preventDefault(); e.stopPropagation(); run(await fl.arrayBuffer()); }, true);
      box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      if (!state.local) return;
      try {
        const { replays } = await (await fetch(apiUrl('replays?limit=40'))).json();
        // Del mismo mapa primero (el nombre del archivo trae "Artista - Título [Dificultad]").
        const items = replays.map((r) => ({ ...r, same: !!key && norm(r.name).includes(key) })).sort((x, y) => y.same - x.same || y.mtime - x.mtime);
        $('#cmpList').innerHTML = items.map((r) => { const d = new Date(r.mtime); return `<div class="ritem" data-id="${r.id}"><span class="n">${r.same ? `<span class="tag cmpthis">${t('mismo mapa')}</span> ` : ''}${esc(r.name)}</span><span class="d">${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}</span></div>`; }).join('');
        $('#cmpList').onclick = async (e) => { const it = e.target.closest('.ritem'); if (it) run(await (await fetch(apiUrl(`replay/${it.dataset.id}`))).arrayBuffer()); };
      } catch { /* sin lista: queda el botón de archivo */ }
    }
    async function run(bytes) {
      box.innerHTML = `<section class="panel cmp"><div class="loading"><div class="spin"></div>${t('Analizando el otro replay…')}</div></section>`;
      try {
        const { rep, analysis } = await readAndAnalyze(bytes);
        if (histKey(rep) === histKey(D.rep)) throw Object.assign(new Error(t('es el mismo replay que estás viendo')), { quiet: true });
        histAdd([[rep, analysis]]);
        box.innerHTML = compareHtml(cur, cmpSide(rep, analysis));
        $('#cmpClose').onclick = close;
        $('#cmpOther').onclick = pick;
      } catch (e) {
        box.innerHTML = `<section class="panel cmp"><div class="error">${t('No pude comparar: {x}', { x: esc(e.message) })}</div><p style="text-align:center"><button class="btn" id="cmpRetry">${t('Elegir otro')}</button></p></section>`;
        $('#cmpRetry').onclick = pick;
        if (!e.quiet) console.error(e);
      }
    }
    btn.onclick = () => (box.innerHTML && !$('#cmpList', box) ? box.scrollIntoView({ behavior: 'smooth', block: 'nearest' }) : pick());
  }

  // Cuánto mantenés cada tecla (solo círculos: en los sliders hay que mantener) y las veces que la dejaste de más.
  function keysPanel(A) {
    const h = A.holds;
    if (!h || h.k1.n + h.k2.n < 30) return '';
    const max = Math.max(h.k1.med, h.k2.med, 1) * 1.6;
    const bar = (k, s, c) => `<div class="kbar"><b>K${k}</b><div class="tr"><i style="width:${Math.min(100, (s.med / max) * 100)}%;background:${c}"></i></div><span>${s.n ? `${s.med} ms` : '—'}</span></div>`;
    // línea de tiempo: una rayita por toque, más alta cuanto más la mantuviste; las de más, en rojo
    const t0 = A.objects[0]?.t ?? 0, t1 = A.objects.at(-1)?.t ?? 1, W = 300, H = 46;
    const long = new Set(h.long.map((l) => l.t));
    const lines = h.marks.map(([tm, ms]) => {
      const x = (((tm - t0) / Math.max(1, t1 - t0)) * (W - 4) + 2).toFixed(1), y = (H - 2 - Math.min(H - 6, (ms / 400) * (H - 6))).toFixed(1);
      return `<line x1="${x}" x2="${x}" y1="${H - 2}" y2="${y}"${long.has(tm) ? ' class="lg"' : ''}/>`;
    }).join('');
    const cost = h.long.filter((l) => l.blocked && l.next !== 300).length;
    const next = (l) => !l.blocked ? t('no te molestó: la nota siguiente venía después')
      : l.next === 300 ? t('la nota siguiente la tocaste bien con la otra tecla')
      : `<span style="color:var(--miss)">${l.next === 0 ? t('la nota siguiente fue miss') : t('la nota siguiente fue un {r}', { r: l.next })}</span>`;
    return `<div class="keys">
      <h3>${t('Teclas')} <small>${t('cuánto las mantenés')}</small></h3>
      ${bar(1, h.k1, 'var(--pink)')}${bar(2, h.k2, '#a07bff')}
      ${h.presses ? `<div class="kov"><canvas id="kov"></canvas></div><div class="kcap">${t('en vivo con el replay: cada barra es cuánto mantuviste la tecla')}</div>` : ''}
      <svg class="ktl" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${t('cada rayita es un toque · las rojas: la mantuviste de más')}">${lines}</svg>
      <div class="kcap">${t('cada rayita es un toque · las rojas: la mantuviste de más')}</div>
      ${h.long.length ? `<div class="ksum">${t('Te quedaste apretando {n} veces', { n: h.long.length })}${cost ? ` · <span style="color:var(--miss)">${t('{n} te costaron la nota siguiente', { n: cost })}</span>` : ''}</div>
      <div class="seg" id="kfilter"><button class="btn${cost ? ' on' : ''}" data-f="cost">${t('Te hicieron errar ({n})', { n: cost })}</button><button class="btn${cost ? '' : ' on'}" data-f="all">${t('Todas ({n})', { n: h.long.length })}</button></div>
      <div class="list${cost ? ' only' : ''}" id="klist">${cost ? '' : `<div class="d kempty">${t('Ninguna te hizo errar 👌')}</div>`}${h.long.map((l) => `<div class="err${l.blocked && l.next !== 300 ? ' cost' : ''}" data-t="${l.t}"><div class="tm">${Math.floor(l.t / 60000)}:${String(Math.floor(l.t / 1000) % 60).padStart(2, '0')}</div><div><div class="w">K${l.key} · ${l.ms} ms <small>${t('(lo normal: {n})', { n: l.normal })}</small></div><div class="d">${next(l)}</div></div></div>`).join('')}</div>`
      : `<div class="ksum">${t('Nunca te quedaste apretando de más 👌')}</div>`}
    </div>`;
  }

  // "Key overlay" (como la de tosu): un carril por tecla; cada barra es un toque y su largo, cuánto la mantuviste.
  // Las barras nacen a la derecha (ahora) y corren hacia la izquierda a medida que avanza el replay.
  function keyOverlay(viewer, presses) {
    const cv = $('#kov');
    if (!cv || !presses?.length) return;
    const ctx = cv.getContext('2d'), WIN = 1200; // ms visibles
    const colors = { 1: '#ff66aa', 2: '#a07bff' };
    const draw = () => {
      if (!document.body.contains(cv)) return; // se cerró el análisis
      const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, hgt = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hgt * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, hgt);
      const now = viewer.now(), L = 34, lane = (hgt - 6) / 2, right = w - L - 2; // teclas a la derecha: las barras nacen ahí
      const xOf = (tm) => right - ((now - tm) / WIN) * (right - 4);
      // buscar el primer toque que todavía se ve (están ordenados por tiempo)
      let lo = 0, hi = presses.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (presses[m][0] < now - WIN - 3000) lo = m + 1; else hi = m; }
      const down = { 1: false, 2: false };
      for (let i = lo; i < presses.length && presses[i][0] <= now; i++) {
        const [t0, t1, k] = presses[i];
        if (t1 < now - WIN) continue;
        for (const key of k === 0 ? [1, 2] : [k]) {
          const x0 = Math.max(4, xOf(t0)), x1 = Math.min(right, xOf(Math.min(t1, now)));
          if (t1 >= now) down[key] = true;
          ctx.fillStyle = colors[key];
          ctx.fillRect(x0, 3 + (key - 1) * lane + 4, Math.max(2, x1 - x0), lane - 8);
        }
      }
      for (const key of [1, 2]) { // etiqueta de la tecla: se prende mientras está apretada
        const y = 3 + (key - 1) * lane;
        ctx.fillStyle = down[key] ? colors[key] : '#ffffff14';
        ctx.fillRect(w - L + 2, y + 2, L - 6, lane - 4);
        ctx.fillStyle = down[key] ? '#000' : '#ffffffaa';
        ctx.font = '800 12px Nunito, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(`K${key}`, w - L + 2 + (L - 6) / 2, y + lane / 2);
      }
    };
    viewer.onDraw = draw; // se dibuja junto con el visor: en pausa no gasta
    viewer.kick();
  }

  function kindBars(byKind) {
    const max = Math.max(...Object.values(byKind).map((g) => g.badRate), 1);
    return Object.entries(byKind).filter(([, g]) => g.n).map(([name, g]) => {
      const col = g.badRate >= max * 0.8 ? 'var(--miss)' : g.badRate >= max * 0.5 ? 'var(--meh)' : 'var(--great)';
      return `<div class="bar"><div>${t(name)}</div><div class="track"><div class="fill" style="width:${(g.badRate / max) * 100}%;background:${col}"></div></div><div class="n">${g.badRate}% · ${g.n}</div></div>`;
    }).join('');
  }

  const findingCard = (f) => `
    <div class="finding ${f.severity}">
      <div class="sev">${t({ alta: 'prioridad alta', media: 'prioridad media', baja: 'detalle', info: 'dato' }[f.severity])}</div>
      <h3>${esc(tr(f.tr?.title ?? f.title))}</h3><p>${esc(tr(f.tr?.detail ?? f.detail))}</p>${f.tip ? `<div class="tip">→ ${esc(tr(f.tr?.tip ?? f.tip))}</div>` : ''}
    </div>`;

  // ---------- qué te pareció cada mapa recomendado (se guarda en este navegador) ----------
  // md5 -> { k: 'played' | 'hard' | 'easy', s: estrellas del mapa, d: fecha }
  const FB_KEY = 'osu-coach-feedback';
  const LEVEL_KEY = 'osu-coach-level'; // { stars, bpm } de lo último que analizaste
  let feedback = {};
  try { feedback = JSON.parse(localStorage.getItem(FB_KEY) || '{}') || {}; } catch { feedback = {}; }
  // "Muy difícil" / "muy fácil" corren un poco las estrellas de lo que se recomienda (los últimos 20 cuentan).
  // general = true: solo las marcas sin habilidad (las que tienen habilidad ya cuentan en el nivel de esa habilidad).
  function starNudge(general = false) {
    const last = Object.values(feedback).filter((f) => f.k !== 'played' && !(general && f.f)).sort((a, b) => b.d - a.d).slice(0, 20);
    const n = last.reduce((s, f) => s + (f.k === 'easy' ? 0.12 : -0.12), 0);
    return Math.max(-0.8, Math.min(0.8, n));
  }
  // ---------- tu nivel por habilidad (se guarda solo en este dispositivo) ----------
  // Base: la mediana de estrellas de tu top 20 de osu! (medio punto menos si ese top es viejo), corregida por lo que
  // jugaste estas semanas. Cada habilidad se corre desde ahí: lo que el análisis te marca seguido baja, y tus marcas
  // ("muy fácil" / "muy difícil") y tus intentos del plan la mueven. Lo que ponés a mano manda.
  const SKL_KEY = 'osu-coach-skill-level', OLD_TOP = 180 * 864e5, RECENT = 45 * 864e5;
  let skl = {};
  try { skl = JSON.parse(localStorage.getItem(SKL_KEY) || '{}') || {}; } catch { skl = {}; }
  skl.manual ??= {}; skl.planPast ??= {};
  const saveSkl = () => { try { localStorage.setItem(SKL_KEY, JSON.stringify(skl)); } catch { /* no pasa nada */ } };
  const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const quant = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  function baseLevel() {
    if (skl.base?.stars) return { ...skl.base, from: 'manual' };
    const nm = myHist().mine.filter((e) => e.st && !/DT|NC/.test(e.mods ?? ''));
    const recent = nm.filter((e) => e.d >= Date.now() - RECENT).map((e) => e.st);
    const top = skl.top;
    if (top?.stars) {
      let stars = top.stars - (top.old ? 0.5 : 0), from = top.old ? 'top-old' : 'top';
      // Lo que jugaste estas semanas (lo más difícil que jugás seguido) acerca la base a cómo estás hoy.
      if (!hasDT(lvMods(top)) && !hasHR(lvMods(top)) && recent.length >= 5) {
        const r = quant(recent, 0.75);
        if (Math.abs(r - stars) > 0.3) { stars = (stars + r) / 2; from = 'top-recent'; }
      }
      return { stars: Math.round(stars * 100) / 100, bpm: top.bpm || 180, dt: hasDT(lvMods(top)), mods: lvMods(top), from, name: top.name };
    }
    const st = nm.slice(-20).map((e) => e.st);
    if (st.length >= 3) return { stars: median(st) - 0.25, bpm: 180, dt: false, from: 'hist' };
    let lv = null;
    try { lv = JSON.parse(localStorage.getItem(LEVEL_KEY) || 'null'); } catch { lv = null; }
    if (lv?.stars) return { stars: lv.stars, bpm: lv.bpm || 180, dt: hasDT(lvMods(lv)), mods: lvMods(lv), from: 'level' };
    return null;
  }
  // Cuánto te fue en los mapas de esa habilidad de un plan: pasarlos bien sube, fallarlos varias veces baja.
  function planTr(id, p) {
    let tr = 0;
    for (const day of p?.days ?? []) if (day.focus === id) for (const x of day.maps) {
      const ts = x.r === 'warm' ? [] : p.tries?.[x.md5] ?? [];
      if (!ts.length) continue;
      const best = Math.max(...ts.map((y) => y.acc ?? 0));
      if (best >= 95 && ts.some((y) => (y.mi ?? 99) <= 2)) tr += 0.1;
      else if (ts.length >= 3 && best < 90) tr -= 0.15;
    }
    return tr;
  }
  function skillAuto(id) {
    const parts = {};
    const last = myHist().mine.slice(-14);
    if (last.length >= 5) {
      const n = last.filter((e) => e.w?.includes(id)).length;
      // El análisis marca bastante (a veces 3 cosas en casi todos los replays): por eso pesa poco, como mucho medio punto.
      if (n / last.length >= 0.3) parts.weak = (-0.5 * n) / last.length;
    }
    const fb = Object.values(feedback).filter((f) => f.f === id && f.k !== 'played').sort((a, b) => b.d - a.d).slice(0, 10);
    if (fb.length) parts.fb = fb.reduce((s, f) => s + (f.k === 'easy' ? 0.15 : -0.15), 0);
    const pl = clampN((skl.planPast[id] ?? 0) + planTr(id, plan), -0.6, 0.6);
    if (pl) parts.plan = pl;
    return { total: clampN(Object.values(parts).reduce((s, v) => s + v, 0), -1.5, 1), parts };
  }
  // Cuántas estrellas sumarle a tu base para una habilidad (con las marcas generales también).
  const skillOffset = (id, base) => (skl.manual[id] != null ? skl.manual[id] - base : skillAuto(id).total + starNudge(true));
  const levelFromText = (lv) => {
    if (!lv) return t('Poné tus estrellas y BPM de siempre (o analizá un replay y se completan solos).');
    if (lv.from === 'manual') return t('Tu nivel lo pusiste vos en "Tu nivel por habilidad". Cambialo si querés.');
    if (lv.from === 'top') return t('Tu nivel sale de tu top de osu! ({x}). Cambialo si querés.', { x: lv.name });
    if (lv.from === 'top-old') return t('Tu nivel sale de tu top de osu! ({x}), medio punto más abajo porque esas jugadas son de hace un tiempo. Cambialo si querés.', { x: lv.name });
    if (lv.from === 'top-recent') return t('Tu nivel sale de tu top de osu! ({x}) y de lo que jugaste estas semanas. Cambialo si querés.', { x: lv.name });
    if (lv.from === 'hist') return t('Tu nivel sale de las estrellas de tus replays. Cambialo si querés.');
    return lv.dt ? t('Tu nivel sale de lo último que analizaste (con DT). Cambialo si querés.') : t('Tu nivel sale de lo último que analizaste. Cambialo si querés.');
  };
  // Cuadro "Tu nivel por habilidad" arriba de Mapas: tu nivel grande y, al abrirlo, una tarjeta por habilidad con − / +.
  let sklOpen = false;
  const PART = { weak: 'el análisis te lo marca seguido', fb: 'tus marcas', plan: 'tus intentos del plan' };
  function renderSkillLv() {
    const box = $('#skillLv');
    if (!box || !window.CoachLib) return;
    const lv = baseLevel();
    if (!lv) {
      box.innerHTML = `<div class="panel sklv"><div class="sklv-h"><div class="sklv-me"><small>${t('Tu nivel')}</small><b class="sklv-q">?</b></div>
        <div class="sklv-src">${t('Buscá tu perfil o analizá unos replays y calculo tu nivel para cada habilidad.')}</div><a class="btn pri" href="#/perfil">${t('Tu perfil')}</a></div></div>`;
      return;
    }
    const ids = SKILL_GROUPS.flatMap(([, g]) => g.filter((id) => L.FOCUS[id]));
    const sk = Object.fromEntries(ids.map((id) => [id, { val: Math.round((lv.stars + skillOffset(id, lv.stars)) * 10) / 10, auto: skillAuto(id), man: skl.manual[id] != null }]));
    const low = ids.filter((id) => sk[id].val < lv.stars - 0.05).sort((x, y) => sk[x].val - sk[y].val).slice(0, 3);
    const stepBtns = (id, inner) => `<div class="sk-mid"><button type="button" class="sk-step" data-sklv-step="${id}|-0.1" aria-label="${t('Bajar')}">−</button>${inner}<button type="button" class="sk-step" data-sklv-step="${id}|0.1" aria-label="${t('Subir')}">+</button></div>`;
    const tile = (id) => {
      const { val, auto, man } = sk[id], d = val - lv.stars;
      const sgn = (v) => `<i class="${v > 0 ? 'p' : 'n'}">${v > 0 ? '+' : '−'}${f1(Math.abs(v))}</i>`;
      const why = man ? (Math.abs(d) >= 0.05 ? sgn(d) + ' ' : '') + esc(t('lo pusiste vos'))
        : Object.entries(auto.parts).map(([k, v]) => `${sgn(v)} ${esc(t(PART[k]))}`).join(' · ') || esc(t('igual que tu nivel'));
      return `<div class="sk-tile${man ? ' man' : ''}${d < -0.05 ? ' down' : d > 0.05 ? ' up' : ''}">
        <div class="sk-top"><b>${esc(focusName(id))}</b>${man ? `<button type="button" class="sk-reset" data-sklv-auto="${id}" title="${t('Volver a automático')}">↺</button>` : ''}</div>
        ${stepBtns(id, starBadge(val))}
        <div class="sk-why">${why}</div>
      </div>`;
    };
    box.innerHTML = `<div class="panel sklv${sklOpen ? ' open' : ''}">
      <div class="sklv-h">
        <div class="sklv-me"><small>${t('Tu nivel')}${lvMods(lv) ? ' · ' + lvMods(lv) : ''}</small>${starBadge(Math.round(lv.stars * 10) / 10)}</div>
        <div class="sklv-src">${esc(levelFromText(lv))}
          ${low.length ? `<div class="sklv-low">${t('Te cuesta más:')} ${low.map((id) => `<span>${esc(focusName(id))} <b style="color:${starColor(sk[id].val)}">★${f1(sk[id].val)}</b></span>`).join('')}</div>` : ''}</div>
        <button type="button" class="btn" id="sklvToggle" aria-expanded="${sklOpen}">${sklOpen ? t('Cerrar') : t('Ajustar por habilidad')} <span class="chev">▾</span></button>
      </div>
      ${sklOpen ? `<div class="sklv-body">
        <div class="sk-base${skl.base ? ' man' : ''}"><div><b>${t('Nivel general')}</b><small>${t('el punto de partida de todas')}</small></div>
          ${stepBtns('base', starBadge(Math.round(lv.stars * 10) / 10))}${skl.base ? `<button type="button" class="sk-reset" data-sklv-auto="base" title="${t('Volver a automático')}">↺</button>` : ''}</div>
        ${SKILL_GROUPS.map(([g, gi]) => { const ok = gi.filter((id) => L.FOCUS[id]); return ok.length ? `<div class="sk-g">${t(g)}</div><div class="sk-grid">${ok.map(tile).join('')}</div>` : ''; }).join('')}
        <p class="sk-foot">${t('Las estrellas de cada habilidad se usan en "Por habilidad" y en el Plan de práctica. Con − y + la fijás a mano; ↺ la vuelve a automático.')}</p>
      </div>` : ''}
    </div>`;
    $('#sklvToggle').onclick = () => { sklOpen = !sklOpen; renderSkillLv(); };
    box.onclick = (e) => {
      const st = e.target.closest('[data-sklv-step]'), au = e.target.closest('[data-sklv-auto]');
      if (st) {
        const [id, step] = st.dataset.sklvStep.split('|');
        const cur = id === 'base' ? lv.stars : sk[id].val, v = Math.round(clampN(cur + Number(step), 0.5, 12) * 10) / 10;
        if (id === 'base') skl.base = { stars: v, bpm: lv.bpm, dt: lv.dt, mods: lvMods(lv) }; else skl.manual[id] = v;
      } else if (au) {
        if (au.dataset.sklvAuto === 'base') delete skl.base; else delete skl.manual[au.dataset.sklvAuto];
      } else return;
      saveSkl(); sklChanged();
    };
  }
  function sklChanged() { renderSkillLv(); fillLevel(); }

  const recBlocks = []; // cada lista de recomendaciones en pantalla: { db, level, exclude, sections }
  // Igual que L.recommend, pero sacando los mapas que ya marcaste y con las estrellas corridas por tu feedback.
  // ---------- mapas con DT ----------
  // La base trae las estrellas y el pp de cada mapa con DT. Lo demás se calcula: BPM ×1.5, duración ÷1.5,
  // AR y OD más altos (las ventanas de tiempo duran 1.5 veces menos) y notas por segundo ×1.5.
  const arMs = (ar) => (ar <= 5 ? 1800 - 120 * ar : 1200 - 150 * (ar - 5));
  const msAr = (ms) => (ms > 1200 ? (1800 - ms) / 120 : 5 + (1200 - ms) / 150);
  const r2 = (v) => Math.round(v * 100) / 100;
  const dtMap = (m) => ({
    ...m, nm: m, dt: true, stars: m.pp.dt.stars, bpm: m.bpm * 1.5, length: m.length / 1.5,
    ar: r2(msAr(arMs(m.ar) / 1.5)), od: r2((80 - (80 - 6 * m.od) / 1.5) / 6),
    style: { ...m.style, density: m.style.density * 1.5 },
  });
  // HR: la base trae sus estrellas y su pp SS; CS ×1.3 y AR, OD y HP ×1.4 (hasta 10). El BPM no cambia.
  const hrMap = (m) => ({
    ...m, nm: m, hr: true, stars: m.pp.hr.stars,
    cs: r2(Math.min(10, m.cs * 1.3)), ar: r2(Math.min(10, m.ar * 1.4)), od: r2(Math.min(10, m.od * 1.4)), hp: r2(Math.min(10, m.hp * 1.4)),
  });
  // HR y DT juntos: primero cambia el mapa (HR) y después lo acelera (DT). Las estrellas y el pp SS de los dos vienen en la base.
  const hrdtMap = (m) => { const h = hrMap(m), d = dtMap(h); return { ...d, nm: m, stars: m.pp.hrdt.stars }; };
  // Mods para recomendar: '' (sin mods) o los que haya de HD, DT (también NC) y HR, en ese orden: 'HD', 'DTHR', 'HDDTHR'…
  // Acepta lo viejo (true = DT) y textos como 'HDNC'.
  const normMods = (x) => {
    if (x === true) return 'DT';
    if (!x) return '';
    const s = String(x).toUpperCase();
    return (s.includes('HD') ? 'HD' : '') + (/DT|NC/.test(s) ? 'DT' : '') + (s.includes('HR') ? 'HR' : '');
  };
  const hasDT = (mk) => normMods(mk).includes('DT'), hasHR = (mk) => normMods(mk).includes('HR'), hasHD = (mk) => normMods(mk).includes('HD');
  const lvMods = (lv) => normMods(lv?.mods ?? lv?.dt);
  // HD no cambia las estrellas, pero se lee más difícil: se recomienda un poco más fácil.
  const HD_STARS = -0.3;
  const modStars = (mk) => (hasHD(mk) ? HD_STARS : 0);
  const hrShare = () => { const db = state.db; if (!db?.recDb.length) return 1; return (db.hrShare ??= db.recDb.filter((m) => m.pp?.hr?.stars).length / db.recDb.length); };
  const modTag = (m) => [m.hd && 'HD', m.dt && 'DT', m.hr && 'HR'].filter(Boolean).join('');
  const ppKeyOf = (m) => (m.dt && m.hr ? 'hrdt' : m.dt ? 'dt' : m.hr ? 'hr' : 'nm');
  // Un mapa de la base, como queda con esos mods (null si la base no trae sus estrellas con ese mod).
  function mapFor(m, mods) {
    const mk = normMods(mods);
    const b = hasDT(mk) && hasHR(mk) ? (m.pp?.hrdt?.stars ? hrdtMap(m) : null) : hasDT(mk) ? (m.pp?.dt?.stars ? dtMap(m) : null) : hasHR(mk) ? (m.pp?.hr?.stars ? hrMap(m) : null) : m;
    return b && hasHD(mk) ? { ...b, nm: b.nm ?? m, hd: true } : b;
  }
  // Base de mapas con esos mods (se arma una sola vez, la primera vez que hace falta). HD no cambia los mapas:
  // usa la misma base y la etiqueta se pone al mostrar la tarjeta (withHD). Los percentiles son los de sin mods
  // (DT y HR no cambian el orden de los mapas en cada rasgo), así no hay que recalcularlos: tardaba segundos.
  function poolFor(db, mods) {
    const mk = normMods(mods).replace('HD', '');
    if (!mk) return { recDb: db.recDb, pct: db.pct };
    db.pools ??= {};
    db.pools[mk] ??= { recDb: db.recDb.map((m) => mapFor(m, mk)).filter(Boolean), pct: db.pct };
    return db.pools[mk];
  }
  const withHD = (m, mods) => (hasHD(mods) && !m.hd ? { ...m, nm: m.nm ?? m, hd: true } : m);

  // saveLevel: recordar este nivel para prellenar "Quiero practicar:" (no cuando lo escribiste ahí mismo).
  // dt: recomendar mapas para jugar con DT (level tiene que ser tu nivel con DT: estrellas y BPM con DT).
  // personal: cada habilidad con su propio nivel (Por habilidad y el plan). Si no, todas con el mismo.
  // mods: como en normMods (true = DT, como antes): level tiene que ser tu nivel con esos mods.
  function recs(db, weak, level, exclude, saveLevel = true, filter = null, mods = '', personal = false) {
    const mk = normMods(mods);
    if (saveLevel) try { localStorage.setItem(LEVEL_KEY, JSON.stringify({ stars: level.stars, bpm: level.bpm, dt: hasDT(mk), mods: mk })); } catch { /* no pasa nada */ }
    level = { ...level, stars: level.stars + modStars(mk) };
    const ex = new Set([...exclude, ...Object.keys(feedback)]);
    const pool = poolFor(db, mk);
    const opts = { perFocus: 4, exclude: ex, owned: db.owned, pct: pool.pct, filter, tagNames: db.tagNames };
    let sections;
    if (personal || level.fingerBpm || level.sp) {
      const sets = new Set();
      sections = (personal ? weak : weak.slice(0, 4)).flatMap((w) => { // 4: lo mismo que muestra L.recommend de una
        const off = personal ? skillOffset(w.id, level.stars) : starNudge();
        const [s] = L.recommend(pool.recDb, [w], { ...level, stars: level.stars + off, bpm: bpmFor(w.id, level, mk) }, { ...opts, maxFocus: 1, excludeSets: sets });
        if (!s) return [];
        for (const x of s.maps) sets.add(x.map.setId ?? x.map.md5);
        s.nudge = off;
        return [s];
      });
    } else {
      sections = L.recommend(pool.recDb, weak, { ...level, stars: level.stars + starNudge() }, opts);
      for (const s of sections) s.nudge = starNudge();
    }
    const block = { db, weak, level, exclude, sections, filter, mods: mk, personal };
    for (const s of sections) s.block = block;
    return sections;
  }
  // Lo que depende de la velocidad de los dedos: poner DT no te hace tocar más rápido.
  const FINGER = new Set(['streams', 'stamina', 'stream-speed', 'bursts', 'finger-control', 'alt']);
  const AIM = new Set(['jumps', 'big-jumps', 'sharp-angles', 'wide-angles', 'mid-angles', 'overaim', 'underaim', 'aim-control', 'aim-misses']);
  // level.sp: el BPM de cada estilo (spUse). Los dedos no cambian con DT; los saltos sí, si en tu top hay de los dos.
  function bpmFor(id, level, mods = '') {
    const sp = level.sp;
    if (sp && FINGER.has(id)) return sp.tap;
    if (sp && AIM.has(id)) return ((hasDT(mods) ? sp.dt : sp.nm) ?? level.bpm) * sp.k;
    return level.fingerBpm && FINGER.has(id) ? level.fingerBpm : level.bpm;
  }
  // La misma lista con otros mods, a tu misma dificultad: las estrellas que jugás no cambian. El BPM sí: a iguales
  // estrellas, los mapas con DT son más rápidos. Al sacar DT se baja al BPM típico de esas estrellas; al ponerlo se sube
  // solo a mitad de camino (de 200 a ~230, no a 270), y en streams y bursts no se sube nada.
  function recsWith(cur, mods) {
    const block = cur.orig ?? cur; // siempre desde la lista original: ida y vuelta no corre el nivel
    const mk = normMods(mods), stars = block.level.stars - modStars(block.mods);
    let bpm = block.level.bpm, fingerBpm = null;
    if (hasDT(mk) !== hasDT(block.mods)) {
      const typical = (m) => { const v = poolFor(block.db, m).recDb.filter((x) => Math.abs(x.stars - stars) < 0.3).map((x) => x.bpm); return v.length >= 20 ? median(v) : 0; };
      const from = typical(block.mods), to = typical(mk);
      if (from && to) {
        const k = to / from;
        fingerBpm = Math.round(bpm * Math.min(1, k));
        bpm = Math.round(bpm * (k > 1 ? Math.sqrt(k) : k));
      }
    }
    const out = recs(block.db, block.weak, { ...block.level, stars, bpm, fingerBpm }, block.exclude, false, block.filter, mk, block.personal);
    if (out.length) out[0].block.orig = block;
    return out;
  }
  const modBtns = (attr, mk = null) => `<div class="seg modseg" role="group" aria-label="Mods">${[['nm', t('Sin mods')], ['hd', 'HD'], ['hr', 'HR'], ['dt', 'DT/NC']].map(([v, l]) => `<button type="button" class="btn${mk != null && (v === 'nm' ? !mk : mk.includes(v.toUpperCase())) ? ' on' : ''}" ${attr}="${v}">${l}</button>`).join('')}</div>`;
  const nudgeFor = (s) => (s.block?.personal ? skillOffset(s.weakness.id, s.block.level.stars) : starNudge());
  const targetText = (s) => t('apuntá a ★{s} · ~{b} BPM', { s: f1(s.target.stars), b: Math.round(s.target.bpm) }) + (hasDT(s.block?.mods) ? t(' (mapa de ~{b})', { b: Math.round(s.target.bpm / 1.5) }) : '') + (s.block?.mods ? t(' · con {m}', { m: s.block.mods }) : '') + (s.weakness.count > 1 ? t(' · te pasó en {n} replays', { n: s.weakness.count }) : '');
  const recCard = (x, mods) => mapCard({ ...withHD(x.map, mods), owned: x.owned }, { score: x.fit * 100, fb: true, ppKey: ppKeyOf(x.map), voted: x.voted });

  // opened: cuáles van abiertas (al cambiar de mods quedan como estaban).
  function recSections(sections, title, sub, emptyMsg = t('Todavía no hay mapas que encajen (la base sigue descargándose).'), opened = [0]) {
    if (!sections.length) return '';
    const block = sections[0].block, bi = recBlocks.push(block) - 1;
    Object.assign(block, { title, sub, emptyMsg }); // para volver a armarla con otros mods
    const h2 = `<h2>${title} <small>${sub}</small></h2>`;
    return `<section>${block.personal ? h2 : `<div class="farmh">${h2}${modBtns('data-recmod', block.mods)}</div>`}${block.level.own ? spBox() : ''}
      <div class="folds">${sections.map((s, si) => `
        <details class="focus fold" data-rec="${bi}:${si}"${opened.includes(si) ? ' open' : ''}>
          <summary>${icon({ streams: 'wave', sliders: 'slider' }[s.id ?? s.weakness?.id] ?? findIcon(s.weakness?.id))}<span class="ft"><b>${esc(t(s.label))}</b><small class="target">${targetText(s)}</small></span>${s.maps.length ? '' : `<span class="ftag">${t('sin mapas')}</span>`}<i class="chev" aria-hidden="true"></i></summary>
          <div class="fin">${s.maps.length ? `<div class="maps">${s.maps.map((x) => recCard(x, s.block?.mods)).join('')}</div>
            <div class="more"><button class="btn" data-more>${t('Mostrar más')}</button></div><div class="packall"><button class="linkb" data-packall>${t('+ agregar todos al pack')}</button></div>` : `<div class="empty">${block.orig ? t('No encontré mapas de tu nivel para esto con esos mods. Probá con otros.') : emptyMsg}</div>`}</div>
        </details>`).join('')}</div>
    </section>`;
  }
  // Busca n mapas más para una sección, sin repetir los que ya están en pantalla en esa lista.
  function moreFor(focusEl, n) {
    const [bi, si] = focusEl.dataset.rec.split(':').map(Number);
    const block = recBlocks[bi], s = block.sections[si];
    const shown = $$('.focus', focusEl.closest('section')).flatMap((f) => $$('.map[data-md5]', f).map((c) => cardMaps.get(c.dataset.md5)).filter(Boolean));
    const ex = new Set([...block.exclude, ...Object.keys(feedback), ...shown.map((m) => m.md5)]);
    const level = { ...block.level, stars: block.level.stars + nudgeFor(s), bpm: bpmFor(s.weakness.id, block.level, block.mods) };
    const pool = poolFor(block.db, block.mods);
    const [r] = L.recommend(pool.recDb, [s.weakness], level, { perFocus: n, maxFocus: 1, exclude: ex, excludeSets: new Set(shown.map((m) => m.setId ?? m.md5)), owned: block.db.owned, pct: pool.pct, filter: block.filter, tagNames: block.db.tagNames });
    const box = $('.maps', focusEl);
    box.insertAdjacentHTML('beforeend', r.maps.map((x) => recCard(x, block.mods)).join(''));
    if (r.maps.length < n) { const m = $('.more', focusEl); if (m) m.innerHTML = `<span class="muted">${t('No hay más mapas que encajen.')}</span>`; }
    return r.maps.length;
  }
  // ---------- ventanita de una tarjeta de mapa (tags o "⋯") ----------
  // Una sola, flotando sobre la página; recuerda de qué tarjeta salió (._card).
  // Grupos de tags de osu! ("grupo/nombre"): nombre a mostrar y color.
  const TAG_GROUPS = {
    skillset: ['Habilidad', '#ff66aa'], jumps: ['Saltos', '#ff66aa'], streams: ['Streams', '#66ccff'], tech: ['Tech', '#b388ff'],
    sliders: ['Sliders', '#b388ff'], reading: ['Lectura', '#ffcc33'], gimmick: ['Gimmick', '#ff9955'], style: ['Estilo', '#9a93a8'],
    expression: ['Expresión', '#9a93a8'], meta: ['Meta', '#9a93a8'], additions: ['Extras', '#9a93a8'], context: ['Contexto', '#9a93a8'],
  };
  function closeMapPop() { $('#mpop')?.remove(); }
  function openMapPop(anchor, html) {
    closeMapPop();
    const pop = document.createElement('div');
    pop.id = 'mpop'; pop.className = 'mpop'; pop.innerHTML = html; pop._card = anchor.closest('.map');
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left));
    const top = r.bottom + 6 + h < window.innerHeight ? r.bottom + 6 : Math.max(8, r.top - h - 6);
    Object.assign(pop.style, { left: `${left}px`, top: `${top}px` });
  }
  function tagsHtml(m) {
    const names = state.db?.tagNames ?? {}, groups = new Map();
    for (const tg of m.tags ?? []) {
      const [full, desc] = names[tg.id] ?? []; if (!full) continue;
      const [g, n] = full.includes('/') ? full.split('/') : ['other', full];
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push({ n, desc, votes: tg.votes });
    }
    if (!groups.size) return `<div class="muted">${t('Este mapa todavía no tiene tags.')}</div>`;
    return `<div class="mpop-h">${t('Tags votados por jugadores en osu!')}</div>` + [...groups].map(([g, list]) => {
      const [label, color] = TAG_GROUPS[g] ?? [g, '#9a93a8'];
      return `<div class="tg"><span class="tg-g" style="color:${color}">${esc(t(label))}</span>${list.map((x) => `<span class="tg-c" style="--c:${color}" title="${esc(x.desc)}">${esc(x.n)}<b>${x.votes}</b></span>`).join('')}</div>`;
    }).join('');
  }
  document.addEventListener('click', (e) => {
    const tb = e.target.closest('[data-tags]');
    if (tb) { const m = cardMaps.get(tb.closest('.map')?.dataset.md5); if (m) openMapPop(tb, tagsHtml(m)); return; }
    const fm = e.target.closest('[data-fbmenu]');
    if (fm) {
      openMapPop(fm, `<div class="mpop-h">${t('¿Qué te pareció?')}</div><div class="mpop-btns">
        <button data-fb="played" title="${t('No me lo recomiendes más')}">✓ ${t('ya lo jugué')}</button>
        <button data-fb="hard" title="${t('Recomendame mapas un poco más fáciles')}">${t('muy difícil')}</button>
        <button data-fb="easy" title="${t('Recomendame mapas un poco más difíciles')}">${t('muy fácil')}</button></div>`);
      return;
    }
    if (!e.target.closest('#mpop')) closeMapPop();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#mpop')) { e.mpop = true; closeMapPop(); } }); // con la ficha abierta, Escape cierra primero la ventanita
  window.addEventListener('scroll', () => { if (!$('#mpop input:focus')) closeMapPop(); }, { passive: true }); // en el celular, abrir el teclado mueve la página
  window.addEventListener('hashchange', closeMapPop);

  // ---------- ficha de un mapa (al tocar una tarjeta) ----------
  // Vista previa que se juega sola, qué entrena, si es para vos y los mismos botones de la tarjeta. Mientras está abierta
  // la dirección es #/mapa/<id> (+HR, +DT): se puede compartir, y "atrás" la cierra sin tocar lo que había abajo.
  let sheet = null, sheetGone = null, lastHash = null;
  const SHEET_RE = /^#\/mapa\/(\d{1,9})(?:\+([A-Z]{2,6}))?$/;
  const sheetColor = (s) => (s >= 7.7 ? '#8f86ff' : starColor(s)); // los más difíciles son azul casi negro: acá no se verían
  const sheetUrl = (m, mods) => `#/mapa/${m.beatmapId}${mods ? `+${mods}` : ''}`;
  // Lo que se muestra en "Qué entrena", con una explicación para quien no conoce la palabra.
  const TRAINS = {
    jumps: 'Notas separadas: mover el cursor rápido y frenar justo en cada una.',
    'big-jumps': 'Notas muy separadas: cruzar media pantalla sin perder precisión.',
    'sharp-angles': 'Ir y volver casi por el mismo lugar, como un zigzag.',
    streams: 'Muchas notas pegadas y seguidas: se tocan alternando los dos dedos.',
    bursts: 'Tandas cortitas de notas rápidas, de 3 a 7.',
    'finger-control': 'Ritmos que cambian todo el tiempo: los dedos tienen que seguirlos.',
    tech: 'Sliders raros y ritmos poco comunes: más cabeza que velocidad.',
    sliders: 'Muchos sliders, con velocidades que cambian.',
    reading: 'Muchas notas en pantalla que aparecen rápido.',
    'low-ar': 'Las notas aparecen con tiempo y se amontonan: hay que leer el orden.',
    precision: 'Círculos chicos: hay que apuntar más fino.',
  };
  // Qué tanto tiene un mapa de cada cosa: a cuántos mapas de su misma dificultad les gana (0-1).
  const fitOne = (x, q, id) => { const f = L.FOCUS[id]; if (f.when && !f.when(x)) return null; let s = 0, w = 0; for (const [k, v] of Object.entries(f.traits)) { s += v * (q[k] ?? 0); w += v; } return s / w; };
  const trainMemo = new WeakMap();
  function trainsOf(m) {
    const db = state.db, p = db?.pct.get(m);
    if (!p) return [];
    if (trainMemo.has(m)) return trainMemo.get(m);
    let near = [];
    for (let d = 0.3; near.length < 300 && d < 3; d *= 2) near = db.recDb.filter((x) => Math.abs(x.stars - m.stars) <= d && isLow(x) === isLow(m)); // los percentiles de los fáciles van aparte
    const out = Object.keys(TRAINS).map((id) => {
      const v = fitOne(m, p, id);
      if (v == null) return null;
      let n = 0, all = 0;
      for (const x of near) { const y = fitOne(x, db.pct.get(x), id); if (y != null) { all++; if (y < v) n++; } }
      return all ? { id, v: n / all } : null;
    }).filter(Boolean).sort((x, y) => y.v - x.v);
    trainMemo.set(m, out);
    return out;
  }
  // Con mods: lo que deja de cumplirse no va (con DT, un mapa de AR 8 ya no es de AR bajo).
  const trainsFor = (m, modded) => trainsOf(m).filter((x) => !L.FOCUS[x.id].when || L.FOCUS[x.id].when(modded));
  // Tus partidas de un mapa: las de tus replays analizados y las de Sesiones, sin repetir.
  function playsOf(md5) {
    const out = histLoad().filter((e) => e.md5 === md5 && isMe(e.p)).map((e) => ({ d: e.d, acc: e.acc, mi: e.mi, f: !!e.f }));
    for (const p of playsLoad()) if (p[1] === md5 && !out.some((x) => Math.abs(x.d - p[0]) < 18e4)) out.push({ d: p[0], acc: p[2], mi: p[3], f: !!p[5] });
    return out.sort((a, b) => a.d - b.d);
  }
  const setMaps = (m) => {
    const db = state.db;
    if (!db || !m.setId) return [m];
    if (db.bySetN !== db.all.length) { db.bySet = new Map(); for (const x of db.all) if (x.setId) { const l = db.bySet.get(x.setId); if (l) l.push(x); else db.bySet.set(x.setId, [x]); } db.bySetN = db.all.length; }
    const l = db.bySet.get(m.setId) ?? [];
    return (l.some((x) => x.md5 === m.md5) ? [...l] : [...l, m]).sort((a, b) => a.stars - b.stars);
  };

  function sheetHead(s, m) {
    const x = s.m, i = s.list?.indexOf(x.md5) ?? -1;
    return `<div class="sh-top">
        ${s.rnd ? `<button type="button" class="sh-ic wide" data-sh="rnd">🎲 ${t('Otro')}</button>` : s.list?.length > 1 && i >= 0 ? `<button type="button" class="sh-ic" data-sh="prev" title="${t('Mapa anterior (←)')}" aria-label="${t('Mapa anterior (←)')}"${i ? '' : ' disabled'}>‹</button><button type="button" class="sh-ic" data-sh="next" title="${t('Mapa siguiente (→)')}" aria-label="${t('Mapa siguiente (→)')}"${i < s.list.length - 1 ? '' : ' disabled'}>›</button>` : ''}
        <span class="sp"></span>${x.md5 ? favBtn(x.md5, 'sh-ic') : ''}<button type="button" class="sh-ic" data-sh="close" title="${t('Cerrar')}" aria-label="${t('Cerrar')}">✕</button></div>
      <div class="sh-tit"><h2 id="shT">${esc(x.title)}</h2>
        <div class="a">${esc(x.artist)}${x.creator ? ` · ${t('mapeado por <b>{x}</b>', { x: esc(x.creator) })}` : ''}</div>
        <div class="badges">${starBadge(m.stars)}${s.mods ? `<span class="tag mods">${s.mods}</span>` : ''}${statusTag(x)}${x.owned ? `<span class="tag owned">${t('✓ LO TENÉS')}</span>` : ''}</div></div>`;
  }
  function sheetDiffs(s) {
    const mod = (k) => { const on = s.mods.includes(k), can = on || !!mapFor(s.m, toggleMod(s.mods, k.toLowerCase())); return `<button type="button" class="btn${on ? ' on' : ''}" data-shmod="${k}" aria-pressed="${on}"${can ? '' : ` disabled title="${t('Todavía no tengo las estrellas de este mapa con {m}', { m: k })}"`}>${k}</button>`; };
    return `<div class="sh-dl">${setMaps(s.m).map((x) => { const st = (mapFor(x, s.mods) ?? x).stars, on = x.md5 === s.m.md5; return `<button type="button" class="sh-d${on ? ' on' : ''}" style="--dc:${sheetColor(st)}" data-shd="${esc(x.md5)}" aria-pressed="${on}"><i></i><b>${f2(st)}</b> ${esc(x.version)}</button>`; }).join('')}</div>
      <div class="seg sh-mods" role="group" aria-label="Mods">${mod('HR')}${mod('DT')}</div>`;
  }
  function sheetStats(s, m) {
    const x = s.m, pp = x.pp?.[ppKeyOf(m)];
    const n = (l, v, tip = '') => `<div class="sh-n"${tip ? ` title="${esc(tip)}"` : ''}><b>${v}</b><span>${l}</span></div>`;
    const g = (l, k, tip) => `<div class="sh-n g" title="${esc(tip)}"><b>${f1(m[k])}</b><span>${l}</span><i><u style="width:${Math.min(100, m[k] * 10)}%"></u>${Math.abs(m[k] - x[k]) > 0.05 ? `<s style="left:${Math.min(100, x[k] * 10)}%"></s>` : ''}</i></div>`;
    return n('BPM', Math.round(m.bpm)) + n(t('duración'), mmss(m.length))
      + g('AR', 'ar', t('Qué tan rápido aparecen las notas')) + g('CS', 'cs', t('Qué tan chicos son los círculos')) + g('OD', 'od', t('Qué tan justo hay que tocar')) + g('HP', 'hp', t('Qué tan rápido baja la vida'))
      + (pp?.ss ? n('pp SS', `≈${Math.round(pp.ss)}`, pp[98] ? t('≈{n}pp con 98%', { n: Math.round(pp[98]) }) : '') : '') + (x.playcount ? n(t('jugadas'), Intl.NumberFormat(window.I18N.lang, { notation: 'compact', maximumSignificantDigits: 3 }).format(x.playcount)) : '');
  }
  function sheetYou(s, m, tr) {
    const lv = baseLevel(), pl = playsOf(s.m.md5), lines = [];
    let gauge = '';
    if (lv?.stars) {
      const d = m.stars - lv.stars, at = Math.max(3, Math.min(97, ((d + 1.5) / 3) * 100));
      const k = d < -0.9 ? 0 : d < -0.3 ? 1 : d <= 0.3 ? 2 : d <= 0.8 ? 3 : 4;
      const say = [t('Bastante más fácil que tu nivel: sirve para calentar.'), t('Un poco más fácil que tu nivel: ideal para buscar el FC.'), t('Justo de tu nivel: acá es donde más se aprende.'),
        t('Un poco arriba de tu nivel: un buen desafío.'), t('Bastante arriba de tu nivel: guardalo para más adelante.')][k];
      gauge = `<div class="sh-lv"><div class="sh-g">${[0.6, 0.6, 0.6, 0.5, 0.7].map((w, i) => `<i class="z${i}${i === k ? ' on' : ''}" style="flex:${w}"></i>`).join('')}<u style="left:50%" title="${t('Tu nivel')}"></u><b style="left:${at}%"></b></div>
        <div class="sh-gl"><span>${t('calentar')}</span><span>${t('tu nivel ★{s}', { s: f1(r1(lv.stars)) })}</span><span>${t('desafío')}</span></div></div><p class="sh-say">${say}</p>`;
    }
    const weak = new Set(suggestFoci(myHist().mine).map((f) => f.id)), hit = tr.find((x) => x.v >= 0.65 && weak.has(x.id));
    if (hit) lines.push(`<li>🎯 ${t('Practica algo que te cuesta: <b>{x}</b>', { x: esc(focusName(hit.id)) })}</li>`);
    if (pl.length) {
      const ok = pl.filter((x) => !x.f && x.acc != null), best = ok.sort((a, b) => b.acc - a.acc)[0], last = new Date(pl.at(-1).d).toLocaleDateString(window.I18N.lang, { day: 'numeric', month: 'short', year: 'numeric' });
      lines.push(`<li>🕹️ ${t('Tus partidas: <b>{n}</b>', { n: pl.length })}${best ? ` · ${t('la mejor <b>{a}%</b> con {m}✕', { a: f1(best.acc), m: best.mi ?? 0 })}` : ` · ${t('todavía sin pasarlo')}`}</li><li>📅 ${t('La última: {d}', { d: last })}</li>`);
    } else if (lv?.stars) lines.push(`<li>✨ ${t('Todavía no lo jugaste (que yo sepa).')}</li>`);
    if (snActive().some((x) => x.md5 === s.m.md5)) lines.push(`<li>🔫 ${t('Lo estás snipeando.')}</li>`);
    if (!gauge) lines.unshift(`<li>${t('Cargá tu perfil o analizá un replay y acá te digo si este mapa es para vos.')} <a class="link" href="#/perfil">${t('Ir a Tu perfil')}</a></li>`);
    return `<h3>${t('Para vos')}</h3>${gauge}<ul>${lines.join('')}</ul>`;
  }
  function sheetTrains(s, tr) {
    if (!state.db) return `<h3>${t('Qué entrena')}</h3><p class="muted">${t('Cargando la base de mapas…')}</p>`;
    if (!tr.length) return '';
    const word = (v) => (v >= 0.85 ? t('muchísimo') : v >= 0.65 ? t('mucho') : v >= 0.4 ? t('algo') : t('poco'));
    const top = tr.slice(0, 5), on = top.find((x) => x.id === s.tip) ?? top[0];
    return `<h3>${t('Qué entrena')}</h3><div class="sh-tr">${top.map((x, i) => `<button type="button" class="sh-b${x === on ? ' on' : ''}" data-shtip="${x.id}" title="${t('Más que el {p}% de los mapas de su dificultad', { p: Math.min(99, Math.round(x.v * 100)) })}"><span>${esc(focusName(x.id))}</span><i><u style="--w:${Math.max(3, x.v * 100)}%;--i:${i}"></u></i><em>${word(x.v)}</em></button>`).join('')}</div>
      <p class="sh-tip">${top[0].v < 0.4 && !s.tip ? t('Es un mapa parejo: no aprieta en nada puntual. Bueno para tomar ritmo.') : `<b>${esc(focusName(on.id))}:</b> ${t(TRAINS[on.id])}`}</p>`;
  }
  function sheetFoot(s) {
    const { md5, setId, beatmapId: id } = s.m;
    return `${setId ? `<a class="btn pri" href="${mirror(setId)}" title="${t('Descarga desde osu.direct (sin iniciar sesión)')}">⬇ .osz</a>` : ''}
      ${id ? `<a class="btn" href="https://osu.ppy.sh/b/${id}" target="_blank" rel="noopener">${t('abrir en osu!')}</a><a class="btn" href="osu://b/${id}" title="${t('Requiere osu!supporter')}">osu!direct</a>` : ''}
      <button type="button" class="btn" data-similar="${esc(md5)}" data-similar-mods="${s.mods}">${t('parecidos')}</button>
      ${setId ? `<button type="button" class="btn" data-pack="${esc(md5)}">${packHas(s.m) ? t('✓ en el pack') : t('+ pack')}</button>` : ''}
      <button type="button" class="btn" data-snipe="${esc(md5)}">🎯 snipe</button>
      ${id ? `<button type="button" class="btn" data-sh="share">🔗 ${t('Compartir')}</button>` : ''}`;
  }
  // Redibuja todo menos la vista previa (así no se corta al cambiar de sección o cuando llega la base).
  function drawSheet() {
    const s = sheet, m = mapFor(s.m, s.mods) ?? s.m, tr = trainsFor(s.m, m), $s = (q) => $(q, s.el);
    $s('.sheet').style.setProperty('--sc', sheetColor(m.stars));
    $s('.sh-head').innerHTML = `<div class="sh-cv" style="background-image:url('${cover(s.m.setId, 'cover@2x')}')"></div>${sheetHead(s, m)}`;
    $s('.sh-diffs').innerHTML = sheetDiffs(s);
    $s('.sh-stats').innerHTML = sheetStats(s, m);
    $s('.sh-you').innerHTML = sheetYou(s, m, tr);
    const box = $s('.sh-trains'), was = [...box.querySelectorAll('u')].length;
    box.innerHTML = sheetTrains(s, tr); box.hidden = !box.innerHTML; box.classList.toggle('still', was > 0 && s.drawn === s.m.md5);
    const tg = $s('.sh-tags'); tg.innerHTML = s.m.tags?.length && state.db ? tagsHtml(s.m) : ''; tg.hidden = !tg.innerHTML;
    $s('.sh-foot').innerHTML = sheetFoot(s);
    $s('.sh-poster').style.backgroundImage = `url('${cover(s.m.setId, 'card@2x')}')`;
    // Con otros mods los parecidos son otros: se quedan a la vista, apagados, hasta que están los nuevos.
    const like = `${s.m.md5}|${s.mods}`, lb = $s('.sh-like');
    if (s.like !== like) { if (s.drawn !== s.m.md5) lb.hidden = true; lb.classList.add('old'); s.like = like; clearTimeout(s.likeT); s.likeT = setTimeout(() => sheetLike(s), s.drawn === s.m.md5 ? 30 : 350); }
    s.drawn = s.m.md5;
    const on = $s('.sh-d.on'), row = $s('.sh-dl');
    if (on) row.scrollLeft = on.offsetLeft - row.clientWidth / 2 + on.offsetWidth / 2;
  }
  // Tres mapas que, con los mods elegidos, se juegan parecido y son más o menos igual de difíciles, para seguir mirando.
  function sheetLike(s) {
    const db = state.db, m = s.m;
    if (sheet !== s || !db?.pct.has(m)) return;
    const M = mapFor(m, s.mods) ?? m, k = ppKeyOf(M), st = (x) => (k === 'nm' ? x.stars : x.pp?.[k]?.stars);
    let near = [];
    for (let d = 0.5; near.length < 30 && d <= 4; d *= 2) near = db.recDb.filter((x) => Math.abs(st(x) - M.stars) <= d && x.setId !== m.setId);
    near = near.map((x) => mapFor(x, s.mods)).filter(Boolean);
    db.scales ??= L.buildScales(db.main);
    const list = L.findSimilar(near, L.averageVector([M]), { limit: 3, scales: db.scales }), box = $('.sh-like', s.el);
    box.classList.remove('old');
    if (!list.length) { box.hidden = true; return; }
    for (const { map } of list) if (!cardMaps.has(map.md5)) cardMaps.set(map.md5, map.nm ?? map);
    box.innerHTML = `<h3>${t('Se juegan parecido')}${s.mods ? ` <small>${t('con {m}', { m: s.mods })}</small>` : ''}</h3>${list.map(({ map: x }) => `<button type="button" class="sh-sim" data-shsim="${esc(x.md5)}"><i style="background-image:url('${cover(x.setId, 'list')}')"></i><span><b>${esc(x.title)}</b><small>${esc(x.artist)} · [${esc(x.version)}]</small></span>${starBadge(x.stars)}</button>`).join('')}`;
    box.hidden = false;
  }
  // La tapa de la tarjeta "crece" hasta ser la de la ficha, en los navegadores que lo saben hacer.
  function morph(from, change) {
    if (!document.startViewTransition || !from?.isConnected || document.documentElement.classList.contains('lite') || matchMedia('(prefers-reduced-motion: reduce)').matches) { change(); return; }
    from.style.viewTransitionName = 'mapcv';
    const tr = document.startViewTransition(() => { from.style.viewTransitionName = ''; change(); const cv = $('#sheet .sh-cv'); if (cv) cv.style.viewTransitionName = 'mapcv'; });
    tr.finished.finally(() => { const cv = $('#sheet .sh-cv'); if (cv) cv.style.viewTransitionName = ''; });
  }
  // md5s: los mapas de la misma lista, para pasar de uno a otro con ‹ ›.
  function openSheet(map, { mods = '', list = null, from = null, push = true, rnd = false } = {}) {
    const m = state.db?.byMd5.get(map.md5) ?? map.nm ?? map;
    if (!m?.md5) return;
    if (!cardMaps.has(m.md5)) cardMaps.set(m.md5, m);
    mods = mapFor(m, mods) ? normMods(mods).replace('HD', '') : '';
    closeMapPop(); stopPreview(); state.viewer?.pause();
    if (sheet) { sheetGo(m, mods); sheet.list = list ?? sheet.list; sheet.rnd = rnd; drawSheet(); return; }
    const s = { m, mods, list, rnd, under: lastHash ?? '#/perfil', pushed: false, back: document.activeElement, from };
    if (push && m.beatmapId) try { s.under = location.hash; history.pushState(null, '', sheetUrl(m, mods)); s.pushed = true; } catch { /* sin historial: se cierra con la ✕ */ }
    morph(from, () => {
      const root = document.documentElement;
      root.style.setProperty('--sbw', `${innerWidth - root.clientWidth}px`); root.classList.add('sheet-on');
      document.body.insertAdjacentHTML('beforeend', `<div id="sheet" class="sheet-bg"><article class="sheet" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="shT">
        <header class="sh-head"></header>
        <div class="sh-body"><div class="sh-l"><div class="sh-diffs"></div><div class="sh-stats"></div>
            <div class="sh-pv"><div class="sh-stage"><div class="sh-poster"></div><button type="button" class="sh-big" data-sh="play" aria-label="${t('Vista previa del mapa')}"><span>▶</span><em>${t('Vista previa')}</em></button><div class="spin"></div></div>
              <div class="sh-bar off" title="${t('Dónde aprieta el mapa: tocá para ir a esa parte')}"></div>
              <div class="sh-ctl"></div></div></div>
          <aside class="sh-r"><section class="sh-you"></section><section class="sh-trains"></section><section class="sh-tags"></section><section class="sh-like" hidden></section></aside></div>
        <footer class="sh-foot"></footer></article></div>`);
      sheet = Object.assign(s, { el: $('#sheet') });
      drawSheet(); pvCtl();
      s.el.onclick = sheetClick;
      $('.sh-body', s.el).onscroll = closeMapPop;
      $('.sheet', s.el).focus({ preventScroll: true }); // no en la ✕: espacio le da play
    });
    if (!state.db) loadDb().then(() => { if (sheet === s) { s.m = state.db.byMd5.get(s.m.md5) ?? s.m; drawSheet(); } }).catch(() => {});
  }
  // Otro mapa, otra dificultad u otros mods en la misma ficha.
  function sheetGo(m, mods = sheet.mods) {
    const s = sheet, was = s.v?.playing || s.wait;
    pvKill();
    if (!cardMaps.has(m.md5)) cardMaps.set(m.md5, m);
    Object.assign(s, { m, mods: mapFor(m, mods) ? mods : '', tip: null });
    if (m.beatmapId) history.replaceState(null, '', sheetUrl(m, s.mods));
    drawSheet(); pvCtl();
    if (was) pvStart();
  }
  function dropSheet() {
    const s = sheet;
    if (!s) return;
    clearTimeout(s.likeT); pvKill(); closeMapPop();
    const to = s.from?.isConnected ? s.from : null, cv = $('.sh-cv', s.el), gone = () => { s.el.remove(); document.documentElement.classList.remove('sheet-on'); };
    sheet = null;
    if (to && document.startViewTransition && s.m.md5 === to.closest('[data-md5]')?.dataset.md5 && !document.documentElement.classList.contains('lite') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      cv.style.viewTransitionName = 'mapcv';
      document.startViewTransition(() => { gone(); to.style.viewTransitionName = 'mapcv'; }).finished.finally(() => { to.style.viewTransitionName = ''; });
    } else gone();
    s.back?.focus?.({ preventScroll: true });
  }
  function closeSheet() {
    if (!sheet) return;
    const { pushed, under } = sheet;
    dropSheet();
    if (pushed) { sheetGone = under; history.back(); } else history.replaceState(null, '', under);
  }
  // Cambió la dirección: true si solo se cerró la ficha y lo de abajo ya está dibujado.
  function sheetBack() {
    if (location.hash.startsWith('#/mapa/')) return false;
    const under = sheet?.under ?? sheetGone;
    sheetGone = null;
    dropSheet();
    return under != null && under === location.hash;
  }
  async function sheetFromHash() {
    const hash = location.hash, x = hash.match(SHEET_RE), out = () => history.replaceState(null, '', lastHash ?? '#/perfil');
    if (!x) { out(); return; }
    const id = Number(x[1]);
    let m = state.db?.byId.get(id) ?? [...cardMaps.values()].map((c) => c.nm ?? c).find((c) => c.beatmapId === id);
    if (!m) {
      notify(t('Abriendo el mapa…'), 30000);
      const db = await loadDb().catch(() => null);
      m = db?.byId.get(id) ?? (await loadDb(true).catch(() => null))?.byId.get(id);
      if (location.hash !== hash) return;
      if (!m) { out(); notify(db ? t('Ese mapa no está en la base de osu!sensei.') : t('No pude cargar la base de mapas. Probá de nuevo en un rato.'), 5000); return; }
      $('#notify')?.classList.remove('on');
    }
    openSheet(m, { mods: x[2] ?? '', push: false });
  }
  function sheetStep(n) {
    const s = sheet, i = s?.list?.indexOf(s.m.md5) ?? -1, md5 = s?.list?.[i + n];
    const c = i >= 0 && md5 ? state.db?.byMd5.get(md5) ?? cardMaps.get(md5) : null;
    if (c) sheetGo(c.nm ?? c);
  }
  function sheetClick(e) {
    const s = sheet;
    if (!s) return;
    if (e.target === s.el) { closeSheet(); return; }
    const on = (k) => e.target.closest(`[data-${k}]`)?.dataset[k];
    const d = on('shd'); if (d) { if (d !== s.m.md5) sheetGo(state.db?.byMd5.get(d) ?? s.m); return; }
    const sim = on('shsim'); if (sim) { s.list = null; s.rnd = false; sheetGo(state.db?.byMd5.get(sim) ?? s.m); $('.sh-body', s.el).scrollTop = 0; return; }
    const md = on('shmod'); if (md) { sheetGo(s.m, toggleMod(s.mods, md.toLowerCase())); return; }
    const tip = on('shtip'); if (tip) { s.tip = tip; const b = $('.sh-trains', s.el); b.classList.add('still'); b.innerHTML = sheetTrains(s, trainsFor(s.m, mapFor(s.m, s.mods) ?? s.m)); $(`[data-shtip="${tip}"]`, b)?.focus({ preventScroll: true }); return; }
    const k = on('sh');
    if (k === 'close') closeSheet();
    else if (k === 'prev') sheetStep(-1);
    else if (k === 'next') sheetStep(1);
    else if (k === 'rnd') randomMap();
    else if (k === 'play') pvToggle();
    else if (k === 'best') pvStart();
    else if (k === 'hard') pvStart(s.hardAt);
    else if (k === 'full') pvStart(s.v ? s.v.start : 0);
    else if (k === 'share') {
      const url = (/^https?:$/.test(location.protocol) && !state.desktop ? location.origin + location.pathname : SITE) + sheetUrl(s.m, s.mods);
      navigator.clipboard.writeText(url).then(() => notify(t('🔗 Link del mapa copiado: pegalo donde quieras')), () => prompt(t('Copiá este link:'), url));
    }
  }

  // ---------- la vista previa de la ficha ----------
  // Arranca en la mejor parte con la muestra de 10 segundos que publica osu! (no hay que bajar la canción). Si vas a otra
  // parte del mapa, recién ahí se busca la canción entera: de tu carpeta en la app, o del espejo en la web.
  const PV_LEN = 10000;
  function pvKill() {
    const s = sheet;
    s.run = null; s.wait = false; s.v?.destroy(); s.v = null; s.d = null; s.audio = null; s.song = null;
    if (s.blob) { URL.revokeObjectURL(s.blob); s.blob = null; }
    const box = $('.sh-stage', s.el);
    $('canvas', box)?.remove(); box.classList.remove('live', 'load', 'going');
    const bar = $('.sh-bar', s.el); bar.className = 'sh-bar off'; bar.innerHTML = '';
  }
  function pvCtl() {
    const s = sheet, d = s.d, ck = (ms) => mmss(Math.max(0, ms) / 1000 / (d?.rate ?? 1));
    $('.sh-ctl', s.el).innerHTML = d ? `<button type="button" class="btn pri" data-sh="play" aria-label="${t('Vista previa del mapa')}">${s.v.playing ? '❚❚' : '▶'}</button><span class="sh-ck">0:00 / ${ck(s.t1)}</span>
      ${d.previewTime != null ? `<button type="button" class="chipb${s.audio === 'clip' || s.v.loopAt ? ' on' : ''}" data-sh="best">✨ ${t('mejor parte')}</button>` : ''}
      ${s.hardAt != null ? `<button type="button" class="chipb" data-sh="hard" title="${t('La parte más difícil, según la curva')}">🔥 ${t('lo más difícil')} ${ck(s.hardAt)}</button>` : ''}
      <button type="button" class="chipb" data-sh="full">⏮ ${t('inicio')}</button><span class="sh-hint"></span>
      <label class="sh-vol" title="${t('Volumen de las canciones')}">🔊<input type="range" min="0" max="1" step="0.01" value="${volume}" aria-label="${t('Volumen de las canciones')}"></label>`
      : `<span class="muted">${t('Se juega sola, con música. Después tocá la curva para ir a cualquier parte.')}</span>`;
    const vol = $('.sh-vol input', s.el);
    if (vol) vol.oninput = () => { setVolume(Number(vol.value)); s.v?.setVolume(volume); };
  }
  // En la app, pedir por md5 un mapa que no tenés la hace revisar toda la carpeta Songs (varios segundos): va directo por número.
  async function pvBeatmap(m) {
    if (!state.desktop || m.owned || !m.beatmapId || state.beatmaps.has(m.md5)) return getBeatmap(m.md5);
    const r = await fetchOsu(`osu/${m.beatmapId}`), j = await r.json();
    if (!r.ok || !j.osu) throw new Error(err(j.error) || t('No encontré el mapa'));
    return j;
  }
  // Al final del mapa, ▶ vuelve a la mejor parte.
  function pvToggle() { const v = sheet.v; if (v && (v.playing || v.now() < v.endT - 50)) v.toggle(); else pvStart(); }
  const pvHint = (x) => { const h = $('.sh-hint', sheet?.el); if (h) h.textContent = x; };
  // La canción entera: la de tu carpeta (en la app se pasa a memoria, ver localAudio) o la del espejo.
  function pvSong(s) {
    const mine = s.bm.audio ? (s.bm.audio.startsWith('/') ? API + s.bm.audio : s.bm.audio) : null, web = () => (s.m.setId && s.d.audioFile ? mirrorAudio(s.m.setId, s.d.audioFile) : Promise.reject(new Error('sin canción')));
    if (!mine) return web();
    if (!state.desktop) return Promise.resolve(mine);
    return fetch(mine).then((r) => { if (!r.ok) throw new Error(`audio: ${r.status}`); return r.blob(); }).then((b) => (s.blob = URL.createObjectURL(b))).catch(web);
  }
  // at: null = la mejor parte, en bucle; un número = desde ahí hasta el final, con la canción entera.
  async function pvStart(at = null) {
    const s = sheet;
    if (!s) return;
    const box = $('.sh-stage', s.el), run = (s.run = {}), alive = () => sheet === s && s.run === run;
    stopPreview();
    if (!s.v) {
      box.classList.add('load'); s.wait = true;
      try {
        const bm = await pvBeatmap(s.m);
        if (!currentSkin && !skinLoaded) { skinLoaded = true; currentSkin = await OsuSkin.loadSaved().catch(() => null); }
        if (!alive()) return;
        s.d = L.previewMap(bm.osu, s.mods); s.bm = bm;
      } catch (e) {
        if (!alive()) return;
        s.wait = false; box.classList.remove('load'); notify(t('No pude abrir la vista previa: {x}', { x: err(e.message) || e.message }), 5000);
        return;
      }
      s.wait = false;
      pvBuild(s, box);
    }
    const { v, d } = s;
    if (at == null && d.previewTime == null) at = v.start; // el mapa no marca su mejor parte
    const full = () => {
      if (s.audio === 'full') return;
      v.dropAudio(); s.audio = 'full'; pvHint(t('buscando la canción…'));
      s.song ??= pvSong(s);
      s.song.then((url) => { if (sheet === s && s.v === v && s.audio === 'full') { v.setAudio(url, volume); pvHint(''); } })
        .catch(() => { if (sheet === s && s.v === v) pvHint(t('sin música')); });
    };
    if (at == null) {
      at = d.previewTime; v.setLoop(at, Math.min(s.t1, at + PV_LEN));
      if (s.bm.audio) full();
      else if (s.audio !== 'clip' && s.audio !== 'full') { s.audio = 'clip'; v.setAudio(`https://b.ppy.sh/preview/${s.m.setId}.mp3`, volume, at); }
    } else { v.setLoop(null); full(); }
    v.seek(at); v.play();
    pvMark();
  }
  function pvMark() {
    const s = sheet, lp = s.v.loopAt, w = (t) => (100 * (t - s.t0)) / (s.t1 - s.t0), band = $('.sh-loop', s.el);
    if (band) { band.hidden = !lp; if (lp) { band.style.left = `${Math.max(0, w(lp[0]))}%`; band.style.width = `${Math.min(100, w(lp[1])) - Math.max(0, w(lp[0]))}%`; } }
    $('.chipb[data-sh=best]', s.el)?.classList.toggle('on', !!lp);
  }
  function pvBuild(s, box) {
    const d = s.d, cv = document.createElement('canvas');
    box.classList.remove('load'); box.classList.add('live'); box.prepend(cv);
    s.t0 = d.objects[0].t; s.t1 = Math.max(...d.objects.map((o) => o.end ?? o.t));
    if (d.strain) { // el tramo de 4 puntos seguidos que más aprieta, desde un ratito antes
      let best = 0, at = 0;
      for (let i = 0; i + 4 <= d.strain.length; i++) { const x = d.strain[i] + d.strain[i + 1] + d.strain[i + 2] + d.strain[i + 3]; if (x > best) { best = x; at = i; } }
      s.hardAt = Math.max(s.t0, s.t0 + ((s.t1 - s.t0) * at) / d.strain.length - 1500);
    } else s.hardAt = null;
    const bar = $('.sh-bar', s.el), path = d.strain ? `M0 40L${d.strain.map((y, i) => `${((i / (d.strain.length - 1)) * 100).toFixed(2)} ${(38 - y * 34).toFixed(1)}`).join('L')}L100 40Z` : 'M0 40L0 26L100 26L100 40Z';
    const svg = `<svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="${path}"/></svg>`;
    bar.className = 'sh-bar'; bar.innerHTML = `<div class="sh-loop" hidden></div>${svg}<div class="sh-fill">${svg}</div><div class="sh-pos"></div>`;
    const ms = (e) => { const r = bar.getBoundingClientRect(); return s.t0 + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (s.t1 - s.t0); };
    bar.onclick = (e) => pvStart(ms(e));
    bar.onpointermove = (e) => { bar.title = `${mmss(Math.max(0, ms(e)) / 1000 / d.rate)} · ${t('Dónde aprieta el mapa: tocá para ir a esa parte')}`; };
    let shown = '';
    s.v = new ReplayViewer(cv, d, {
      ratio: 9 / 16, dim: 0.76,
      onAudioError: () => pvHint(t('sin música')),
      onState: (on) => { box.classList.toggle('going', on); const b = $('.sh-ctl [data-sh=play]', s.el); if (b) b.textContent = on ? '❚❚' : '▶'; },
      onTime: (x) => {
        bar.style.setProperty('--p', Math.max(0, Math.min(1, (x - s.t0) / (s.t1 - s.t0))));
        const ck = `${mmss(Math.max(0, Math.min(x, s.t1)) / 1000 / d.rate)} / ${mmss(s.t1 / 1000 / d.rate)}`;
        if (ck !== shown) { shown = ck; const el = $('.sh-ck', s.el); if (el) el.textContent = ck; }
      },
    });
    if (s.m.setId) s.v.setBackground(cover(s.m.setId, 'cover'));
    if (currentSkin) s.v.setSkin(currentSkin, skinColors);
    pvCtl();
  }

  // 🎲 Un mapa al azar de tu nivel, con más chances para lo que te conviene practicar.
  async function randomMap() {
    const db = await loadDb().catch(() => null);
    if (!db) { notify(t('No pude cargar la base de mapas. Probá de nuevo en un rato.'), 5000); return; }
    const lv = baseLevel(), mods = lv ? lvMods(lv).replace('HD', '') : '', foci = suggestFoci(myHist().mine).map((f) => f.id).filter((id) => TRAINS[id]).slice(0, 3);
    const st = (m) => mapFor(m, mods)?.stars, list = db.recDb.filter((m) => { const x = st(m); return x && m.length >= 60 && (!lv || Math.abs(x - lv.stars + 0.1) <= 0.35) && feedback[m.md5]?.k !== 'played' && (m.playcount ?? 0) > 2000; });
    if (!list.length) { notify(t('No encontré mapas de tu nivel. Probá de nuevo en un rato.')); return; }
    let m = null;
    for (let i = 0; i < 12; i++) { // de a uno, hasta que toque uno que entrene lo que te cuesta
      m = list[Math.floor(Math.random() * list.length)];
      if (!foci.length || trainsOf(m).some((x) => x.v >= 0.7 && foci.includes(x.id))) break;
    }
    openSheet(m, { mods, rnd: true });
  }
  $('#rndMap').onclick = () => randomMap();

  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const a = e.target.closest('[data-sheet]'), c = e.target.closest('.map[data-md5], .nw[data-md5], .mset[data-md5]');
    if (!a && (!c || c.classList.contains('nw') || e.target.closest('a, button, input, select, label, .play, .map .cv, .mtools, .actions') || String(getSelection()))) return;
    const md5 = a?.dataset.sheet || c?.dataset.md5, x = md5 && cardMaps.get(md5);
    if (!x) return;
    e.preventDefault();
    const box = c?.closest('.maps, .nwrow, .sets');
    openSheet(x, { mods: (a ?? c).dataset.mods ?? c?.dataset.mods ?? '', from: c && $('.cv', c), list: box ? $$('[data-md5]', box).filter((y) => y.matches('.map, .nw, .mset')).map((y) => y.dataset.md5).filter(Boolean) : null });
  });
  document.addEventListener('keydown', (e) => {
    if (!sheet || $('#guide') || e.target.closest?.('input, textarea, select')) return;
    if (e.key === 'Escape') { if (!e.mpop) closeSheet(); }
    else if (e.key === 'ArrowLeft') sheetStep(-1);
    else if (e.key === 'ArrowRight') sheetStep(1);
    else if (e.key === ' ' && !e.target.closest?.('button, a')) { e.preventDefault(); pvToggle(); }
    else if (e.key === 'Tab') { // el foco no se va a lo de atrás
      const f = $$('button:not(:disabled), a[href], input', sheet.el).filter((x) => x.offsetParent), a = document.activeElement;
      if (!f.length || $('#mpop')) return;
      if (e.shiftKey ? a === f[0] : a === f.at(-1)) { e.preventDefault(); (e.shiftKey ? f.at(-1) : f[0]).focus(); }
    }
  });

  document.addEventListener('click', (e) => {
    const more = e.target.closest('[data-more]');
    if (more) { moreFor(more.closest('.focus'), 4); return; }
    const rm = e.target.closest('[data-recmod]');
    if (rm) {
      const sec = rm.closest('section'), block = recBlocks[Number($('.focus', sec).dataset.rec.split(':')[0])];
      const mk = toggleMod(block.mods, rm.dataset.recmod);
      if (block.onMods) { block.onMods(mk); return; } // Perfil: la elección vale para todas sus listas
      const was = $$('.focus', sec).flatMap((f, i) => (f.open ? [i] : []));
      sec.outerHTML = recSections(recsWith(block, mk), block.title, block.sub, block.emptyMsg, was);
      return;
    }
    const b = e.target.closest('[data-fb]');
    if (!b) return;
    const card = b.closest('.map') ?? b.closest('#mpop')?._card;
    closeMapPop();
    if (!card?.isConnected) return;
    const focusEl = card.closest('.focus'), m = cardMaps.get(card.dataset.md5);
    const recS = focusEl?.dataset.rec ? recBlocks[Number(focusEl.dataset.rec.split(':')[0])]?.sections[Number(focusEl.dataset.rec.split(':')[1])] : null;
    const fid = recS?.weakness?.id ?? card.closest('[data-pfocus]')?.dataset.pfocus;
    feedback[card.dataset.md5] = { k: b.dataset.fb, s: m?.stars ?? null, d: Date.now(), ...(fid ? { f: fid } : {}) };
    try { localStorage.setItem(FB_KEY, JSON.stringify(feedback)); } catch { /* sin lugar: igual se saca de la lista */ }
    notify({ played: t('Listo, no te lo vuelvo a recomendar.'), hard: t('Anotado: te voy a recomendar mapas un poco más fáciles.'), easy: t('Anotado: te voy a recomendar mapas un poco más difíciles.') }[b.dataset.fb]);
    card.remove();
    renderSkillLv();
    if (!focusEl?.dataset.rec) return;
    // Las estrellas objetivo de esa lista cambian con el feedback: se actualizan, y se trae un mapa para reemplazar el que se fue.
    const section = focusEl.closest('section'), bi = Number(focusEl.dataset.rec.split(':')[0]);
    for (const f of $$('.focus[data-rec]', section)) {
      const s = recBlocks[bi].sections[Number(f.dataset.rec.split(':')[1])], nudge = nudgeFor(s);
      s.target = { ...s.target, stars: s.target.stars - s.nudge + nudge }; s.nudge = nudge;
      $('.target', f).textContent = targetText(s);
    }
    moreFor(focusEl, 1);
  });

  function drawTimeline(A) {
    const W = 760, H = 150, pad = 24;
    const o = A.objects, t0 = o[0].t, t1 = o[o.length - 1].t;
    const x = (t) => pad + (W - 2 * pad) * (t - t0) / (t1 - t0 || 1);
    let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%">`;
    for (const n of o) if (n.kind === 'stream largo' || n.kind === 'burst') svg += `<rect x="${x(n.t)}" y="10" width="2" height="${H - 40}" fill="#ffffff0d"/>`;
    const bins = Math.ceil((t1 - t0) / 4000) || 1, cnt = new Array(bins).fill(0);
    for (const n of o) if (n.result !== 300) cnt[Math.min(bins - 1, Math.floor((n.t - t0) / 4000))]++;
    const max = Math.max(1, ...cnt);
    let path = `M ${x(t0)} ${H - 30}`;
    cnt.forEach((c, i) => { path += ` L ${x(Math.min(t1, t0 + (i + 0.5) * 4000))} ${H - 30 - (c / max) * 70}`; });
    path += ` L ${x(t1)} ${H - 30} Z`;
    svg += `<path d="${path}" fill="#ff66aa22" stroke="#ff66aa88" stroke-width="1.5"/>`;
    for (const n of o) {
      const col = n.result === 0 ? 'var(--miss)' : n.result === 50 ? 'var(--meh)' : n.result === 100 ? 'var(--ok)' : null;
      if (col) svg += `<rect x="${x(n.t) - 1}" y="${n.result === 0 ? 10 : 20}" width="${n.result === 0 ? 3 : 2}" height="${n.result === 0 ? 24 : 12}" rx="1" fill="${col}"/>`;
      if (n.sliderBreak) svg += `<circle cx="${x(n.t)}" cy="44" r="3" fill="var(--break)"/>`;
    }
    svg += `<line x1="${pad}" x2="${W - pad}" y1="${H - 30}" y2="${H - 30}" stroke="#2f2a3a"/>`;
    for (let s = Math.ceil(t0 / 30000) * 30000; s <= t1; s += 30000) svg += `<text x="${x(s)}" y="${H - 12}" text-anchor="middle">${mmss(s / 1000)}</text>`;
    svg += `<line id="tlhead" x1="-10" x2="-10" y1="6" y2="${H - 30}" stroke="#fff" stroke-width="1.5" opacity=".8"/>`;
    $('#timeline').innerHTML = svg + '</svg>';
    state.tl = { W, pad, t0, t1, x };
  }

  // ---------- visor ----------
  // Música del mapa desde el espejo (osu.direct): baja el .osz, saca la canción y la deja en memoria (una vez por set).
  const setAudio = new Map();
  function mirrorAudio(setId, file) {
    if (!setAudio.has(setId)) {
      // Quedan las últimas 3 en memoria.
      for (const [id, p] of [...setAudio].slice(0, -2)) { setAudio.delete(id); p.then((u) => URL.revokeObjectURL(u)).catch(() => {}); }
      setAudio.set(setId, (async () => {
        if (!window.fflate) throw new Error('sin lector de zip');
        const r = await fetch(mirror(setId));
        if (!r.ok) throw new Error(`espejo: ${r.status}`);
        const want = file.toLowerCase().replace(/\\/g, '/');
        const unz = fflate.unzipSync(new Uint8Array(await r.arrayBuffer()), { filter: (f) => f.name.toLowerCase() === want });
        const data = Object.values(unz)[0];
        if (!data) throw new Error('el .osz no trae la canción');
        const type = /.ogg$/i.test(file) ? 'audio/ogg' : /.wav$/i.test(file) ? 'audio/wav' : 'audio/mpeg';
        return URL.createObjectURL(new Blob([data], { type }));
      })().catch((e) => { setAudio.delete(setId); throw e; }));
    }
    return setAudio.get(setId);
  }

  let localUrl = null; // solo la del replay abierto: se libera al abrir otro
  async function localAudio(src, alive) {
    const r = await fetch(src);
    if (!r.ok) throw new Error(`audio: ${r.status}`);
    const b = await r.blob();
    if (!alive()) return null; // ya se abrió otro replay: no tocar su canción
    if (localUrl) URL.revokeObjectURL(localUrl);
    return (localUrl = URL.createObjectURL(b));
  }

  function setupViewer(V, A) {
    const objs = V.objects;
    const fmt = (ms) => { const s = Math.max(0, ms) / 1000; return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`; };
    const t1 = Math.max(...objs.map((o) => o.end ?? o.t)) + 1500;
    const pp = $('#pp'), big = $('#bigplay');
    let t0 = 0;
    const viewer = new ReplayViewer($('#cv'), V, {
      audioSrc: state.desktop ? null : V.audio,
      onAudioError: () => { $('#musicHint').textContent = t(' · no pude reproducir la música de este mapa'); },
      onState: (on) => { pp.textContent = on ? '❚❚' : '▶'; },
      onTime: (t) => {
        big.style.display = !viewer.playing && t <= viewer.start + 1 ? '' : 'none';
        const p = Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
        $('#head').style.left = `${p * 100}%`; $('#prog').style.width = `${p * 100}%`;
        $('#clock').textContent = `${fmt(t)} / ${fmt(t1)}`;
        const tl = document.getElementById('tlhead');
        if (tl && state.tl) { const xx = state.tl.x(Math.max(state.tl.t0, Math.min(state.tl.t1, t))); tl.setAttribute('x1', xx); tl.setAttribute('x2', xx); }
      },
    });
    t0 = viewer.start;
    state.viewer = viewer;
    if (V.setId) viewer.setBackground(cover(V.setId));
    // En la app, la canción de tu carpeta se carga primero en memoria: el navegador del AppImage no reproduce desde coach://.
    const local = state.desktop && V.audio ? localAudio(V.audio, () => state.viewer === viewer) : null, web = () => mirrorAudio(V.setId, V.audioFile);
    const song = local ? (V.setId && V.audioFile ? local.catch(web) : local) : !V.audio && V.setId && V.audioFile ? web() : null;
    if (song) {
      song
        .then((url) => { if (state.viewer !== viewer) return; viewer.setAudio(url, volume); $('#musicHint').textContent = ''; })
        .catch(() => { if (state.viewer === viewer) $('#musicHint').textContent = t(' · no pude bajar la música de este mapa'); });
    }
    pp.onclick = () => viewer.toggle();
    big.onclick = () => viewer.play();
    $('#cv').onclick = () => viewer.toggle();
    viewer.setVolume(volume); $('#vol').value = volume;
    $('#vol').oninput = (e) => setVolume(Number(e.target.value), 'viewer');
    $('#speeds').onclick = (e) => {
      const b = e.target.closest('[data-s]'); if (!b) return;
      viewer.setSpeed(Number(b.dataset.s));
      $$('#speeds .btn').forEach((x) => x.classList.toggle('on', x === b));
    };
    const scrub = $('#scrub');
    for (const o of objs) {
      if (o.result === undefined || o.result === 300) continue;
      const i = document.createElement('i');
      i.style.left = `${((o.t - t0) / (t1 - t0)) * 100}%`;
      i.style.background = o.result === 0 ? 'var(--miss)' : o.result === 50 ? 'var(--meh)' : 'var(--ok)';
      if (o.result !== 0) { i.style.top = '12px'; i.style.bottom = '12px'; }
      scrub.appendChild(i);
    }
    scrub.onclick = (e) => { const r = scrub.getBoundingClientRect(); viewer.seek(t0 + ((e.clientX - r.left) / r.width) * (t1 - t0)); };
    $('#timeline').onclick = (e) => {
      const svg = e.currentTarget.querySelector('svg'), r = svg.getBoundingClientRect(), T = state.tl;
      goTo(T.t0 + ((((e.clientX - r.left) / r.width) * T.W - T.pad) / (T.W - 2 * T.pad)) * (T.t1 - T.t0));
    };

    // lista de errores
    const R = V.radius;
    // notas que erraste porque seguías apretando la tecla de la nota anterior: tiempo → tecla
    const stuckAt = new Map((A.holds?.long ?? []).filter((l) => l.blocked && l.next !== 300).map((l) => [l.nextT, l.key]));
    const entries = objs.filter((o) => o.result !== undefined && (o.result !== 300 || o.sliderBreak)).map((o) => {
      let w, d, f;
      if (o.result === 0) {
        f = 'miss'; w = `<span style="color:var(--miss)">${t('Miss')}</span> · ${t(o.kind)}`;
        if (o.missKind === 'aim' && o.hit) d = t('tocaste a tiempo pero {px} px afuera del círculo', { px: Math.max(1, Math.round(Math.hypot(o.hit.x - o.x, o.hit.y - o.y) - R)) });
        else if (o.missKind === 'temprano') d = t('tocaste demasiado temprano');
        else d = t('no tocaste la nota');
      } else if (o.result === 100 || o.result === 50) {
        f = 'meh'; w = `<span style="color:${o.result === 100 ? 'var(--ok)' : 'var(--meh)'}">${o.result}</span> · ${t(o.kind)}`;
        d = o.err == null ? (o.type === 'slider' ? t('perdiste parte del slider') : '') : t(o.err > 0 ? '{ms} ms tarde' : '{ms} ms temprano', { ms: Math.abs(o.err) });
      } else { f = 'sb'; w = `<span style="color:var(--break)">${t('Slider roto')}</span> · ${t(o.kind)}`; d = t('soltaste la tecla o el cursor se salió'); }
      if (o.sliderBreak && f !== 'sb') d += t(' · slider roto');
      const stuck = stuckAt.get(o.t);
      if (stuck) d += ` · <b style="color:var(--pink)">${t('te quedaste apretando K{k}', { k: stuck })}</b>`;
      return { o, f, w, d, sb: o.sliderBreak };
    });
    let filter = 'miss';
    const list = $('#elist');
    const shown = () => entries.filter((e) => e.f === filter || (filter === 'sb' && e.sb));
    const render = () => {
      list.innerHTML = shown().map((e) => `<div class="err" data-i="${entries.indexOf(e)}"><div class="tm">${fmt(e.o.t).replace(/\.\d$/, '')}</div><div><div class="w">${e.w}</div><div class="d">${e.d}</div></div></div>`).join('')
        || `<div class="d" style="color:var(--muted);padding:10px">${t('Nada por acá 🎉')}</div>`;
    };
    if (!entries.some((e) => e.f === 'miss')) { filter = 'meh'; $$('#efilter .btn').forEach((x) => x.classList.toggle('on', x.dataset.f === 'meh')); }
    render();
    $('#efilter').onclick = (e) => {
      const b = e.target.closest('[data-f]'); if (!b) return;
      filter = b.dataset.f; render();
      $$('#efilter .btn').forEach((x) => x.classList.toggle('on', x === b));
    };
    list.onclick = (e) => {
      const it = e.target.closest('.err'); if (!it) return;
      $$('.err', list).forEach((x) => x.classList.toggle('cur', x === it));
      goTo(entries[Number(it.dataset.i)].o.t);
    };
    function goTo(t) {
      viewer.seek(t - 1200);
      $('.viewer canvas').scrollIntoView({ behavior: 'smooth', block: 'center' });
      viewer.play();
    }
    const jump = (dir) => {
      const now = viewer.now() + 1200;
      const errs = shown().map((e) => e.o.t);
      const target = dir > 0 ? errs.find((t) => t > now + 50) : [...errs].reverse().find((t) => t < now - 50);
      if (target != null) goTo(target);
    };
    keyOverlay(viewer, A.holds?.presses);
    const kl = $('#klist');
    const kf = $('#kfilter');
    if (kf) kf.onclick = (e) => {
      const b = e.target.closest('[data-f]'); if (!b) return;
      kl.classList.toggle('only', b.dataset.f === 'cost');
      $$('.btn', kf).forEach((x) => x.classList.toggle('on', x === b));
    };
    if (kl) kl.onclick = (e) => {
      const it = e.target.closest('.err'); if (!it) return;
      $$('.err', kl).forEach((x) => x.classList.toggle('cur', x === it));
      goTo(Number(it.dataset.t));
    };
    $('#prevE').onclick = () => jump(-1);
    $('#nextE').onclick = () => jump(1);
    state.viewerCtl = { toggle: () => viewer.toggle(), seek: (d) => viewer.seek(viewer.now() + d), jump };
    setupSkins(viewer);
  }

  document.addEventListener('keydown', (e) => {
    const c = state.viewerCtl;
    if (!c || !state.viewer || $('#view-analizar').hidden || e.target.tagName === 'INPUT') return;
    if (e.code === 'Space') { e.preventDefault(); c.toggle(); }
    else if (e.key === 'ArrowLeft') c.seek(-2000);
    else if (e.key === 'ArrowRight') c.seek(2000);
    else if (e.key.toLowerCase() === 'a') c.jump(-1);
    else if (e.key.toLowerCase() === 'd') c.jump(1);
  });

  // ---------- skins ----------
  const cleanName = (n) => n.replace(/^[\s\-#!+]+|[\s\-#+]+$/g, '').replace(/\s{2,}/g, ' ') || n.trim();
  let currentSkin = null, skinColors = true, skinLoaded = false;

  function setupSkins(viewer) {
    const menu = $('#skinMenu'), stage = $('.stage');
    const toast = (msg) => {
      let el = $('.toast', stage);
      if (!el) { el = document.createElement('div'); el.className = 'toast'; stage.appendChild(el); }
      el.textContent = msg; el.style.opacity = 1;
      clearTimeout(el._t); el._t = setTimeout(() => (el.style.opacity = 0), 2200);
    };
    const show = (skin) => {
      viewer.setSkin(skin, skinColors);
      $('#skinName').textContent = skin ? cleanName(skin.name) : t('por defecto');
      $('#skinBtn').title = skin ? skin.name.trim() : '';
      $$('#skinLocal button').forEach((b) => b.classList.toggle('on', !!skin && b.dataset.name?.trim() === skin.name.trim()));
    };
    async function apply(promise, label) {
      menu.classList.remove('open');
      toast(t('Cargando {x}…', { x: label }));
      try {
        currentSkin = await promise; show(currentSkin);
        toast(`Skin: ${cleanName(currentSkin.name)}`);
        OsuSkin.save(currentSkin).catch(() => {});
      } catch (e) { toast(t('No pude cargar el skin ({x})', { x: err(e.message) })); }
    }
    $('#skinColors').checked = skinColors;
    $('#skinBtn').onclick = (e) => { e.stopPropagation(); menu.classList.toggle('open'); };
    $('#skinFolder').onclick = () => $('#skinDirInput').click();
    if (state.desktop && /Linux/.test(navigator.platform)) $('#skinFolder').hidden = true; // WebKitGTK no deja elegir carpetas; tus skins ya salen arriba
    $('#skinOsk').onclick = () => $('#skinOskInput').click();
    $('#skinDirInput').onchange = (e) => e.target.files.length && apply(OsuSkin.fromFileList(e.target.files), 'skin');
    $('#skinOskInput').onchange = (e) => e.target.files[0] && apply(OsuSkin.fromOsk(e.target.files[0]), e.target.files[0].name);
    $('#skinDefault').onclick = () => { currentSkin = null; show(null); menu.classList.remove('open'); OsuSkin.clearSaved().catch(() => {}); };
    $('#skinColors').onchange = (e) => { skinColors = e.target.checked; viewer.setSkin(currentSkin, skinColors); };
    stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('drag'); });
    stage.addEventListener('dragleave', () => stage.classList.remove('drag'));
    stage.addEventListener('drop', (e) => {
      e.preventDefault(); stage.classList.remove('drag');
      const f = [...e.dataTransfer.files].find((x) => /\.(osk|zip)$/i.test(x.name));
      if (f) apply(OsuSkin.fromOsk(f), f.name); else toast(t('Soltá un archivo .osk'));
    });
    if (state.local) {
      fetch(apiUrl('skins/')).then((r) => r.json()).then(({ skins }) => {
        $('#skinLocal').innerHTML = skins.map((n) => `<button data-name="${esc(n)}" title="${esc(n.trim())}">${esc(cleanName(n))}</button>`).join('') || `<button disabled>${t('No hay skins')}</button>`;
        $('#skinLocal').onclick = (e) => {
          const b = e.target.closest('button[data-name]');
          if (b) apply(OsuSkin.fromUrl(apiUrl(`skins/${encodeURIComponent(b.dataset.name)}/`)), cleanName(b.dataset.name));
        };
        show(currentSkin);
      }).catch(() => {});
    } else $('#skinLocal').innerHTML = `<a class="btn" href="https://github.com/Goldpicuso/osu-coach/releases/latest" target="_blank" rel="noopener">${t('Tus skins: en la app de escritorio ⬇')}</a>`;
    if (currentSkin) show(currentSkin);
    else if (!skinLoaded) {
      skinLoaded = true;
      OsuSkin.loadSaved().then((s) => { if (s) { currentSkin = s; show(s); } }).catch(() => {});
    }
  }
  document.addEventListener('click', (e) => { if (!e.target.closest('.skinbox')) $('#skinMenu')?.classList.remove('open'); });

  // ---------- análisis completo ----------
  let cN = 30;
  $('#cN').innerHTML = [10, 20, 30, 50].map((n) => `<button class="btn${n === cN ? ' on' : ''}" data-n="${n}">${n}</button>`).join('');
  $('#cN').onclick = (e) => { const b = e.target.closest('[data-n]'); if (!b) return; cN = Number(b.dataset.n); $$('#cN .btn').forEach((x) => x.classList.toggle('on', x === b)); };
  $('#cRun').onclick = async () => {
    if (!state.local) return ($('#cStatus').textContent = t('En la web, elegí los archivos .osr a mano.'));
    const { replays } = await (await fetch(apiUrl(`replays?limit=${cN * 4}`))).json();
    runComplete(replays.map((r) => ({ name: r.name, load: async () => (await fetch(apiUrl(`replay/${r.id}`))).arrayBuffer() })));
  };
  $('#cFiles').onclick = () => $('#cFilesInput').click();
  $('#cFilesInput').onchange = (e) => {
    const files = [...e.target.files];
    if (files.length) runComplete(files.map((f) => ({ name: f.name, load: () => f.arrayBuffer() })), files.length);
  };

  // Encabezado de un .osr sin descomprimir la partida. key: la misma partida puede estar en Data\r y exportada en Replays.
  function replayHead(buf) {
    const b = new Uint8Array(buf);
    let o = 5; // modo (1) + versión (4)
    const str = () => {
      if (b[o++] !== 11) return '';
      let n = 0, sh = 0, c;
      do { c = b[o++]; n |= (c & 127) << sh; sh += 7; } while (c & 128 && sh < 28);
      o += n;
      return new TextDecoder().decode(b.subarray(o - n, o));
    };
    const md5 = str(), player = str(); str();
    const score = b.subarray(o, o += 23); // 300, 100, 50, geki, katu, miss, puntaje, combo, perfecto y mods
    str(); // barra de vida; después viene la fecha
    return { mode: b[0], player, key: [md5, player, score, b.subarray(o, o + 8)].join('|') };
  }

  async function runComplete(items, max = cN) {
    const prog = $('#cProg'), bar = $('div', prog), status = $('#cStatus'), out = $('#c-result');
    prog.hidden = false; out.innerHTML = '';
    $('#cRun').disabled = true;
    // 1) leer los replays y ver de quién son (puede haber replays de otros jugadores en la carpeta)
    const read = [];
    let skipped = 0;
    const seen = new Set(); // la misma partida puede estar en Data\r y exportada en Replays
    for (let i = 0; i < items.length; i++) {
      status.textContent = t('Leyendo {i} de {n}…', { i: i + 1, n: items.length });
      bar.style.width = `${(i / items.length) * 30}%`;
      if (i % 4 === 0) await tick();
      try {
        const bytes = await items[i].load();
        const h = replayHead(bytes);
        if (h.mode !== 0 || !h.player) { skipped++; continue; }
        if (seen.has(h.key)) continue;
        seen.add(h.key);
        read.push({ player: h.player, bytes, name: items[i].name });
      } catch { skipped++; }
    }
    const counts = {};
    for (const r of read) counts[r.player] = (counts[r.player] || 0) + 1;
    const player = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
    // 2) analizar los de ese jugador hasta llegar a N
    const todo = read.filter((r) => r.player === player);
    const mine = [];
    for (let i = 0; i < todo.length && mine.length < max; i++) {
      status.textContent = t('Analizando {i} de {n}…', { i: mine.length + 1, n: Math.min(max, todo.length) });
      bar.style.width = `${30 + (mine.length / Math.min(max, todo.length)) * 70}%`;
      await tick();
      try {
        const rep = await L.readReplay(todo[i].bytes);
        if (!rep.score.replay?.frames?.length) { skipped++; continue; }
        const bm = await getBeatmap(rep.md5);
        const { analysis } = L.analyzeReplay(rep, bm.osu);
        state.replays.set(todo[i].name, todo[i].bytes);
        mine.push({ a: analysis, name: todo[i].name, player, rep });
      } catch { skipped++; }
    }
    bar.style.width = '100%';
    status.textContent = t('{n} replays de {p} analizados', { n: mine.length, p: player ?? '—' }) + (skipped ? t(' · {n} salteados (sin mapa, sin datos o no standard)', { n: skipped }) : '');
    $('#cRun').disabled = false;
    setTimeout(() => (prog.hidden = true), 600);
    histAdd(mine.map((m) => [m.rep, m.a]));
    if (!mine.length) { out.innerHTML = `<div class="error">${t('No pude analizar ningún replay.')}</div>`; return; }
    await renderComplete(mine, player);
  }

  async function renderComplete(list, player) {
    const A = list.map((r) => r.a);
    const weak = L.collectWeaknesses(A);
    // Si la mayoría de las partidas son con DT, el nivel sale de esas y se recomiendan mapas para jugar con DT.
    const dtA = A.filter((a) => a.map.rate > 1), useDt = dtA.length > A.length / 2;
    const levels = (useDt ? dtA : A.filter((a) => a.map.rate <= 1)).map(L.playerLevel);
    const level = { stars: median(levels.map((l) => l.stars)), bpm: median(levels.map((l) => l.bpm)) };
    const db = await loadDb(level.stars < LOW_NEED || autoLow());
    const sections = recs(db, weak, { ...level, sp: isMe(player) ? mySp() : null, own: isMe(player) }, A.map((a) => a.md5), true, null, useDt);
    // patrones sumados
    const kinds = {};
    for (const a of A) for (const [k, g] of Object.entries(a.byKind)) {
      const t = (kinds[k] ??= { n: 0, bad: 0, miss: 0 });
      t.n += g.n; t.bad += g.miss + g.meh; t.miss += g.miss;
    }
    const byKind = Object.fromEntries(Object.entries(kinds).map(([k, t]) => [k, { n: t.n, badRate: t.n ? Math.round((1000 * t.bad) / t.n) / 10 : 0 }]));
    const acc = A.reduce((s, a) => s + a.score.accuracy, 0) / A.length;
    const ur = median(A.map((a) => a.timing.unstableRate));
    const maxW = Math.max(...weak.map((w) => w.count), 1);
    const byTag = tagPerformance(A, db);

    $('#c-result').innerHTML = `
    <section class="profile">
      <div class="panel">
        <h2>${t('Tu perfil')} <small>${esc(player)} · ${A.length} replays</small></h2>
        <div class="tiles" style="margin-top:0">
          <div class="tile"><div class="k">${t('Nivel')}</div><div class="v">★${f1(level.stars)}</div><div class="s">${useDt ? t('referencia para practicar, con DT') : t('referencia para practicar')}</div></div>
          <div class="tile"><div class="k">${t('BPM típico')}</div><div class="v">${Math.round(level.bpm)}</div><div class="s">${t('de lo que jugás')}</div></div>
          <div class="tile"><div class="k">${t('Precisión')}</div><div class="v">${(acc * 100).toFixed(1)}%</div><div class="s">${t('promedio')}</div></div>
          <div class="tile"><div class="k">${t('UR típico')}</div><div class="v">${f1(ur)}</div><div class="s">${t('mediana')}</div></div>
        </div>
        <h2 style="margin-top:22px">${t('Por tipo de patrón')} <small>${t('% de notas con error, todos los replays juntos')}</small></h2>
        ${kindBars(byKind)}
      </div>
      <div class="panel">
        <h2>${t('Lo que más se repite')} <small>${t('en cuántos replays aparece cada problema')}</small></h2>
        ${weak.length ? weak.map((w) => `
          <div class="wk"><div>${esc(tr(w.findings[0].tr?.title ?? w.findings[0].title))}</div>
            <div class="bar" style="margin:0;grid-template-columns:1fr"><div class="track"><div class="fill" style="width:${(w.count / maxW) * 100}%;background:${w.weight >= 1 ? 'var(--miss)' : 'var(--meh)'}"></div></div></div>
            <div class="n">${w.count} / ${A.length}</div></div>`).join('') : `<div class="empty">${t('No aparecen problemas repetidos. ¡Bien ahí!')}</div>`}
      </div>
    </section>
    ${byTag ? `<section><div class="panel">${tagPerfHtml(byTag)}</div></section>` : ''}
    ${recSections(sections, t('Qué practicar'), t('para lo que más se repite en tus partidas'))}
    <section>
      <h2>${t('Replays analizados')} <small>${t('clic para abrirlo')}</small></h2>
      <div class="panel" style="padding:8px 12px">
        <table class="rtab" id="cReplays"><thead><tr><th>${t('Mapa')}</th><th>${t('Mods')}</th><th>★</th><th>${t('Precisión')}</th><th>${t('Misses')}</th><th>${t('Lo principal')}</th></tr></thead><tbody>
        ${list.map((r) => `<tr class="go" data-name="${esc(r.name)}"><td class="ttl">${esc(r.a.map.title)}</td><td>${esc(r.a.map.mods)}</td><td>${f2(r.a.map.stars)}</td>
          <td>${(r.a.score.accuracy * 100).toFixed(2)}%</td><td style="color:${r.a.score.misses ? 'var(--miss)' : 'var(--ok)'}">${r.a.score.misses}</td>
          <td class="muted">${esc(r.a.findings[0] ? tr(r.a.findings[0].tr?.title ?? r.a.findings[0].title) : '—')}</td></tr>`).join('')}
        </tbody></table>
      </div>
    </section>`;
    $('#cReplays').onclick = (e) => {
      const tr = e.target.closest('tr.go'); if (!tr) return;
      const bytes = state.replays.get(tr.dataset.name);
      if (bytes) openReplay(bytes, tr.dataset.name);
    };
  }

  // ---------- mapas parecidos ----------
  const FILTERS = [
    { key: 'stars', label: '★', step: 0.1, min: 0, max: 10, fmt: (v) => v.toFixed(1) },
    { key: 'ar', label: 'AR', step: 0.1, min: 0, max: 11, fmt: (v) => v.toFixed(1) },
    { key: 'cs', label: 'CS', step: 0.1, min: 0, max: 10, fmt: (v) => v.toFixed(1) },
    { key: 'od', label: 'OD', step: 0.1, min: 0, max: 11, fmt: (v) => v.toFixed(1) },
    { key: 'bpm', label: 'BPM', step: 1, min: 60, max: 320, fmt: (v) => String(Math.round(v)) },
    { key: 'length', label: t('Duración'), step: 5, min: 0, max: 600, fmt: (v) => mmss(v) },
    { key: 'year', label: t('Año'), step: 1, min: 2007, max: new Date().getFullYear(), fmt: (v) => String(Math.round(v)), get: (m) => (m.rankedDate ? Number(m.rankedDate.slice(0, 4)) : null) },
  ];
  // Estado del mapa (por defecto: ranked + loved). "ranked" incluye approved; "pending" incluye wip.
  const STATUSES = [
    { key: 'ranked', label: 'Ranked', has: ['ranked', 'approved'] },
    { key: 'loved', label: 'Loved ♥', has: ['loved'] },
    { key: 'qualified', label: 'Qualified', has: ['qualified'] },
    { key: 'pending', label: 'Pending', has: ['pending', 'wip'] },
  ];
  const DEFAULT_STATUS = ['ranked', 'loved'];
  // mods: los parecidos se buscan con esos mods (estrellas, AR, OD... con el mod). modsFrom: vinieron de tu jugada.
  const similarState = { refs: [], filters: {}, onlyOwned: false, ready: false, status: new Set(DEFAULT_STATUS), text: '', mods: '', modsFrom: false, pools: {} };
  // Al abrir Parecidos desde una jugada o una tarjeta con mods, arranca con esos mods (y el rango de estrellas se recalcula).
  function setSimMods(mk) {
    similarState.mods = normMods(mk);
    similarState.modsFrom = !!similarState.mods;
    delete similarState.filters.stars;
  }
  const simPool = () => {
    const mk = similarState.mods.replace('HD', ''); // HD no cambia los mapas: la etiqueta se pone en la tarjeta
    if (!mk) return similarState.pool;
    return (similarState.pools[mk] ??= similarState.pool.map((m) => mapFor(m, mk)).filter(Boolean));
  };
  const simRef = (m) => mapFor(m, similarState.mods) ?? m;
  // Rango de estrellas automático: el del primer mapa (con los mods elegidos) ±0.6.
  const autoStars = () => { const m = similarState.refs[0] && simRef(similarState.refs[0]); if (m) { similarState.filters.stars = [Math.max(0, Math.round((m.stars - 0.6) * 10) / 10), Math.round((m.stars + 0.6) * 10) / 10]; similarState.auto = String(similarState.filters.stars); } };
  const statusOk = (m) => !m.status || STATUSES.some((s) => similarState.status.has(s.key) && s.has.includes(m.status));
  // Búsqueda por texto: sin importar tildes ni mayúsculas, en artista, título, dificultad y mapper.
  const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const textOf = (m) => (m._txt ??= fold(`${m.artist} ${m.title} ${m.version} ${m.creator}`));
  const wordsOf = (q) => fold(q).split(/\s+/).filter(Boolean);
  const textOk = (m, words) => words.every((w) => textOf(m).includes(w));
  // El tope de un filtro vale como "o más": 10:00 = 10 minutos o más, ★10 = 10 estrellas o más.
  const fmtHi = (f, v) => (v >= f.max ? (f.key === 'year' ? f.fmt(f.max) : `${f.fmt(f.max)}+`) : f.fmt(v));
  const inRange = (v, r) => !r || (v >= r[0] && v <= r[1]);
  const fget = (f, m) => (f.get ? f.get(m) : m[f.key]);

  async function initSimilar() {
    fillLevel();
    if (similarState.ready) { renderSimilar(); if (!$('#sub-parecidos').hidden) exLow(); return; }
    similarState.ready = true;
    if ($('#k-result [data-dbretry]')) $('#k-result').innerHTML = '';
    $('#p-result').innerHTML = `<div class="muted" style="font-weight:700;margin:4px 0 12px">${t('Cargando la base de mapas…')}</div>${skeletonCards(6)}`;
    let db;
    try { db = await loadDb(); } catch {
      similarState.ready = false; // así se puede volver a intentar
      $('#p-result').innerHTML = $('#k-result').innerHTML = `<div class="empty">${t('No pude cargar la base de mapas. Probá de nuevo en un rato.')}<p style="margin:12px 0 0"><button type="button" class="btn pri" data-dbretry>${t('Reintentar')}</button></p></div>`;
      $$('[data-dbretry]').forEach((b) => { b.onclick = () => initSimilar(); });
      return;
    }
    similarState.pool = db.ranked.length ? db.all : db.all;
    const base = similarState.pool.filter((m) => !isLow(m)); // escalas de siempre (3.5★+), así los parecidos no cambian
    similarState.scales = L.buildScales(base.length ? base : similarState.pool);
    similarState.means = L.featureMeans(base.length ? base : similarState.pool);
    // buscador
    const input = $('#pInput'), sug = $('#pSuggest');
    const nameOf = (m) => `${m.artist} - ${m.title} [${m.version}]`;
    let listTimer;
    input.oninput = () => {
      const q = input.value.trim().toLowerCase();
      if (!similarState.refs.length) { clearTimeout(listTimer); listTimer = setTimeout(() => { if (!similarState.refs.length) { similarState.text = input.value.trim(); renderSimilar(); } }, 220); }
      if (q.length < 2) { sug.hidden = true; return; }
      if (state.lowParts?.length) loadLow().then(() => { if (input.value.trim().toLowerCase() === q) input.oninput(); }); // buscar en toda la base
      const words = wordsOf(q);
      const hits = similarState.pool.filter((m) => textOk(m, words))
        .sort((a, b) => (b.owned - a.owned) || ((b.playcount ?? 0) - (a.playcount ?? 0))).slice(0, similarState.refs.length ? 14 : 4); // sin mapa elegido, pocos: que se vea la lista de abajo
      sug.innerHTML = (hits.length ? `<div class="sug-h">${t('Buscar los que se juegan parecido a…')}</div>` : '') + hits.map((m) => `<div data-md5="${m.md5}"><span>${esc(nameOf(m))}</span><small>★${f2(m.stars)}${m.owned ? ' · ✓' : ''}</small></div>`).join('') || `<div><span class="muted">${t('Sin resultados')}</span></div>`;
      sug.hidden = false;
    };
    // Enter: cierra la lista desplegable y quedan a la vista los mapas que dicen eso.
    input.onkeydown = (e) => {
      if ((e.key === 'Enter' || e.key === 'Escape') && !similarState.refs.length) { sug.hidden = true; input.blur(); }
    };
    sug.onclick = (e) => { const d = e.target.closest('[data-md5]'); if (!d) return; addRef(db.byMd5.get(d.dataset.md5)); input.value = ''; sug.hidden = true; };
    document.addEventListener('click', (e) => { if (!e.target.closest('#pSearch')) sug.hidden = true; });
    // filtro de texto sobre los resultados (o sobre toda la base, si no elegiste un mapa)
    let textTimer;
    $('#pText').oninput = (e) => {
      clearTimeout(textTimer);
      textTimer = setTimeout(() => { similarState.text = e.target.value; renderSimilar(); }, 200);
    };
    renderFilters();
    renderSimilar();
    initSkill(db);
    if (!$('#sub-parecidos').hidden) exLow();
  }

  // ---------- buscar por habilidad ("Quiero practicar:") ----------
  // Habilidades en botones, por grupo. El nombre corto va en el botón; el largo (L.FOCUS) en el título y en los resultados.
  const SKILL_GROUPS = [
    ['Aim', ['jumps', 'big-jumps', 'sharp-angles', 'wide-angles', 'mid-angles', 'precision']],
    ['Dedos y streams', ['streams', 'stamina', 'stream-speed', 'bursts', 'alt', 'finger-control']],
    ['Tech y lectura', ['tech', 'sliders', 'rhythm-misses', 'reading', 'low-ar']],
    ['Resistencia y mental', ['consistency', 'endurance']],
  ];
  const SKILL_SHORT = {
    jumps: 'Saltos', 'big-jumps': 'Saltos grandes', 'sharp-angles': 'Ida y vuelta', 'wide-angles': 'En línea', 'mid-angles': 'Cambios de dirección', precision: 'CS alto',
    streams: 'Streams largos', stamina: 'Resistencia', 'stream-speed': 'Velocidad', bursts: 'Bursts', alt: 'Alt', 'finger-control': 'Finger control',
    tech: 'Tech', sliders: 'Sliders', 'rhythm-misses': 'Lectura de ritmo', reading: 'AR alto', 'low-ar': 'AR bajo',
    consistency: 'Consistencia', endurance: 'Mapas largos',
  };
  const SKILLS = SKILL_GROUPS.flatMap(([, ids]) => ids);
  // Hasta que carga la base de mapas, el botón no recarga la página: avisa que espere.
  let skillPending = false;
  $('#kForm').onsubmit = (e) => { e.preventDefault(); skillPending = true; $('#k-result').innerHTML = `<div class="muted" style="font-weight:700;margin:12px 0">${t('Cargando la base de mapas…')}</div>`; if (!similarState.ready) initSimilar(); };
  let skillTyped = false; // si ya escribiste tu nivel, no se pisa
  // Nivel: el de tus últimos análisis (replay, análisis completo o perfil), si hay.
  let skillMods = ''; // como en normMods
  // Botones de mods (Por habilidad y Plan): "Sin mods" limpia; los demás se suman.
  const toggleMod = (cur, b) => { const c = normMods(cur), k = b.toUpperCase(); return b === 'nm' ? '' : normMods(c.includes(k) ? c.replace(k, '') : c + k); };
  const showMods = (box, attr, mk) => $$(`[${attr}]`, box).forEach((b) => { const v = b.getAttribute(attr); b.classList.toggle('on', v === 'nm' ? !mk : mk.includes(v === 'dt' ? 'DT' : v.toUpperCase())); });
  const modHint = (mk) => !mk ? t('Sin mods: poné tus estrellas y BPM de siempre.') : [
    hasDT(mk) && hasHR(mk) && t('Con HR y DT juntos las estrellas suben mucho: poné las de los mapas que jugás con los dos.'),
    hasDT(mk) && !hasHR(mk) && t('Con DT: poné tus estrellas y BPM con DT (por ejemplo, un mapa de 180 BPM con DT son 270).'),
    hasHR(mk) && !hasDT(mk) && t('Con HR: las estrellas ya incluyen el mod (CS, AR y OD más altos), así que poné tu nivel de siempre.'),
    // La base va sumando las estrellas con HR de a poco (las bases viejas no las tenían): mientras, hay menos mapas.
    hasHR(mk) && hrShare() < 0.9 && t('Todavía estoy sumando las estrellas con HR de cada mapa ({p}% listo): por unos días vas a ver menos mapas con HR.', { p: Math.round(hrShare() * 100) }),
    hasHD(mk) && t('Con HD: las estrellas no cambian, pero se lee más difícil: te recomiendo mapas un poco más fáciles.'),
  ].filter(Boolean).join(' ');
  function setSkillMods(mk) { skillMods = normMods(mk); showMods($('#kMods'), 'data-mod', skillMods); }
  $('#kMods').onclick = (e) => {
    const b = e.target.closest('[data-mod]'); if (!b) return;
    setSkillMods(toggleMod(skillMods, b.dataset.mod)); fillBpm();
    $('#kHint').textContent = modHint(skillMods);
    skillRerun();
  };
  const fillBpm = (lv = baseLevel()) => { if (lv?.bpm && !skillTyped) $('#kBpm').value = Math.round(bpmFor($('#kFocus').value, { bpm: lv.bpm, sp: mySp() }, skillMods)); };
  function fillLevel() {
    if (skillTyped) return;
    const lv = baseLevel();
    if (lv?.stars) { $('#kStars').value = f1(lv.stars); setSkillMods(lvMods(lv)); fillBpm(lv); }
    $('#kHint').textContent = levelFromText(lv) + (lv ? ' ' + t('Cada habilidad se corre desde ahí (mirá "Tu nivel" arriba).') : '');
  }
  // Filtros opcionales de "Por habilidad": AR, OD, CS, duración y año (ej. AR bajo + 2008-2014 = mapas viejos) (los mismos botones que en Parecidos).
  const skillFilters = {};
  const SKILL_FILTERS = ['ar', 'od', 'cs', 'length', 'year'].map((k) => FILTERS.find((f) => f.key === k));
  const skillRerun = () => { if ($('#k-result .focus')) $('#kForm').requestSubmit(); }; // si ya buscaste, se actualiza solo
  function renderSkillFilters() {
    const box = $('#kFilters');
    box.innerHTML = `<span class="muted" style="font-weight:800">${t('Más filtros:')}</span>` + SKILL_FILTERS.map((f) => {
      const v = skillFilters[f.key];
      return `<div class="fbox"><div class="filter${v ? ' set' : ''}" data-f="${f.key}">${f.label} ${v ? `<b>${f.fmt(v[0])} – ${fmtHi(f, v[1])}</b><span class="x" data-clear="${f.key}">✕</span>` : '—'}</div></div>`;
    }).join('');
    box.onclick = (e) => {
      const c = e.target.closest('[data-clear]');
      if (c) { delete skillFilters[c.dataset.clear]; renderSkillFilters(); skillRerun(); return; }
      const fl = e.target.closest('[data-f]');
      if (fl && !e.target.closest('.pop')) openPop(fl.parentElement, FILTERS.find((x) => x.key === fl.dataset.f), skillFilters, skillRerun);
    };
  }
  const skillFilterOk = (m) => SKILL_FILTERS.every((f) => inRange(fget(f, m), skillFilters[f.key]));
  function initSkill(db) {
    const sel = $('#kFocus'), stars = $('#kStars'), bpm = $('#kBpm');
    renderSkillFilters();
    sel.innerHTML = SKILLS.filter((id) => L.FOCUS[id]).map((id) => `<option value="${id}">${esc(t(L.FOCUS[id].label))}</option>`).join('');
    // "Quiero practicar:" es un botón que abre una tarjetita con las habilidades por grupo; elegir una cierra y busca.
    const chips = $('#kSkills'), pick = $('#kPick');
    const showPick = () => { $('#kPickName').textContent = t(SKILL_SHORT[sel.value] ?? L.FOCUS[sel.value]?.label ?? ''); pick.title = t(L.FOCUS[sel.value]?.label ?? ''); };
    const openCard = (on) => { chips.hidden = !on; pick.setAttribute('aria-expanded', String(on)); };
    pick.onclick = () => openCard(chips.hidden);
    document.addEventListener('click', (e) => { if (!chips.hidden && !e.target.closest('.pickwrap')) openCard(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') openCard(false); });
    showPick();
    chips.innerHTML = SKILL_GROUPS.map(([g, ids]) => {
      const ok = ids.filter((id) => L.FOCUS[id]);
      return ok.length ? `<div class="g">${t(g)}</div><div class="seg">${ok.map((id) => `<button type="button" class="btn${id === sel.value ? ' on' : ''}" data-skill="${id}" title="${esc(t(L.FOCUS[id].label))}">${esc(t(SKILL_SHORT[id] ?? L.FOCUS[id].label))}</button>`).join('')}</div>` : '';
    }).join('');
    chips.onclick = (e) => {
      const b = e.target.closest('[data-skill]'); if (!b) return;
      sel.value = b.dataset.skill; fillBpm();
      $$('[data-skill]', chips).forEach((x) => x.classList.toggle('on', x === b));
      showPick(); openCard(false);
      $('#kForm').requestSubmit();
    };
    stars.oninput = bpm.oninput = () => { skillTyped = true; };
    $('#kForm').onsubmit = async (e) => {
      e.preventDefault();
      const level = { stars: Number(stars.value) || 4.5, bpm: Number(bpm.value) || 180 };
      if (level.stars < LOW_NEED && state.lowParts?.length) db = await loadDb(true); // mapas de principiantes
      const weak = [{ id: sel.value, weight: 1, count: 1, findings: [] }];
      const filtered = Object.keys(skillFilters).length > 0;
      $('#k-result').innerHTML = (!skillMods && level.stars < LOW ? startHint() : '') + recSections(recs(db, weak, level, [], false, filtered ? skillFilterOk : null, skillMods, true), t('Para practicar'), t('un poco más fácil que tu nivel: así se entrena mejor'),
        filtered ? t('Ningún mapa cumple esos filtros. Probá abrir un poco los rangos.') : undefined);
    };
    if (skillPending) $('#kForm').requestSubmit(); // lo tocaste mientras cargaba: se busca ahora
  }

  // ---------- plan de práctica (#/plan) ----------
  // Una semana de 5 sesiones para 1 a 3 cosas que te faltan. Cada sesión: 1 mapa para calentar (más fácil),
  // 2 del foco del día y 1 desafío (un poco más difícil). Qué practicar sale de "Tu progreso" (lo que el análisis
  // te marca seguido, lo que viene bajando, lo más flojo); sin historial lo elegís vos. Se guarda solo en este dispositivo.
  const PLAN_KEY = 'osu-coach-plan', PLAN_MAX = 3;
  // De cada puntaje de "Tu progreso" a qué practicar, y al revés (para ver si lo que practicás mejora).
  const PROG_FOCUS = { aim: 'jumps', streams: 'streams', acc: 'consistency', sliders: 'sliders' };
  const FOCUS_PROG = {
    jumps: 'aim', 'big-jumps': 'aim', 'sharp-angles': 'aim', 'wide-angles': 'aim', 'mid-angles': 'aim', precision: 'aim', overaim: 'aim', 'aim-control': 'aim', underaim: 'aim', 'aim-misses': 'aim',
    streams: 'streams', stamina: 'streams', 'stream-speed': 'streams', bursts: 'streams', alt: 'streams', 'finger-control': 'streams',
    sliders: 'sliders', tech: 'sliders', consistency: 'acc', 'rhythm-misses': 'acc', reading: 'acc', 'low-ar': 'acc', endurance: 'acc',
  };
  // Qué foco toca cada día, según cuántos elegiste (el primero es el que más falta: va más veces).
  const PLAN_ORDER = [[0, 0, 0, 0, 0], [0, 1, 0, 1, 0], [0, 1, 2, 0, 1]];
  const PLAN_ROLES = { warm: 'Calentar', focus: 'Foco', push: 'Desafío' };
  let plan = null;
  try { plan = JSON.parse(localStorage.getItem(PLAN_KEY) || 'null'); } catch { plan = null; }
  if (!plan?.days?.length) plan = null;
  const savePlan = () => { try { if (plan) localStorage.setItem(PLAN_KEY, JSON.stringify(plan)); else localStorage.removeItem(PLAN_KEY); } catch { /* sin lugar: sigue en pantalla */ } };
  let planSetup = null; // pantalla de armado: { picked: [ids], why: { id: motivo }, n, stars, bpm, dt }
  const focusName = (id) => t(SKILL_SHORT[id] ?? L.FOCUS[id]?.label ?? id);
  const skName = (id) => t(PROG_SKILLS.find((sk) => sk.id === id)?.label ?? id);

  // Qué te conviene practicar, con el motivo de cada cosa.
  function suggestFoci(mine) {
    const recent = mine.slice(-30), out = [];
    const add = (id, why) => { if (L.FOCUS[id] && !out.some((x) => x.id === id)) out.push({ id, why }); };
    // 1) lo que el análisis te marcó en varios de tus últimos replays
    const cnt = {};
    for (const e of recent) for (const id of e.w ?? []) cnt[id] = (cnt[id] || 0) + 1;
    for (const [id, n] of Object.entries(cnt).sort((a, b) => b[1] - a[1])) if (n >= 2 && n >= recent.length * 0.2) add(id, { k: 'often', n, of: recent.length });
    // 2) lo que viene bajando: el último mes contra los dos de antes (como en "Tu progreso")
    if (mine.length) {
      const end = mine.at(-1).d, M = 30 * 864e5;
      for (const sk of PROG_SKILLS) {
        const of = (a, b) => mine.filter((e) => e.d > a && e.d <= b).map((e) => e.s?.[sk.id]).filter((v) => v != null);
        const now = of(end - M, end), before = of(end - 3 * M, end - M);
        if (now.length < 3 || before.length < 3) continue;
        const ch = Math.round(pctCh(avg(now), avg(before)));
        if (ch <= -3) add(PROG_FOCUS[sk.id], { k: 'down', sk: sk.id, n: -ch });
      }
    }
    // 3) lo más flojo. La precisión se mide distinto: un 100 baja la acc un tercio de lo que baja el "% sin errores".
    const low = PROG_SKILLS.map((sk) => {
      const v = recent.map((e) => e.s?.[sk.id]).filter((x) => x != null);
      return v.length < 3 ? null : { sk: sk.id, score: sk.id === 'acc' ? 100 - 3 * (100 - avg(v)) : avg(v) };
    }).filter(Boolean).sort((a, b) => a.score - b.score);
    for (const x of low.slice(0, 2)) add(PROG_FOCUS[x.sk], { k: 'low', sk: x.sk });
    return out.slice(0, PLAN_MAX);
  }
  function whyText(w) {
    if (!w) return '';
    if (w.k === 'often') return t('el análisis te lo marcó en {n} de tus últimos {m} replays', { n: w.n, m: w.of });
    if (w.k === 'down') return t('{x}: bajó {n}% en el último mes', { x: skName(w.sk), n: w.n });
    if (w.k === 'low') return t('{x}: es lo más flojo en tus replays', { x: skName(w.sk) });
    return '';
  }
  // Tu nivel: el de lo último que analizaste; si no, el de tus replays (estrellas); si no, uno estándar.
  function planLevel() {
    return baseLevel() ?? { stars: 4.5, bpm: 180, dt: false, from: null };
  }

  // ---------- franja "Nuevos para vos esta semana" (arriba de Mapas, en los 4 sub-modos) ----------
  // Ranked o loved de los últimos 7 días, de tu nivel (con DT si tu nivel es con DT) y sin los que marcaste.
  // Primero los que entrenan lo que te falta (como el Plan); sin nivel guardado, los más jugados de la semana.
  const NW_KEY = 'osu-coach-newweek-closed', NW_DAYS = 7, NW_N = 6;
  function newWeekPicks(db) {
    const lv = baseLevel();
    const since = Date.now() - NW_DAYS * 864e5;
    const fresh = (m) => !!m.rankedDate && Date.parse(m.rankedDate) >= since && STABLE.has(m.status) && !feedback[m.md5];
    const byPlays = (a, b) => (b.playcount ?? 0) - (a.playcount ?? 0);
    const oneSet = (list) => { const seen = new Set(), out = []; for (const x of list) { const k = x.m.setId ?? x.m.md5; if (seen.has(k)) continue; seen.add(k); out.push(x); if (out.length >= NW_N) break; } return out; };
    const top = () => oneSet(db.recDb.filter(fresh).sort(byPlays).map((m) => ({ m })));
    if (!lv?.stars) return { mode: 'top', maps: top() };
    const pool = poolFor(db, lvMods(lv)), st = lv.stars + modStars(lvMods(lv)) + starNudge();
    const cand = pool.recDb.filter((m) => fresh(m) && m.stars >= st - 0.7 && m.stars <= st + 0.5);
    if (!cand.length) return { mode: 'none', level: lv, maps: top() };
    // Lo que te falta según Tu progreso: cuánto entrena cada mapa esas cosas (percentil de sus rasgos).
    const foci = suggestFoci(myHist().mine).map((f) => f.id).filter((id) => L.FOCUS[id]?.traits);
    const fitOf = (m, id) => { const tw = Object.entries(L.FOCUS[id].traits), p = pool.pct.get(m) ?? pool.pct.get(m.nm); if (!p) return 0; return tw.reduce((s, [k, v]) => s + v * (p[k] ?? 0), 0) / tw.reduce((s, [, v]) => s + v, 0); };
    const scored = cand.map((m) => {
      const pop = Math.min(1, Math.log10(1 + (m.playcount ?? 0)) / 5), near = Math.exp(-(((m.stars - st) / 0.5) ** 2));
      let best = null, fit = 0;
      for (const id of foci) { const f = fitOf(m, id); if (f > fit) { fit = f; best = id; } }
      return { m, why: fit >= 0.6 ? best : null, score: (foci.length ? fit * 2 : 0) + near + pop * 0.6 };
    }).sort((a, b) => b.score - a.score);
    return { mode: 'level', level: lv, foci: foci.length, maps: oneSet(scored) };
  }
  function nwCard({ m, why }) {
    if (m.md5) cardMaps.set(m.md5, m);
    const set = m.setId, id = m.beatmapId;
    return `<div class="nw" data-md5="${m.md5 ?? ''}" data-mods="${modTag(m)}">
      <div class="cv" style="background-image:url('${cover(set, 'list@2x')}')">${set ? `<div class="play" data-set="${set}" title="${t('Escuchar')}">▶</div>` : ''}${m.md5 ? favBtn(m.md5) : ''}</div>
      <div class="nwi">
        <a class="t" ${m.md5 ? `data-sheet="${m.md5}"` : ''} ${id ? `href="https://osu.ppy.sh/b/${id}" target="_blank" rel="noopener"` : ''} title="${esc(m.artist)} - ${esc(m.title)} [${esc(m.version)}]">${esc(m.title)}</a>
        <div class="v">[${esc(m.version)}]</div>
        <div class="b">${modTag(m) ? `<span class="tag mods">${modTag(m)}</span>` : ''}${starBadge(m.stars)}<span class="bpm">${Math.round(m.bpm)} BPM</span>${statusTag(m)}</div>
        ${why ? `<div class="why">${t('entrena: {x}', { x: esc(focusName(why)) })}</div>` : ''}
        <div class="acts">${set ? `<a href="${mirror(set)}" title="${t('Descarga desde osu.direct (sin iniciar sesión)')}">⬇ .osz</a>` : ''}${set && m.md5 ? `<button data-pack="${m.md5}">${packHas(m) ? t('✓ en el pack') : t('+ pack')}</button>` : ''}</div>
      </div>
    </div>`;
  }
  async function renderNewWeek() {
    const box = $('#newWeek');
    if (!box) return;
    let db;
    try { db = await loadDb(); } catch { box.innerHTML = ''; return; }
    const r = newWeekPicks(db);
    if (!r.maps.length) { box.innerHTML = ''; return; }
    const closed = localStorage.getItem(NW_KEY) === '1';
    const sub = r.mode === 'level' ? t('ranked o loved en los últimos 7 días · de tu nivel (★{s}{dt})', { s: f1(r.level.stars), dt: lvMods(r.level) ? t(' con {m}', { m: lvMods(r.level) }) : '' }) + (r.foci ? t(' · primero lo que te falta') : '')
      : r.mode === 'none' ? t('esta semana no salió nada de tu nivel (★{s}): estos son los más jugados', { s: f1(r.level.stars) })
      : t('los más jugados de la semana · analizá un replay y te muestro los de tu nivel');
    box.innerHTML = `<div class="newweek${closed ? ' closed' : ''}">
      <button class="nwh" id="nwToggle" aria-expanded="${!closed}"><span class="nwtit">✦ ${r.mode === 'level' ? t('Nuevos para vos esta semana') : t('Nuevos esta semana')}</span><small>${sub}</small><span class="nwarr">▾</span></button>
      <div class="nwrow">${r.maps.map((x) => nwCard({ ...x, m: r.mode === 'level' ? withHD(x.m, lvMods(r.level)) : x.m })).join('')}</div>
    </div>`;
    $('#nwToggle').onclick = () => {
      const el = box.firstElementChild, c = el.classList.toggle('closed');
      $('#nwToggle').setAttribute('aria-expanded', String(!c));
      try { localStorage.setItem(NW_KEY, c ? '1' : '0'); } catch { /* no pasa nada */ }
    };
  }

  // size: mapas por sesión (4 a 6): uno para calentar, el desafío, y el resto del foco del día.
  function buildPlan(db, foci, why, level, size = 4) {
    const mk = lvMods(level);
    const pool = poolFor(db, mk);
    // El plan anterior deja lo que aprendió de tus intentos en cada habilidad.
    if (plan) { for (const id of new Set(plan.foci ?? [])) skl.planPast[id] = clampN((skl.planPast[id] ?? 0) + planTr(id, plan), -0.6, 0.6); saveSkl(); }
    const ex = new Set(Object.keys(feedback)), sets = new Set(); // nada que marcaste, y ningún set repetido en la semana
    // deltas: estrellas de más o de menos; si con la primera no hay mapas (p. ej. calentar a nivel bajo), prueba la siguiente.
    const pick = (id, deltas, n) => {
      const off = skillOffset(id, level.stars);
      for (const dStars of deltas) {
        const [r] = L.recommend(pool.recDb, [{ id, weight: 1, count: 1, findings: [] }], { stars: level.stars + modStars(mk) + off + dStars, bpm: bpmFor(id, level, mk) },
          { perFocus: n, maxFocus: 1, exclude: ex, excludeSets: sets, owned: db.owned, pct: pool.pct, tagNames: db.tagNames });
        if (!r.maps.length) continue;
        for (const x of r.maps) sets.add(x.map.setId ?? x.map.md5);
        return r.maps.map((x) => x.map.md5);
      }
      return [];
    };
    const days = PLAN_ORDER[foci.length - 1].map((fi) => {
      const id = foci[fi];
      return { focus: id, maps: [
        ...pick(id, [-0.7, -0.45, -0.25], 1).map((md5) => ({ md5, r: 'warm' })),
        ...pick(id, [0], size - 2).map((md5) => ({ md5, r: 'focus' })),
        ...pick(id, [0.5, 0.3], 1).map((md5) => ({ md5, r: 'push' })),
      ] };
    });
    return { start: Date.now(), foci, why, level: { stars: level.stars, bpm: level.bpm, dt: hasDT(mk), mods: mk }, size, days, done: {} };
  }

  // Cómo cambiaron tus puntajes desde que empezaste el plan: los replays jugados desde ese día contra el mes de antes.
  function planSince(mine, p) {
    const skills = [...new Set(p.foci.map((id) => FOCUS_PROG[id]).filter(Boolean))];
    const after = mine.filter((e) => e.d >= p.start), before = mine.filter((e) => e.d < p.start && e.d >= p.start - 30 * 864e5);
    const parts = [];
    for (const id of skills) {
      const a = after.map((e) => e.s?.[id]).filter((v) => v != null), b = before.map((e) => e.s?.[id]).filter((v) => v != null);
      if (a.length && b.length >= 3) parts.push({ id, d: Math.round(pctCh(avg(a), avg(b))) });
    }
    return { parts, n: after.length };
  }

  // ---------- intentos de cada mapa del plan ----------
  // Salen solos de "Tu progreso" (cada replay que analizás, desde el día que empezaste el plan), más los que anota
  // la app de escritorio al terminar un mapa del plan y los que anotás a mano (plan.tries[md5]: { d, acc, mi, m:1 }).
  const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return +x; };
  function triesOf(p, mine, md5) {
    const from = dayStart(p.start), seen = new Set(), out = [];
    for (const e of mine) if (e.md5 === md5 && e.d >= from && e.acc != null) { seen.add(e.k); out.push({ d: e.d, acc: e.acc, mi: e.mi, c: e.c, f: e.f }); }
    for (const x of p.tries?.[md5] ?? []) if (!x.k || !seen.has(x.k)) out.push(x);
    return out.sort((a, b) => a.d - b.d);
  }
  // first: tu primer intento (aunque haya sido fail). best: el mejor de los que pasaste (si no pasaste ninguno, de todos).
  // d: cuánto mejoraste (el mejor contra el primero); si el mejor fue el primero, el último contra el primero (rojo si bajó).
  function trySum(tr) {
    if (!tr.length) return { n: 0 };
    const pass = tr.filter((x) => !x.f), pool = pass.length ? pass : tr;
    const first = tr[0], last = tr.at(-1), best = pool.reduce((a, b) => (b.acc > a.acc ? b : a));
    const d = tr.length < 2 ? null : r1((best === first ? last.acc : best.acc) - first.acc);
    return { n: tr.length, passed: pass.length > 0, first, last, best, d, man: tr.filter((x) => x.m).length };
  }
  const pts = (d) => (d > 0 ? `+${d.toFixed(1)}%` : d < 0 ? `−${(-d).toFixed(1)}%` : '±0%');
  const dCls = (d) => (d >= 0.5 ? 'up' : d <= -0.5 ? 'down' : 'flat');
  // Línea chiquita con un punto por intento (hueco: anotado a mano; rojo: fail).
  function trySpark(tr) {
    const W = 92, H = 24, pad = 5, accs = tr.map((x) => x.acc);
    let lo = Math.min(...accs), hi = Math.max(...accs);
    if (hi - lo < 2) { const mid = (hi + lo) / 2; lo = mid - 1; hi = mid + 1; }
    const x = (i) => (tr.length === 1 ? W / 2 : pad + (i * (W - 2 * pad)) / (tr.length - 1));
    const y = (v) => pad + ((hi - v) * (H - 2 * pad)) / (hi - lo);
    const line = tr.length > 1 ? `<path d="${tr.map((t2, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(t2.acc).toFixed(1)}`).join('')}" fill="none" stroke="#ff66aa66" stroke-width="1.5" stroke-linejoin="round"/>` : '';
    const lang = window.I18N.lang;
    const dots = tr.map((t2, i) => {
      const tip = `${new Date(t2.d).toLocaleDateString(lang, { day: 'numeric', month: 'short' })}: ${f2(t2.acc)}%${t2.mi != null ? ` · ${t2.mi}✕` : ''}${t2.f ? ` · ${t('fail')}` : ''}${t2.m ? ` · ${t('a mano')}` : ''}`;
      const col = t2.f ? 'var(--miss)' : 'var(--pink)', r = i === tr.length - 1 ? 3.6 : 2.8;
      return `<circle cx="${x(i).toFixed(1)}" cy="${y(t2.acc).toFixed(1)}" r="${r}" fill="${t2.m ? 'var(--card)' : col}" stroke="${col}" stroke-width="1.5"><title>${esc(tip)}</title></circle>`;
    }).join('');
    return `<svg class="tryspark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">${line}${dots}</svg>`;
  }
  function tryBoxHtml(p, mine, md5) {
    const tr = triesOf(p, mine, md5), s = trySum(tr);
    const add = `<button type="button" class="tryadd tryan" data-tryan="${esc(md5)}" title="${esc(t('Analiza tu último replay de este mapa (o elegí el .osr) y lo anota como intento'))}">🔍 ${t('analizar')}</button><button type="button" class="tryadd" data-tryadd="${esc(md5)}">${t('+ anotar intento')}</button>`;
    if (!tr.length) return `<div class="tryrow none"><span>${t('Sin intentos todavía: analizá el replay o anotalo')}</span>${add}</div>`;
    const line = (tr.length === 1 ? t('1 intento · {a}%', { a: f1(s.best.acc) })
      : s.best === s.first ? t('{n} intentos · mejor {a}% · último {b}%', { n: tr.length, a: f1(s.best.acc), b: f1(s.last.acc) })
      : t('{n} intentos · mejor {a}% (antes {b}%)', { n: tr.length, a: f1(s.best.acc), b: f1(s.first.acc) }))
      + (s.passed ? '' : ` · <span class="tryfail">${t('todavía sin pasarlo')}</span>`);
    const tick = s.passed && !p.done[md5] ? `<button type="button" class="trytick" data-trytick="${esc(md5)}">${t('✓ Ya lo jugaste: tildarlo')}</button>` : '';
    return `<div class="tryrow">${trySpark(tr)}${s.best ? `<span class="trybest" title="${esc(t('tu mejor precisión en este mapa'))}">${f1(s.best.acc)}%</span>` : ''}${s.d != null ? `<span class="trydelta ${dCls(s.d)}">${pts(s.d)}</span>` : ''}${add}</div>
      <div class="tryline">${line}${s.man ? ` · <span class="tryman">${t('{n} a mano', { n: s.man })}</span>` : ''}</div>${tick}`;
  }
  // Informe de la semana: cuántos mapas jugaste, cuánto mejoraste en promedio y en qué mapa más.
  function planReportHtml(p, mine, db) {
    const all = p.days.flatMap((d) => d.maps.map((x) => x.md5));
    const sums = all.map((md5) => ({ md5, s: trySum(triesOf(p, mine, md5)) })).filter((x) => x.s.n);
    if (!sums.length) return '';
    const imp = sums.filter((x) => x.s.d != null);
    const avgD = imp.length ? r1(avg(imp.map((x) => x.s.d))) : null;
    const top = imp.filter((x) => x.s.d > 0).sort((a, b) => b.s.d - a.s.d)[0];
    const tm = top && db?.byMd5.get(top.md5);
    return `<div class="planreport">
      <div class="prh">${t('Informe de la semana')}</div>
      <div class="prt"><span>${t('Mapas jugados')}</span><b>${sums.length}<small> / ${all.length}</small></b></div>
      <div class="prt"><span>${t('Mejora promedio')}</span>${avgD != null ? `<b class="${dCls(avgD)}">${pts(avgD)}</b>` : `<b class="flat" title="${esc(t('jugá un mapa dos veces para ver cuánto mejoraste'))}">—</b>`}</div>
      <div class="prt"><span>${t('Lo que más mejoró')}</span>${top ? `<b class="prmap" title="${esc(tm ? `${tm.artist} - ${tm.title} [${tm.version}]` : '')}"><span>${esc(tm ? tm.title : '?')}</span><i class="up">${pts(top.s.d)}</i></b>` : '<b class="flat">—</b>'}</div>
    </div>`;
  }
  // Redibuja los intentos de un mapa y el informe sin tocar el resto de la página.
  function refreshTries(md5) {
    if (!plan) return;
    const { mine } = myHist();
    for (const box of $$(`[data-trybox="${CSS.escape(md5)}"]`)) box.innerHTML = tryBoxHtml(plan, mine, md5);
    const rep = $('#planReport');
    if (rep) rep.innerHTML = planReportHtml(plan, mine, planDb);
  }
  let planDb = null;
  const inPlan = (md5) => !!plan?.days.some((d) => d.maps.some((x) => x.md5 === md5));
  // ---------- analizar un replay desde el plan ----------
  // En la app busca tu último replay de ese mapa en la carpeta de osu!; si no está (o en la web), elegís el .osr.
  // El análisis queda en tu historial (cuenta como intento) y acá se ve un resumen corto.
  const planOsr = Object.assign(document.createElement('input'), { type: 'file', accept: '.osr', hidden: true });
  document.body.appendChild(planOsr);
  const pickOsr = () => new Promise((res) => {
    planOsr.value = '';
    planOsr.onchange = () => res(planOsr.files[0] ?? null);
    planOsr.oncancel = () => res(null);
    planOsr.click();
  });
  async function planAnalyze(md5) {
    const out = $(`[data-tryres="${CSS.escape(md5)}"]`);
    if (!out) return;
    let bytes = null, name = '';
    if (state.local) {
      const { replays = [] } = await fetch(apiUrl('replays?limit=1000')).then((r) => r.json()).catch(() => ({}));
      const r = replays.find((x) => x.md5 === md5);
      if (r) { bytes = await (await fetch(apiUrl(`replay/${r.id}`))).arrayBuffer(); name = r.name; }
    }
    if (!bytes) {
      const f = await pickOsr();
      if (!f) return;
      bytes = await f.arrayBuffer(); name = f.name;
    }
    out.innerHTML = `<div class="tryres-in"><div class="spin"></div>${t('Analizando {x}…', { x: esc(name) })}</div>`;
    try {
      const { rep, analysis: A } = await readAndAnalyze(bytes);
      const open = `<button type="button" class="btn" data-tryopen>${t('Ver todo en Analizar')}</button>`;
      if (rep.md5 !== md5) {
        out.innerHTML = `<div class="tryres-in warn">${t('Ese replay es de otro mapa: {x}.', { x: esc(A.map.title) })} ${open}</div>`;
      } else {
        histAdd([[rep, A]]);
        const before = plan && (+new Date(rep.score.info.date) || Date.now()) < dayStart(plan.start);
        refreshTries(md5); renderSkillLv();
        const fs = (A.findings ?? []).slice(0, 2);
        out.innerHTML = `<div class="tryres-in">
          <div class="tryres-h"><b>${f2(A.score.accuracy * 100)}%</b><span>${A.score.misses}✕</span><span>${A.score.maxCombo}x</span>${A.score.failedAt != null ? `<span class="tryfail">${t('fail')}</span>` : ''}</div>
          ${fs.length ? `<ul>${fs.map((f) => `<li class="${f.severity}">${esc(tr(f.tr?.title ?? f.title))}</li>`).join('')}</ul>` : `<p>${t('¡Nada fuera de lo normal en este replay! 🎉')}</p>`}
          ${before ? `<p class="muted">${t('Es de antes de empezar el plan: no cuenta como intento.')}</p>` : ''}
          ${open}</div>`;
      }
      $('[data-tryopen]', out).onclick = () => openReplay(bytes, name);
    } catch (e) {
      out.innerHTML = `<div class="tryres-in warn">${t('No pude analizar este replay: {x}', { x: esc(e.message) })}</div>`;
    }
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tryan]');
    if (b) planAnalyze(b.dataset.tryan);
  });
  function addPlanTry(md5, x) {
    plan.tries ??= {};
    (plan.tries[md5] ??= []).push(x);
    savePlan();
    refreshTries(md5);
  }
  document.addEventListener('click', (e) => {
    const add = e.target.closest('[data-tryadd]');
    if (add && plan) {
      const md5 = add.dataset.tryadd, box = add.closest('[data-trybox]');
      if ($('.tryform', box)) { $('.tryform', box).remove(); return; }
      const man = plan.tries?.[md5]?.some((x) => x.m);
      box.insertAdjacentHTML('beforeend', `<form class="tryform">
        <label>${t('Precisión')} <input type="number" name="acc" step="0.01" min="0" max="100" placeholder="95.20" required inputmode="decimal"> %</label>
        <label>${t('Misses')} <input type="number" name="mi" step="1" min="0" placeholder="${t('opcional')}" inputmode="numeric"></label>
        <button class="btn pri" type="submit">${t('Guardar')}</button>
        ${man ? `<button type="button" class="tryundo">${t('borrar el último anotado a mano')}</button>` : ''}
      </form>`);
      const f = $('.tryform', box);
      f.acc.focus();
      f.onsubmit = (ev) => {
        ev.preventDefault();
        const acc = Number(String(f.acc.value).replace(',', '.')), mi = f.mi.value === '' ? null : Math.max(0, Math.round(Number(f.mi.value)));
        if (!(acc > 0 && acc <= 100)) { f.acc.focus(); return; }
        addPlanTry(md5, { d: Date.now(), acc: r1(acc), ...(mi != null && !Number.isNaN(mi) ? { mi } : {}), m: 1 });
      };
      if ($('.tryundo', f)) $('.tryundo', f).onclick = () => {
        const arr = plan.tries[md5], i = arr.map((x) => !!x.m).lastIndexOf(true);
        if (i >= 0) arr.splice(i, 1);
        savePlan(); refreshTries(md5);
      };
      return;
    }
    const tick = e.target.closest('[data-trytick]');
    if (tick && plan) {
      const cb = $(`[data-plandone="${CSS.escape(tick.dataset.trytick)}"]`);
      if (cb && !cb.checked) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); }
      tick.remove();
    }
  });

  // fresh: al entrar a la pestaña se muestra tu plan, o se vuelven a calcular las sugerencias (pudiste analizar más replays).
  async function renderPlan(fresh = false) {
    const box = $('#plan-box');
    if (!box) return;
    if (fresh) { planSetup = null; helpButton('#sub-plan > h2', 'plan'); if (!guideSeen('plan')) setTimeout(() => showGuide('plan'), 400); }
    if (!plan || planSetup) return renderPlanSetup();
    box.innerHTML = `<div class="muted" style="font-weight:700;margin:4px 0 12px">${t('Cargando la base de mapas…')}</div>${skeletonCards(4)}`;
    const db = await loadDb();
    if (!plan || planSetup) return renderPlan(); // cambiaste algo mientras cargaba
    const p = plan, { mine } = myHist();
    planDb = db;
    const mapOf = (md5) => { const m = db.byMd5.get(md5); return m ? mapFor(m, lvMods(p.level)) : null; };
    const total = p.days.reduce((s, d) => s + d.maps.length, 0), done = p.days.reduce((s, d) => s + d.maps.filter((x) => p.done[x.md5]).length, 0);
    const since = planSince(mine, p);
    const ago = Math.floor((Date.now() - p.start) / 864e5);
    const col = (d) => (d >= 1 ? 'var(--ok)' : d <= -1 ? 'var(--miss)' : 'var(--muted)');
    box.innerHTML = `<div class="panel plancard">
      <div class="planhead">
        <div><b>${t('Tu semana: {x}', { x: p.foci.map((id) => esc(focusName(id))).join(' · ') })}</b>
          <div class="muted planmeta">${t('empezaste el {d}', { d: new Date(p.start).toLocaleDateString(window.I18N.lang, { day: 'numeric', month: 'short' }) })} · ★${f1(p.level.stars)} · ${Math.round(p.level.bpm)} BPM${lvMods(p.level) ? t(' · con {m}', { m: lvMods(p.level) }) : ''}</div></div>
        <button class="btn" id="planNew">${t('Armar otro plan')}</button>
      </div>
      <div class="planbar"><i id="planBarFill" style="width:${total ? (100 * done) / total : 0}%"></i></div>
      <div class="muted planmeta" id="planCount">${t('{d} de {n} mapas jugados', { d: done, n: total })}</div>
      ${p.foci.some((id) => p.why?.[id]) ? `<ul class="planwhy">${p.foci.filter((id) => p.why?.[id]).map((id) => `<li><b>${esc(focusName(id))}</b> — ${esc(whyText(p.why[id]))}</li>`).join('')}</ul>` : ''}
      <p class="planhow">${t('Cada sesión: un mapa para calentar, {n} del foco del día y un desafío un poco más difícil. Jugalos en orden y tildá cada uno cuando lo termines (no hace falta pasarlo).', { n: (p.size ?? 4) - 2 })}</p>
      <div class="plansince">${since.parts.length
        ? `${t('Desde que empezaste el plan ({n} replays):', { n: since.n })} ${since.parts.map((x) => `<span>${esc(skName(x.id).toLowerCase())} <b style="color:${col(x.d)}">${signed(x.d)}</b></span>`).join(', ')}`
        : t('Analizá replays mientras seguís el plan y acá vas a ver si mejora lo que estás practicando.')}</div>
      <div id="planReport">${planReportHtml(p, mine, db)}</div>
      ${done === total && total ? `<p class="plandone">🎉 ${t('¡Terminaste el plan! Analizá un par de replays para ver cómo te fue y armá el siguiente.')}</p>`
        : ago >= 7 ? `<p class="muted" style="font-weight:700">${t('Ya pasó una semana: si querés, armá otro plan con lo que te falta ahora.')}</p>` : ''}
    </div>
    ${p.days.map((d, i) => {
      const maps = d.maps.map((x) => ({ ...x, m: mapOf(x.md5) })).filter((x) => x.m);
      const dn = maps.filter((x) => p.done[x.md5]).length;
      return `<div class="focus planday" data-day="${i}" data-pfocus="${esc(d.focus)}">
        <div class="focus-h"><h3>${t('Sesión {n}', { n: i + 1 })} · ${esc(focusName(d.focus))}</h3><span class="target" data-daycount>${dn === maps.length && maps.length ? '✓ ' : ''}${dn}/${maps.length}</span>
          ${maps.length ? `<button class="btn" style="margin-left:auto;padding:5px 10px;font-size:13px" data-packall>${t('+ agregar la sesión al pack')}</button>` : ''}</div>
        ${maps.length ? warmRow() : ''}
        ${maps.length ? `<div class="maps">${maps.map((x) => `<div class="planitem${p.done[x.md5] ? ' done' : ''}">
          <label class="check plancheck"><input type="checkbox" data-plandone="${esc(x.md5)}"${p.done[x.md5] ? ' checked' : ''}> <span class="role role-${x.r}">${t(PLAN_ROLES[x.r])}</span> <span>${t('jugado')}</span></label>
          ${mapCard({ ...x.m, owned: db.owned.has(x.md5) }, { ppKey: ppKeyOf(x.m) })}
          <div class="trybox" data-trybox="${esc(x.md5)}">${tryBoxHtml(p, mine, x.md5)}</div><div class="tryres" data-tryres="${esc(x.md5)}"></div></div>`).join('')}</div>`
          : `<div class="empty">${t('No encontré mapas para esta sesión a tu nivel. Probá armar otro plan con otro nivel.')}</div>`}
      </div>`;
    }).join('')}`;
    warmPlace();
    $('#planNew').onclick = () => { planSetup = {}; renderPlan(); };
  }
  // Tildar un mapa: se guarda y se actualizan los números sin volver a dibujar todo.
  document.addEventListener('change', (e) => {
    const cb = e.target.closest('[data-plandone]');
    if (!cb || !plan) return;
    if (cb.checked) plan.done[cb.dataset.plandone] = Date.now(); else delete plan.done[cb.dataset.plandone];
    savePlan();
    cb.closest('.planitem').classList.toggle('done', cb.checked);
    refreshTries(cb.dataset.plandone); // aparece o se va el "tildarlo"
    const day = cb.closest('.planday'), boxes = $$('[data-plandone]', day), dn = boxes.filter((b) => b.checked).length;
    $('[data-daycount]', day).textContent = `${dn === boxes.length ? '✓ ' : ''}${dn}/${boxes.length}`;
    const all = $$('#plan-box [data-plandone]'), done = all.filter((b) => b.checked).length;
    warmPlace();
    $('#planBarFill').style.width = `${(100 * done) / all.length}%`;
    $('#planCount').textContent = t('{d} de {n} mapas jugados', { d: done, n: all.length });
    if (done === all.length) renderPlan(); // aparece el "terminaste"
  });

  function renderPlanSetup() {
    const box = $('#plan-box'), { mine } = myHist();
    if (!planSetup?.picked) {
      const sug = suggestFoci(mine), lv = planLevel();
      planSetup = { picked: sug.map((x) => x.id), why: Object.fromEntries(sug.map((x) => [x.id, x.why])), n: Math.min(30, mine.length), stars: lv.stars, bpm: lv.bpm, mods: lvMods(lv), from: lv.from, lv, size: plan?.size ?? 4 };
    }
    const S = planSetup;
    const intro = S.n
      ? (Object.keys(S.why).length ? t('Mirando tus últimos {n} replays, te propongo practicar esto. Podés cambiarlo (hasta 3):', { n: S.n }) : t('Con tus replays todavía no alcanza para saber qué te falta: elegí hasta 3 cosas para practicar.'))
      : t('Todavía no analizaste replays: elegí hasta 3 cosas para practicar (o analizá unos replays y te las propongo yo).');
    box.innerHTML = `<div class="panel plansetup">
      <p style="margin:0 0 12px;font-weight:700">${intro}</p>
      ${(() => { const w = modStats(mine).find((x) => x.d <= -1.5); return w && !S.mods ? `<p class="hint" style="margin:0 0 12px">💡 ${t('Con {m} tu precisión es {x}% más baja que sin mods: probá armar el plan con {m}.', { m: w.mk, x: f1(-w.d) })}</p>` : ''; })()}
      ${S.n ? '' : `<p style="margin:0 0 14px"><a class="btn" href="#/analizar">${t('Analizar replay')}</a> <a class="btn" href="#/completo">${t('Análisis completo')}</a></p>`}
      ${S.picked.some((id) => S.why[id]) ? `<ul class="planwhy">${S.picked.filter((id) => S.why[id]).map((id) => `<li><b>${esc(focusName(id))}</b> — ${esc(whyText(S.why[id]))}</li>`).join('')}</ul>` : ''}
      <div class="planskills" id="planSkills">${SKILL_GROUPS.map(([g, ids]) => {
        const ok = ids.filter((id) => L.FOCUS[id]);
        return ok.length ? `<div class="g">${t(g)}</div><div class="seg">${ok.map((id) => `<button type="button" class="btn${S.picked.includes(id) ? ' on' : ''}" data-pskill="${id}" title="${esc(t(L.FOCUS[id].label))}">${S.why[id] ? '★ ' : ''}${esc(focusName(id))}</button>`).join('')}</div>` : '';
      }).join('')}</div>
      <div class="searchbar skillbar planlevel">
        <span class="lbl">${t('Tu nivel:')}</span>
        <label for="planStars">★</label><input id="planStars" type="number" step="any" min="0" max="12" value="${f1(S.stars)}">
        <label for="planBpm">BPM</label><input id="planBpm" type="number" step="1" min="60" max="400" value="${Math.round(S.bpm)}">
        <div class="seg" id="planMods" role="group" aria-label="Mods">${[['nm', t('Sin mods')], ['hd', 'HD'], ['hr', 'HR'], ['dt', 'DT/NC']].map(([v, l]) => `<button type="button" class="btn" data-pmod="${v}">${l}</button>`).join('')}</div>
        <span class="sep"></span>
        <span class="lbl">${t('Mapas por sesión:')}</span>
        <div class="seg" id="planSize" role="group">${[4, 5, 6].map((n) => `<button type="button" class="btn${S.size === n ? ' on' : ''}" data-psize="${n}">${n}</button>`).join('')}</div>
        <span class="sep"></span>
        <button class="btn pri" id="planGo"${S.picked.length ? '' : ' disabled'}>${t('Armar mi plan de la semana')}</button>
        ${plan ? `<button class="btn" id="planBack">${t('Volver a mi plan')}</button>` : ''}
      </div>
      <div class="hint" id="planModHint">${S.mods ? esc(modHint(S.mods)) : ''}</div>
      <div class="hint">${esc(levelFromText(S.from ? S.lv : null))}${S.from ? ' ' + t('Cada habilidad se corre desde ahí según lo que te cuesta (mirá "Tu nivel" arriba).') : ''}</div>
    </div>`;
    const readLevel = () => { S.stars = Number($('#planStars').value) || S.stars; S.bpm = Number($('#planBpm').value) || S.bpm; };
    $('#planSkills').onclick = (e) => {
      const b = e.target.closest('[data-pskill]'); if (!b) return;
      const id = b.dataset.pskill;
      readLevel();
      if (S.picked.includes(id)) S.picked = S.picked.filter((x) => x !== id);
      else { S.picked.push(id); if (S.picked.length > PLAN_MAX) S.picked.shift(); }
      renderPlanSetup();
    };
    $('#planSize').onclick = (e) => {
      const b = e.target.closest('[data-psize]'); if (!b) return;
      S.size = Number(b.dataset.psize);
      $$('#planSize [data-psize]').forEach((x) => x.classList.toggle('on', x === b));
    };
    showMods($('#planMods'), 'data-pmod', S.mods);
    $('#planMods').onclick = (e) => {
      const b = e.target.closest('[data-pmod]'); if (!b) return;
      readLevel();
      S.mods = toggleMod(S.mods, b.dataset.pmod);
      showMods($('#planMods'), 'data-pmod', S.mods);
      $('#planModHint').textContent = S.mods ? modHint(S.mods) : '';
    };
    if ($('#planBack')) $('#planBack').onclick = () => { planSetup = null; renderPlan(); };
    $('#planGo').onclick = async () => {
      readLevel();
      const go = $('#planGo');
      go.disabled = true; go.textContent = t('Cargando la base de mapas…');
      const db = await loadDb(S.stars < LOW_NEED || autoLow());
      plan = buildPlan(db, S.picked.slice(0, PLAN_MAX), Object.fromEntries(S.picked.filter((id) => S.why[id]).map((id) => [id, S.why[id]])), { stars: S.stars, bpm: S.bpm, mods: S.mods, sp: Math.round(S.bpm) === Math.round(S.lv.bpm) ? mySp() : null }, S.size); // si escribiste otro BPM, vale el tuyo
      savePlan();
      planSetup = null;
      renderPlan();
      window.scrollTo({ top: $('#sub-plan').offsetTop - 80, behavior: 'smooth' });
    };
  }

  // ---------- empezando (#/empezar): un camino por escalones para los que recién arrancan ----------
  // 4 escalones de dificultad (≈2★ → 3.5★). En cada uno: mapas ranked populares, cortos, de BPM tranquilo y sin
  // streams ni sliders raros, y consejos básicos. Tildás los que pasaste; con 3 pasados subís al siguiente.
  const START_KEY = 'osu-coach-start', START_NEED = 3, START_PAGE = 6;
  const START_STEPS = [
    { lo: 1.5, hi: 2.25, label: '≈2★', tips: ['Primero apuntá a terminar el mapa: la precisión viene después.', 'Tocá cuando el círculo de afuera se cierra sobre la nota: seguí la música, no solo lo que ves.', 'Si el cursor se te escapa, bajá la sensibilidad del mouse o de la tableta.'] },
    { lo: 2.25, hi: 2.75, label: '≈2.5★', tips: ['En los sliders, mantené apretado hasta el final y seguí la pelotita.', 'Usá dos teclas (o tecla y click) alternando: cansa menos que una sola.', 'Si siempre fallás en la misma parte, repetí el mapa: practicar lo difícil es la idea.'] },
    { lo: 2.75, hi: 3.25, label: '≈3★', tips: ['Aparecen saltos más largos: mové el brazo, no solo la muñeca.', 'Mirá la nota que viene, no la que estás tocando.', 'Ahora sí, cuidá la precisión: apuntá a 90% o más.'] },
    { lo: 3.25, hi: 3.75, label: '≈3.5★', tips: ['Aparecen ráfagas cortas de notas (bursts): alterná las teclas sin apurarte.', 'Jugá algunos mapas un poco más largos para ganar aguante.', 'Cuando estos te salgan, analizá tus replays: osu!sensei te dice qué practicar.'] },
  ];
  let startSt = null;
  try { startSt = JSON.parse(localStorage.getItem(START_KEY) || 'null'); } catch { startSt = null; }
  if (!startSt || typeof startSt !== 'object') startSt = null;
  const saveStart = () => { try { localStorage.setItem(START_KEY, JSON.stringify(startSt)); } catch { /* sin lugar */ } };
  let startShown = 0; // cuántos mapas del escalón hay en pantalla (con "Mostrar más" suben)

  // Mapas del escalón, de más a menos recomendable para alguien que empieza.
  function startMaps(db, step) {
    const pct = db.pct, fbPlayed = new Set(Object.entries(feedback).filter(([, f]) => f.k === 'played').map(([k]) => k));
    const g = (x, s) => Math.exp(-(x * x) / (2 * s * s));
    const scored = [];
    for (const m of db.recDb) {
      if (m.stars < step.lo || m.stars >= step.hi) continue;
      if (m.status && m.status !== 'ranked' && m.status !== 'approved') continue; // loved puede ser cualquier cosa
      if (m.length < 45 || m.length > 200 || m.bpm > 200 || fbPlayed.has(m.md5)) continue;
      const p = pct.get(m) ?? {};
      const pop = Math.min(1, Math.log10(1 + (m.playcount ?? 0)) / 7);
      const calm = (1 - 0.5 * (p.streams ?? 0)) * (1 - 0.3 * (p.svVariety ?? 0)) * (1 - 0.3 * (p.bigJumps ?? 0)) * (1 - 0.2 * (p.rhythm ?? 0));
      scored.push({ m, s: pop * calm * g((m.length - 100) / 60, 1) * g((m.bpm - 150) / 40, 1) });
    }
    scored.sort((a, b) => b.s - a.s);
    const out = [], sets = new Set();
    for (const x of scored) { const k = x.m.setId ?? x.m.md5; if (sets.has(k)) continue; sets.add(k); out.push(x.m); }
    return out;
  }
  const stepOf = (stars) => { const k = START_STEPS.findIndex((s) => stars < s.hi); return k < 0 ? START_STEPS.length - 1 : k; };
  const passedIn = (db, i) => Object.keys(startSt.passed).filter((md5) => { const m = db.byMd5.get(md5); return m && m.stars >= START_STEPS[i].lo && m.stars < START_STEPS[i].hi; }).length;

  async function renderStart(fresh = false) {
    const box = $('#start-box');
    if (!box) return;
    if (fresh) startShown = START_PAGE;
    if (!state.db) box.innerHTML = `<div class="muted" style="font-weight:700;margin:4px 0 12px">${t('Cargando la base de mapas…')}</div>${skeletonCards(4)}`;
    const db = await loadDb(true);
    if (!startSt) {
      // Primera vez: arranca en el escalón de tu nivel, si ya analizaste algo.
      let lv = null;
      try { lv = JSON.parse(localStorage.getItem(LEVEL_KEY) || 'null'); } catch { lv = null; }
      startSt = { step: lv?.stars && !lvMods(lv) ? stepOf(lv.stars) : 0, passed: {} };
    }
    const i = Math.min(START_STEPS.length - 1, startSt.step | 0), step = START_STEPS[i];
    const all = startMaps(db, step), shown = all.slice(0, startShown);
    // Los que ya tildaste de este escalón quedan arriba, aunque no estén entre los primeros.
    const extra = Object.keys(startSt.passed).map((md5) => db.byMd5.get(md5)).filter((m) => m && m.stars >= step.lo && m.stars < step.hi && !shown.includes(m));
    const list = [...extra, ...shown];
    const done = passedIn(db, i), ready = done >= START_NEED, last = i === START_STEPS.length - 1;
    box.innerHTML = `<div class="seg startsteps" id="startSteps">${START_STEPS.map((s, k) => `<button class="btn${k === i ? ' on' : ''}" data-step="${k}">${passedIn(db, k) >= START_NEED ? '✓ ' : ''}${t('Escalón {n}', { n: k + 1 })} <small>${s.label}</small></button>`).join('')}</div>
      <div class="panel startcard">
        <h3>${t('Escalón {n}', { n: i + 1 })} · ${step.label}</h3>
        <ul class="starttips">${step.tips.map((x) => `<li>${t(x)}</li>`).join('')}</ul>
        <div class="planbar"><i style="width:${Math.min(100, (100 * done) / START_NEED)}%"></i></div>
        <div class="muted planmeta">${t('Pasaste {d} de {n} mapas de este escalón', { d: Math.min(done, START_NEED), n: START_NEED })}</div>
        ${ready ? `<p class="plandone">🎉 ${last ? t('¡Completaste el camino! Ya estás para las recomendaciones normales: probá Por habilidad o el Plan de práctica.') : t('¡Listo! Ya podés subir al escalón {n}.', { n: i + 2 })}
          ${last ? ` <a class="btn pri" href="#/plan">${t('Plan de práctica')}</a>` : ` <button class="btn pri" id="startUp">${t('Subir de escalón')}</button>`}</p>` : ''}
      </div>
      ${list.length ? `<div class="maps startmaps">${list.map((m) => `<div class="planitem${startSt.passed[m.md5] ? ' done' : ''}">
          <label class="check plancheck"><input type="checkbox" data-startpass="${esc(m.md5)}"${startSt.passed[m.md5] ? ' checked' : ''}> <span>${t('lo pasé')}</span></label>
          ${mapCard({ ...m, owned: db.owned.has(m.md5) })}</div>`).join('')}</div>
        ${all.length > startShown ? `<div class="more"><button class="btn" id="startMore">${t('Mostrar más')}</button></div>` : ''}`
        : `<div class="empty">${db.low.length ? t('No encontré mapas para este escalón.') : t('Todavía estamos sumando a la base los mapas de esta dificultad: van apareciendo solos en las próximas horas.')}</div>`}`;
    $('#startSteps').onclick = (e) => {
      const b = e.target.closest('[data-step]'); if (!b) return;
      startSt.step = Number(b.dataset.step); saveStart(); renderStart(true);
    };
    if ($('#startUp')) $('#startUp').onclick = () => {
      // Tu nivel pasa a ser el de este escalón (si no tenías uno más alto): así Por habilidad y el Plan arrancan de ahí.
      let lv = null;
      try { lv = JSON.parse(localStorage.getItem(LEVEL_KEY) || 'null'); } catch { lv = null; }
      if (!lv?.stars || (!lvMods(lv) && lv.stars < START_STEPS[i + 1].lo)) {
        const bpms = Object.keys(startSt.passed).map((md5) => db.byMd5.get(md5)?.bpm).filter(Boolean);
        try { localStorage.setItem(LEVEL_KEY, JSON.stringify({ stars: START_STEPS[i + 1].lo, bpm: bpms.length ? median(bpms) : 150, dt: false })); } catch { /* no pasa nada */ }
      }
      startSt.step = i + 1; saveStart(); renderStart(true);
      window.scrollTo({ top: $('#sub-empezar').offsetTop - 80, behavior: 'smooth' });
    };
    if ($('#startMore')) $('#startMore').onclick = () => { startShown += START_PAGE; renderStart(); };
  }
  document.addEventListener('change', (e) => {
    const cb = e.target.closest('[data-startpass]');
    if (!cb || !startSt) return;
    if (cb.checked) startSt.passed[cb.dataset.startpass] = Date.now(); else delete startSt.passed[cb.dataset.startpass];
    saveStart();
    renderStart();
  });

  function addRef(m) {
    if (!m || similarState.refs.some((r) => r.md5 === m.md5)) return renderSimilar();
    if (!similarState.refs.length) { similarState.text = $('#pText').value = $('#pInput').value = ''; } // lo que buscaste era para encontrar este
    similarState.refs.push(m);
    if (similarState.refs.length === 1 && !similarState.filters.stars) autoStars();
    if (m.stars < LOW_NEED && state.lowParts?.length) loadLow().then(() => similarState.ready && renderSimilar()); // parecidos de principiantes
    if (similarState.ready) { renderFilters(); renderSimilar(); } else initSimilar();
  }

  function renderRefs() {
    $('#pRefs').innerHTML = similarState.refs.map((m, i) => `<span class="refchip"><span>${esc(m.title)} [${esc(m.version)}]</span>${starBadge(simRef(m).stars)}<button data-del="${i}">✕</button></span>`).join('');
    $('#pRefs').onclick = (e) => { const b = e.target.closest('[data-del]'); if (!b) return; similarState.refs.splice(Number(b.dataset.del), 1); if (!similarState.refs.length && similarState.auto === String(similarState.filters.stars)) { delete similarState.filters.stars; renderFilters(); } renderSimilar(); };
    $('.textfilter', $('#sub-parecidos')).hidden = !similarState.refs.length; // sin mapa elegido, la caja de arriba ya filtra la lista
    if (!similarState.refs.length && document.activeElement !== $('#pInput')) $('#pInput').value = similarState.text;
    $('#pTitle').innerHTML = similarState.refs.length ? t('Mapas parecidos <small>elegí uno o varios mapas y filtrá</small>') : `${t('Todos los mapas')} <small>${t('lo último de osu! · elegí uno y te muestro los que se juegan parecido')}</small>`;
    $('#pInput').placeholder = similarState.refs.length ? t('Agregá otro mapa…') : t('Buscá por nombre, artista, mapper o dificultad…');
  }

  function renderFilters() {
    const box = $('#pFilters');
    box.innerHTML = FILTERS.map((f) => {
      const v = similarState.filters[f.key];
      return `<div class="fbox"><div class="filter${v ? ' set' : ''}" data-f="${f.key}">${f.label} ${v ? `<b>${f.fmt(v[0])} – ${fmtHi(f, v[1])}</b><span class="x" data-clear="${f.key}">✕</span>` : '—'}</div></div>`;
    }).join('') + `<div class="seg status" id="pStatus" title="${t('Estado del mapa en osu!')}">${STATUSES.map((s) => `<button class="btn st-${s.key}${similarState.status.has(s.key) ? ' on' : ''}" data-st="${s.key}">${s.label}</button>`).join('')}</div>
      <div class="seg" id="pMods" role="group" aria-label="Mods" title="${t('Buscar los parecidos con mods (estrellas, AR, OD y CS con el mod)')}">${[['nm', t('Sin mods')], ['hd', 'HD'], ['hr', 'HR'], ['dt', 'DT/NC']].map(([v, l]) => `<button type="button" class="btn" data-smod="${v}">${l}</button>`).join('')}</div>
      <label class="check"><input type="checkbox" id="pOwned"${similarState.onlyOwned ? ' checked' : ''}> ${t('Solo los que tengo')}</label>
      <button class="btn" id="pReset" title="${t('Sacar todos los filtros')}">↺</button>`;
    box.onclick = (e) => {
      const c = e.target.closest('[data-clear]');
      if (c) { delete similarState.filters[c.dataset.clear]; renderFilters(); renderSimilar(); return; }
      const fl = e.target.closest('[data-f]');
      if (fl && !e.target.closest('.pop')) openPop(fl.parentElement, FILTERS.find((x) => x.key === fl.dataset.f));
    };
    $('#pOwned').onchange = (e) => { similarState.onlyOwned = e.target.checked; renderSimilar(); };
    showMods($('#pMods'), 'data-smod', similarState.mods);
    $('#pMods').onclick = (e) => {
      const b = e.target.closest('[data-smod]'); if (!b) return;
      similarState.mods = toggleMod(similarState.mods, b.dataset.smod); similarState.modsFrom = false;
      autoStars(); renderFilters(); renderSimilar();
    };
    $('#pStatus').onclick = (e) => {
      const b = e.target.closest('[data-st]'); if (!b) return;
      const st = similarState.status, k = b.dataset.st;
      if (st.has(k)) { if (st.size > 1) st.delete(k); } else st.add(k); // al menos uno queda prendido
      renderFilters(); renderSimilar();
    };
    $('#pReset').onclick = () => { similarState.mods = ''; similarState.modsFrom = false; similarState.sort = null; $('#pInput').value = ''; similarState.filters = {}; similarState.onlyOwned = false; similarState.status = new Set(DEFAULT_STATUS); similarState.text = ''; $('#pText').value = ''; renderFilters(); renderSimilar(); };
  }

  // Ventanita de cada filtro: histograma + dos deslizadores + números
  function openPop(box, f, store = similarState.filters, onChange = renderSimilar, pool = similarState.pool) {
    $$('.pop').forEach((p) => p.remove());
    const vals = pool.map((m) => fget(f, m)).filter((v) => v != null);
    const lo = f.min, hi = f.max, bins = 24, hist = new Array(bins).fill(0);
    for (const v of vals) hist[Math.max(0, Math.min(bins - 1, Math.floor(((v - lo) / (hi - lo)) * bins)))]++;
    const hmax = Math.max(...hist, 1);
    const cur = (store[f.key] ?? [lo, hi]).map((v) => Math.min(hi, Math.max(lo, v)));
    const pop = document.createElement('div');
    pop.className = 'pop';
    pop.innerHTML = `
      <div class="inputs"><input type="number" step="${f.step}" value="${cur[0]}"> – <input type="number" step="${f.step}" value="${cur[1]}"></div>
      <div class="hist">${hist.map((c, i) => `<i data-i="${i}" style="height:${(c / hmax) * 100}%"></i>`).join('')}</div>
      <div class="range2"><div class="rail"></div><div class="sel"></div>
        <input type="range" min="${lo}" max="${hi}" step="${f.step}" value="${cur[0]}"><input type="range" min="${lo}" max="${hi}" step="${f.step}" value="${cur[1]}"></div>
      <div class="ticks"><span>${f.fmt(lo)}</span><span>${f.fmt((lo + hi) / 2)}</span><span>${f.fmt(hi)}</span></div>`;
    box.appendChild(pop);
    const [n1, n2] = $$('input[type=number]', pop), [r1, r2] = $$('input[type=range]', pop), sel = $('.sel', pop);
    let timer;
    const sync = (a, b, fromRange) => {
      a = Math.max(lo, Math.min(hi, a)); b = Math.max(lo, Math.min(hi, b));
      if (a > b) [a, b] = [b, a];
      if (fromRange) { n1.value = +a.toFixed(2); n2.value = +b.toFixed(2); } else { r1.value = a; r2.value = b; }
      sel.style.left = `${((a - lo) / (hi - lo)) * 100}%`; sel.style.width = `${((b - a) / (hi - lo)) * 100}%`;
      $$('.hist i', pop).forEach((el, i) => { const c = lo + ((i + 0.5) / bins) * (hi - lo); el.classList.toggle('in', c >= a && c <= b); });
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (a <= lo && b >= hi) delete store[f.key]; else store[f.key] = [a, b >= hi ? Infinity : b]; // al tope = "o más" (ej. mapas de más de 10 min)
        const head = $('.filter', box);
        head.classList.toggle('set', !!store[f.key]);
        head.innerHTML = `${f.label} ${store[f.key] ? `<b>${f.fmt(a)} – ${fmtHi(f, b)}</b><span class="x" data-clear="${f.key}">✕</span>` : '—'}`;
        onChange();
      }, 200);
    };
    r1.oninput = r2.oninput = () => sync(Number(r1.value), Number(r2.value), true);
    n1.onchange = n2.onchange = () => sync(Number(n1.value), Number(n2.value), false);
    sync(cur[0], cur[1], true);
    setTimeout(() => document.addEventListener('click', function close(e) {
      if (!pop.contains(e.target) && !box.contains(e.target)) { pop.remove(); document.removeEventListener('click', close); }
    }), 0);
  }

  // ---------- todos los mapas (Parecidos, cuando no elegiste ninguno) ----------
  // Como el buscador de osu!: una tarjeta por canción con todas sus dificultades, lo más nuevo primero, y más al bajar.
  const EX_STEP = 24;
  const EX_SORTS = [['new', '✨', 'Más nuevos'], ['plays', '🔥', 'Más jugados'], ['hard', '⭐', 'Más difíciles']];
  const exSort = () => similarState.sort ?? (wordsOf(similarState.text).length ? 'plays' : 'new'); // si buscás algo, primero lo más conocido
  // Los pending no tienen fecha. Un set se subió antes que cualquiera con número más alto, así que se subió, como mucho, el
  // día en que se rankeó el primero de esos: alcanza para ponerlos en su lugar entre los nuevos.
  function setDates() {
    const db = state.db;
    if (db.datesN === db.all.length) return db.dates;
    const by = new Map();
    for (const m of db.all) if (m.setId) { const d = m.rankedDate ? Date.parse(m.rankedDate) : null; if (!by.has(m.setId) || (d != null && by.get(m.setId) == null)) by.set(m.setId, d); }
    let low = Date.now();
    for (const id of [...by.keys()].sort((a, b) => b - a)) { const d = by.get(id); if (d == null) by.set(id, low); else if (d < low) low = d; }
    db.datesN = db.all.length;
    return (db.dates = by);
  }
  // Las canciones que tienen alguna dificultad que cumple los filtros: { id, all (todas), ok (las que cumplen), pick (la tuya) }.
  function exSets(pool) {
    const sets = new Map();
    for (const m of pool) { if (!m.setId) continue; const s = sets.get(m.setId); if (s) s.ok.push(m); else sets.set(m.setId, { id: m.setId, ok: [m] }); }
    const list = [...sets.values()], k = exSort(), dates = setDates();
    const val = k === 'plays' ? (s) => s.ok.reduce((a, m) => a + (m.playcount ?? 0), 0) : k === 'hard' ? (s) => Math.max(...s.ok.map((m) => m.stars)) : (s) => dates.get(s.id) ?? 0;
    for (const s of list) s.v = val(s);
    return list.sort((a, b) => b.v - a.v || b.id - a.id);
  }
  // La dificultad que se abre al tocar la tarjeta: la más cercana a tu nivel; sin nivel, la más difícil.
  function exPick(ok, lv) {
    const l = [...ok].sort((a, b) => a.stars - b.stars);
    return lv ? l.reduce((a, b) => (Math.abs(b.stars - lv) < Math.abs(a.stars - lv) ? b : a)) : l.at(-1);
  }
  function exCard(s, lv) {
    const mk = similarState.mods.replace('HD', ''), all = (state.db.bySet?.get(s.id) ?? s.ok).map((m) => mapFor(m, mk) ?? m).sort((a, b) => a.stars - b.stars);
    const ok = new Set(s.ok.map((m) => m.md5)), m = exPick(s.ok, lv), mods = modTag(withHD(m, similarState.mods)), top = all.at(-1).stars, lo = all[0].stars, mine = lv && Math.abs(m.stars - lv) <= 0.6;
    for (const x of all) if (!cardMaps.has(x.md5)) cardMaps.set(x.md5, x.nm ?? x);
    const dots = all.map((x) => `<button type="button" class="${ok.has(x.md5) ? '' : 'no'}${x.md5 === m.md5 && mine ? ' me' : ''}" style="--dc:${sheetColor(x.stars)}" data-sheet="${esc(x.md5)}" title="${esc(`★ ${f2(x.stars)} · ${x.version}`)}${x.md5 === m.md5 && mine ? ` · ${esc(t('la de tu nivel'))}` : ''}" aria-label="${esc(`★ ${f2(x.stars)} ${x.version}`)}"></button>`).join('');
    const plays = all.reduce((a, x) => a + (x.playcount ?? 0), 0);
    return `<article class="mset" data-md5="${esc(m.md5)}" data-mods="${mods}">
      <div class="cv"><img src="${cover(s.id, 'card')}" alt="" loading="lazy" decoding="async"><div class="ms-tags">${exSort() === 'new' && isNew(m) && STABLE.has(m.status) && m.status !== 'loved' ? `<span class="tag ranked">${t('RANKED')}</span>` : statusTag(m.nm ?? m)}${all.some((x) => x.owned) ? `<span class="tag owned">${t('✓ LO TENÉS')}</span>` : ''}</div>
        <div class="play" data-set="${s.id}" title="${t('Escuchar')}">▶</div><span class="ms-len">${mmss(m.length)}</span></div>
      <div class="ms-b"><button type="button" class="t" data-sheet="${esc(m.md5)}" title="${t('Ver la ficha del mapa')}">${esc(m.title)}</button><div class="a">${esc(m.artist)}</div><div class="by">${t('mapeado por <b>{x}</b>', { x: esc(m.creator) })}</div>
        <div class="ms-d">${dots}<span>★ ${lo === top ? f1(top) : `${f1(lo)} – ${f1(top)}`}</span></div>
        <div class="ms-f"><span>${Math.round(m.bpm)} BPM</span>${plays ? `<span title="${t('jugadas')}">▷ ${Intl.NumberFormat(window.I18N.lang, { notation: 'compact', maximumSignificantDigits: 3 }).format(plays)}</span>` : ''}<span class="sp"></span>${favBtn(m.md5, 'inrow')}<a href="${mirror(s.id)}" title="${t('Descarga desde osu.direct (sin iniciar sesión)')}" aria-label=".osz">⬇</a></div></div>
    </article>`;
  }
  // "Hoy", "Ayer", o la fecha: separa las tandas cuando está ordenado por lo más nuevo.
  function exDay(d) {
    const n = Math.floor(Date.now() / 864e5) - Math.floor(d / 864e5);
    return n <= 0 ? t('Hoy') : n === 1 ? t('Ayer') : new Date(d).toLocaleDateString(window.I18N.lang, { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', ...(n > 300 && { year: 'numeric' }) });
  }
  let exSeen = null;
  function exMore() {
    const E = similarState.ex, box = $('#p-result .sets');
    if (!E || !box) return;
    const lv = E.lv, next = E.list.slice(E.shown, E.shown + EX_STEP);
    let html = '';
    for (const s of next) {
      if (E.sort === 'new') { const d = Math.floor(s.v / 864e5); if (d !== E.day) { E.day = d; html += `<h3 class="ms-day">${esc(exDay(s.v))}</h3>`; } }
      html += exCard(s, lv);
    }
    box.insertAdjacentHTML('beforeend', html);
    E.shown += next.length;
    const end = $('#exEnd'); if (end) end.hidden = E.shown >= E.list.length;
  }
  const exNear = (lv) => { const f = similarState.filters.stars; return !!lv && !!f && f[0] === r1(Math.max(0, lv - 0.5)) && f[1] === r1(lv + 0.4); };
  // Las dificultades fáciles (menos de 3.5★) se bajan aparte: acá hacen falta todas. Si ya bajaste por la lista, no se mueve nada.
  function exLow() {
    if (state.lowParts?.length && !similarState.refs.length) loadLow().then(() => { if (!similarState.ex || (similarState.ex.shown <= EX_STEP * 2 && !sheet)) renderSimilar(); }).catch(() => {});
  }
  function renderExplore(out, pool) {
    setMaps({ setId: -1 }); // arma la lista de dificultades de cada canción, si falta
    const base = baseLevel(), lv = base && normMods(lvMods(base)).replace('HD', '') === similarState.mods.replace('HD', '') ? base.stars : null, list = exSets(pool), sort = exSort();
    similarState.ex = { list, sort, lv, shown: 0, day: null };
    out.innerHTML = `<div class="exbar"><div class="seg" role="group" aria-label="${t('Ordenar')}">${EX_SORTS.map(([k, i, l]) => `<button type="button" class="btn${k === sort ? ' on' : ''}" data-exs="${k}" aria-pressed="${k === sort}">${i} ${t(l)}</button>`).join('')}</div>
        ${lv ? `<button type="button" class="btn${exNear(lv) ? ' on' : ''}" data-exlv aria-pressed="${exNear(lv)}" title="${t('Solo los que tienen una dificultad cerca de tu nivel')}">🎯 ${t('De mi nivel (★{s})', { s: f1(r1(lv)) })}</button>` : ''}
        <span class="muted">${t('{n} canciones', { n: list.length.toLocaleString(window.I18N.lang) })}</span></div>
      ${list.length ? `<div class="sets"></div><div class="more" id="exEnd"><button type="button" class="btn" data-exmore>${t('Mostrar más')}</button></div>` : `<div class="empty">${t(wordsOf(similarState.text).length ? 'Ningún mapa coincide con ese texto y esos filtros.' : 'Ningún mapa cumple esos filtros. Probá abrir un poco los rangos.')}</div>`}`;
    out.onclick = (e) => {
      const s = e.target.closest('[data-exs]'); if (s) { similarState.sort = s.dataset.exs; renderSimilar(); return; }
      if (e.target.closest('[data-exlv]')) { if (exNear(lv)) delete similarState.filters.stars; else similarState.filters.stars = [r1(Math.max(0, lv - 0.5)), r1(lv + 0.4)]; renderFilters(); renderSimilar(); return; }
      if (e.target.closest('[data-exmore]')) exMore();
    };
    exSeen?.disconnect();
    if (!list.length) return;
    exMore();
    exSeen = new IntersectionObserver((l) => { if (l.some((x) => x.isIntersecting)) exMore(); }, { rootMargin: '900px' });
    exSeen.observe($('#exEnd'));
  }

  function renderSimilar() {
    renderRefs();
    const out = $('#p-result');
    if (!similarState.ready) return;
    const words = wordsOf(similarState.text);
    // Volver a la sección no la redibuja: seguís en el mismo lugar de la lista.
    const F = similarState, key = JSON.stringify([F.refs.map((m) => m.md5), Object.entries(F.filters).map(([k, v]) => [k, ...v.map(String)]), F.onlyOwned, [...F.status], F.text, F.mods, F.sort, F.missing, F.pool.length, baseLevel()?.stars]);
    if (key === F.drawn && out.firstElementChild) return;
    F.drawn = key; F.ex = null; exSeen?.disconnect(); out.onclick = null;
    if (!similarState.refs.length && !words.length) {
      if (similarState.missing) { similarState.missing = false; out.innerHTML = `<div class="empty" style="margin-top:10px">${t('Ese mapa no está en la base (solo tiene mapas ranked, loved, qualified y pending de 1.5★ para arriba). Buscá otro arriba.')}</div>`; return; }
    }
    let pool = simPool();
    const yr = FILTERS.find((f) => f.key === 'year'), fy = similarState.filters.year;
    if (fy) pool = pool.filter((m) => { const y = yr.get(m); return y != null && y >= fy[0] && y <= fy[1]; });
    if (similarState.onlyOwned) pool = pool.filter((m) => m.owned);
    pool = pool.filter(statusOk);
    if (words.length) pool = pool.filter((m) => textOk(m, words));
    const { year, ...filters } = similarState.filters;
    // Sin mapa de referencia: todos los que cumplen, como el buscador de osu!.
    if (!similarState.refs.length) { renderExplore(out, pool.filter((m) => FILTERS.every((f) => f.key === 'year' || inRange(fget(f, m), filters[f.key])))); return; }
    const res = L.findSimilar(pool, L.averageVector(similarState.refs.map(simRef)), {
      filters: { ...filters, exclude: new Set(similarState.refs.map((r) => r.md5)) }, limit: 40, scales: similarState.scales,
    });
    out.innerHTML = res.length
      ? `<div class="muted" style="font-weight:700;margin:4px 0 12px">${t('{n} mapas · de {m} en la base', { n: res.length, m: pool.length })}${similarState.mods ? ' · ' + (similarState.modsFrom ? t('con {m}, como tu jugada (tocá "Sin mods" para verlos sin mods)', { m: similarState.mods }) : t('con {m}', { m: similarState.mods })) : ''}</div><div class="maps">${res.map((r) => mapCard(withHD(r.map, similarState.mods), { score: r.match, label: t('parecido'), ppKey: ppKeyOf(r.map) })).join('')}</div>`
      : `<div class="empty">${t('Ningún mapa cumple esos filtros. Probá abrir un poco los rangos.')}</div>`;
  }

  // ---------- tu perfil (top plays) ----------
  const STYLE = [
    { key: 'jumps', label: t('saltos'), focus: 'jumps' },
    { key: 'bigJumps', label: t('saltos grandes'), focus: 'big-jumps' },
    { key: 'sharpAngles', label: t('saltos de ida y vuelta'), focus: 'sharp-angles' },
    { key: 'bursts', label: t('bursts'), focus: 'bursts' },
    { key: 'streams', label: t('streams largos'), focus: 'streams' },
    { key: 'maxStream', label: t('streams muy largos (resistencia)'), focus: 'stamina' },
    { key: 'sliders', label: t('sliders'), focus: 'sliders' },
    { key: 'svVariety', label: t('cambios de velocidad de slider (tech)'), focus: 'sliders' },
    { key: 'rhythm', label: t('ritmos variados'), focus: 'rhythm-misses' },
    { key: 'density', label: t('mapas densos'), focus: null },
  ];
  // Estrellas de una jugada con sus mods: osu! manda siempre las del mapa sin mods.
  const playStars = (s) => {
    const ms = modsOf(s), pp = s.map?.pp, sp = (s.mods ?? []).find((m) => m.settings?.speed_change)?.settings.speed_change;
    if (sp && sp !== 1.5) return s.stars; // velocidad a mano: la base no la tiene
    const dt = rateOf(ms) > 1, hr = ms.includes('HR');
    return (dt && hr ? pp?.hrdt?.stars ?? pp?.dt?.stars : dt ? pp?.dt?.stars : hr ? pp?.hr?.stars : null) ?? s.stars;
  };
  const rateOf = (mods) => (mods.some((m) => m === 'DT' || m === 'NC') ? 1.5 : mods.includes('HT') ? 0.75 : 1);
  const modsOf = (s) => (s.mods ?? []).map((m) => (typeof m === 'string' ? m : m.acronym));

  const uInput = $('#uInput');
  uInput.value = localStorage.getItem('osu-coach-user') ?? '';
  $('#uForm').onsubmit = (e) => { e.preventDefault(); if (!uInput.value.trim()) return; location.hash = '#/perfil/analisis'; runProfile(uInput.value.trim()); };

  async function runProfile(name) {
    const prog = $('#uProg'), bar = $('div', prog), status = $('#uStatus'), out = $('#u-result');
    if (!state.online) { status.textContent = t('No hay conexión con el servidor. Probá de nuevo en un rato.'); return; }
    prog.hidden = false; bar.style.width = '5%';
    out.innerHTML = `<div class="skelhero"></div>${skeletonCards(4)}`; // fantasma mientras carga
    status.textContent = t('Buscando a {x}…', { x: name });
    try {
      const r = await fetchOsu(`user/${encodeURIComponent(name)}`, (n) => { status.textContent = t('osu! está ocupado, reintentando… ({n} de 3)', { n }); });
      const data = await r.json();
      if (!r.ok) throw new Error(err(data.error));
      localStorage.setItem('osu-coach-user', data.user.username);
      const db = await loadDb(median(data.scores.slice(0, 20).map((s) => s.stars ?? 99)) < LOW_NEED || autoLow());
      // Huella de cada mapa del top (de la base, o se calcula en el momento)
      const scores = data.scores;
      for (const s of scores) s.map = db.byId.get(s.beatmapId) ?? db.byMd5.get(s.md5);
      const missing = scores.filter((s) => !s.map);
      let doneN = 0;
      const queue = [...missing];
      await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) {
        const s = queue.shift();
        {
          status.textContent = t('Preparando mapas de tu top que no están en la base ({i} de {n})…', { i: ++doneN, n: missing.length });
          let info = miGet(s);
          if (info) { /* ya calculado otra vez */ } else if (state.local && !state.desktop) {
            const j = await (await fetchOsu(`mapinfo/${s.beatmapId}`)).json();
            if (!j.error) info = j;
          } else {
            // publicado: el Worker solo trae el .osu; la huella y el pp se calculan acá en el navegador
            try {
              const { osu } = await (await fetchOsu(`osu/${s.beatmapId}`)).json();
              info = L.mapInfoFromOsu(osu, { md5: s.md5, beatmapId: s.beatmapId, setId: s.setId, stars: s.stars });
              if (info) miLoad()[s.beatmapId] = { ...info, _at: Date.now() };
            } catch { /* mapa raro: lo salteamos */ }
            await tick();
          }
          if (info) { s.map = info; db.byId.set(info.beatmapId, info); }
        }
        bar.style.width = `${10 + (doneN / Math.max(1, missing.length)) * 85}%`;
      } }));
      if (missing.length) miSave();
      bar.style.width = '100%';
      status.textContent = '';
      setTimeout(() => (prog.hidden = true), 400);
      renderProfile(data.user, scores.filter((s) => s.map), db);
      renderMine(true);
      countUp(out);
    } catch (e) {
      prog.hidden = true;
      status.textContent = psub === 'analisis' ? '' : e.message;
      out.innerHTML = `<div class="error">${esc(e.message)}</div>`;
    }
  }

  // Mapas del top que no están en la base (fuera de 4.5★-8★, por ejemplo): la huella y el pp se calculan una vez
  // y quedan guardados en el navegador, así la próxima vez el perfil carga al toque.
  const MI_KEY = 'osu-coach-mapinfo-v1';
  let miCache = null;
  const miLoad = () => (miCache ??= (() => { try { return JSON.parse(localStorage.getItem(MI_KEY) || '{}'); } catch { return {}; } })());
  const miGet = (s) => { const e = miLoad()[s.beatmapId]; return e && e.md5 === s.md5 ? e : null; };
  function miSave() {
    const c = miLoad(), ids = Object.keys(c);
    if (ids.length > 500) ids.sort((a, b) => (c[a]._at ?? 0) - (c[b]._at ?? 0)).slice(0, ids.length - 500).forEach((id) => delete c[id]);
    try { localStorage.setItem(MI_KEY, JSON.stringify(c)); } catch { /* sin lugar: no pasa nada, se recalcula */ }
  }

  // ---------- estilo según la comunidad (tags de osu! votados por jugadores) ----------
  // Cada categoría junta tags: "skillset/jumps" y todos los "jumps/…", etc. focus: habilidad de "Por habilidad" para practicarla.
  const COMM = [
    { label: 'Saltos', color: '#ff66aa', tags: ['skillset/jumps', 'jumps/'], focus: 'jumps' },
    { label: 'Streams', color: '#66ccff', tags: ['skillset/streams', 'streams/'], focus: 'streams' },
    { label: 'Tech', color: '#b388ff', tags: ['skillset/tech', 'tech/', 'sliders/'], focus: 'tech' },
    { label: 'Lectura', color: '#ffcc33', tags: ['skillset/reading', 'reading/'], focus: 'low-ar' },
    { label: 'Precisión', color: '#88dd55', tags: ['skillset/precision'], focus: 'precision' },
    { label: 'Alt', color: '#66ccff', tags: ['skillset/alt'], focus: 'alt' },
  ];
  // "de saltos" → en inglés "jump": arma "mapas de saltos" / "jump maps"
  const kindOf = (c) => t('de ' + c.label.toLowerCase());
  const commCat = (name) => COMM.findIndex((c) => c.tags.some((p) => (p.endsWith('/') ? name.startsWith(p) : name === p)));
  // Reparto de un mapa entre las categorías (0-1, suma 1), según los votos de sus tags. null si no tiene.
  function commShares(m, names) {
    const v = COMM.map(() => 0); let tot = 0;
    for (const x of m?.tags ?? []) {
      if (x.votes < 2) continue;
      const c = commCat(names[x.id]?.[0] ?? '');
      if (c >= 0) { v[c] += x.votes; tot += x.votes; }
    }
    return tot ? v.map((a) => a / tot) : null;
  }
  // Promedio de tu top (los primeros pesan más) contra el de un mapa ranked con tags. gaps: lo que casi no tenés.
  function communityStyle(maps, db) {
    const names = db.tagNames ?? {};
    db.commBase ??= (() => {
      const all = db.main.map((m) => commShares(m, names)).filter(Boolean);
      return all.length ? COMM.map((_, i) => all.reduce((s, v) => s + v[i], 0) / all.length) : null;
    })();
    if (!db.commBase) return null;
    let wsum = 0; const mine = COMM.map(() => 0), used = [];
    maps.forEach((m, i) => { const v = commShares(m, names); if (!v) return; const w = 0.95 ** i; wsum += w; used.push(m); v.forEach((x, k) => { mine[k] += w * x; }); });
    if (used.length < 10) return null; // muy pocos mapas de tu top tienen tags todavía
    const share = mine.map((x) => x / wsum);
    const cats = COMM.map((c, i) => ({ ...c, mine: share[i], base: db.commBase[i] }));
    return { cats, count: used.length, total: maps.length, gaps: cats.filter((c) => c.base >= 0.05 && c.mine < c.base * 0.5).sort((a, b) => a.mine / a.base - b.mine / b.base).slice(0, 2) };
  }
  function communityHtml(comm) {
    if (!comm) return '';
    const max = Math.max(...comm.cats.map((c) => Math.max(c.mine, c.base)), 0.01);
    return `${comm.cats.map((c) => `<div class="bar" style="grid-template-columns:90px 1fr 50px"><div style="color:${c.color};font-weight:800">${t(c.label)}</div>
        <div class="track" style="position:relative;overflow:visible"><div class="fill" style="width:${(c.mine / max) * 100}%;background:${c.color}"></div>
          <div title="${t('mapa ranked promedio')}" style="position:absolute;left:${(c.base / max) * 100}%;top:-3px;width:2px;height:16px;background:var(--dim)"></div></div>
        <div class="n">${Math.round(c.mine * 100)}%</div></div>`).join('')}
      <p class="muted" style="font-size:13px;margin:6px 0 0">${comm.gaps.length ? t('Casi no tenés mapas {x} en tu top: abajo hay mapas para practicarlo.', { x: comm.gaps.map(kindOf).join(t(' y ')) }) : t('Tu top está bastante repartido.')} ${t('(la línea gris es un mapa ranked promedio)')}</p>`;
  }

  // Cómo te va según el tipo de mapa (tags de la comunidad): precisión y notas con error de tus replays,
  // cada replay pesa según cuánto de cada categoría le votaron a su mapa.
  function tagPerformance(A, db) {
    const names = db.tagNames ?? {};
    const rows = A.map((a) => {
      let n = 0, bad = 0;
      for (const g of Object.values(a.byKind)) { n += g.n; bad += g.miss + g.meh; }
      return { a, n, bad, sh: commShares(db.byMd5.get(a.md5), names) };
    });
    const tagged = rows.filter((r) => r.sh);
    if (tagged.length < 5) return null;
    const sum = (list, f) => list.reduce((x, r) => x + f(r), 0);
    const all = { acc: sum(rows, (r) => r.a.score.accuracy) / rows.length, bad: sum(rows, (r) => r.bad) / Math.max(1, sum(rows, (r) => r.n)) };
    const cats = COMM.map((c, i) => {
      const w = (r) => r.sh?.[i] ?? 0, W = sum(tagged, w);
      const plays = tagged.filter((r) => w(r) >= 0.25).length;
      if (W < 1.5 || plays < 3) return null;
      const acc = sum(tagged, (r) => w(r) * r.a.score.accuracy) / W;
      const bad = sum(tagged, (r) => w(r) * r.bad) / Math.max(1, sum(tagged, (r) => w(r) * r.n));
      return { ...c, plays, acc, bad, stars: sum(tagged, (r) => w(r) * r.a.map.stars) / W, dAcc: acc - all.acc };
    }).filter(Boolean);
    if (!cats.length) return null;
    const worst = cats.filter((c) => c.plays >= 5).filter((c) => c.dAcc <= -0.008 || c.bad >= all.bad * 1.3).sort((x, y) => x.dAcc - y.dAcc)[0];
    const midStars = median(cats.map((c) => c.stars));
    const best = cats.filter((c) => c !== worst && c.plays >= 5 && c.dAcc >= 0.008 && c.stars >= midStars - 0.2).sort((x, y) => y.dAcc - x.dAcc)[0];
    return { cats, all, worst, best, midStars, count: tagged.length, total: rows.length };
  }
  function tagPerfHtml(p) {
    const pc = (v) => (v * 100).toFixed(1);
    const row = (c) => {
      const d = c.dAcc * 100, col = d <= -0.8 ? 'var(--miss)' : d >= 0.8 ? 'var(--ok)' : 'var(--dim)';
      return `<tr><td style="color:${c.color};font-weight:800">${t(c.label)}</td><td>${pc(c.acc)}% <span style="color:${col};font-weight:800">${d >= 0 ? '+' : ''}${d.toFixed(1)}</span></td>
        <td>${pc(c.bad)}%</td><td>★${f1(c.stars)}</td><td class="muted">${c.plays}</td></tr>`;
    };
    const msg = [];
    if (p.worst) {
      msg.push(t('En mapas {x} te va peor: {a}% de precisión contra {b}% en general.', { x: kindOf(p.worst), a: pc(p.worst.acc), b: pc(p.all.acc) }));
      if (p.worst.stars < p.midStars + 0.2) msg.push(t('Y no es porque sean más difíciles: tienen estrellas parecidas a las demás.'));
      msg.push(t('En "Por habilidad" podés buscar mapas de eso para practicarlo.'));
    }
    if (p.best) msg.push(t('Donde mejor te va: {x}.', { x: t(p.best.label).toLowerCase() }));
    if (!msg.length) msg.push(t('Te va parecido en todos los tipos de mapa.'));
    return `<h2>${t('Según el tipo de mapa')} <small>${t('tags votados por los jugadores de osu! en {n} de tus {m} replays', { n: p.count, m: p.total })}</small></h2>
      <p style="margin:4px 0 10px">${esc(msg.join(' '))}</p>
      <table class="rtab"><thead><tr><th>${t('Tipo')}</th><th>${t('Precisión')}</th><th>${t('Notas con error')}</th><th>${t('Estrellas')}</th><th>${t('Replays')}</th></tr></thead>
      <tbody>${p.cats.map(row).join('')}<tr><td class="muted">${t('En general')}</td><td>${pc(p.all.acc)}%</td><td>${pc(p.all.bad)}%</td><td></td><td class="muted">${p.total}</td></tr></tbody></table>`;
  }

  const farmScales = new Map(); // escalas de similitud por mod: se calculan una vez
  const FARM_KEY = 'osu-coach-farm-mods', FARM_STEP = 10; // mods elegidos en Perfil (como skillMods)
  // pp con 98%. Con HR la base trae solo el SS: se estima con la misma proporción que sin HR.
  const farmPp = (m) => (m.hr ? (m.pp[m.dt ? 'dt' : 'nm']?.ss ? m.pp[ppKeyOf(m)].ss * (m.pp[m.dt ? 'dt' : 'nm'][98] / m.pp[m.dt ? 'dt' : 'nm'].ss) : 0) : m.pp?.[ppKeyOf(m)]?.[98] ?? 0);
  // Aviso para los que recién empiezan: los manda al camino por escalones.
  const startHint = () => `<div class="note starthint">🌱 ${t('¿Recién empezás? En <a href="#/empezar">Mapas → Empezando</a> tenés un camino por escalones, con mapas fáciles y consejos.')}</div>`;
  function renderProfile(user, scores, db) {
    const own = isMe(user.username);
    seenUser = user.username;
    if (own) saveCard(user, scores);
    for (const s of scores) if (s.map.md5) cardMaps.set(s.map.md5, s.map);
    // Sin top plays (cuenta nueva): no hay nada que analizar todavía.
    if (!scores.length) {
      $('#u-result').innerHTML = `<section><div class="panel" style="margin-top:20px">
        <h2>${esc(user.username)}</h2>
        <p style="font-weight:700">${t('Todavía no tenés partidas en tu top de osu!, así que no hay nada para analizar. Arrancá por el camino para los que empiezan: cuando tengas unas cuantas partidas, volvé acá.')}</p>
        <p><a class="btn pri" href="#/empezar">${t('Empezando')}</a></p></div></section>`;
      return;
    }
    const w = scores.map((_, i) => 0.95 ** i);
    const wsum = w.reduce((a, b) => a + b, 0);
    const wavg = (f) => scores.reduce((a, s, i) => a + f(s) * w[i], 0) / wsum;
    // ¿qué tiene tu top comparado con un mapa ranked promedio?
    // Comparado con un mapa ranked promedio: de 3.5★ para arriba, o con los fáciles si tu top es de menos de 3.5★.
    const pool = median(scores.slice(0, 20).map((s) => s.map.stars)) < LOW && db.low.length >= 200 ? db.low : db.main;
    const stat = (k) => { const v = pool.map((m) => m.style[k]); const mu = v.reduce((a, b) => a + b, 0) / v.length; const sd = Math.sqrt(v.reduce((a, b) => a + (b - mu) ** 2, 0) / v.length) || 1; return { mu, sd }; };
    const traitsZ = STYLE.map((t) => { const { mu, sd } = stat(t.key); return { ...t, z: (wavg((s) => s.map.style[t.key]) - mu) / sd }; });
    const strong = traitsZ.filter((t) => t.z > 0.35).sort((a, b) => b.z - a.z);
    const gaps = traitsZ.filter((t) => t.z < -0.3 && t.focus).sort((a, b) => a.z - b.z);
    const aimShare = wavg((s) => s.map.style.aimShare), aimPool = stat('aimShare').mu;
    // mods
    const modCount = {};
    for (const s of scores) { const ms = modsOf(s).filter((m) => m !== 'CL'); const k = ms.length ? ms.join('') : 'NM'; modCount[k] = (modCount[k] || 0) + 1; }
    const modTop = Object.entries(modCount).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const dtShare = scores.filter((s) => rateOf(modsOf(s)) > 1).length / scores.length;
    const fc = scores.filter((s) => s.perfect || s.misses === 0).length;
    const top20 = scores.slice(0, 20);
    const level = { stars: median(top20.map((s) => s.map.stars)), bpm: median(top20.map((s) => s.map.bpm)) };
    const effBpm = median(top20.map((s) => s.map.bpm * rateOf(modsOf(s))));

    // Para sumar pp: parecidos a tu top 15 (tal como los jugaste, con su mod), pero solo los que con 98% te dan más pp
    // que tu play #100. Con los mods que elegiste; si nunca elegiste, con los que más usás en tu top (mainMods).
    const ppTop = scores.map((s) => s.pp ?? 0).sort((a, b) => b - a);
    const ppFloor = ppTop.length >= 100 ? ppTop[99] : 0; // con menos de 100 plays, cualquier mapa suma
    const weighted = (list) => list.slice(0, 100).reduce((sum, p, i) => sum + p * 0.95 ** i, 0);
    const gainOf = (p) => Math.round(weighted([...ppTop, p].sort((a, b) => b - a)) - weighted(ppTop));
    const hrTopShare = scores.filter((s) => modsOf(s).includes('HR')).length / scores.length;
    const farm = { mods: '', shown: FARM_STEP, list: null };
    const farmRef = scores.slice(0, 15).map((s) => { const mk = normMods(modsOf(s).join('')).replace('HD', ''); return { mk, m: mapFor(s.map, mk) ?? s.map }; });
    function farmFind(mk) {
      const same = farmRef.filter((x) => x.mk === mk), refStars = (same.length >= 3 ? same : farmRef).map((x) => x.m.stars);
      const full = poolFor(db, mk).recDb;
      if (!farmScales.has(mk)) { const b = full.filter((m) => !isLow(m)); farmScales.set(mk, L.buildScales(b.length ? b : full)); }
      // solo mapas que dan pp: ranked o approved (loved, qualified y pending no suman)
      const pool = full.filter((m) => (!m.status || m.status === 'ranked' || m.status === 'approved') && farmPp(m) > ppFloor);
      return L.findSimilar(pool, L.averageVector(farmRef.map((x) => x.m)), { filters: { stars: [Math.min(...refStars) - 0.3, Math.max(...refStars) + 0.5], exclude: new Set(scores.map((s) => s.map.md5)) }, limit: 100, scales: farmScales.get(mk) })
        .map((r) => ({ ...r, gain: gainOf(farmPp(r.map)) }));
    }
    function renderFarm() {
      const mk = farm.mods;
      farm.list ??= farmFind(mk.replace('HD', '')); // HD no cambia las estrellas ni la lista: solo la etiqueta
      showMods($('#farmMods'), 'data-farm', mk);
      $('#farmSub').textContent = (ppFloor ? t('parecidos a tu top y que con 98% superan tu play #100 ({x}pp)', { x: Math.round(ppFloor) }) : t('parecidos a tus mejores jugadas'))
        + (mk ? t(' · para jugar con {m}', { m: mk }) : '')
        + (hasHD(mk) ? t(' · el pp que se muestra es sin contar HD (con HD suele dar un poco más)') : !mk && hrTopShare > 0.5 ? t(' · tu top es mayormente con HR: el pp que se muestra es sin mods (con HR da un poco más)') : '');
      const cardsOf = (list) => list.map((r) => mapCard({ ...withHD(r.map, mk), owned: db.owned.has(r.map.md5) }, { score: r.match, label: t('parecido'), ppKey: ppKeyOf(r.map), note: r.gain > 0 ? t('+{x}pp a tu total con 98%', { x: r.gain }) : null })).join('');
      const cards = cardsOf(farm.list.slice(0, farm.shown));
      const moreBtn = () => farm.list.length > farm.shown ? `<button type="button" class="btn" id="farmMore">${t('Mostrar más')}</button>` : `<span class="muted">${t('No hay más mapas que encajen.')}</span>`;
      const hrNote = hasHR(mk) && hrShare() < 0.9 ? `<p class="muted" style="font-size:13px">${t('Todavía estoy sumando las estrellas con HR de cada mapa ({p}% listo): por unos días vas a ver menos mapas con HR.', { p: Math.round(hrShare() * 100) })}</p>` : '';
      $('#farmList').innerHTML = hrNote + (cards ? `<div class="maps">${cards}</div><div class="more">${moreBtn()}</div>`
        : `<div class="empty">${ppFloor ? t('No encontré mapas parecidos a tu top que con 98% superen tu play #100 ({x}pp). Probá "Por habilidad" en Mapas.', { x: Math.round(ppFloor) }) : t('Todavía no hay suficientes mapas en la base.')}</div>`);
      $('#farmList').onclick = (e) => {
        if (!e.target.closest('#farmMore')) return;
        $('#farmList .maps').insertAdjacentHTML('beforeend', cardsOf(farm.list.slice(farm.shown, farm.shown + FARM_STEP)));
        farm.shown += FARM_STEP;
        $('#farmList .more').innerHTML = moreBtn();
      };
    }
    // Tu estilo según la comunidad: de qué son los mapas de tu top según los tags que votaron los jugadores.
    const comm = communityStyle(scores.map((s) => s.map), db);
    // Para cubrir lo que te falta: lo que casi no aparece en tu top (por nuestras medidas y por los tags).
    const weak = [
      ...gaps.slice(0, 3).map((g) => ({ id: g.focus, weight: -g.z, count: 1, findings: [{ title: g.label }] })),
      ...(comm?.gaps ?? []).map((c) => ({ id: c.focus, weight: 1, count: 1, findings: [{ title: c.label }] })),
    ].filter((g, i, a) => a.findIndex((x) => x.id === g.id) === i).slice(0, 4);
    // Top mayormente con DT: recomendar mapas para jugar con DT, con tu nivel con DT (estrellas con DT de tus top plays con DT).
    const dtTop = top20.filter((s) => rateOf(modsOf(s)) > 1 && s.map.pp?.dt?.stars);
    const useDt = dtShare > 0.5 && dtTop.length >= 3;
    // Lo mismo con HR (si no es DT), y HD se suma si está en más de la mitad de tu top 20.
    const hrTop = top20.filter((s) => modsOf(s).includes('HR') && rateOf(modsOf(s)) === 1 && s.map.pp?.hr?.stars);
    const useHr = !useDt && hrTop.length > top20.length / 2 && hrTop.length >= 3;
    const useHd = top20.filter((s) => modsOf(s).includes('HD')).length > top20.length / 2;
    // Y si la mayoría es con HR y DT juntos, con los dos.
    const bothTop = dtTop.filter((s) => modsOf(s).includes('HR') && s.map.pp.hrdt?.stars), useBoth = useDt && bothTop.length > top20.length / 2;
    const mainMods = normMods((useHd ? 'HD' : '') + (useDt ? 'DT' : '') + (useHr || useBoth ? 'HR' : ''));
    const recLevel = useBoth ? { stars: median(bothTop.map((s) => s.map.pp.hrdt.stars)), bpm: median(bothTop.map((s) => s.map.bpm * 1.5)) } : useDt ? { stars: median(dtTop.map((s) => s.map.pp.dt.stars)), bpm: median(dtTop.map((s) => s.map.bpm * 1.5)) }
      : useHr ? { stars: median(hrTop.map((s) => s.map.pp.hr.stars)), bpm: level.bpm } : level;
    const auto = L.styleBpm(scores.map((s) => ({ bpm: s.map.bpm, rate: rateOf(modsOf(s)), style: s.map.style })));
    if (own) { spSave(user.username, auto); if (!$('#sub-resumen').hidden) renderResumen(); }
    const sections = recs(db, weak, { stars: recLevel.stars + 0.3, bpm: recLevel.bpm, sp: own ? mySp() : spUse(auto), own }, scores.map((s) => s.map.md5), true, null, mainMods);
    farm.mods = normMods(localStorage.getItem(FARM_KEY) ?? mainMods);
    const gapHtml = () => {
      const list = sections.length && (farm.mods !== mainMods || sections[0].block.fresh) ? recsWith(sections[0].block, farm.mods) : sections;
      if (list.length) list[0].block.onMods = setProfMods;
      return recSections(list, t('Para cubrir lo que te falta'), t('lo que casi no aparece en tu top, un poco por encima de tu nivel'));
    };
    function setProfMods(mk) {
      Object.assign(farm, { mods: mk, shown: FARM_STEP, list: null });
      try { localStorage.setItem(FARM_KEY, mk); } catch { /* sin lugar: vale para esta vez */ }
      const gap = $('#gapRecs'), y = gap.getBoundingClientRect().top, below = y < innerHeight / 2; // tocaste los de abajo: que no salte la página
      renderFarm();
      gap.innerHTML = gapHtml();
      if (below) scrollBy({ top: gap.getBoundingClientRect().top - y, behavior: 'instant' });
    }
    // Tu nivel base (Mapas y plan): si este perfil es el tuyo. Viejo = la mitad de tu top 20 es de hace más de 6 meses.
    const dates = top20.map((s) => Date.parse(s.date)).filter(Boolean);
    const topLv = { stars: Math.round(recLevel.stars * 100) / 100, bpm: Math.round(recLevel.bpm), dt: useDt, mods: mainMods, old: dates.length >= 5 && median(dates) < Date.now() - OLD_TOP, name: user.username, d: Date.now() };
    if (own) { skl.top = topLv; saveSkl(); }
    const beginner = !useDt && level.stars < LOW; // top de menos de 3.5★: se lo manda también al camino
    const myLvLine = () => `<p class="mylv">${t('✓ Tu nivel para Mapas y el Plan de práctica sale de este top: ★{s}.', { s: f1(topLv.stars - (topLv.old ? 0.5 : 0)) })}${topLv.old ? ' ' + t('Tus mejores jugadas son de hace un tiempo: arrancamos medio punto más abajo.') : ''}</p>`;

    const zBar = (g, k) => `<div class="wk"><div>${g.label}</div><div class="bar" style="margin:0;grid-template-columns:1fr"><div class="track"><div class="fill" style="width:${Math.min(100, k * g.z * 50)}%;background:var(--${k > 0 ? 'ok' : 'miss'})"></div></div></div><div class="n">${k > 0 ? '+' : ''}${f1(g.z)}</div></div>`;
    const aimTxt = t(aimShare > aimPool + 0.02 ? 'Tu top es más de <b style="color:var(--pink)">aim</b> que el mapa promedio.' : aimShare < aimPool - 0.02 ? 'Tu top es más de <b style="color:var(--great)">velocidad</b> que el mapa promedio.' : 'Tu top está equilibrado entre aim y velocidad.');
    $('#u-result').innerHTML = `
    ${own ? '' : heroHtml(user, scores[0])}
    ${beginner ? startHint() : ''}

    <section>
      <h2>${t('Tu top 100 en números')}</h2>
      <div class="panel flat"><div class="tiles">
        <div class="tile"><div class="k">${t('Nivel')}</div><div class="v">${cnt(median(top20.map((s) => playStars(s) ?? s.map.stars)), 1, '★')}</div><div class="s">${t('con tus mods (top 20)')}</div></div>
        <div class="tile"><div class="k">${t('BPM real')}</div><div class="v">${cnt(Math.round(effBpm))}</div><div class="s">${t('con tus mods')}</div></div>
        <div class="tile"><div class="k">${t('Full combos')}</div><div class="v">${cnt(fc, 0, '', '%')}</div><div class="s">${t('{a} de {b}', { a: fc, b: scores.length })}</div></div>
        <div class="tile"><div class="k">${t('Precisión')}</div><div class="v">${cnt(scores.reduce((a, s) => a + s.acc, 0) / scores.length * 100, 1, '', '%')}</div><div class="s">${t('promedio del top')}</div></div>
      </div></div>
      <div class="folds">
      ${foldBox({ id: 'style', ico: 'aim', name: t('Tu estilo'), sum: strong.length ? `${t('Tu top tiene mucho de…')} ${strong.slice(0, 3).map((g) => g.label).join(', ')}` : t('Nada en particular: tu top es variado.'), open: true, body: `<div class="two even"><div>
        <h4>${t('Tu top tiene mucho de…')} <small>${t('comparado con un mapa ranked promedio')}</small></h4>
        ${strong.length ? strong.slice(0, 5).map((g) => zBar(g, 1)).join('') : `<p class="muted">${t('Nada en particular: tu top es variado.')}</p>`}</div>
        <div><h4>${t('Casi no tenés…')}</h4>
        ${gaps.length ? gaps.slice(0, 5).map((g) => zBar(g, -1)).join('') : `<p class="muted">${t('No hay huecos claros. ¡Top completo!')}</p>`}
        <p class="muted" style="margin-top:12px">${t('Lo que casi no aparece en tu top suele ser lo que más te cuesta: abajo tenés mapas para practicarlo.')}</p></div></div>` })}
      ${comm ? foldBox({ id: 'comm', ico: 'music', name: t('Según los jugadores de osu!'), sum: t('tags votados en {n} de tus {m} top plays', { n: comm.count, m: comm.total }), body: communityHtml(comm) }) : ''}
      ${foldBox({ id: 'aimspeed', ico: 'wave', name: t('Aim o velocidad'), sum: aimTxt, body: `
        <div class="bar" style="grid-template-columns:70px 1fr 70px"><div class="muted">${t('velocidad')}</div>
          <div class="track" style="position:relative;overflow:visible;background:linear-gradient(90deg,#66ccff55,#ff66aa55)">
            <div style="position:absolute;left:${Math.max(0, Math.min(100, (aimShare - 0.35) / 0.3 * 100))}%;top:-5px;width:4px;height:20px;background:#fff;border-radius:2px"></div>
            <div style="position:absolute;left:${Math.max(0, Math.min(100, (aimPool - 0.35) / 0.3 * 100))}%;top:-3px;width:2px;height:16px;background:var(--dim)"></div>
          </div><div class="muted" style="text-align:right">${t('aim')}</div></div>
        <p class="muted">${t('de qué depende la dificultad de tus mapas')} ${t('(la línea gris es el promedio)')}</p>` })}
      ${foldBox({ id: 'mods', ico: 'slider', name: t('Mods'), sum: modTop.map(([k, n]) => `${esc(k)} ${n}`).join(' · '), body: modTop.map(([k, n]) => `<div class="bar"><div>${esc(k)}</div><div class="track"><div class="fill" style="width:${n}%;background:var(--pink)"></div></div><div class="n">${playsLabel(n)}</div></div>`).join('') })}
      </div>
    </section>

    <section>
      <div class="farmh"><h2>${t('Para sumar pp')} <small id="farmSub"></small></h2>
        <div id="farmMods">${modBtns('data-farm')}</div></div>
      <div id="farmList"></div>
    </section>
    <div id="gapRecs">${gapHtml()}</div>

    <section>${foldBox({ id: 'tops', ico: 'chart', name: t('Tus top plays'), sum: `${Math.round(scores[0].pp)}pp · ${esc(scores[0].title)}`, tag: ['', scores.length], body: `<div class="tabx">
        <table class="rtab"><thead><tr><th>#</th><th>${t('Mapa')}</th><th>${t('Mods')}</th><th>★</th><th>${t('Precisión')}</th><th>${t('Misses')}</th><th>pp</th><th></th></tr></thead><tbody>
        ${scores.map((s, i) => `<tr><td class="muted">${i + 1}</td><td class="ttl">${esc(s.artist)} - ${esc(s.title)} <span class="muted">[${esc(s.version)}]</span></td>
          <td>${esc(modsOf(s).join('') || 'NM')}</td><td>${f2(playStars(s))}</td><td>${(s.acc * 100).toFixed(2)}%</td>
          <td style="color:${s.misses ? 'var(--miss)' : 'var(--ok)'}">${s.misses}</td><td style="color:var(--pink);font-weight:900">${Math.round(s.pp)}</td>
          <td><button class="btn" data-similar="${s.map.md5}" data-similar-mods="${normMods(modsOf(s).join(''))}" style="padding:4px 8px;font-size:12px">${t('parecidos')}</button> ${favBtn(s.map.md5, 'inrow')}</td></tr>`).join('')}
        </tbody></table></div>` })}
    </section>`;
    renderFarm();
    $('#farmMods').onclick = (e) => { const b = e.target.closest('[data-farm]'); if (b) setProfMods(toggleMod(farm.mods, b.dataset.farm)); };
    // ¿Este top es el tuyo? Si sí, ya es tu nivel base; si no se sabe, lo podés elegir.
    $('#u-result').insertAdjacentHTML('afterbegin', own ? myLvLine()
      : `<p class="mylv">${t('¿Es tu perfil?')} <button type="button" class="btn" id="useTop">${t('Usar este top para mi nivel')}</button></p>`);
    if (!own) $('#useTop').onclick = (e) => { skl.top = topLv; saveSkl(); e.target.closest('.mylv').outerHTML = myLvLine(); if (!me) { saveCard(user, scores); renderProfile(user, scores, db); renderMine(); } };
  }

  // ---------- sesión con osu! ----------
  // El Worker hace el inicio de sesión (OAuth de osu!) y vuelve con #/perfil?login=<id, nombre, avatar>.
  // Solo guardamos eso en este navegador: no hay contraseñas ni tokens.
  const LOGIN_KEY = 'osu-coach-login', LOGIN_AT = 'osu-coach-login-at';
  document.addEventListener('click', (e) => { if (e.target.closest('[data-applogin], a[href*="/login?return="]')) try { localStorage.setItem(LOGIN_AT, String(Date.now())); } catch { /* sin guardado no hay sesión */ } }, true);
  let me = null;
  try { me = JSON.parse(localStorage.getItem(LOGIN_KEY) || 'null'); } catch { me = null; }
  let loginMsg = '';
  {
    const m = location.hash.match(/[?&]login=([\w-]+)/);
    // Solo si el inicio de sesión lo empezaste acá hace poco: un link que te pasan no puede cambiarte el usuario.
    let asked = 0;
    try { asked = Number(localStorage.getItem(LOGIN_AT)) || 0; if (m) localStorage.removeItem(LOGIN_AT); } catch { /* sin guardado no hay sesión */ }
    if (m && Date.now() - asked > 15 * 6e4) {
      loginMsg = t('No se pudo iniciar sesión con osu!. Probá de nuevo.');
      history.replaceState(null, '', '#/perfil');
    } else if (m) {
      try {
        const bin = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
        me = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
        if (!Number.isSafeInteger(me?.id) || typeof me.username !== 'string') throw new Error('login');
        if (!/^https:\/\/([\w-]+\.)?ppy\.sh\//.test(me.avatar)) me.avatar = ''; // sin foto, o de otro sitio: se entra igual
        localStorage.setItem(LOGIN_KEY, JSON.stringify(me));
        localStorage.setItem('osu-coach-user', me.username);
      } catch { me = null; }
      history.replaceState(null, '', '#/perfil');
    } else if (location.hash.startsWith('#login-error')) {
      loginMsg = t('No se pudo iniciar sesión con osu!. Probá de nuevo.');
      history.replaceState(null, '', '#/perfil');
    }
  }
  // En la app de escritorio el inicio de sesión se hace en tu navegador (ahí ya estás conectado a osu!).
  const loginLink = (cls) => state.desktop
    ? `<a class="${cls}" href="#" data-applogin>${t('Iniciar sesión con osu!')}</a>`
    : `<a class="${cls}" href="${apiUrl('login')}?return=${encodeURIComponent(location.origin + location.pathname)}">${t('Iniciar sesión con osu!')}</a>`;
  document.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-applogin]')) return;
    e.preventDefault();
    const r = await fetch(apiUrl('applogin'), POST).then((x) => x.json()).catch(() => ({ error: t('sin conexión') }));
    notify(r.ok ? t('Seguí en tu navegador: cuando aceptes, volvés solo acá.') : t('No pude abrir el navegador ({x}).', { x: err(r.error) }), 6000);
  });
  function renderUser() {
    const box = $('#navUser');
    if (!state.desktop && (state.local || !API)) { box.hidden = true; return; } // en serve.js no hace falta
    box.hidden = false;
    box.innerHTML = me
      ? `<a class="me" href="#/perfil" title="${t('Tu perfil')}"><img src="${esc(me.avatar || '')}" alt="">${esc(me.username)}</a><button class="out" id="logout" title="${t('Cerrar sesión')}">✕</button>`
      : loginLink('btn pri login');
    const out = $('#logout');
    if (out) out.onclick = () => { me = null; card = null; localStorage.removeItem(LOGIN_KEY); localStorage.removeItem(CARD_KEY); renderUser(); route(); };
    // En "Tu perfil": invitación grande a iniciar sesión (escribir el nombre queda como alternativa).
    $('#uLogin').innerHTML = me ? '' : `
      <div class="logincard">
        <img src="logo.svg" alt="">
        <div><b>${t('Iniciá sesión con tu cuenta de osu!')}</b>
          <span>${t('Vemos tu perfil y tus top plays al toque, sin escribir nada. Solo leemos tu nombre público: nunca tu contraseña.')}</span></div>
        ${loginLink('btn pri')}
      </div>
      <div class="or">${t('o escribí un nombre de usuario')}</div>`;
  }

  // ---------- carpeta de osu! (app de escritorio) ----------
  // Se muestra en el pie; si la app no la encontró, un aviso arriba para elegirla.
  function renderOsuDir() {
    let foot = $('#osuDir');
    if (!foot) { foot = document.createElement('div'); foot.id = 'osuDir'; $('footer').appendChild(foot); }
    // Con solo osu!lazer no hay carpeta de stable: se muestra la de lazer (sus partidas se ven si exportás el replay).
    foot.innerHTML = state.osuDir
      ? `${t('Carpeta de osu!: {x}', { x: esc(state.osuDir) })} · <a href="#" data-pickosu>${t('cambiar')}</a>`
      : state.lazerDir
        ? `${t('osu!lazer: {x}', { x: esc(state.lazerDir) })} · <a href="#" data-pickosu>${t('cambiar')}</a> · ${t('para ver una partida, exportá el replay desde lazer')}`
        : `<a href="#" data-pickosu>${t('Elegir la carpeta de osu!')}</a>`;
    $('#osuBar')?.remove();
    if (!state.osuDir && !state.lazerDir) {
      $('main').insertAdjacentHTML('afterbegin', `<div id="osuBar" class="osubar">
        <span>${t('No encontré tu carpeta de osu!. Elegila para ver tus replays, skins y mapas.')}</span>
        <button class="btn pri" data-pickosu>${t('Elegir carpeta')}</button></div>`);
    }
  }
  document.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-pickosu]')) return;
    e.preventDefault();
    const r = await fetch(apiUrl('pickosu'), POST).then((x) => x.json()).catch(() => ({}));
    if (r.ok) location.reload(); // vuelve a cargar replays, skins y mapas con la carpeta nueva
    else if (r.error) notify(err(r.error), 6000);
  });

  // ---------- al cerrar: cerrar o dejar en segundo plano (app de Windows; ver "background" en src-tauri/src/main.rs) ----------
  const winDo = (what, q = {}) => fetch(apiUrl(`window/${what}?${Object.entries(q).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`), POST).then((r) => r.json()).catch(() => ({}));
  const closeLabel = () => { $('#closeBtn').textContent = { ask: t('Al cerrar: preguntar'), tray: t('Al cerrar: segundo plano'), close: t('Al cerrar: cerrar') }[state.onClose]; };
  function initClose() {
    if (!state.onClose) return;
    winDo('labels', { open: t('Abrir'), quit: t('Cerrar') });
    $('#closeOpt').hidden = false; closeLabel();
    $('#closeBtn').title = t('Qué hace la X de la ventana');
    $('#closeBtn').onclick = () => { const o = ['ask', 'tray', 'close']; state.onClose = o[(o.indexOf(state.onClose) + 1) % 3]; closeLabel(); winDo('save', { save: state.onClose }); };
  }
  // La app avisa que se escondió (o que volvió): nada de música con la ventana escondida.
  window.osuBg = (on) => { state.bg = on; if (on) { stopPreview(); state.viewer?.pause(); } };
  window.osuClosing = () => {
    if ($('#closeAsk')) return;
    $('#guide [data-g=close]')?.click();
    document.body.insertAdjacentHTML('beforeend', `<div id="closeAsk" class="guide-bg"><div class="guide closeask" role="dialog" aria-modal="true" aria-labelledby="closeH">
      <button class="x" data-c="stay" title="${t('Volver a la app')}" aria-label="${t('Volver a la app')}">✕</button>
      <h3 id="closeH">${t('¿Cerrar o dejar en segundo plano?')}</h3>
      <p>${t('En segundo plano sigue anotando tus partidas mientras jugás. Queda en un ícono al lado del reloj (si no lo ves, tocá la flechita ^).')}</p>
      <div class="closeb"><button class="btn" data-c="close">${t('Cerrar')}</button><button class="btn pri" data-c="tray">${t('Dejar en segundo plano')}</button></div>
      <label class="check"><input type="checkbox"> ${t('No mostrar más')}</label></div></div>`);
    const bg = $('#closeAsk'), done = (what) => {
      const save = what !== 'stay' && $('input', bg).checked ? { save: what } : {};
      bg.remove(); document.removeEventListener('keydown', key);
      if (save.save) { state.onClose = what; closeLabel(); }
      winDo(what, save);
    };
    const key = (e) => { if (e.key === 'Escape') done('stay'); };
    document.addEventListener('keydown', key);
    bg.onclick = (e) => { const c = e.target === bg ? 'stay' : e.target.closest('[data-c]')?.dataset.c; if (c) done(c); };
    $('.btn.pri', bg).focus();
  };

  // ---------- terminaste un mapa (app de escritorio) ----------
  // osu! guarda cada partida en Data\r; la app pregunta cada pocos segundos cuál es la más nueva.
  function watchPlays() {
    let last = null, busy = false;
    const look = async () => {
      if (busy) return;
      busy = true;
      const { replay } = await fetch(apiUrl('latest')).then((r) => r.json()).catch(() => ({}));
      if (replay && (!last || replay.mtime > last.mtime)) {
        if (last && replay.id !== last.id) { snLive(replay); syncPlays(12e4).then(() => { sesRefresh(); return sesCheck(replay.mine && Date.now() - replay.mtime < 6e4); }).catch(() => {}); if (replay.mine) showPlayCard(replay).catch(() => {}); }
        last = replay;
      }
      busy = false;
    };
    const poll = async () => { await look(); setTimeout(poll, document.hidden ? 8000 : 4000); };
    window.osuTick = look; // en segundo plano la llama la app
    poll();
  }

  async function showPlayCard(r) {
    const bytes = await (await fetch(apiUrl(`replay/${r.id}`))).arrayBuffer();
    const rep = await L.readReplay(bytes);
    if (rep.ruleset !== 0) return; // solo osu!standard
    const info = rep.score.info;
    // Un mapa de tu plan: el intento se anota solo (si después lo analizás, cuenta una sola vez).
    const forPlan = inPlan(rep.md5) && info.accuracy != null;
    if (forPlan) {
      const k = histKey(rep);
      if (!plan.tries?.[rep.md5]?.some((x) => x.k === k)) addPlanTry(rep.md5, { k, d: +new Date(info.date) || Date.now(), acc: r1(info.accuracy * 100), mi: info.countMiss ?? 0, c: info.maxCombo ?? 0 });
    }
    $('#playCard')?.remove();
    document.body.insertAdjacentHTML('beforeend', `<div id="playCard" class="playcard">
      <button class="x" title="${t('Cerrar')}">✕</button>
      <small>${t('Terminaste un mapa')}</small>
      <b>${esc(r.name)}</b>
      <span>${f2((info.accuracy ?? 0) * 100)}% · ${info.countMiss ?? 0}✕ · ${info.maxCombo ?? 0}x</span>
      ${forPlan ? `<a class="planmark" href="#/plan">${t('✓ Anotado en tu plan de práctica')}</a>` : ''}
      <button class="btn pri go">${t('Ver qué fallé')}</button>
      <p class="fyi">${t('💡 Esto aparece solo cuando terminás un mapa. Si fallás, guardá el replay desde la pantalla de fail y abrilo en Analizar replay.')}</p></div>`);
    const card = $('#playCard');
    $('.x', card).onclick = () => card.remove();
    $('.go', card).onclick = () => { card.remove(); location.hash = '#/analizar'; openReplay(bytes, r.name); };
    loadRecent().catch(() => {}); // que aparezca también en "Recientes"
  }

  // ---------- versión nueva de la app ----------
  async function checkUpdate() {
    const u = await fetch(apiUrl('update')).then((r) => r.json()).catch(() => ({}));
    if (!u.available) return;
    $('main').insertAdjacentHTML('afterbegin', `<div id="updBar" class="osubar">
      <span>${t('Hay una versión nueva de osu!sensei ({x}). Se instala en segundos y la app se vuelve a abrir.', { x: esc(u.version) })}</span>
      <button class="btn pri" id="updGo">${t('Actualizar')}</button></div>`);
    $('#updGo').onclick = async (e) => {
      e.target.disabled = true; e.target.textContent = t('Actualizando…');
      const r = await fetch(apiUrl('update-install'), POST).then((x) => x.json()).catch(() => ({ error: t('No se pudo actualizar.') }));
      notify(err(r.error) || t('Listo'), 6000); e.target.disabled = false; e.target.textContent = t('Actualizar');
    };
  }

  // ---------- inicio ----------
  (async () => {
    setVolume(volume, 'init');
    await checkLocal();
    renderUser();
    if (state.desktop) { initClose(); renderOsuDir(); checkUpdate(); watchPlays(); watchSessions(); $('#appLink').hidden = true; $('#appSection').hidden = true; }
    if (loginMsg) $('#uStatus').textContent = loginMsg;
    // Con la sesión iniciada, "Tu perfil" se carga solo con tus top plays.
    if (me && /^#\/(perfil|mapa\/)/.test(location.hash)) { uInput.value = me.username; runProfile(me.username); }
    savePack();
    route();
    loadRecent().catch(() => {});
    loadDb().catch(() => {}); // precarga en segundo plano
  })();
})();
