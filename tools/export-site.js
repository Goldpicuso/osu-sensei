// Arma la carpeta dist/ lista para publicar (Cloudflare Pages / GitHub Pages):
// la página + la base de mapas compacta (data/maps.json) + config.js con la dirección del Worker.
// Uso: node tools/export-site.js [url del worker]
//   ej: node tools/export-site.js https://osu-coach-api.tunombre.workers.dev
import { readFile, writeFile, mkdir, copyFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { toRow, makeData, splitData, loadParts, SITE_FILES, HEADERS } from './map-rows.js';

// Con --solo-pagina: deja la base que ya está publicada (la baja de la página) y solo actualiza el código.
//   Sirve cuando cambiaste la página pero tu cache/ está atrasada respecto de la base publicada.
const argv = process.argv.slice(2);
const api = (argv.find((a) => !a.startsWith('--')) || '').replace(/\/$/, '');
const ONLY_PAGE = argv.includes('--solo-pagina');
const SITE = 'https://osu-coach.osucoach.workers.dev';
const BACKUP = 'https://osu-sensei-api.vercel.app';
const published = ONLY_PAGE ? await loadParts(async (p) => (await fetch(`${SITE}/${p}?t=${Date.now()}`, { cache: 'no-store' })).json()) : null;
if (ONLY_PAGE && !published?.maps?.length) throw new Error('No pude bajar la base publicada');
const root = new URL('../', import.meta.url);
const dist = new URL('../dist/', import.meta.url);
const load = async (f) => { try { return JSON.parse(await readFile(new URL(`cache/${f}`, root), 'utf8')); } catch { return {}; } };

await rm(dist, { recursive: true, force: true });
await mkdir(new URL('data/', dist), { recursive: true });

// 1) archivos de la página
for (const f of SITE_FILES) {
  await copyFile(new URL(`web/${f}`, root), new URL(f, dist));
}
// COACH_API_BACKUP: servidor de repuesto (backup/, en Vercel) por si el de Cloudflare no contesta
await writeFile(new URL('config.js', dist), `window.COACH_API = ${JSON.stringify(api)};\nwindow.COACH_API_BACKUP = ${JSON.stringify(api ? BACKUP : '')};\n`);
// index.html carga config.js antes que app.js. lib.js se guarda 1 h en el navegador: con ?v=<huella> se baja
// el nuevo apenas se publica (si no, app.js nuevo + lib.js viejo = cosas que faltan, como habilidades nuevas).
const libV = createHash('md5').update(await readFile(new URL('lib.js', dist))).digest('hex').slice(0, 8);
const html = (await readFile(new URL('index.html', dist), 'utf8')).replace('<script src="lib.js"></script>', `<script src="config.js"></script>\n<script src="lib.js?v=${libV}"></script>`);
if (!html.includes(`lib.js?v=${libV}`)) throw new Error('No encontré <script src="lib.js"> en index.html');
await writeFile(new URL('index.html', dist), html);
// Cabeceras de caché para Cloudflare Pages
await writeFile(new URL('_headers', dist), HEADERS);
// Lista de archivos de la página: la actualización automática (tools/update-maps.js) los vuelve a publicar tal cual.
await writeFile(new URL('files.json', dist), JSON.stringify([...SITE_FILES, 'config.js']));

if (ONLY_PAGE) {
  for (const [p, text] of splitData(published, true)) await writeFile(new URL(p, dist), text);
  console.log(`dist/ listo · solo la página (base publicada: ${published.maps.length} mapas)${api ? ` · API ${api}` : ''}`);
  process.exit(0);
}

// 2) base de mapas: columnas fijas para que pese poco
const ranked = await load('ranked-maps.json');
const pp = await load('pp.json');
const apiList = (await load('ranked-list.json')).maps ?? {};
const rows = [];
for (const m of Object.values(ranked)) {
  if (!m || m.skip) continue;
  rows.push(toRow(m, pp[m.md5], apiList[m.beatmapId]?.stars));
}
const parts = splitData(makeData(rows), true);
for (const [p, text] of parts) await writeFile(new URL(p, dist), text);
console.log(`dist/ listo · ${rows.length} mapas · ${parts.length} archivos${api ? ` · API ${api}` : ' · (sin URL de Worker todavía)'}`);
