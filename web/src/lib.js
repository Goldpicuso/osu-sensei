// Todo el análisis empaquetado para el navegador (npm run build → web/lib.js, expone window.CoachLib).
import { ScoreDecoder, BeatmapDecoder } from 'osu-parsers';
import { analyze } from '../../src/analyze.js';
import { readReplayExtra } from '../../src/replayExtra.js';
import { viewerData } from '../../src/viewerData.js';
import { recommend, collectWeaknesses, playerLevel, buildPercentiles, FOCUS } from '../../src/recommend.js';
import { buildScales, averageVector, findSimilar, traits, featureMeans } from '../../src/similar.js';
import { mapPp, scorePp } from '../../src/pp.js';
import { fingerprint } from '../../src/fingerprint.js';
export { ratePlays, splitSessions, habits, sessionWarning, SESSION_GAP } from '../../src/sessions.js';
export { styleBpm, streamBins, streamLimit } from '../../src/speed.js';
export { partRows } from '../../src/partRows.js';

// Huella + pp de un mapa a partir del .osu (para mapas que no están en la base).
export function mapInfoFromOsu(osuText, extra = {}) {
  const fp = fingerprint(new BeatmapDecoder().decodeFromString(osuText, { parseStoryboard: false }));
  if (!fp) return null;
  let p = null;
  try { p = mapPp(osuText); } catch { /* sin pp */ }
  return { ...fp, ...extra, stars: extra.stars ?? p?.nm?.stars ?? fp.stars, pp: p };
}

// La base publicada viene en columnas (data/maps.json): la pasamos a objetos.
export function decodeMaps(data) {
  const F = data.fields, S = data.style;
  return data.maps.map((row) => {
    const m = {};
    F.forEach((f, i) => { m[f] = row[i]; });
    m.style = Object.fromEntries(S.map((k, i) => [k, row[F.indexOf('style')][i]]));
    const p = row[F.indexOf('pp')];
    m.pp = p ? { nm: { ss: p[0], 98: p[1], 95: p[2], stars: p[5] }, dt: { ss: p[3], 98: p[4], stars: p[6] }, ...(p[7] != null && { hr: { stars: p[7], ss: p[8] } }), ...(p[9] != null && { hrdt: { stars: p[9], ss: p[10] } }) } : null;
    m.rankedDate = m.rankedDate ? `${m.rankedDate}T00:00:00Z` : null;
    m.status = m.status ?? 'ranked'; // bases viejas: no tenían la columna (eran todas ranked)
    // tags de osu! votados por jugadores: [día, id, votos, id, votos…] → [{ id, votes }] (los más votados primero)
    const tg = m.tags;
    m.tags = Array.isArray(tg) ? Array.from({ length: (tg.length - 1) / 2 }, (_, i) => ({ id: tg[1 + 2 * i], votes: tg[2 + 2 * i] })) : null;
    return m;
  });
}
// Nombres y descripciones de los tags de osu! ({ id: [nombre, descripción] }), si la base los trae.
export const tagNames = (data) => data.tagNames ?? {};

// Lee un .osr: devuelve lo necesario para pedir el mapa y analizar.
export async function readReplay(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const score = await new ScoreDecoder().decodeFromBuffer(u8, true);
  const replayInfo = await readReplayExtra(u8);
  return { score, replayInfo, md5: score.info.beatmapHashMD5, ruleset: score.info.rulesetId, player: score.info.username };
}

// Analiza un replay ya leído con el texto del .osu.
export function analyzeReplay(replay, osuText) {
  const beatmap = new BeatmapDecoder().decodeFromString(osuText, { parseStoryboard: false });
  const r = analyze(replay.score, beatmap, replay.replayInfo);
  r.md5 = replay.md5;
  const viewer = viewerData(replay.score, beatmap, r);
  // pp de la jugada (≈) y estrellas con la fórmula actual de rosu
  try {
    const info = replay.score.info, extra = replay.replayInfo.extra;
    const lazer = replay.replayInfo.isLazer && !(extra?.mods ?? []).some((m) => m.acronym === 'CL');
    r.pp = scorePp(osuText, {
      mods: extra?.mods?.length ? extra.mods : info.rawMods,
      n300: info.count300, n100: info.count100, n50: info.count50, misses: info.countMiss, combo: info.maxCombo, lazer,
      largeTickHits: extra?.statistics?.large_tick_hit, sliderEndHits: extra?.statistics?.slider_tail_hit,
    });
    if (r.score.failedAt != null) r.pp.failed = true;
    r.map.stars = r.pp.stars;
  } catch (e) { r.pp = null; }
  return { analysis: r, viewer, audioFile: beatmap.general?.audioFilename ?? null };
}

export {
  mapPp,
  recommend, collectWeaknesses, playerLevel, buildPercentiles, FOCUS,
  buildScales, averageVector, findSimilar, traits, featureMeans,
};
