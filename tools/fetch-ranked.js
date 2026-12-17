// Arma la base de mapas de osu!standard usando la API oficial: ranked/approved, loved, qualified y pending.
// 1) Lista las dificultades en el rango de estrellas. Ranked: año por año (la búsqueda corta en 10.000 sets).
//    Loved / qualified / pending son pocos (unos miles de sets): se vuelven a listar enteros en cada corrida.
// 2) Baja cada .osu, calcula su huella y la guarda en cache/ranked-maps.json.
//    Qualified y pending pueden cambiar su .osu (y su md5): si el md5 cambió, se vuelve a bajar.
//    Los qualified/pending que ya no están en ninguna lista (pasaron a graveyard) se sacan de la base.
// Se puede cortar con Ctrl+C y volver a correr: sigue donde quedó.
//
// Uso: node tools/fetch-ranked.js [--min 1.5] [--max 99] [--limit 100] [--cache carpeta]
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { BeatmapDecoder } from 'osu-parsers';
import { api, downloadOsuMd5 } from '../src/osuApi.js';
import { fingerprint } from '../src/fingerprint.js';

const args = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((a) => a.trim().split(/\s+/)));
const MIN = Number(args.min ?? 1.5), MAX = Number(args.max ?? 99), LIMIT = Number(args.limit ?? Infinity);

const CACHE = args.cache ? pathToFileURL(resolve(args.cache) + '/') : new URL('../cache/', import.meta.url);
const LIST = new URL('ranked-list.json', CACHE);
const DB = new URL('ranked-maps.json', CACHE);
const OSU_DIR = new URL('osu/', CACHE);
await mkdir(OSU_DIR, { recursive: true });

const load = async (u, def) => { try { return JSON.parse(await readFile(u, 'utf8')); } catch { return def; } };

// Estados que pueden cambiar (su .osu se puede editar, o pueden irse a graveyard).
const VOLATILE = new Set(['qualified', 'pending', 'wip']);

// ---------- 1) lista de dificultades ----------
const list = await load(LIST, { years: {}, maps: {} });

async function listSearch(s, q, seen) {
  let cursor = null, pages = 0;
  do {
    const r = await api('beatmapsets/search', { m: 0, s, q, cursor_string: cursor });
    for (const set of r.beatmapsets) {
      for (const b of set.beatmaps) {
        if (b.mode !== 'osu' || b.difficulty_rating < MIN || b.difficulty_rating > MAX) continue;
        list.maps[b.id] = {
          beatmapId: b.id, setId: set.id, md5: b.checksum, status: set.status, rankedDate: set.ranked_date,
          playcount: b.playcount, favourites: set.favourite_count, stars: b.difficulty_rating,
        };
        seen?.add(b.id);
      }
    }
    cursor = r.cursor_string;
    pages++;
  } while (cursor);
  return pages;
}

const thisYear = new Date().getFullYear();
for (let year = 2007; year <= thisYear; year++) {
  const key = `${year}:${MIN}-${MAX}`; // (mismo formato de antes: los años ya listados no se repiten)
  if (list.years[key] === 'done' && year < thisYear) continue;
  const pages = await listSearch('ranked', `stars>=${MIN} stars<=${MAX} ranked=${year}`);
  list.years[key] = 'done';
  await writeFile(LIST, JSON.stringify(list));
  console.log(`ranked ${year}: listo (${pages} páginas) · ${Object.keys(list.maps).length} dificultades en total`);
}
const seenVolatile = new Set();
for (const s of ['loved', 'qualified', 'pending']) {
  const pages = await listSearch(s, `stars>=${MIN} stars<=${MAX}`, VOLATILE.has(s) ? seenVolatile : null);
  await writeFile(LIST, JSON.stringify(list));
  console.log(`${s}: listo (${pages} páginas)`);
}
// Qualified/pending que ya no aparecen (ni pasaron a ranked/loved): se fueron a graveyard.
let gone = 0;
for (const [id, m] of Object.entries(list.maps)) {
  if (VOLATILE.has(m.status) && !seenVolatile.has(Number(id))) { delete list.maps[id]; gone++; }
}
await writeFile(LIST, JSON.stringify(list));
if (gone) console.log(`${gone} dificultades qualified/pending ya no están (graveyard): fuera de la lista.`);

