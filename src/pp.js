// pp aproximado de un mapa con rosu-pp (WebAssembly; funciona en Node y en el navegador).
// Es muy cercano al oficial pero puede diferir un poco si osu! cambió la fórmula hace poco:
// por eso la interfaz lo muestra con "≈". En tus top plays el pp viene exacto de la API.
import * as rosu from 'rosu-pp-js';

const round = (n) => Math.round(n);

// Devuelve { nm: { stars, ss, 98, 95 }, dt: { stars, ss, 98 }, hr: { stars, ss }, hrdt: { stars, ss } }
export function mapPp(osuText) {
  const map = new rosu.Beatmap(osuText);
  try {
    if (map.mode !== 0) return null;
    const out = {};
    for (const [key, mods, accs] of [['nm', 0, [100, 98, 95]], ['dt', 'DT', [100, 98]], ['hr', 'HR', [100]], ['hrdt', 'HRDT', [100]]]) {
      const diff = new rosu.Difficulty({ mods }).calculate(map);
      const r = { stars: Math.round(diff.stars * 100) / 100 };
      for (const acc of accs) {
        const perf = new rosu.Performance({ mods, accuracy: acc }).calculate(diff);
        r[acc === 100 ? 'ss' : acc] = round(perf.pp);
      }
      diff.free?.();
      out[key] = r;
    }
    return out;
  } finally { map.free(); }
}

// pp de un score concreto (para el análisis de un replay)
export function scorePp(osuText, { mods = [], n300, n100, n50, misses, combo, lazer = false, largeTickHits, sliderEndHits }) {
  const map = new rosu.Beatmap(osuText);
  try {
    const args = { mods, n300, n100, n50, misses, combo, lazer };
    if (lazer) Object.assign(args, { largeTickHits, sliderEndHits });
    const p = new rosu.Performance(args).calculate(map);
    const fc = new rosu.Performance({ ...args, misses: 0, combo: undefined, n300: n300 + misses }).calculate(map);
    return { pp: round(p.pp), fcPp: round(fc.pp), stars: Math.round(p.difficulty.stars * 100) / 100 };
  } finally { map.free(); }
}
