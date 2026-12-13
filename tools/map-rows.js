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
    p ? [p.nm?.ss, p.nm?.[98], p.nm?.[95], p.dt?.ss, p.dt?.[98], p.nm?.stars, p.dt?.stars] : null,
    m.status ?? 'ranked',
    m.tags ?? null,
  ];
}

// tagNames: { id: [nombre, descripción] } de los tags de osu! (solo los de osu!standard o de todos los modos).
// range: rango de estrellas que ya está completo en la base ("3.5-99"); si cambia, la actualización automática
// recorre todos los años para sumar los ranked viejos que faltan.
export const makeData = (rows, tagNames = null, range = null) => ({ version: 1, generated: new Date().toISOString(), fields: FIELDS, style: STYLE, ...(range && { range }), ...(tagNames && { tagNames }), maps: rows });

// Archivos de la página (además de config.js, _headers y data/). La actualización automática los
// vuelve a bajar de la página publicada para no pisar el código con una versión vieja.
export const SITE_FILES = ['index.html', 'i18n.js', 'app.js', 'styles.css', 'lib.js', 'lib.js.map', 'viewer.js', 'skin.js', 'logo.svg'];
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
