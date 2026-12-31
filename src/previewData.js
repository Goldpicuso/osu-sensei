// Vista previa de un mapa sin replay: los mismos datos que usa el visor, con un cursor que lo juega perfecto,
// y la curva de dificultad (dónde aprieta). Sin dependencias de Node (corre también en el navegador).
import * as rosu from 'rosu-pp-js';
import { viewerData } from './viewerData.js';

const r1 = (n) => Math.round(n * 10) / 10;
const HR = 16, DT = 64;

// Punto de un slider en p (0-1 de un recorrido), sobre el camino ya muestreado.
function pathAt(o, p) {
  const n = o.path.length / 2 - 1, f = Math.max(0, Math.min(1, p)) * n, i = Math.min(n - 1, Math.floor(f)), k = f - i;
  return [o.x + o.path[i * 2] + (o.path[i * 2 + 2] - o.path[i * 2]) * k, o.y + o.path[i * 2 + 1] + (o.path[i * 2 + 3] - o.path[i * 2 + 1]) * k];
}
function ballAt(o, t) {
  const prog = Math.max(0, Math.min(o.spans, ((t - o.t) / Math.max(1, o.end - o.t)) * o.spans)), span = Math.min(o.spans - 1, Math.floor(prog));
  return pathAt(o, span % 2 ? 1 - (prog - span) : prog - span);
}

// Un cursor que toca todo en el centro y a tiempo: [t, x, y, teclas] planos, como los de un replay.
export function autoFrames(objects, step = 16) {
  const out = [], push = (t, [x, y], k) => { out.push(Math.round(t), r1(x), r1(y), k); };
  let at = [256, 192], free = objects[0].t - 1000, key = 1, held = 0, heldTo = 0;
  push(free, at, 0);
  for (const o of objects) {
    const spin = o.type === 'spinner', to = spin ? [256, 137] : [o.x, o.y];
    // Espera donde quedó y se mueve en el último medio segundo, arrancando y frenando suave.
    const from = Math.max(free, o.t - 550), dur = o.t - from;
    if (heldTo > free && heldTo < from) push(heldTo, at, 0);
    for (let t = from; t < o.t; t += step) {
      const p = (t - from) / dur, e = p < 0.5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
      push(t, [at[0] + (to[0] - at[0]) * e, at[1] + (to[1] - at[1]) * e], t < heldTo ? held : 0);
    }
    held = key; key = key === 1 ? 2 : 1;
    push(o.t, to, held);
    at = to; free = o.t; heldTo = o.t + 60;
    if (spin) {
      for (let t = o.t + step; t <= o.end; t += step) { const a = ((t - o.t) / 1000) * Math.PI * 9 - Math.PI / 2; at = [256 + 55 * Math.cos(a), 192 + 55 * Math.sin(a)]; push(t, at, held); }
    } else if (o.type === 'slider') {
      for (let t = o.t + step; t < o.end; t += step) push(t, ballAt(o, t), held);
      at = ballAt(o, o.end); push(o.end, at, held);
    }
    if (o.end > o.t) { free = o.end; heldTo = o.end + 30; }
  }
  push(Math.max(heldTo, free + 1), at, 0);
  return out;
}

// Dificultad a lo largo del mapa: n puntos de 0 a 1 entre la primera y la última nota.
function strainCurve(osuText, mods, n = 120) {
  const map = new rosu.Beatmap(osuText);
  try {
    const s = new rosu.Difficulty({ mods }).strains(map), a = s.aim ?? [], b = s.speed ?? [], len = Math.max(a.length, b.length);
    if (!len) return null;
    const raw = Array.from({ length: len }, (_, i) => Math.hypot(a[i] ?? 0, b[i] ?? 0));
    s.free?.();
    const v = Array.from({ length: n }, (_, i) => {
      const lo = Math.floor((i * len) / n), hi = Math.max(lo + 1, Math.floor(((i + 1) * len) / n));
      return raw.slice(lo, hi).reduce((x, y) => x + y, 0) / (hi - lo);
    });
    const soft = v.map((x, i) => (2 * x + (v[i - 1] ?? x) + (v[i + 1] ?? x)) / 4), top = Math.max(...soft);
    return top > 0 ? soft.map((x) => Math.round((x / top) * 1000) / 1000) : null;
  } finally { map.free(); }
}

// mods: '', 'HR', 'DT' o los dos (con o sin HD, que no se dibuja).
export function previewData(beatmap, osuText, mods = '') {
  const raw = (mods.includes('HR') ? HR : 0) | (mods.includes('DT') ? DT : 0);
  const d = viewerData({ info: { rawMods: raw }, replay: { frames: [] } }, beatmap, { objects: [], map: { rate: raw & DT ? 1.5 : 1 } });
  if (!d.objects.length) throw new Error('Este mapa no tiene notas.');
  for (const o of d.objects) if (o.type !== 'spinner') { o.result = 300; o.hit = { x: o.x, y: o.y, t: o.t }; }
  d.frames = autoFrames(d.objects);
  d.hardRock = false; // viewerData ya dio vuelta las notas, y el cursor sale de ellas
  d.preview = true;
  const pt = beatmap.general?.previewTime;
  d.previewTime = pt > 0 ? pt : null;
  d.audioFile = beatmap.general?.audioFilename ?? null;
  try { d.strain = strainCurve(osuText, (mods.includes('HR') ? 'HR' : '') + (mods.includes('DT') ? 'DT' : '') || 0); } catch { d.strain = null; }
  return d;
}
