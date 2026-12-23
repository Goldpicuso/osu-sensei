// Últimas 24 h de un jugador (API de osu!, con fails) en filas cortas para la página:
// [fecha ms, md5, precisión, misses, mods, 1 si es fail, % del mapa al que llegó, estrellas sin mods]
// Lo usan worker/index.js y tools/serve.js.
export const recentRows = (scores) => scores.filter((s) => s.beatmap?.checksum).map((s) => {
  const c = s.statistics ?? {}, b = s.beatmap, mi = c.count_miss ?? c.miss ?? 0, fail = s.passed === false;
  const hit = (c.count_300 ?? c.great ?? 0) + (c.count_100 ?? c.ok ?? 0) + (c.count_50 ?? c.meh ?? 0) + mi;
  const all = (b.count_circles ?? 0) + (b.count_sliders ?? 0) + (b.count_spinners ?? 0);
  return [Date.parse(s.created_at ?? s.ended_at), b.checksum, Math.round(s.accuracy * 1e4) / 100, mi, (s.mods ?? []).map((m) => m.acronym ?? m).join(''),
    fail ? 1 : 0, fail && all ? Math.min(99, Math.round((100 * hit) / all)) : 100, b.difficulty_rating ?? null];
});
