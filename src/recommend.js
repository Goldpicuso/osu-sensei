// Recomendaciones de práctica: de las debilidades detectadas a mapas concretos.
// Sin dependencias de Node (corre también en el navegador).

// Para cada debilidad: qué rasgos tiene que tener el mapa (peso), a qué BPM (relativo al que jugaste)
// y a qué dificultad (relativa a tu nivel). Practicar un poco más fácil y más lento suele rendir más.
export const FOCUS = {
  streams:        { label: 'Streams largos', traits: { streams: 1, maxStream: 0.6, avgStream: 0.4 }, bpm: 0.9, stars: -0.4 },
  stamina:        { label: 'Resistencia en streams', traits: { streams: 1, maxStream: 1, avgStream: 0.6 }, bpm: 0.88, stars: -0.5, minLength: 120 },
  'stream-speed': { label: 'Velocidad en streams', traits: { streams: 1, bursts: 0.5 }, bpm: 0.92, stars: -0.4 },
  bursts:         { label: 'Bursts', traits: { bursts: 1, density: 0.3 }, bpm: 0.95, stars: -0.3 },
  jumps:          { label: 'Saltos', traits: { jumps: 1, jumpSpacing: 0.5 }, bpm: 0.95, stars: -0.2 },
  'big-jumps':    { label: 'Saltos grandes', traits: { bigJumps: 1, jumpSpacing: 1 }, bpm: 0.9, stars: -0.3 },
  'sharp-angles': { label: 'Saltos de ida y vuelta', traits: { sharpAngles: 1, jumps: 0.6 }, bpm: 0.95, stars: -0.2 },
  // Saltos en línea: para la comunidad ("jumps/linear") son saltos bien separados con un ritmo parejo y repetitivo
  // (tools/check-skills.js: 49% → 66%), más que ángulos rectos.
  'wide-angles':  { label: 'Saltos en línea', traits: { bigJumps: 1, steadyRhythm: 0.8, jumpSpacing: 0.6, wideAngles: 0.3 }, bpm: 0.95, stars: -0.2 },
  'mid-angles':   { label: 'Cambios de dirección', traits: { jumps: 1, rhythm: 0.3 }, bpm: 0.95, stars: -0.2 },
  overaim:        { label: 'Control del cursor (overaim)', traits: { jumps: 1, sharpAngles: 0.4 }, bpm: 0.9, stars: -0.4 },
  'aim-control':  { label: 'Control del cursor', traits: { jumps: 1, sharpAngles: 0.4, jumpSpacing: 0.3 }, bpm: 0.9, stars: -0.4 },
  underaim:       { label: 'Llegar a los saltos (underaim)', traits: { bigJumps: 0.8, jumpSpacing: 1 }, bpm: 0.9, stars: -0.4 },
  sliders:        { label: 'Sliders', traits: { sliders: 1, svVariety: 1 }, bpm: 1, stars: -0.3 },
  'aim-misses':   { label: 'Precisión de aim', traits: { jumps: 1, bigJumps: 0.5 }, bpm: 0.95, stars: -0.4 },
  'rhythm-misses':{ label: 'Lectura de ritmo', traits: { rhythm: 1, bursts: 0.4 }, bpm: 1, stars: -0.4 },
  endurance:      { label: 'Aguante en mapas largos', traits: { density: 0.5 }, bpm: 0.95, stars: -0.5, minLength: 240 },
  // Lectura: mapas cargados de notas en pantalla, con ritmos que cambian y AR alto (no sale del análisis: se elige a mano).
  reading:        { label: 'Lectura (mapas cargados, AR alto)', traits: { density: 1, rhythm: 0.8, ar: 0.5, svVariety: 0.3 }, bpm: 1, stars: -0.3 },
  // Tech: sliders con cambios de velocidad y difíciles de seguir, ritmos raros. Alt: streams y bursts donde manda la velocidad.
  tech:           { label: 'Tech (sliders y ritmos difíciles)', traits: { svVariety: 1, hardSliders: 0.8, rhythm: 0.6, sliders: 0.4 }, bpm: 1, stars: -0.3 },
  // Consistencia: para practicar sacar FC. Mapas algo largos, ritmo y sliders parejos, un poco más fáciles que tu nivel.
  consistency:    { label: 'Consistencia (sacar FC)', traits: { steadyRhythm: 1, steadySv: 0.6, length: 0.6, density: 0.3 }, bpm: 0.95, stars: -0.6, minLength: 90 },
  // Low AR: leer notas que aparecen tarde. Precisión: círculos chicos. Finger control: bursts cortos y ritmo que cambia.
  // Low AR, Finger control y Alt se ajustaron con los tags de la comunidad (tools/check-skills.js): para osu!, "alt"
  // son mapas densos y de velocidad con muchos sliders (no streams largos), y "reading" suele ser AR bajo y notas encimadas.
  // when: condición que tiene que cumplir el mapa (con DT se mira el AR con DT).
  'low-ar':         { label: 'Lectura con AR bajo', traits: { lowAr: 1, density: 0.8, sharpAngles: 0.5, sliders: 0.3 }, bpm: 1, stars: -0.4, when: (m) => m.ar <= 8.5 },
  precision:        { label: 'Precisión (círculos chicos)', traits: { cs: 1, jumps: 0.6, jumpSpacing: 0.3 }, bpm: 0.95, stars: -0.4, when: (m) => m.cs >= 5 },
  'finger-control': { label: 'Finger control (bursts y ritmo cambiante)', traits: { speedShare: 1, density: 0.8, bursts: 0.8, rhythm: 0.3 }, bpm: 1, stars: -0.3 },
  alt:            { label: 'Alt (alternar en streams y bursts)', traits: { density: 1, speedShare: 1, sliders: 0.5, bursts: 0.3 }, bpm: 0.95, stars: -0.4 },
};
const SEVERITY = { alta: 3, media: 2, baja: 1, info: 1 };

