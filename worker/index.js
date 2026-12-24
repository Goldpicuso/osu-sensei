// osu!sensei — Cloudflare Worker: intermediario chico con la API de osu!.
// Guarda la clave de la API (que no puede estar en la página) y responde con CORS abierto.
// Rutas:
//   GET /api/beatmap/:md5   → { osu, beatmapId, setId }  (el .osu del mapa de un replay)
//   GET /api/osu/:id        → { osu }                    (el .osu por id de dificultad)
//   GET /api/user/:nombre   → { user, scores }           (perfil + top 100)
//   GET /api/recent/:id     → { plays }                  (últimas 24 h con fails, para Sesiones; ver src/recentScores.js)
//   GET /api/status         → { online: true }
//   GET /api/login?return=… → manda a iniciar sesión en osu! (OAuth, permiso "identify")
//   GET /api/callback       → osu! vuelve acá; volvemos a la página con #login=<id, nombre, avatar>
//     (el token del usuario se usa una sola vez para saber quién es y se descarta: no guardamos nada)
//     La "Application Callback URL" de la app de osu! tiene que ser  https://<este worker>/api/callback
// Secretos (wrangler secret put): OSU_CLIENT_ID, OSU_CLIENT_SECRET

import { recentRows } from '../src/recentScores.js';

const BASE = 'https://osu.ppy.sh';
const UA = 'osu-coach (herramienta de practica; https://github.com/)';

// Servidor de repuesto (Vercel, otra empresa y otras direcciones; ver backup/): este mismo archivo corre también ahí.
//  - Acá (Cloudflare), si osu! contesta 429/403 (a veces bloquea a todo Cloudflare), el pedido sale por el repuesto
//    (/api/relay) y durante 10 minutos los siguientes van directo por ahí. Necesita BACKUP_URL y RELAY_KEY.
//  - Allá, /api/relay acepta solo pedidos con la clave RELAY_KEY y solo hacia osu.ppy.sh.
//  - La app de escritorio usa el repuesto entero si este servidor no contesta.
let relayUntil = 0;
const canRelay = (env) => !!(env.BACKUP_URL && env.RELAY_KEY);
const relay = (env, url, init = {}) => fetch(`${String(env.BACKUP_URL).replace(/\/$/, '')}/api/relay`, {
  method: 'POST',
  signal: AbortSignal.timeout(12000),
  headers: { 'Content-Type': 'application/json', 'X-Relay-Key': env.RELAY_KEY },
  body: JSON.stringify({ url: String(url), method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ?? null }),
});
async function osuFetch(env, url, init) {
  const busy = (r) => !r || r.status === 429 || r.status === 403;
  const byRelay = async () => {
    const r = await relay(env, url, init).catch(() => null);
    return busy(r) || r.status >= 500 ? null : r;
  };
  if (canRelay(env) && Date.now() < relayUntil) {
    const r = await byRelay();
    if (r) return r;
    relayUntil = 0; // el repuesto tampoco anda: probamos osu! directo
    return fetch(url, init);
  }
  const r = await fetch(url, init);
  if (busy(r) && canRelay(env)) {
    console.log('osu!', r.status, '→ por el repuesto');
    const b = await byRelay();
    if (b) { relayUntil = Date.now() + 10 * 60000; return b; }
  }
  return r;
}
async function relayIn(req, env) {
  if (!env.RELAY_KEY || req.headers.get('X-Relay-Key') !== env.RELAY_KEY) return new Response('no', { status: 403 });
  const { url, method, headers, body } = await req.json();
  if (!/^https:\/\/osu\.ppy\.sh\//.test(url) || !['GET', 'POST'].includes(method)) return new Response('no', { status: 400 });
  const r = await fetch(url, { method, headers, body: body ?? undefined }).catch((e) => e);
  if (r instanceof Error) {
    if (method === 'GET' && env.lenientGet) return new Response(await env.lenientGet(url), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    throw r;
  }
  return new Response(r.body, { status: r.status, headers: { 'Content-Type': r.headers.get('Content-Type') ?? 'application/octet-stream' } });
}
// Caché de Cloudflare; en el repuesto no hay, y se sigue sin ella.
const noCache = { match: async () => undefined, put: async () => {}, delete: async () => false };
const store = () => globalThis.caches?.default ?? noCache;

// osu! a veces contesta 429 (demasiados pedidos) a las IPs de Cloudflare, que se comparten con otros:
// se reintenta un par de veces, esperando un poco, antes de dar el error.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function retry429(go) {
  let r;
  for (let i = 0; i < 3; i++) {
    r = await go();
    if (r.status !== 429 && r.status < 500) return r;
    await wait(400 * (i + 1) + Math.random() * 400);
  }
  return r;
}

// El token dura ~1 día. Se guarda en memoria (por copia del worker) y en la caché de Cloudflare
// (compartida por todas las copias del mismo lugar), así no se le pide uno nuevo a osu! a cada rato:
// pedir muchos seguidos hace que osu! conteste 429 y deje la página sin perfiles.
let token = null, tokenExp = 0;
const TOKEN_KEY = new Request('https://cache.osu-coach/oauth-token');
const COOLDOWN_KEY = new Request('https://cache.osu-coach/oauth-token-429');

// Si llegan varias visitas juntas, una sola pide el token y las demás la esperan (8 segundos como mucho).
let asking = null;
async function getToken(env) {
  if (token && Date.now() < tokenExp - 60000) return token;
  if (asking) {
    const got = await Promise.race([asking.catch(() => null), wait(8000)]);
    if (got) return got;
  }
  const mine = asking = newToken(env);
  try { return await mine; } finally { if (asking === mine) asking = null; }
}

async function newToken(env) {
  const cache = store();
  const hit = await cache.match(TOKEN_KEY);
  if (hit) {
    const j = await hit.json();
    if (Date.now() < j.exp - 60000) { token = j.token; tokenExp = j.exp; return token; }
  }
  // Si osu! nos frenó hace poco, no insistimos (insistir alarga el freno)
  if (await cache.match(COOLDOWN_KEY)) throw new Error('token 429: osu! está frenando los pedidos');
  const r = await retry429(() => osuFetch(env, `${BASE}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA },
    body: JSON.stringify({ client_id: Number(env.OSU_CLIENT_ID), client_secret: env.OSU_CLIENT_SECRET, grant_type: 'client_credentials', scope: 'public' }),
  }));
  if (!r.ok) {
    if (r.status === 429) await cache.put(COOLDOWN_KEY, new Response('1', { headers: { 'Cache-Control': 'max-age=60' } }));
    throw new Error(`token ${r.status}: ${(await r.text()).slice(0, 120)}`);
  }
  const j = await r.json();
  token = j.access_token; tokenExp = Date.now() + j.expires_in * 1000;
  const ttl = Math.max(60, j.expires_in - 120);
  await cache.put(TOKEN_KEY, new Response(JSON.stringify({ token, exp: tokenExp }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${ttl}` } }));
  return token;
}

