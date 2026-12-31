// Servidor local de osu!sensei: sirve la carpeta web/ y una API con lo que el navegador no puede leer solo
// (tus carpetas de osu!, la base de mapas ranked). La futura app de escritorio hará lo mismo.
// Uso: node tools/serve.js [puerto]
import { createServer } from 'node:http';
import { open, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { recentRows } from '../src/recentScores.js';
import { gunzipSync } from 'node:zlib';
import { BeatmapDecoder } from 'osu-parsers';
import { fingerprint } from '../src/fingerprint.js';
import { mapPp } from '../src/pp.js';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex } from '../src/songsIndex.js';
import { downloadOsu, downloadOsuMd5, api } from '../src/osuApi.js';

// STATIC=1 sirve dist/ sin API (así se comporta la versión publicada).
const STATIC = !!process.env.STATIC;
const root = fileURLToPath(new URL(STATIC ? '../dist/' : '../web/', import.meta.url));
const port = Number(process.argv[2] || 5173);
const OSU = process.env.OSU_DIR || 'D:/osu!';
const SKINS = join(OSU, 'Skins');
const DATA_R = join(OSU, 'Data', 'r'); // cada partida terminada (stable): <md5 del mapa>-<fecha FILETIME>.osr
const REPLAY_DIRS = [join(OSU, 'Replays'), process.env.APPDATA && join(process.env.APPDATA, 'osu', 'exports')].filter(Boolean);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.osr': 'application/octet-stream',
};

// ---------- datos ----------
let index = null; // md5 -> ruta del .osu
let indexing = null, indexedAt = 0;
const refreshIndex = () => (indexing ??= buildIndex(join(OSU, 'Songs')).then((m) => { index = m; indexedAt = Date.now(); indexing = null; console.log(`Mapas locales: ${m.size}`); }));
if (!process.env.STATIC) refreshIndex();

const loadJson = async (f) => { try { return JSON.parse(await readFile(new URL(`../cache/${f}`, import.meta.url), 'utf8')); } catch { return {}; } };
let rankedCache = null, rankedAt = 0;
// La base publicada que quedó en dist/ (al publicar se baja la última), si es más nueva que la de cache/.
async function publishedList(local) {
  const at = (p) => stat(new URL(`../${p}`, import.meta.url)).then((x) => x.mtimeMs, () => 0);
  if ((await at('dist/data/maps-100.json')) <= (await at('cache/ranked-maps.json'))) return null;
  const read = async (p) => JSON.parse(await readFile(new URL(`../dist/${p}`, import.meta.url), 'utf8'));
  const { decodeMaps, partRows } = await import('../web/src/lib.js'), first = await read('data/maps-100.json'), rows = partRows(first, first.fields);
  for (const p of first.more ?? []) rows.push(...partRows(await read(p), first.fields));
  const maps = decodeMaps({ ...first, maps: rows }), seen = new Set(maps.map((m) => m.md5));
  for (const m of maps) m.owned = !!local[m.md5] || !!index?.has(m.md5);
  return { maps, localOnly: Object.values(local).filter((m) => m && !seen.has(m.md5)).map((m) => ({ ...m, owned: true })), tagNames: first.tagNames };
}
async function rankedList() {
  if (rankedCache && Date.now() - rankedAt < 60000) return rankedCache;
  const local = await loadJson('maps.json'), pub = await publishedList(local);
  if (pub) { rankedAt = Date.now(); return (rankedCache = pub); }
  const ranked = await loadJson('ranked-maps.json');
  const pp = await loadJson('pp.json');
  const apiList = (await loadJson('ranked-list.json')).maps ?? {};
  const owned = new Set(Object.keys(local));
  // Estrellas: las oficiales de osu! si las tenemos (la fórmula cambia y la librería local queda atrás).
  const fix = (m) => {
    const official = m.beatmapId && apiList[m.beatmapId]?.stars;
    const p = pp[m.md5];
    return { ...m, stars: official ?? p?.nm?.stars ?? m.stars, status: (m.beatmapId && apiList[m.beatmapId]?.status) ?? m.status, pp: p ?? null };
  };
  const list = Object.values(ranked).filter((m) => m && !m.skip).map((m) => ({ ...fix(m), owned: owned.has(m.md5) }));
  rankedCache = { maps: list, localOnly: Object.values(local).filter(Boolean).filter((m) => !ranked[m.md5]).map((m) => ({ ...fix(m), owned: true })) };
  rankedAt = Date.now();
  return rankedCache;
}