// Tags de osu! (votados por jugadores) que confirman que un mapa entrena cada habilidad: suman puntos.
// Los mapas sin tags no pierden nada; solo no reciben el empujón. El peso (0-1) dice qué tanto cuenta cada tag.
export const FOCUS_TAGS = {
  streams: { 'skillset/streams': 1, 'streams/stamina': 0.3 },
  stamina: { 'streams/stamina': 1, 'skillset/streams': 0.4 },
  'stream-speed': { 'streams/speed': 1, 'skillset/streams': 0.4 },
  bursts: { 'streams/bursts': 1 },
  jumps: { 'skillset/jumps': 1 },
  'big-jumps': { 'jumps/cross-screen': 1, 'jumps/wide': 0.7, 'skillset/jumps': 0.3 },
  'sharp-angles': { 'jumps/sharp': 1, 'jumps/back and forth': 1 },
  'wide-angles': { 'jumps/linear': 1, 'jumps/wide': 0.4 },
  'mid-angles': { 'jumps/triangles': 0.7, 'jumps/squares': 0.7, 'jumps/freeform': 0.7, 'tech/aim control': 0.5 },
  overaim: { 'tech/aim control': 1 },
  'aim-control': { 'tech/aim control': 1 },
  sliders: { 'tech/slider tech': 1, 'sliders/complex slidershapes': 0.6, 'sliders/complex sv': 0.6 },
  'rhythm-misses': { 'tech/finger control': 0.6, 'meta/variable timing': 0.5 },
  // "AR alto" no tiene un tag de la comunidad: lo que votan como lectura (incluido "visually dense") suele ser AR bajo.
  'low-ar': { 'skillset/reading': 1, 'reading/overlaps': 0.8, 'reading/visually dense': 0.8 },
  tech: { 'skillset/tech': 1, 'tech/slider tech': 0.8, 'tech/finger control': 0.6, 'tech/aim control': 0.5, 'sliders/complex sv': 0.4 },
  precision: { 'skillset/precision': 1 },
  'finger-control': { 'tech/finger control': 1, 'streams/bursts': 0.3 },
  alt: { 'skillset/alt': 1, 'streams/speed': 0.4, 'skillset/streams': 0.3 },
  consistency: { 'expression/simple': 0.6, 'style/clean': 0.4 },
  endurance: { 'streams/stamina': 0.5, 'jumps/stamina': 0.5 },
};
// Tags que restan: los gimmicks (2B, aspire, etc.) no sirven para entrenar lo de siempre; para sacar FC,
// tampoco los picos de dificultad.
const AVOID_TAGS = { _: ['gimmick/'], consistency: ['gimmick/', 'expression/difficulty spike'] };

