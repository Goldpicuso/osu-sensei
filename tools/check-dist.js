// Freno antes de publicar la página (lo corre `wrangler deploy` solo: "build" en wrangler.jsonc).
// La actualización automática publica una base nueva cada 2 horas. Si alguien publica desde la PC una dist/ armada
// antes, pisa esa base con una vieja (y la siguiente corrida arranca de ahí: horas de trabajo perdidas).
// Por eso no deja publicar si la base de dist/ es más vieja que la publicada o tiene bastantes mapas menos.
// Para armar dist/ con la base publicada: node tools/export-site.js <url de la API> --solo-pagina
// Para publicar igual (sabiendo lo que hacés): DEPLOY_FORCE=1 npx wrangler deploy
import { readFile } from 'node:fs/promises';
import { loadParts } from './map-rows.js';

const SITE = 'https://osu-coach.osucoach.workers.dev';
const local = await loadParts(async (p) => JSON.parse(await readFile(new URL(`../dist/${p}`, import.meta.url), 'utf8')));
let live;
try {
  live = await loadParts(async (p) => {
    const r = await fetch(`${SITE}/${p}?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`${p}: ${r.status}`);
    return r.json();
  });
} catch (e) {
  console.warn(`check-dist: no pude bajar la base publicada (${e.message}); sigo sin comparar.`);
  process.exit(0);
}
const old = Date.parse(local.generated) < Date.parse(live.generated);
const fewer = local.maps.length < live.maps.length - 500; // unos pocos menos es normal (qualified/pending que se fueron a graveyard)
console.log(`check-dist: dist/ ${local.maps.length} mapas (${local.generated}) · publicada ${live.maps.length} mapas (${live.generated})`);
if ((old || fewer) && !process.env.DEPLOY_FORCE) {
  console.error(`check-dist: NO publico: la base de dist/ es ${old ? 'más vieja que' : 'más chica que'} la publicada y la pisaría.
  Armá dist/ con la base publicada:  node tools/export-site.js https://osu-coach-api.osucoach.workers.dev --solo-pagina
  (o, si de verdad querés pisarla:  DEPLOY_FORCE=1 npx wrangler deploy)`);
  process.exit(1);
}