// Busca el .osu: tu carpeta Songs / lazer → caché de la base ranked → servidores de osu!
async function findBeatmap(md5) {
  if (!index) await (indexing ?? refreshIndex());
  let path = index.get(md5);
  // Quizás bajaste el mapa recién. Revisar Songs tarda ~10 s: como mucho cada 10 minutos (la ficha pide mapas que no tenés).
  if (!path && Date.now() - indexedAt > 6e5) { await refreshIndex(); path = index.get(md5); }
  if (path) {
    const text = await readFile(path, 'utf8');
    const audioOk = extname(path) === '.osu'; // en Songs la música está al lado; en lazer, no por ahora
    return { osu: text, path, audio: audioOk ? `/api/audio/${md5}` : null, source: 'local' };
  }
  const { maps } = await rankedList();
  let id = maps.find((m) => m.md5 === md5)?.beatmapId;
  if (id) {
    try { return { osu: gunzipSync(await readFile(new URL(`../cache/osu/${id}.osu.gz`, import.meta.url))).toString('utf8'), audio: null, source: 'cache' }; } catch { /* no está en caché */ }
  }
  if (!id) { try { id = (await api('beatmaps/lookup', { checksum: md5 })).id; } catch { /* no existe o sin conexión */ } }
  if (id) return { osu: await downloadOsu(id), audio: null, source: 'osu!' };
  return null;
}

// Huella + pp de un mapa por id (para top plays de mapas que la base todavía no tiene).
// Se guardan en cache/extra-maps.json para no recalcular.
let extra = null;
async function mapInfo(beatmapId) {
  if (!beatmapId) return null;
  const { maps } = await rankedList();
  const known = maps.find((m) => m.beatmapId === beatmapId);
  if (known) return known;
  extra ??= await loadJson('extra-maps.json');
  if (extra[beatmapId]) return extra[beatmapId];
  try {
    const { text, md5 } = await downloadOsuMd5(beatmapId); // md5 de los bytes (con BOM), igual que osu!
    const fp = fingerprint(new BeatmapDecoder().decodeFromString(text, { parseStoryboard: false }));
    if (!fp) return null;
    const apiStars = (await loadJson('ranked-list.json')).maps?.[beatmapId]?.stars;
    const p = mapPp(text);
    extra[beatmapId] = { md5, ...fp, beatmapId, stars: apiStars ?? p?.nm?.stars ?? fp.stars, pp: p };
    await writeFile(new URL('../cache/extra-maps.json', import.meta.url), JSON.stringify(extra));
    return extra[beatmapId];
  } catch { return null; }
}

// ---------- utilidades HTTP ----------
const json = (res, o, code = 200) => res.writeHead(code, { 'Content-Type': types['.json'], 'Cache-Control': 'no-store' }).end(JSON.stringify(o));