// { nombre del tag: qué tan votado está en ese mapa (0-1, respecto del tag más votado) }. Necesita 2 votos o más.
const tagCache = new WeakMap();
function mapTags(m, names) {
  if (!m.tags?.length || !names) return null;
  let t = tagCache.get(m);
  if (!t) {
    const top = Math.max(...m.tags.map((x) => x.votes));
    t = Object.fromEntries(m.tags.filter((x) => x.votes >= 2 && names[x.id]).map((x) => [names[x.id][0], x.votes / top]));
    tagCache.set(m, t);
  }
  return t;
}

const TRAITS = ['streams', 'maxStream', 'avgStream', 'bursts', 'jumps', 'bigJumps', 'jumpSpacing', 'sharpAngles', 'wideAngles', 'sliders', 'svVariety', 'rhythm', 'density', 'ar', 'speedShare', 'hardSliders', 'steadyRhythm', 'steadySv', 'length', 'cs', 'lowAr'];
const trait = (m, t) => (t === 'speedShare' ? 1 - (m.style.aimShare ?? 0.5) // más alto = la dificultad viene de la velocidad
  : t === 'hardSliders' ? 1 - (m.style.sliderFactor ?? 1)                  // más alto = sliders que cuesta seguir
  : t === 'lowAr' ? -(m.ar ?? 9)                                            // más alto = AR más bajo
  : t === 'steadyRhythm' ? -(m.style.rhythm ?? 0)                           // más alto = ritmo más parejo
  : t === 'steadySv' ? -(m.style.svVariety ?? 0)                            // más alto = sliders de velocidad pareja
  : m.style[t] ?? m[t] ?? 0); // casi todo está en style; AR está en el mapa

// Percentil (0-1) de cada rasgo de cada mapa dentro de la base: "este mapa tiene más streams que el 90% de los mapas".
export function buildPercentiles(db) {
  const rows = db.map(() => ({}));
  for (const t of TRAITS) {
    const v = Float64Array.from(db, (m) => trait(m, t)), sorted = v.slice().sort();
    v.forEach((x, k) => {
      let lo = 0, hi = sorted.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < x) lo = mid + 1; else hi = mid; }
      rows[k][t] = lo / sorted.length;
    });
  }
  return new Map(db.map((m, k) => [m, rows[k]]));
}

// Nivel en estrellas que conviene usar como referencia según qué tan bien salió el replay.
export function playerLevel(r) {
  const missRate = r.simulated.misses / Math.max(1, r.map.objects);
  const acc = r.score.accuracy;
  let delta = -0.25;
  if (acc >= 0.96 && missRate <= 0.005) delta = 0.1;
  else if (acc < 0.9 || missRate > 0.03 || !r.score.fullyPlayed) delta = -0.5;
  return { stars: r.map.stars + delta, bpm: r.map.bpm };
}

// Junta las debilidades de uno o varios análisis. Devuelve [{ id, weight, count, findings }]
export function collectWeaknesses(results) {
  const acc = new Map();
  for (const r of results) {
    for (const f of r.findings) {
      if (!f.id || !FOCUS[f.id]) continue;
      const w = acc.get(f.id) ?? { id: f.id, weight: 0, count: 0, findings: [] };
      w.weight += SEVERITY[f.severity] ?? 1;
      w.count++;
      w.findings.push(f);
      acc.set(f.id, w);
    }
  }
  return [...acc.values()].map((w) => ({ ...w, weight: w.weight / results.length })).sort((a, b) => b.weight - a.weight);
}