// ---------- 2) bajar .osu y calcular huellas ----------
const db = await load(DB, {});
const byId = new Map();
for (const [md5, m] of Object.entries(db)) if (m?.beatmapId) byId.set(m.beatmapId, md5);

// Sacar de la base lo que ya no está (graveyard) y actualizar el estado de lo que cambió (qualified → ranked).
let removed = 0, updated = 0;
for (const [md5, m] of Object.entries(db)) {
  if (!m?.beatmapId) continue;
  const cur = list.maps[m.beatmapId];
  if (!cur) { if (VOLATILE.has(m.status)) { delete db[md5]; byId.delete(m.beatmapId); removed++; } continue; }
  if (!m.skip && (m.status !== cur.status || m.rankedDate !== cur.rankedDate)) {
    m.status = cur.status; m.rankedDate = cur.rankedDate; updated++;
  }
}
if (removed || updated) console.log(`Base: ${removed} sacados (graveyard), ${updated} con estado actualizado.`);

// Faltan: los que no están, y los qualified/pending cuyo md5 cambió (los editaron).
// Se compara con el md5 que dio la API la vez anterior (apiMd5): en algunos ranked viejos el .osu
// que se baja no coincide con el de la API, y no queremos bajarlos de nuevo en cada corrida.
const changed = (m) => {
  const md5 = byId.get(m.beatmapId), e = db[md5];
  return md5 != null && m.md5 && VOLATILE.has(m.status) && (e?.apiMd5 ?? md5) !== m.md5;
};
const todo = Object.values(list.maps).filter((m) => !byId.has(m.beatmapId) || changed(m));
// Primero qualified (son pocos y la gente los mira), después los rankeados en los últimos 60 días
// (para la etiqueta "NUEVO") y después los más jugados: así la base ya sirve aunque no haya terminado.
const RECENT = Date.now() - 60 * 864e5;
const prio = (m) => (m.status === 'qualified' ? 2 : m.rankedDate && Date.parse(m.rankedDate) > RECENT ? 1 : 0);
todo.sort((a, b) => prio(b) - prio(a) || (b.playcount ?? 0) - (a.playcount ?? 0));
todo.splice(LIMIT);
console.log(`\nFaltan ${todo.length} mapas (${byId.size} ya calculados). A ~1 por segundo: ~${Math.ceil(todo.length / 3600)} h.`);

const decoder = new BeatmapDecoder();
let n = 0, fails = 0;
const t0 = Date.now();
const save = () => writeFile(DB, JSON.stringify(db));
process.on('SIGINT', async () => { await save(); console.log('\nGuardado. Volvé a correrlo para seguir.'); process.exit(0); });

for (const meta of todo) {
  try {
    const { text, md5 } = await downloadOsuMd5(meta.beatmapId); // md5 de los bytes (con BOM), igual que osu!
    await writeFile(new URL(`${meta.beatmapId}.osu.gz`, OSU_DIR), gzipSync(text));
    const old = byId.get(meta.beatmapId);
    if (old && old !== md5) delete db[old];
    const fp = fingerprint(decoder.decodeFromString(text, { parseStoryboard: false }));
    db[md5] = fp ? { md5, apiMd5: meta.md5, ...fp, beatmapId: meta.beatmapId, setId: meta.setId, status: meta.status,
      rankedDate: meta.rankedDate, playcount: meta.playcount, favourites: meta.favourites } : { md5, apiMd5: meta.md5, beatmapId: meta.beatmapId, skip: true };
    byId.set(meta.beatmapId, md5);
  } catch (e) {
    fails++;
    console.log(`  error en ${meta.beatmapId}: ${e.message}`);
  }
  if (++n % 100 === 0) {
    await save();
    const rate = n / ((Date.now() - t0) / 1000);
    console.log(`${n}/${todo.length}  ·  ${Math.round((todo.length - n) / rate / 60)} min restantes`);
  }
}
await save();
console.log(`Listo: ${n - fails} mapas nuevos, ${fails} errores, ${Object.values(db).filter((m) => m && !m.skip).length} en la base.`);