async function sendFile(req, res, file, cache = 'no-store') {
  const body = await readFile(file);
  const headers = { 'Content-Type': types[extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': cache, 'Accept-Ranges': 'bytes' };
  const m = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
  if (m) { // pedidos por partes: el navegador los usa para adelantar el audio
    const start = m[1] ? Number(m[1]) : body.length - Number(m[2]);
    const end = m[1] && m[2] ? Math.min(Number(m[2]), body.length - 1) : body.length - 1;
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${body.length}`, 'Content-Length': end - start + 1 }).end(body.subarray(start, end + 1));
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Length': body.length }).end(body);
}

const inside = (dir, p) => normalize(p).toLowerCase().startsWith(normalize(dir).toLowerCase());
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64url');
const unb64 = (s) => Buffer.from(s, 'base64url').toString('utf8');

// ---------- API ----------
async function handleApi(req, res, parts, url) {
  const [what, arg] = parts;
  if (what === 'beatmap') {
    const r = await findBeatmap(arg);
    return r ? json(res, { osu: r.osu, audio: r.audio, source: r.source }) : json(res, { error: 'No encontré el mapa de este replay.' }, 404);
  }
  if (what === 'audio') {
    if (!index) await refreshIndex();
    const path = index.get(arg);
    if (!path) return res.writeHead(404).end();
    const name = (await readFile(path, 'utf8')).match(/^AudioFilename:\s*(.+)$/m)?.[1]?.trim();
    if (!name) return res.writeHead(404).end();
    return sendFile(req, res, join(dirname(path), name));
  }
  if (what === 'maps') return json(res, await rankedList());
  if (what === 'replays') {
    const limit = Number(url.searchParams.get('limit') || 50);
    const out = [];
    for (const dir of REPLAY_DIRS) {
      const walk = async (d) => {
        for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
          const p = join(d, e.name);
          if (e.isDirectory()) await walk(p);
          else if (e.name.toLowerCase().endsWith('.osr')) out.push({ id: b64(p), name: e.name.replace(/\.osr$/i, ''), mtime: (await stat(p)).mtimeMs, md5: /^[0-9a-f]{32}-/i.test(e.name) ? e.name.slice(0, 32).toLowerCase() : undefined }); // Data/r: <md5 del mapa>-<fecha>.osr
        }
      };
      await walk(dir);
    }
    // ?md5=: también las partidas de ese mapa en Data\r (la app las trae siempre)
    const md5 = url.searchParams.get('md5');
    if (md5) for (const n of await readdir(DATA_R).catch(() => [])) {
      if (n.startsWith(`${md5}-`) && /-\d+\.osr$/.test(n)) out.push({ id: b64(join(DATA_R, n)), name: n, mtime: Number((BigInt(n.slice(33, -4)) - 116444736000000000n) / 10000n), md5 });
    }
    out.sort((a, b) => b.mtime - a.mtime);
    return json(res, { replays: out.slice(0, limit), total: out.length });
  }
  if (what === 'replay') {
    const p = unb64(arg);
    if (![...REPLAY_DIRS, DATA_R].some((d) => inside(d, p)) || !p.toLowerCase().endsWith('.osr')) return res.writeHead(403).end();
    return sendFile(req, res, p);
  }
  if (what === 'skins') {
    if (!arg) {
      const dirs = (await readdir(SKINS, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => d.name);
      return json(res, { skins: dirs });
    }
    const dir = join(SKINS, decodeURIComponent(arg));
    if (!inside(SKINS, dir) || arg.includes('..')) return res.writeHead(403).end();
    if (parts.length === 2) {
      // como skin_files() de main.rs: la raíz, más los números de las subcarpetas (hasta 3 niveles)
      const list = async (d, pre, deep) => (await Promise.all((await readdir(d, { withFileTypes: true })).map((f) =>
        f.isDirectory() && deep < 3 ? list(join(d, f.name), `${pre}${f.name}/`, deep + 1)
          : f.isFile() && (!deep || /-\d(@2x)?\.(png|jpg)$/i.test(f.name)) ? [pre + f.name] : []))).flat();
      const files = await list(dir, '', 0);
      return json(res, { name: decodeURIComponent(arg), files });
    }
    const path = parts.slice(2).map(decodeURIComponent);
    if (path.some((p) => !p || p.includes('..') || /[\\/:]/.test(p))) return res.writeHead(403).end();
    return sendFile(req, res, join(dir, ...path), 'max-age=3600');
  }
  if (what === 'plays') {
    // Lo mismo que "plays" de la app (src-tauri/src/main.rs): el encabezado de cada partida posterior a ?since=ms
    const since = Number(url.searchParams.get('since') || 0), rows = [];
    const files = (await readdir(DATA_R).catch(() => [])).filter((n) => /^[0-9a-f]{32}-\d+\.osr$/.test(n))
      .map((n) => [Number((BigInt(n.slice(33, -4)) - 116444736000000000n) / 10000n), n]).filter(([d]) => d > since).sort((a, b) => b[0] - a[0]).slice(0, 3000);
    for (const [d, n] of files) {
      const f = await open(join(DATA_R, n)), b = Buffer.alloc(512);
      await f.read(b, 0, 512, 0); await f.close();
      let o = 5;
      const str = () => { if (b[o++] !== 11) return ''; const len = b[o++]; o += len; return b.toString('utf8', o - len, o); };
      if (b[0] !== 0) continue;
      str(); const player = str(); str();
      const u = (i) => b.readUInt16LE(o + 2 * i);
      rows.push([d, n.slice(0, 32), player, u(0), u(1), u(2), u(5), b.readInt32LE(o + 19)]);
    }
    return json(res, { plays: rows });
  }
  if (what === 'recent') {
    const who = decodeURIComponent(arg ?? '').trim();
    const id = /^\d+$/.test(who) ? who : (await api(`users/${encodeURIComponent(`@${who}`)}/osu`)).id;
    return json(res, { plays: recentRows(await api(`users/${id}/scores/recent`, { mode: 'osu', include_fails: 1, limit: 100 })) });
  }
  if (what === 'user') {
    // Perfil + top 100 de un jugador (datos públicos: no hace falta iniciar sesión)
    const name = decodeURIComponent(arg ?? '').trim();
    if (!name) return json(res, { error: 'Falta el nombre' }, 400);
    let user;
    try { user = await api(`users/${encodeURIComponent(/^\d+$/.test(name) ? name : `@${name}`)}/osu`); }
    catch { return json(res, { error: `No encontré al jugador "${name}".` }, 404); }
    const scores = [];
    for (const offset of [0, 50]) {
      const page = await api(`users/${user.id}/scores/best`, { mode: 'osu', limit: 50, offset });
      scores.push(...page);
      if (page.length < 50) break;
    }
    return json(res, {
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
    });
  }
  if (what === 'mapinfo') return json(res, (await mapInfo(Number(arg))) ?? { error: 'no disponible' }, 200);
  if (what === 'status') return json(res, { local: true, mapsIndexed: index?.size ?? 0 });
  json(res, { error: 'no existe' }, 404);
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/') && !STATIC) {
      const parts = url.pathname.slice(5).split('/').filter(Boolean);
      return await handleApi(req, res, parts, url);
    }
    const path = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    const file = join(root, path || 'index.html');
    if (!inside(root, file)) return res.writeHead(403).end();
    await sendFile(req, res, file);
  } catch (e) {
    if (!res.headersSent) res.writeHead(e.code === 'ENOENT' ? 404 : 500).end(e.code === 'ENOENT' ? 'no encontrado' : String(e.message));
  }
}).listen(port, '127.0.0.1', () => console.log(`osu!sensei: http://localhost:${port}`));
