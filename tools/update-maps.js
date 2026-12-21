// Actualización automática de la base publicada (la corre GitHub Actions: .github/workflows/update-maps.yml).
// No necesita cache/: parte de la base que ya está publicada en la página y le suma solo lo nuevo.
//   1) Baja data/maps.json y los archivos de la página publicada (así no pisa el código con uno viejo).
//   2) Pregunta a la API de osu!: ranked recientes, loved, qualified y pending (de 1.5★ para arriba: los de menos
//      de 3.5★ son para los que recién empiezan, modo "Empezando" en Mapas).
//      Si el rango de estrellas cambió (ej. antes era 4.5★–8★), recorre los ranked de todos los años en las partes
//      nuevas del rango y los va sumando de a --max-new por corrida, hasta completarlos.
//   3) Baja los .osu nuevos o cambiados (qualified/pending editados), calcula huella y pp.
//      Saca los qualified/pending que se fueron a graveyard y actualiza el estado de los que cambiaron.
//   4) Deja todo en dist/ listo para `npx wrangler deploy`. Si no cambió nada, avisa (changed=false).
//
//   3c) Completa de a poco las estrellas y el pp con HR de los mapas que no los tienen (las bases viejas no los
//      guardaban): baja su .osu y recalcula el pp. Hasta --max-hr por corrida, los más jugados primero.
//
//   3b) Pide los tags de osu! (votados por jugadores) de a poco: primero los sets que nunca se pidieron,
//      después los que hace más de 30 días que no se actualizan (--max-tags pedidos por corrida).
//
// Uso: node tools/update-maps.js <url de la página> [--max-new 2500] [--max-tags 1500] [--max-hr 0] [--min 1.5] [--max 99] [--out dist]
// Necesita OSU_CLIENT_ID y OSU_CLIENT_SECRET (variables de entorno o .env).
import { writeFile, mkdir, rm, appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { BeatmapDecoder } from 'osu-parsers';
import { api, downloadOsuMd5 } from '../src/osuApi.js';
import { fingerprint } from '../src/fingerprint.js';
import { mapPp } from '../src/pp.js';
import { toRow, makeData, splitData, loadParts, FIELDS, SITE_FILES, HEADERS } from './map-rows.js';

const argv = process.argv.slice(2);
const site = (argv.find((a) => /^https?:/.test(a)) || 'https://osu-coach.osucoach.workers.dev').replace(/\/$/, '');
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const MIN = Number(opt('min', 1.5)), MAX = Number(opt('max', 99)), MAX_NEW = Number(opt('max-new', 2500)), MAX_TAGS = Number(opt('max-tags', 1500)), MAX_HR = Number(opt('max-hr', 0));
const dist = pathToFileURL(resolve(opt('out', 'dist')) + '/');
const VOLATILE = new Set(['qualified', 'pending', 'wip']);
const t0 = Date.now();
// En GitHub Actions, un aviso que se ve en el resumen público de la corrida (los logs piden iniciar sesión).
const warn = (msg) => { if (process.env.GITHUB_ACTIONS) console.log(`::warning title=update-maps::${msg.replace(/\r?\n/g, ' ')}`); };

const get = async (path, as = 'text') => {
  const r = await fetch(`${site}/${path}?t=${Date.now()}`, { cache: 'no-store' }); // ?t=: sin caché de Cloudflare
  if (!r.ok) throw new Error(`No pude bajar ${site}/${path} (${r.status})`);
  return as === 'json' ? r.json() : Buffer.from(await r.arrayBuffer());
};

// ---------- 1) la página publicada ----------
const pub = await loadParts((p) => get(p, 'json'));
const F = pub.fields, ix = (k) => F.indexOf(k);
const rows = new Map(); // beatmapId → fila en el formato actual (FIELDS)
for (const r of pub.maps) {
  const o = Object.fromEntries(F.map((k, i) => [k, r[i]]));
  o.status ??= 'ranked'; // bases viejas: no tenían la columna (eran todas ranked)
  rows.set(o.beatmapId, FIELDS.map((k) => o[k] ?? null));
}
const col = Object.fromEntries(FIELDS.map((k, i) => [k, i]));
const lastGen = Date.parse(pub.generated) || 0;
console.log(`Publicada: ${rows.size} mapas (generada ${pub.generated}).`);

// ---------- 2) qué hay en osu! ----------
const listed = new Map(); // beatmapId → datos de la API
async function search(s, q, stopBefore) {
  let cursor = null, pages = 0;
  do {
    const r = await api('beatmapsets/search', { m: 0, s, q, sort: stopBefore ? 'ranked_desc' : undefined, cursor_string: cursor });
    let old = 0;
    for (const set of r.beatmapsets) {
      if (stopBefore && set.ranked_date && Date.parse(set.ranked_date) < stopBefore) old++;
      for (const b of set.beatmaps) {
        if (b.mode !== 'osu' || b.difficulty_rating < MIN || b.difficulty_rating > MAX) continue;
        listed.set(b.id, { beatmapId: b.id, setId: set.id, md5: b.checksum, status: set.status, rankedDate: set.ranked_date,
          playcount: b.playcount, favourites: set.favourite_count, stars: b.difficulty_rating });
      }
    }
    cursor = r.cursor_string;
    pages++;
    if (stopBefore && old === r.beatmapsets.length) break; // ya llegamos a lo que estaba
  } while (cursor);
  return pages;
}
const q = `stars>=${MIN} stars<=${MAX}`;
// ranked: desde una semana antes de la última actualización (margen por si una corrida falló)
console.log(`ranked recientes: ${await search('ranked', q, Math.min(lastGen, Date.now()) - 7 * 864e5)} páginas`);
for (const s of ['loved', 'qualified', 'pending']) console.log(`${s}: ${await search(s, q)} páginas`);
// Rango nuevo: los ranked viejos de las partes del rango que la base todavía no tiene completas (año por año:
// la búsqueda de osu! corta en 10.000 resultados).
const RANGE = `${MIN}-${MAX}`;
const [pMin, pMax] = (pub.range ?? '4.5-8').split('-').map(Number);
if (pub.range !== RANGE) {
  const bands = [];
  if (MIN < pMin) bands.push(`stars>=${MIN} stars<${pMin}`);
  if (MAX > pMax) bands.push(`stars>${pMax} stars<=${MAX}`);
  let pages = 0;
  for (const band of bands) for (let y = 2007; y <= new Date().getFullYear(); y++) pages += await search('ranked', `${band} ranked=${y}`);
  console.log(`Rango nuevo ${RANGE} (antes ${pub.range ?? '4.5-8'}): ${pages} páginas de ranked viejos.`);
}

// ---------- 3) comparar y calcular lo nuevo ----------
let removed = 0, updated = 0;
for (const [id, row] of rows) {
  const cur = listed.get(id);
  if (!cur) { if (VOLATILE.has(row[col.status])) { rows.delete(id); removed++; } continue; }
  const date = cur.rankedDate?.slice(0, 10) ?? null;
  if (row[col.status] !== cur.status || row[col.rankedDate] !== date) { row[col.status] = cur.status; row[col.rankedDate] = date; updated++; }
}
// Nuevos, y qualified/pending con otro md5 (los editaron). En ranked no se compara: en algunos viejos
// el .osu que se baja no coincide con el md5 de la API y se bajarían de nuevo en cada corrida.
const todo = [...listed.values()].filter((m) => !rows.has(m.beatmapId)
  || (VOLATILE.has(m.status) && m.md5 && rows.get(m.beatmapId)[col.md5] !== m.md5));
const RECENT = Date.now() - 60 * 864e5;
const prio = (m) => (m.status === 'qualified' ? 3 : m.status === 'ranked' || m.status === 'approved' ? 2 : m.rankedDate && Date.parse(m.rankedDate) > RECENT ? 1 : 0);
todo.sort((a, b) => prio(b) - prio(a) || (b.playcount ?? 0) - (a.playcount ?? 0));
const batch = todo.slice(0, MAX_NEW);
console.log(`Cambios: ${removed} sacados (graveyard), ${updated} con estado nuevo, ${todo.length} para bajar (esta vez: ${batch.length}).`);

const decoder = new BeatmapDecoder();
let added = 0, fails = 0, md5Diff = 0, oldFails = 0; // oldFails: errores en ranked/loved (los que completan el rango)
for (const meta of batch) {
  try {
    const { text, md5: got } = await downloadOsuMd5(meta.beatmapId);
    // El md5 que vale es el de osu! (con ese lo buscan los replays). Si el .osu bajado no coincide (lo editaron
    // justo, por ejemplo), se guarda igual el de osu!: si no, se volvería a bajar en todas las corridas.
    if (meta.md5 && got !== meta.md5) md5Diff++;
    const md5 = meta.md5 || got;
    const fp = fingerprint(decoder.decodeFromString(text, { parseStoryboard: false }));
    if (!fp) { rows.delete(meta.beatmapId); continue; }
    let p = null;
    try { p = mapPp(text); } catch { /* sin pp */ }
    rows.set(meta.beatmapId, toRow({ ...fp, ...meta, md5 }, p, meta.stars));
    added++;
  } catch (e) { fails++; if (!VOLATILE.has(meta.status)) oldFails++; console.log(`  error en ${meta.beatmapId}: ${e.message}`); warn(`Mapa ${meta.beatmapId} (${meta.status}, ${meta.stars}★): ${e.message}`); }
  if ((added + fails) % 200 === 0) console.log(`  ${added + fails}/${batch.length} · ${Math.round((Date.now() - t0) / 60000)} min`);
}

// ---------- 3c) estrellas y pp con HR para los mapas que no los tienen ----------
const PP_HR = 7; // posición de "★ con HR" en la columna pp (ver toRow en map-rows.js)
const hrTodo = [...rows.values()].filter((r) => r[col.pp] && r[col.pp][PP_HR] == null && !VOLATILE.has(r[col.status]))
  .sort((a, b) => (b[col.playcount] ?? 0) - (a[col.playcount] ?? 0));
let hrAdded = 0, hrFails = 0;
for (const row of hrTodo.slice(0, MAX_HR)) {
  try {
    const { text } = await downloadOsuMd5(row[col.beatmapId]);
    const p = mapPp(text);
    if (!p?.hr) throw new Error('sin pp con HR');
    row[col.pp] = toRow({ style: {} }, p)[col.pp];
    hrAdded++;
  } catch (e) { hrFails++; if (hrFails <= 20) console.log(`  HR: error en ${row[col.beatmapId]}: ${e.message}`); }
  if ((hrAdded + hrFails) % 500 === 0) console.log(`  HR: ${hrAdded + hrFails}/${Math.min(MAX_HR, hrTodo.length)} · ${Math.round((Date.now() - t0) / 60000)} min`);
}
if (MAX_HR) console.log(`HR: ${hrAdded} mapas completados, ${hrFails} errores · faltan ${Math.max(0, hrTodo.length - hrAdded)}.`);

// ---------- 3b) tags de osu! (votados por jugadores) ----------
const today = Math.floor(Date.now() / 864e5), TAG_DAYS = 30;
let tagNames = pub.tagNames ?? null, tagged = 0, tagFails = 0, md5Fixed = 0;
try {
  const r = await api('tags');
  tagNames = Object.fromEntries(r.tags.filter((tg) => tg.ruleset_id == null || tg.ruleset_id === 0).map((tg) => [tg.id, [tg.name, tg.description ?? '']]));
} catch (e) { console.log(`  no pude bajar la lista de tags: ${e.message}`); }
const sets = new Map(); // setId → { rows, día del último pedido (o -1), playcount }
for (const row of rows.values()) {
  const id = row[col.setId]; if (!id) continue;
  const s = sets.get(id) ?? { rows: [], day: Infinity, plays: 0 };
  s.rows.push(row);
  s.day = Math.min(s.day, row[col.tags]?.[0] ?? -1);
  s.plays += row[col.playcount] ?? 0;
  sets.set(id, s);
}
const tagTodo = [...sets].filter(([, s]) => s.day < today - TAG_DAYS)
  .sort(([, a], [, b]) => a.day - b.day || b.plays - a.plays) // nunca pedidos (-1) primero, después los más viejos; entre iguales, los más jugados
  .slice(0, MAX_TAGS);
for (const [setId, s] of tagTodo) {
  try {
    const set = await api(`beatmapsets/${setId}`);
    const byId = new Map((set.beatmaps ?? []).map((b) => [b.id, b.top_tag_ids ?? []]));
    const sums = new Map((set.beatmaps ?? []).map((b) => [b.id, b.checksum]));
    for (const row of s.rows) {
      // De paso, corrige el md5 de los mapas que ya no cambian (ranked/approved/loved): bases viejas lo tenían
      // calculado sin el BOM y no coincidía con el de osu! (el de los replays).
      const sum = sums.get(row[col.beatmapId]);
      if (sum && sum !== row[col.md5] && !VOLATILE.has(row[col.status])) { row[col.md5] = sum; md5Fixed++; }
      const top = (byId.get(row[col.beatmapId]) ?? []).filter((x) => !tagNames || tagNames[x.tag_id]).slice(0, 8);
      row[col.tags] = [today, ...top.flatMap((x) => [x.tag_id, x.count])];
    }
    tagged++;
  } catch (e) {
    if (/ 404 /.test(e.message)) { for (const row of s.rows) row[col.tags] = [today]; tagged++; } // set borrado: no preguntar de nuevo por un tiempo
    else { tagFails++; console.log(`  tags: error en el set ${setId}: ${e.message}`); }
  }
  if ((tagged + tagFails) % 250 === 0) console.log(`  tags: ${tagged + tagFails}/${tagTodo.length} · ${Math.round((Date.now() - t0) / 60000)} min`);
}
const neverAsked = [...sets.values()].filter((s) => s.day === -1).length;
console.log(`Tags: ${tagged} sets actualizados (${md5Fixed} md5 corregidos), ${tagFails} errores · quedan ${Math.max(0, neverAsked - tagged)} sets sin pedir nunca.`);

const changed = removed + updated + added + tagged + hrAdded > 0;
if (pub.range !== RANGE && (todo.length > batch.length || oldFails)) warn(`Rango ${RANGE} sin completar: faltan ${todo.length - batch.length} para la próxima, ${oldFails} errores en ranked/loved.`);
console.log(`Listo: +${added} nuevos (${md5Diff} con un .osu distinto al de osu!), ${fails} errores, ${removed} sacados, ${updated} actualizados · ${rows.size} en la base · faltan ${todo.length - batch.length} para la próxima.`);

// ---------- 4) dist/ ----------
if (changed) {
  await rm(dist, { recursive: true, force: true });
  await mkdir(new URL('data/', dist), { recursive: true });
  let files = SITE_FILES.concat('config.js');
  try { files = await get('files.json', 'json'); } catch { /* página publicada antes de files.json */ }
  for (const f of files) await writeFile(new URL(f, dist), await get(f));
  await writeFile(new URL('files.json', dist), JSON.stringify(files));
  await writeFile(new URL('_headers', dist), HEADERS);
  // el rango queda marcado como completo recién cuando no falta bajar nada (los qualified/pending que fallan
  // no cuentan: no son parte del relleno de ranked viejos y se vuelven a intentar en cada corrida igual)
  // Por columnas (pesa menos) solo si la página publicada ya sabe leerlo (su app.js tiene la marca 'cols-v2').
  const columnar = files.includes('app.js') && (await get('app.js')).toString().includes('cols-v2');
  console.log(`Formato de la base: ${columnar ? 'por columnas' : 'por filas (la página publicada todavía no lee columnas)'}.`);
  const parts = splitData(makeData([...rows.values()], tagNames, todo.length - batch.length === 0 && oldFails === 0 ? RANGE : pub.range ?? '4.5-8'), columnar);
  for (const [p, text] of parts) await writeFile(new URL(p, dist), text);
  console.log(`dist/ listo · ${parts.map(([p, t]) => `${p} ${(t.length / 1e6).toFixed(1)} MB`).join(' · ')}`);
}
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
