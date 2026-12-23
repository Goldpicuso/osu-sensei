// Partes de la base de mapas publicada (data/maps.json, data/maps-2.json…). Hay dos formatos:
//   1) { maps: [fila, fila…] }: una fila por mapa (el viejo).
//   2) { n, cols: { campo: [valor del mapa 0, del 1…] } }: por columnas. Valores parecidos quedan juntos y se
//      comprime mucho mejor (la página baja bastante menos). style y pp van también por columnas.
// Esto lo usan la página (web/src/lib.js) y las herramientas (tools/map-rows.js).
export const PP_LEN = 11; // [SS, 98%, 95%, SS DT, 98% DT, ★, ★ DT, ★ HR, SS HR, ★ HRDT, SS HRDT]

export function toCols(rows, fields, styleKeys) {
  const cols = {};
  fields.forEach((f, i) => {
    if (f === 'style') cols.style = styleKeys.map((_, k) => rows.map((r) => r[i]?.[k] ?? 0));
    else if (f === 'pp') cols.pp = Array.from({ length: PP_LEN }, (_, k) => rows.map((r) => r[i]?.[k] ?? null));
    else cols[f] = rows.map((r) => r[i] ?? null);
  });
  return { n: rows.length, cols };
}

// Las filas de una parte, en cualquiera de los dos formatos (en el orden de `fields`).
export function partRows(part, fields) {
  if (!part?.cols) return part?.maps ?? [];
  const c = part.cols, out = new Array(part.n);
  for (let j = 0; j < part.n; j++) {
    out[j] = fields.map((f) => (f === 'style' ? c.style.map((a) => a[j])
      : f === 'pp' ? (c.pp[0][j] == null && c.pp[5][j] == null ? null : c.pp.map((a) => a[j]))
      : c[f]?.[j] ?? null));
  }
  return out;
}