async function api(env, path, params = {}) {
  const url = new URL(`/api/v2/${path}`, BASE);
  for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
  const auth = `Bearer ${await getToken(env)}`;
  const r = await retry429(() => osuFetch(env, url, { headers: { Authorization: auth, Accept: 'application/json', 'User-Agent': UA } }));
  if (r.status === 401) { token = null; tokenExp = 0; await store().delete(TOKEN_KEY); } // token vencido: el próximo pedido saca otro
  if (!r.ok) { const e = new Error(`API ${r.status}`); e.status = r.status; throw e; }
  return r.json();
}

// Un .osu de verdad empieza así; osu! a veces contesta 200 con el archivo vacío.
const isOsu = (text) => text.slice(0, 200).includes('osu file format');
const osuFile = async (env, id) => (await osuBytes(env, id)).text;

// md5 del archivo tal cual vino (Cloudflare lo tiene; en el repuesto, con Node, no: null = no se sabe).
const md5 = (bytes) => crypto.subtle.digest('MD5', bytes).then((h) => [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('')).catch(() => null);

async function osuBytes(env, id, fresh = false) {
  const cf = fresh ? { cacheTtl: 0 } : { cacheTtl: 86400, cacheEverything: true };
  const read = async (r) => { const bytes = await r.arrayBuffer(); return { bytes, text: new TextDecoder().decode(bytes) }; };
  // Caché de Cloudflare: el mismo .osu no se vuelve a pedir a osu! por un día.
  // .catch: algunos .osu vienen con caracteres inválidos en la cabecera Content-Disposition y fetch de Node (repuesto) falla
  const r = await osuFetch(env, `${BASE}/osu/${id}`, { headers: { 'User-Agent': UA }, cf }).catch(() => null);
  if (r?.ok) { const f = await read(r); if (isOsu(f.text)) return f; }
  // en el repuesto (Node): un lector más tolerante con esas cabeceras (backup/api/index.js)
  if (!r && env.lenientGet) { const text = await env.lenientGet(`${BASE}/osu/${id}`).catch(() => null); if (text && isOsu(text)) return { text }; }
  // osu! a veces frena a los servidores de Cloudflare (429): probamos el espejo antes de dar el error
  const m = await fetch(`https://osu.direct/api/osu/${id}`, { headers: { 'User-Agent': UA }, cf }).catch(() => null);
  if (m?.ok) { const f = await read(m); if (isOsu(f.text)) return f; }
  throw new Error(`osu ${r?.status ?? 'sin respuesta'}`);
}

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
// Páginas a las que se puede volver después de iniciar sesión.
const RETURN_OK = /^https:\/\/osu-coach\.osucoach\.workers\.dev\/|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//;
const DEFAULT_RETURN = 'https://osu-coach.osucoach.workers.dev/';
const b64 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
const redirect = (to, cookie) => new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'no-store', ...(cookie ? { 'Set-Cookie': cookie } : {}) } });

