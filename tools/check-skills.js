// ¿Lo que medimos coincide con lo que vota la comunidad? Compara cada habilidad de "Por habilidad"
// (src/recommend.js, FOCUS) con los tags de osu! votados por jugadores (base publicada, data/maps.json).
//
// Para cada par habilidad → tag: toma los mapas votados con ese tag (5+ votos y entre los más votados del mapa)
// y mira en qué percentil cae su "encaja" según nuestras medidas, contra toda la base.
//   50% = no los distinguimos de un mapa cualquiera · 75%+ = coinciden con la comunidad.
//
// Uso: node tools/check-skills.js [url de la página]
const { decodeMaps, tagNames } = await import('../web/src/lib.js');
const { FOCUS, buildPercentiles } = await import('../src/recommend.js');
const { loadParts } = await import('./map-rows.js');

const site = (process.argv[2] || 'https://osu-coach.osucoach.workers.dev').replace(/\/$/, '');
const j = await loadParts(async (p) => (await fetch(`${site}/${p}?t=${Date.now()}`)).json());
const names = tagNames(j), maps = decodeMaps(j), pct = buildPercentiles(maps);

// habilidad → tag de la comunidad que debería coincidir
const CHECKS = [
  ['streams', 'skillset/streams'], ['stamina', 'streams/stamina'], ['bursts', 'streams/bursts'], ['stream-speed', 'streams/speed'],
  ['alt', 'skillset/alt'], ['finger-control', 'tech/finger control'],
  ['jumps', 'skillset/jumps'], ['big-jumps', 'jumps/cross-screen'], ['sharp-angles', 'jumps/sharp'], ['sharp-angles', 'jumps/back and forth'],
  ['wide-angles', 'jumps/linear'], ['precision', 'skillset/precision'],
  ['tech', 'skillset/tech'], ['tech', 'tech/slider tech'], ['sliders', 'tech/slider tech'],
  ['low-ar', 'skillset/reading'], ['low-ar', 'reading/overlaps'], ['low-ar', 'reading/visually dense'],
  // "AR alto" (reading) no tiene tag de la comunidad para comparar: lo que votan como lectura suele ser AR bajo.
  ['consistency', 'expression/simple'],
];

const fitOf = (f, m) => {
  const tw = Object.entries(f.traits), ws = tw.reduce((s, [, v]) => s + v, 0);
  return tw.reduce((s, [t, v]) => s + v * pct.get(m)[t], 0) / ws;
};
const voted = (m, tag) => {
  const t = (m.tags ?? []).find((x) => names[x.id]?.[0] === tag);
  return !!t && t.votes >= 5 && t.votes / Math.max(...m.tags.map((x) => x.votes)) >= 0.5;
};

console.log(`Base: ${maps.length} mapas · ${maps.filter((m) => m.tags?.length).length} con tags\n`);
console.log('habilidad'.padEnd(16), 'tag de la comunidad'.padEnd(24), 'mapas'.padStart(5), '  encaja');
for (const [id, tag] of CHECKS) {
  const f = FOCUS[id]; if (!f) continue;
  const sel = maps.filter((m) => voted(m, tag));
  if (sel.length < 15) { console.log(id.padEnd(16), tag.padEnd(24), String(sel.length).padStart(5), '  (pocos todavía)'); continue; }
  const all = maps.map((m) => fitOf(f, m)).sort((a, b) => a - b);
  const rank = (v) => { let lo = 0, hi = all.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (all[mid] < v) lo = mid + 1; else hi = mid; } return lo / all.length; };
  const p = sel.reduce((s, m) => s + rank(fitOf(f, m)), 0) / sel.length;
  console.log(id.padEnd(16), tag.padEnd(24), String(sel.length).padStart(5), `  ${String(Math.round(p * 100)).padStart(3)}%`, p >= 0.75 ? '✓ coinciden' : p >= 0.6 ? '~ algo' : '✗ no lo detectamos');
}
