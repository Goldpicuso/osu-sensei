// Sesiones de juego: agrupa tus partidas, mide cómo te fue contra lo que solés sacar y busca hábitos.
// Partida: { d (fecha ms), md5, acc (0-100), mi (misses), f (1 = fail), st (estrellas con esos mods, si se saben), ... }
const MIN = 6e4;
export const SESSION_GAP = 30 * MIN;
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const median = (a) => { const s = [...a].sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
// Error estándar: cuánto puede moverse un promedio solo por azar.
const se = (a) => { if (a.length < 2) return Infinity; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1) / a.length); };

// A cada partida pasada le pone r: puntos de precisión por encima o por debajo de lo que solés sacar en mapas
// de estrellas parecidas y en la misma época (±60 días). null si no hay con qué comparar. Un fail no tiene r.
export function ratePlays(plays) {
  const ok = plays.filter((p) => !p.f && p.st > 0 && p.acc > 0).sort((a, b) => a.d - b.d), WIN = 60 * 864e5;
  let lo = 0, hi = 0;
  const r = new Map();
  for (const p of ok) {
    while (ok[lo].d < p.d - WIN) lo++;
    while (hi < ok.length && ok[hi].d <= p.d + WIN) hi++;
    let near = [];
    for (const w of [0.3, 0.6]) {
      near = [];
      for (let i = lo; i < hi; i++) if (ok[i] !== p && Math.abs(ok[i].st - p.st) <= w) near.push(ok[i].acc);
      if (near.length >= 12) break;
    }
    // Con tope: una partida abandonada o hecha en broma no puede arrastrar todo.
    // Lo que solés sacar es el promedio (con el mismo tope), así una sesión normal da cerca de 0.
    const mid = near.length >= 12 ? median(near) : 0, cap = (a) => Math.max(mid - 8, Math.min(mid + 8, a));
    r.set(p, near.length >= 12 ? cap(p.acc) - mean(near.map(cap)) : null);
  }
  return plays.map((p) => ({ ...p, r: r.get(p) ?? null }));
}

export function splitSessions(plays) {
  const out = [];
  for (const p of [...plays].sort((a, b) => a.d - b.d)) {
    const s = out.at(-1);
    if (s && p.d - s.end <= SESSION_GAP) { s.plays.push(p); s.end = p.d; } else out.push({ start: p.d, end: p.d, plays: [p] });
  }
  for (const s of out) {
    const v = s.plays.map((p) => p.r).filter((x) => x != null);
    s.min = Math.round((s.end - s.start) / MIN); s.fails = s.plays.filter((p) => p.f).length; s.r = v.length ? mean(v) : null;
  }
  return out;
}

const BINS = [[0, 10], [10, 25], [25, 45], [45, 70], [70, 100], [100, 1e9]];
export const PARTS = ['madrugada', 'mañana', 'tarde', 'noche'];
const group = (v) => ({ n: v.length, r: v.length ? mean(v) : null, se: se(v) });
// ¿La diferencia entre dos grupos es de verdad? Más grande que lo que daría el azar (2 errores) y que se note (0,3 puntos).
const real = (a, b) => a.r != null && b.r != null && a.n >= 20 && b.n >= 20 && Math.abs(a.r - b.r) >= 0.3 && Math.abs(a.r - b.r) > 2 * Math.hypot(a.se, b.se);

// Tus hábitos. Cada uno viene solo si los datos alcanzan y la diferencia es clara; si no, null.
export function habits(sessions) {
  // Cada partida contra el promedio de su propia sesión: así un día malo no se confunde con cansancio.
  const inBin = BINS.map(() => []), first = [], later = [], byPart = PARTS.map(() => []), rep = [[], [], []];
  for (const s of sessions) {
    byPart[Math.floor(new Date(s.start).getHours() / 6)].push(...s.plays.map((p) => p.r).filter((x) => x != null));
    if (s.r != null && s.plays.length >= 5) {
      s.plays.forEach((p, i) => {
        if (p.r == null) return;
        const m = (p.d - s.start) / MIN;
        inBin[BINS.findIndex(([a, b]) => m >= a && m < b)].push(p.r - s.r);
        (i < 2 ? first : later).push(p.r - s.r);
      });
    }
    // El mismo mapa varias veces seguidas: cada repetición contra la primera.
    for (let i = 0; i < s.plays.length;) {
      let j = i;
      while (j + 1 < s.plays.length && s.plays[j + 1].md5 === s.plays[i].md5) j++;
      if (j - i >= 2 && !s.plays[i].f) for (let k = i + 1; k <= j; k++) if (!s.plays[k].f) rep[k - i < 3 ? 0 : k - i < 6 ? 1 : 2].push(s.plays[k].acc - s.plays[i].acc);
      i = j + 1;
    }
  }
  const bins = inBin.map((v, i) => ({ from: BINS[i][0], to: BINS[i][1], ...group(v) })), ok = bins.filter((b) => b.n >= 20);
  const best = ok.length > 1 ? ok.reduce((a, b) => (b.r > a.r ? b : a)) : null;
  const tired = best && ok.find((b) => b.from >= 25 && b.from > best.from && real(best, b));
  const parts = byPart.map((v, i) => ({ part: PARTS[i], ...group(v) })), pok = parts.filter((p) => p.n >= 20).sort((a, b) => b.r - a.r);
  const warm = { a: group(first), b: group(later) };
  return {
    bins, parts, best,
    tired: tired ? { min: tired.from, drop: best.r - tired.r } : null,
    warm: real(warm.a, warm.b) && warm.a.r < warm.b.r ? { drop: warm.b.r - warm.a.r } : null,
    hour: pok.length > 1 && real(pok[0], pok.at(-1)) ? { best: pok[0].part, worst: pok.at(-1).part, diff: pok[0].r - pok.at(-1).r } : null,
    repeat: rep.map(group),
  };
}

// ¿Conviene cortar? Mira la sesión en curso. Devuelve { id, ... } o null. h = habits() (puede faltar).
export function sessionWarning(s, h, now) {
  if (!s || now - s.end > SESSION_GAP) return null;
  const P = s.plays, last = P.at(-1);
  // El mismo mapa una y otra vez, y cada vez peor.
  let i = P.length - 1;
  while (i > 0 && P[i - 1].md5 === last.md5) i--;
  const run = P.slice(i), val = (p) => (p.f ? (p.p ?? 50) / 2 : p.acc);
  if (run.length >= 6) { const v = run.map(val); if (mean(v.slice(-3)) < mean(v.slice(0, -3)) - 1) return { id: 'repeat', n: run.length, play: last }; }
  // Muchos fails seguidos en mapas distintos.
  const six = P.slice(-6);
  if (six.length === 6 && six.filter((p) => p.f).length >= 5) return { id: 'fails', n: six.filter((p) => p.f).length, of: 6 };
  // Peor que lo tuyo, y peor que como venías hoy.
  const v = P.map((p) => p.r).filter((x) => x != null);
  if (v.length >= 9) { const a = mean(v.slice(-4)), b = mean(v.slice(0, -4)); if (a <= -1.5 && a < b - 1.5) return { id: 'worse', drop: -a }; }
  if (h?.tired && P.length >= 6 && s.min >= Math.max(30, h.tired.min)) return { id: 'long', min: s.min, at: h.tired.min };
  if (s.min >= 120) return { id: 'long', min: s.min }; // aunque no se te note: es por las manos
  return null;
}