async function login(url, env) {
  const ret = url.searchParams.get('return') || DEFAULT_RETURN;
  const nonce = crypto.randomUUID();
  const state = b64(JSON.stringify({ n: nonce, r: RETURN_OK.test(ret) ? ret : DEFAULT_RETURN }));
  const go = new URL('/oauth/authorize', BASE);
  go.search = new URLSearchParams({ client_id: String(env.OSU_CLIENT_ID).trim(), redirect_uri: `${url.origin}/api/callback`, response_type: 'code', scope: 'identify', state }).toString();
  // El nonce va también en una cookie: así el callback sabe que el inicio de sesión empezó acá.
  return redirect(go.toString(), `oc_state=${nonce}; Path=/api/callback; Max-Age=600; HttpOnly; Secure; SameSite=Lax`);
}

async function callback(url, req, env) {
  let st;
  try { st = JSON.parse(unb64(url.searchParams.get('state') || '')); } catch { st = null; }
  const ret = st && RETURN_OK.test(st.r) ? st.r : DEFAULT_RETURN;
  const back = (hash) => redirect(`${ret.split('#')[0]}#${hash}`, 'oc_state=; Path=/api/callback; Max-Age=0; HttpOnly; Secure; SameSite=Lax');
  const cookie = (req.headers.get('Cookie') || '').match(/(?:^|;\s*)oc_state=([\w-]+)/)?.[1];
  const code = url.searchParams.get('code');
  if (!code || !st || !cookie || cookie !== st.n) return back('login-error');
  // Si osu! no contesta, se vuelve a la página con el aviso en vez de mostrar un error suelto.
  try { return back(await whoIs(url, env, code)); } catch (e) { console.log('login', e.message); return back('login-error'); }
}

