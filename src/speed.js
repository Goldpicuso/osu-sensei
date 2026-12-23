// Tu BPM según el estilo: casi nadie toca streams a la misma velocidad que salta. Sale del top 100, con el BPM real (DT incluido).
const med = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
const isTap = (s) => s.streams >= 0.1 || s.streams + s.bursts >= 0.18;
const isJump = (s) => s.jumps >= 0.45;
const ENOUGH = 8, FEW = 3; // con 8 mapas de un estilo alcanza; de 3 a 7 es estimado; con menos, se calcula por lo bajo

// rows: [{ bpm (del mapa), rate (1.5 con DT), style }]. Devuelve { tap, jump }, cada uno { v (BPM), n (mapas), est }.
// jump trae además nm y dt: el BPM de tus saltos sin y con DT (null con menos de 5 mapas). Los dedos no cambian con DT.
export function styleBpm(rows) {
  if (!rows.length) return null;
  const real = (r) => r.bpm * r.rate, typ = med(rows.map(real));
  const tapR = rows.filter((r) => isTap(r.style)), jumpR = rows.filter((r) => isJump(r.style));
  const tap = tapR.length >= FEW ? med(tapR.map(real)) : Math.min(typ, med(rows.map((r) => r.bpm))) * 0.9;
  // Con pocos mapas, un BPM anotado al doble en el mapa corre mucho el número: se le pone techo.
  const jump = jumpR.length >= ENOUGH ? med(jumpR.map(real)) : jumpR.length >= FEW ? Math.min(med(jumpR.map(real)), typ * 1.15) : typ;
  const only = (f) => { const v = jumpR.filter(f); return jumpR.length >= ENOUGH && v.length >= 5 ? Math.round(med(v.map(real))) : null; };
  return {
    tap: { v: Math.round(tap), n: tapR.length, est: tapR.length < ENOUGH },
    jump: { v: Math.round(jump), n: jumpR.length, est: jumpR.length < ENOUGH, nm: only((r) => r.rate <= 1), dt: only((r) => r.rate > 1) },
  };
}

// Los streams de un análisis resumidos de a 10 BPM: { 190: [cuántos, en cuántos te fuiste quedando atrás] }
export function streamBins(streams) {
  const out = {};
  for (const s of streams ?? []) { const b = (out[Math.floor(s.bpm / 10) * 10] ??= [0, 0]); b[0]++; if (s.off && s.drift > 0) b[1]++; }
  return out;
}
// Desde qué BPM te empezás a quedar atrás (null si no se nota o faltan datos). Solo cuenta quedarse atrás: apurarse no es falta
// de velocidad. Tiene que pasar en casi la mitad de los streams de ahí para arriba, y al menos el doble que para abajo.
export function streamLimit(list) {
  const all = {};
  for (const bins of list) for (const [k, [n, b]] of Object.entries(bins ?? {})) { const x = (all[k] ??= [0, 0]); x[0] += n; x[1] += b; }
  const ks = Object.keys(all).map(Number).sort((a, b) => a - b);
  const sum = (f) => ks.filter(f).reduce((s, k) => [s[0] + all[k][0], s[1] + all[k][1]], [0, 0]);
  for (const k of ks) {
    const [n, b] = sum((x) => x >= k), [m, c] = sum((x) => x < k);
    if (n < 15 || m < 40 || all[k][1] / all[k][0] < 0.4) continue;
    if (b / n >= 0.45 && b / n >= 2 * (c / m)) return { bpm: k, n, behind: b };
  }
  return null;
}