const gauss = (x, s) => Math.exp(-(x * x) / (2 * s * s));

// level: { stars, bpm }. Devuelve secciones [{ id, label, weakness, target, maps: [{ map, score }] }]
// excludeSets: sets que no hay que repetir (p. ej. los que ya están en pantalla, para "Mostrar más").
export function recommend(db, weaknesses, level, { perFocus = 4, maxFocus = 4, exclude = new Set(), excludeSets = new Set(), owned = new Set(), onlyOwned = false, filter = null, tagNames = null, pct = buildPercentiles(db) } = {}) {
  const used = new Set(excludeSets);
  const sections = [];
  for (const w of weaknesses.slice(0, maxFocus)) {
    const f = FOCUS[w.id];
    const target = { stars: level.stars + f.stars, bpm: level.bpm * f.bpm };
    const tw = Object.entries(f.traits);
    const wsum = tw.reduce((s, [, v]) => s + v, 0);
    const scored = [];
    for (const m of db) {
      if (exclude.has(m.md5) || used.has(m.setId ?? m.md5)) continue;
      if (onlyOwned && !owned.has(m.md5)) continue;
      if (filter && !filter(m)) continue; // filtros que elegiste (AR, OD, CS, duración, año)
      if (f.when && !f.when(m)) continue;
      if (m.stars < target.stars - 0.8 || m.stars > target.stars + 0.6) continue;
      if (m.length < (f.minLength ?? 45)) continue; // mapas de pocos segundos no sirven para practicar
      const p = pct.get(m) ?? pct.get(m.nm); // con mods: el percentil del mapa sin mods (los mods no cambian el orden)
      const fit = tw.reduce((s, [t, v]) => s + v * p[t], 0) / wsum;          // qué tanto entrena la debilidad
      const diff = gauss(m.stars - target.stars, 0.35) * gauss(m.bpm / target.bpm - 1, 0.1); // qué tan cerca de tu nivel
      const pop = 0.9 + 0.1 * Math.min(1, Math.log10(1 + (m.playcount ?? 0)) / 6);            // un poco de preferencia por mapas jugados
      // Tags de osu!: hasta +60% si los jugadores votaron lo que se quiere entrenar; ×0.35 si es un gimmick.
      const mt = mapTags(m, tagNames);
      let tagMul = 1, voted = null; // voted: el tag que más lo empujó (para mostrarlo en la tarjeta)
      if (mt) {
        const want = FOCUS_TAGS[w.id];
        if (want) {
          const hits = Object.entries(want).map(([n, v]) => [n, v * (mt[n] ?? 0)]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
          tagMul += 0.6 * Math.min(1, hits.reduce((s, [, v]) => s + v, 0));
          if (hits[0]?.[1] >= 0.3) voted = hits[0][0];
        }
        if ((AVOID_TAGS[w.id] ?? AVOID_TAGS._).some((pre) => Object.entries(mt).some(([n, v]) => n.startsWith(pre) && v >= 0.3))) tagMul *= 0.35;
      }
      scored.push({ map: m, score: fit ** 2 * diff * pop * tagMul, fit, voted, owned: owned.has(m.md5) });
    }
    scored.sort((a, b) => b.score - a.score);
    const picks = [];
    for (const s of scored) {
      const key = s.map.setId ?? `${s.map.artist}|${s.map.title}`;
      if (picks.some((p) => (p.map.setId ?? `${p.map.artist}|${p.map.title}`) === key)) continue;
      picks.push(s);
      if (picks.length >= perFocus) break;
    }
    picks.forEach((p) => used.add(p.map.setId ?? p.map.md5));
    sections.push({ id: w.id, label: f.label, weakness: w, target, maps: picks });
  }
  return sections;
}