async function whoIs(url, env, code) {
  const t = await osuFetch(env, `${BASE}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA },
    body: JSON.stringify({ client_id: Number(String(env.OSU_CLIENT_ID).trim()), client_secret: String(env.OSU_CLIENT_SECRET).trim(),
      grant_type: 'authorization_code', code, redirect_uri: `${url.origin}/api/callback` }),
  });
  if (!t.ok) { console.log('login token', t.status, (await t.text()).slice(0, 200)); return 'login-error'; }
  const { access_token } = await t.json();
  const me = await osuFetch(env, `${BASE}/api/v2/me/osu`, { headers: { Authorization: `Bearer ${access_token}`, Accept: 'application/json', 'User-Agent': UA } });
  if (!me.ok) return 'login-error';
  const u = await me.json();
  return `/perfil?login=${b64(JSON.stringify({ id: u.id, username: u.username, avatar: u.avatar_url }))}`;
}

const json = (o, status = 200, cache = 'no-store') =>
  new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache, ...cors } });

export default {
  async fetch(req, env, ctx) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const url = new URL(req.url);
    const [, , what, arg] = url.pathname.split('/'); // /api/<what>/<arg>
    try {
      if (what === 'status') return json({ online: true });
      if (what === 'relay' && req.method === 'POST') return relayIn(req, env);
      if (what === 'login') return login(url, env);
      if (what === 'callback') return await callback(url, req, env);

      if (what === 'beatmap' && /^[0-9a-f]{32}$/.test(arg)) {
        // caché por md5 (un mapa nunca cambia sin cambiar su md5)
        const cache = store(), key = new Request(`https://cache.osu-coach/beatmap/${arg}`);
        const hit = await cache.match(key);
        if (hit) return new Response(hit.body, { headers: { ...Object.fromEntries(hit.headers), ...cors } });
        let b;
        try { b = await api(env, 'beatmaps/lookup', { checksum: arg }); }
        catch (e) {
          if (e.status === 404) return json({ error: 'No encontré el mapa de este replay en osu! (puede ser un mapa no subido o una versión vieja).' }, 404);
          throw e;
        }
        // Se guarda solo si es justo la versión del replay. Si no coincide, se pide otra vez sin caché (puede ser una copia vieja).
        const check = async (f) => { const h = f.bytes ? await md5(f.bytes) : null; return h === null ? null : h === arg; };
        let f = await osuBytes(env, b.id), same = await check(f);
        if (same === false) { const g = await osuBytes(env, b.id, true).catch(() => null); if (g) { f = g; same = await check(g); } }
        const res = json({ osu: f.text, beatmapId: b.id, setId: b.beatmapset_id }, 200, same === false ? 'no-store' : 'public, max-age=604800');
        if (same !== false) ctx.waitUntil(cache.put(key, res.clone()));
        return res;
      }

      if (what === 'osu' && /^\d+$/.test(arg)) return json({ osu: await osuFile(env, arg) }, 200, 'public, max-age=86400');

      if (what === 'recent' && arg) {
        const who = decodeURIComponent(arg).trim().slice(0, 40);
        // guardado 2 minutos: la app pregunta cada tanto mientras jugás
        const cache = store(), key = new Request(`https://cache.osu-coach/recent/${encodeURIComponent(who.toLowerCase())}`);
        const hit = await cache.match(key);
        if (hit) return json(await hit.json());
        const id = /^\d+$/.test(who) ? who : (await api(env, `users/${encodeURIComponent(`@${who}`)}/osu`)).id;
        const o = { plays: recentRows(await api(env, `users/${id}/scores/recent`, { mode: 'osu', include_fails: 1, limit: 100 })) };
        ctx.waitUntil(cache.put(key, json(o, 200, 'public, max-age=120')));
        return json(o);
      }

      if (what === 'user' && arg) {
        const name = decodeURIComponent(arg).trim().slice(0, 40);
        let user;
        try { user = await api(env, `users/${encodeURIComponent(/^\d+$/.test(name) ? name : `@${name}`)}/osu`); }
        catch (e) {
          if (e.status === 404) return json({ error: `No encontré al jugador "${name}".` }, 404);
          throw e;
        }
        const pages = await Promise.all([0, 50].map((offset) => api(env, `users/${user.id}/scores/best`, { mode: 'osu', limit: 50, offset })));
        const scores = pages.flat();
        return json({
          user: {
            id: user.id, username: user.username, avatar: user.avatar_url, cover: user.cover?.url ?? user.cover_url,
            country: user.country_code, pp: user.statistics?.pp, rank: user.statistics?.global_rank,
            countryRank: user.statistics?.country_rank, acc: user.statistics?.hit_accuracy, playcount: user.statistics?.play_count,
          },
          scores: scores.map((s) => ({
            id: s.id, pp: s.pp, acc: s.accuracy, mods: s.mods, rank: s.rank, combo: s.max_combo, perfect: s.perfect,
            misses: s.statistics?.count_miss ?? s.statistics?.miss ?? 0, date: s.created_at ?? s.ended_at,
            beatmapId: s.beatmap?.id, md5: s.beatmap?.checksum, stars: s.beatmap?.difficulty_rating, version: s.beatmap?.version,
            bpm: s.beatmap?.bpm, length: s.beatmap?.hit_length, setId: s.beatmapset?.id, title: s.beatmapset?.title,
            artist: s.beatmapset?.artist, creator: s.beatmapset?.creator,
          })),
        }, 200, 'public, max-age=300');
      }
      return json({ error: 'no existe' }, 404);
    } catch (e) {
      console.log('error', url.pathname, e.message);
      return json({ error: `Error hablando con osu! (${e.message}). Probá de nuevo en un rato.` }, 502);
    }
  },

  // Cada 2 horas (Cron Trigger de Cloudflare, ver wrangler.toml): le pide a GitHub que corra "Actualizar base de mapas".
  // GitHub saltea muchas de sus propias corridas programadas; las de Cloudflare son puntuales. Si ya hay una corriendo,
  // GitHub deja esta en espera (el workflow nunca corre dos a la vez).
  // Secreto: GH_DISPATCH_TOKEN (token de GitHub con permiso solo de Actions en este repo).
  async scheduled(event, env) {
    if (!env.GH_DISPATCH_TOKEN) { console.log('sin GH_DISPATCH_TOKEN: no se pide la actualización'); return; }
    const r = await fetch('https://api.github.com/repos/Goldpicuso/osu-sensei/actions/workflows/update-maps.yml/dispatches', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': UA, 'X-GitHub-Api-Version': '2022-11-28' },
      body: JSON.stringify({ ref: 'main' }),
    });
    console.log('actualización de mapas pedida a GitHub:', r.status);
  },
};
