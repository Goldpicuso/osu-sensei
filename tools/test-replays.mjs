// Prueba del analizador con los replays de Replay-prueba/ (carpeta local, no va al repositorio).
// Analiza cada .osr y compara un resumen (precisión, misses, UR, conclusiones, pp...) con el de la última vez.
// Si algo cambió o se rompe, lo muestra. Así un cambio en el análisis no rompe nada sin que nos enteremos.
//
//   npm test                          compara con lo guardado
//   npm test -- --actualizar          guarda los resultados de ahora como los buenos (después de revisar el cambio)
//
// El .osu de cada replay se guarda en Replay-prueba/mapas/ la primera vez (de tu carpeta Songs o del servidor),
// así la prueba siempre usa el mismo mapa aunque se actualice en osu!.
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readReplay, analyzeReplay } from '../web/src/lib.js';
import { buildIndex } from '../src/songsIndex.js';

const ROOT = fileURLToPath(new URL('../Replay-prueba/', import.meta.url));
const MAPS = join(ROOT, 'mapas'), SNAP = join(ROOT, 'resultados.json');
const API = 'https://osu-coach-api.osucoach.workers.dev';
const update = process.argv.includes('--actualizar');

async function walk(d, out = []) {
  for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
    const p = join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'mapas') await walk(p, out); } else if (/\.osr$/i.test(e.name)) out.push(p);
  }
  return out;
}

let index = null;
async function osuText(md5) {
  const file = join(MAPS, `${md5}.osu`);
  try { return await readFile(file, 'utf8'); } catch { /* todavía no está guardado */ }
  index ??= await buildIndex('D:/osu!/Songs').catch(() => new Map());
  let text = index.get(md5) ? await readFile(index.get(md5), 'utf8') : null;
  if (!text) {
    const r = await fetch(`${API}/api/beatmap/${md5}`).catch(() => null);
    text = r?.ok ? (await r.json()).osu : null;
  }
  if (!text) return null;
  await mkdir(MAPS, { recursive: true });
  await writeFile(file, text);
  return text;
}

const r1 = (n) => (n == null ? null : Math.round(n * 10) / 10);
function summary(A) {
  return {
    acc: r1(A.score.accuracy * 100), misses: A.score.misses, simMisses: A.simulated.misses, sliderBreaks: A.simulated.sliderBreaks,
    ur: r1(A.timing.unstableRate), meanError: r1(A.timing.meanError), stars: r1(A.map.stars), pp: A.pp?.pp ?? null,
    findings: (A.findings ?? []).map((f) => `${f.id}:${f.severity}`),
    jumps: A.aim?.points?.length ?? 0, overaim: r1(A.aim?.overaim * 100), streamNotes: A.tapping?.streamNotes ?? 0, extraTaps: A.tapping?.extraPresses ?? 0,
  };
}

const files = (await walk(ROOT)).sort();
if (!files.length) { console.log('No hay replays en Replay-prueba/: no hay nada para probar.'); process.exit(0); }
let old = {};
try { old = JSON.parse(await readFile(SNAP, 'utf8')); } catch { /* primera vez */ }
const now = {};
let changed = 0, broken = 0, skipped = 0;
for (const f of files) {
  const name = relative(ROOT, f).replace(/\\/g, '/');
  try {
    const rep = await readReplay(new Uint8Array(await readFile(f)));
    if (rep.ruleset !== 0) { skipped++; continue; }
    const text = await osuText(rep.md5);
    if (!text) { console.log(`?  ${name}: no encontré el mapa`); skipped++; continue; }
    now[name] = summary(analyzeReplay(rep, text).analysis);
  } catch (e) {
    broken++; now[name] = { error: e.message };
    console.log(`✗  ${name}: se rompió → ${e.message}`);
    continue;
  }
  const a = JSON.stringify(old[name]), b = JSON.stringify(now[name]);
  if (old[name] && a !== b) {
    changed++;
    console.log(`≠  ${name}`);
    for (const k of Object.keys(now[name])) {
      if (JSON.stringify(old[name][k]) !== JSON.stringify(now[name][k])) console.log(`     ${k}: ${JSON.stringify(old[name][k])} → ${JSON.stringify(now[name][k])}`);
    }
  }
}
const fresh = Object.keys(now).filter((k) => !old[k]).length;
console.log(`\n${Object.keys(now).length} replays analizados · ${changed} cambiaron · ${broken} se rompieron · ${fresh} nuevos · ${skipped} salteados`);
if (update || !Object.keys(old).length) {
  await writeFile(SNAP, JSON.stringify(now, null, 1));
  console.log(update ? 'Guardé estos resultados como los buenos.' : 'Primera vez: guardé estos resultados para comparar la próxima.');
  process.exit(broken ? 1 : 0);
}
if (changed || broken) console.log('Si los cambios son los que esperabas: npm test -- --actualizar');
process.exit(changed || broken ? 1 : 0);
