import { toCols, partRows } from '../src/partRows.js';
// Formato compacto de la base publicada (data/maps.json): una fila por mapa, columnas fijas.
// Lo usan tools/export-site.js (desde cache/) y tools/update-maps.js (la actualización automática).
// La página lo lee con decodeMaps (web/src/lib.js), por nombre de columna.
export const STYLE = ['jumps', 'bigJumps', 'bursts', 'streams', 'sliders', 'jumpSpacing', 'sharpAngles', 'wideAngles', 'maxStream', 'avgStream', 'density', 'rhythm', 'svVariety', 'aimShare', 'sliderFactor'];
export const FIELDS = ['md5', 'beatmapId', 'setId', 'artist', 'title', 'version', 'creator', 'stars', 'bpm', 'length', 'ar', 'cs', 'od', 'hp', 'rankedDate', 'playcount', 'style', 'pp', 'status', 'tags'];
// tags: tags de osu! votados por jugadores, como [día en que se pidieron, idTag, votos, idTag, votos, …]
// (día = días desde 1970; [día] solo = se pidieron y no tiene). null = todavía no se pidieron.

const r2 = (n) => Math.round(n * 100) / 100, r3 = (n) => Math.round(n * 1000) / 1000;

// m: huella (fingerprint.js) + datos de la API · p: pp (pp.js) · stars: las oficiales de osu! si las hay
export function toRow(m, p, stars) {
  return [
    m.md5, m.beatmapId, m.setId, m.artist, m.title, m.version, m.creator,
    r2(stars ?? p?.nm?.stars ?? m.stars), r2(m.bpm), m.length, r2(m.ar), r2(m.cs), r2(m.od), r2(m.hp),
    m.rankedDate?.slice(0, 10) ?? null, m.playcount ?? 0,
    STYLE.map((k) => r3(m.style[k] ?? 0)),
    // pp: [SS, 98%, 95%, SS con DT, 98% con DT, ★, ★ con DT, ★ con HR, SS con HR, ★ con HR+DT, SS con HR+DT]
    // (las bases viejas no traen los últimos; lo nuevo va siempre al final, así las apps viejas la leen igual)
    p ? [p.nm?.ss, p.nm?.[98], p.nm?.[95], p.dt?.ss, p.dt?.[98], p.nm?.stars, p.dt?.stars, p.hr?.stars ?? null, p.hr?.ss ?? null, p.hrdt?.stars ?? null, p.hrdt?.ss ?? null] : null,
    m.status ?? 'ranked',
    m.tags ?? null,
  ];
}

// tagNames: { id: [nombre, descripción] } de los tags de osu! (solo los de osu!standard o de todos los modos).
// range: rango de estrellas que ya está completo en la base ("3.5-99"); si cambia, la actualización automática
// recorre todos los años para sumar los ranked viejos que faltan.
export const makeData = (rows, tagNames = null, range = null) => ({ version: 1, generated: new Date().toISOString(), fields: FIELDS, style: STYLE, ...(range && { range }), ...(tagNames && { tagNames }), maps: rows });

// Cloudflare no sube archivos de más de 25 MB: la base va partida. data/maps.json trae las columnas y los
// mapas más jugados; `more` lista los demás archivos (data/maps-2.json…).
// Los mapas de principiantes (menos de 3.5★) van en partes aparte, al final de `more`, y `low` dice cuáles son:
// la página nueva los baja solo cuando hacen falta; las versiones viejas bajan todo `more` y andan igual.
// Se publican DOS copias de la base:
//   - data/maps.json, maps-2.json…: por filas, la de siempre. La leen las apps de escritorio viejas (que bajan la
//     base del sitio) y las páginas viejas que alguien tenga abiertas.
//   - data/maps-100.json, maps-101.json…: por columnas (src/partRows.js), pesa bastante menos. La lee la página
//     nueva (y si no está, usa la de filas). Los números (-100…) son para que la app de escritorio los acepte.
export const PART = 50000, LOW_STARS = 3.5, COLS_FROM = 100;
export function splitData(data) {
  return [...splitSet(data, false), ...splitSet(data, true)];
}
function splitSet(data, columnar) {
  const pc = FIELDS.indexOf('playcount'), st = FIELDS.indexOf('stars');
  const byPlays = (a, b) => (b[pc] ?? 0) - (a[pc] ?? 0);
  const chunk = (list) => { const c = []; for (let i = 0; i < list.length; i += PART) c.push(list.slice(i, i + PART)); return c; };
  const main = chunk(data.maps.filter((r) => !(r[st] < LOW_STARS)).sort(byPlays)), low = chunk(data.maps.filter((r) => r[st] < LOW_STARS).sort(byPlays));
  if (!main.length) main.push([]);
  const enc = (rows) => (columnar ? toCols(rows, FIELDS, STYLE) : { maps: rows });
  const rest = [...main.slice(1), ...low];
  const first = columnar ? `data/maps-${COLS_FROM}.json` : 'data/maps.json';
  const names = rest.map((_, i) => `data/maps-${(columnar ? COLS_FROM - 1 : 0) + i + 2}.json`), lowNames = names.slice(main.length - 1);
  const { maps, ...meta } = data;
  return [
    [first, JSON.stringify({ ...meta, fields: FIELDS, style: STYLE, ...enc(main[0]), ...(names.length && { more: names }), ...(lowNames.length && { low: lowNames }) })],
    ...rest.map((rows, i) => [names[i], JSON.stringify(enc(rows))]),
  ];
}
// Baja la base publicada entera (todas sus partes, en cualquier formato) y la junta en un solo objeto con filas.
// get(path) → objeto JSON.
export async function loadParts(get) {
  const data = await get('data/maps.json');
  const F = data.fields;
  data.maps = partRows(data, F);
  delete data.cols; delete data.n;
  for (const p of data.more ?? []) data.maps.push(...partRows(await get(p), F));
  delete data.more; delete data.low;
  return data;
}

// Archivos de la página (además de config.js, _headers y data/). La actualización automática los
// vuelve a bajar de la página publicada para no pisar el código con una versión vieja.
export const SITE_FILES = ['index.html', 'i18n.js', 'app.js', 'styles.css', 'lib.js', 'lib.js.map', 'viewer.js', 'skin.js', 'fflate.js', 'logo.svg'];
// Seguridad en toda la página: no se puede meter dentro de otra página (clickjacking), el navegador no adivina
// tipos de archivo, no se manda la dirección completa a otros sitios y no se piden cámara/micrófono/ubicación.
export const HEADERS = [
  '/*',
  '  X-Frame-Options: DENY',
  '  X-Content-Type-Options: nosniff',
  '  Referrer-Policy: strict-origin-when-cross-origin',
  '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()',
  '/data/*',
  '  Cache-Control: public, max-age=3600',
  '/lib.js',
  '  Cache-Control: public, max-age=3600',
  '',
].join('\n');
