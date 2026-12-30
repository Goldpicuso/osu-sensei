// Datos que lazer agrega al final de un .osr (los decodificadores comunes los ignoran):
// mods con ajustes (ej. DT a 1.60x), estadísticas de ticks/finales de slider, etc.
// Funciona con Uint8Array, así que corre también en el navegador.
import { decompress } from 'lzma-js-simple-v2';

const LAZER_VERSION = 30000000;

function reader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  const r = {
    u8: () => bytes[p++],
    i16: () => { const v = view.getInt16(p, true); p += 2; return v; },
    i32: () => { const v = view.getInt32(p, true); p += 4; return v; },
    skip: (n) => { p += n; },
    uleb: () => { let v = 0, s = 0, b; do { b = bytes[p++]; v |= (b & 0x7f) << s; s += 7; } while (b & 0x80); return v; },
    str: () => { if (r.u8() !== 0x0b) return ''; const n = r.uleb(); const s = new TextDecoder().decode(bytes.subarray(p, p + n)); p += n; return s; },
    left: () => bytes.length - p,
    take: (n) => { const s = bytes.subarray(p, p + n); p += n; return s; },
  };
  return r;
}

// Un bloque de pocos KB puede ocupar cientos de MB al abrirlo. Cabecera LZMA: 5 bytes de ajustes y 8 con el tamaño
// final (0 o -1 = no se sabe: se corta en el máximo). El replay más largo queda muy por debajo.
const MAX_RAW = 10e6;
function limit(b) {
  if (b.length < 13) return b;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), size = v.getBigInt64(5, true);
  if (size > MAX_RAW) throw new Error('replay demasiado grande');
  if (size <= 0) v.setBigInt64(5, BigInt(MAX_RAW), true);
  return b;
}

// Devuelve { version, isLazer, extra, hasData } — extra es el JSON de lazer (o null); hasData: trae la partida.
// Puede ajustar el tamaño escrito en la cabecera LZMA de `bytes`: conviene pasarle una copia.
export async function readReplayExtra(bytes) {
  const r = reader(bytes);
  r.u8();                                // modo
  const version = r.i32();
  r.str(); r.str(); r.str();             // md5 mapa, jugador, md5 replay
  r.skip(2 * 6 + 4 + 2 + 1);             // contadores, score, combo, perfect
  const mods = r.i32();
  r.str();                               // barra de vida
  r.skip(8);                             // fecha
  const data = limit(r.take(r.i32()));   // datos del replay
  r.skip(8);                             // id online
  if (mods & (1 << 23)) r.skip(8);       // Target Practice: precisión extra
  const isLazer = version >= LAZER_VERSION;
  let extra = null;
  if (isLazer && r.left() >= 4) {
    const len = r.i32();
    if (len > 0 && r.left() >= len) {
      const raw = await decompress(limit(r.take(len)));
      extra = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(new Uint8Array(raw)));
    }
  }
  return { version, isLazer, extra, hasData: data.length > 0 };
}

// Velocidad real de la partida según los mods de lazer (DT/NC/HT/DC con ajuste de velocidad).
export function lazerRate(extra, rawMods) {
  for (const m of extra?.mods ?? []) {
    const a = (m.acronym || '').toUpperCase();
    if (['DT', 'NC', 'HT', 'DC'].includes(a)) {
      const s = m.settings?.speed_change;
      // El juego deja de 0.5x a 2x: fuera de eso el archivo está tocado (y una velocidad casi cero cuelga el análisis).
      if (s != null) { if (!(s >= 0.5 && s <= 2)) throw new Error('El archivo está dañado o no es un replay de osu!.'); return s; }
      return a === 'DT' || a === 'NC' ? 1.5 : 0.75;
    }
  }
  return rawMods & (64 | 512) ? 1.5 : rawMods & 256 ? 0.75 : 1;
}
