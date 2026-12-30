// Análisis de un replay de osu!standard.
// Sin dependencias de Node: este archivo tiene que poder correr también en el navegador.
import {
  StandardRuleset, Circle, Slider, Spinner, SliderHead, SliderTail,
} from 'osu-standard-stable';
import { lazerRate } from './replayExtra.js';

const MOD = { EZ: 2, HR: 16, DT: 64, HT: 256, NC: 512 };
const ODD_MODS = new Set(['MR', 'DA', 'RD', 'TP', 'TR', 'WG', 'MG', 'RP', 'WU', 'WD', 'AS', 'RX', 'AP']);
const ruleset = new StandardRuleset();

// ---------- replay: cursor y teclas ----------

function readFrames(frames, flipY) {
  const t = [], x = [], y = [], held = [], presses = [];
  let prev1 = false, prev2 = false, open1 = null, open2 = null;
  for (const f of frames) {
    const b = f.buttonState;
    const k1 = (b & 5) !== 0, k2 = (b & 10) !== 0; // M1/K1 y M2/K2
    const py = flipY ? 384 - f.position.y : f.position.y;
    t.push(f.startTime); x.push(f.position.x); y.push(py); held.push(k1 || k2);
    // up: cuándo se soltó la tecla de ese toque (para medir cuánto la mantuviste)
    if (!k1 && prev1 && open1) { open1.up ??= f.startTime; open1 = null; }
    if (!k2 && prev2 && open2) { open2.up ??= f.startTime; open2 = null; }
    if ((k1 && !prev1) || (k2 && !prev2)) {
      const p = { time: f.startTime, x: f.position.x, y: py, key: k1 && !prev1 ? (k2 && !prev2 ? 0 : 1) : 2 };
      presses.push(p);
      if (k1 && !prev1) open1 = p;
      if (k2 && !prev2) open2 = p;
    }
    prev1 = k1; prev2 = k2;
  }
  return { t, x, y, held, presses };
}

function frameIndexAt(fr, time) {
  let lo = 0, hi = fr.t.length - 1;
  if (time <= fr.t[0]) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (fr.t[mid] <= time) lo = mid; else hi = mid - 1;
  }
  return lo;
}

function cursorAt(fr, time) {
  const i = frameIndexAt(fr, time);
  const j = Math.min(i + 1, fr.t.length - 1);
  const span = fr.t[j] - fr.t[i];
  const k = span > 0 ? Math.min(1, Math.max(0, (time - fr.t[i]) / span)) : 0;
  return { x: fr.x[i] + (fr.x[j] - fr.x[i]) * k, y: fr.y[i] + (fr.y[j] - fr.y[i]) * k };
}

// osu! redondea las ventanas de timing a ms enteros (y el límite no cuenta).
const hw = (w) => Math.floor(w) - 0.5;

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Dónde está la bolita del slider en un momento dado (el final se chequea antes de que termine,
// así que en sliders rápidos la bolita todavía no llegó a la punta).
function ballAt(o, time) {
  const s = o.ho;
  const progress = Math.min(1, Math.max(0, (time - s.startTime) / (s.endTime - s.startTime || 1)));
  const p = s.path.curvePositionAt(progress, s.spans);
  return { x: s.stackedStartPosition.x + p.x, y: s.stackedStartPosition.y + p.y };
}

// ---------- clasificación de patrones ----------

export function describeObjects(hitObjects, rate, radius) {
  const objs = [];
  for (const ho of hitObjects) {
    if (ho instanceof Spinner) continue;
    objs.push({
      ho,
      index: objs.length,
      time: ho.startTime,
      pos: ho.stackedStartPosition,
      endPos: ho.stackedEndPosition,
      endTime: ho instanceof Slider ? ho.endTime : ho.startTime,
      isSlider: ho instanceof Slider,
      radius: radius ?? ho.radius,
    });
  }
  for (let i = 0; i < objs.length; i++) {
    const o = objs[i], p = objs[i - 1], pp = objs[i - 2];
    o.gap = p ? (o.time - p.endTime) / rate : Infinity;      // ms reales desde el objeto anterior
    o.spacing = p ? dist(o.pos, p.endPos) : 0;               // distancia en osu!px
    o.spacingR = o.spacing / o.radius;                       // en radios
    o.angle = null;                                          // ángulo en el objeto anterior (180 = línea recta)
    if (p && pp && o.spacing > 0) {
      const a = { x: pp.endPos.x - p.pos.x, y: pp.endPos.y - p.pos.y };
      const b = { x: o.pos.x - p.endPos.x, y: o.pos.y - p.endPos.y };
      const la = Math.hypot(a.x, a.y), lb = Math.hypot(b.x, b.y);
      if (la > 1 && lb > 1) o.angle = Math.acos(Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y) / (la * lb)))) * 180 / Math.PI;
    }
    o.dir = p && o.spacing > 1
      ? { x: (o.pos.x - p.endPos.x) / o.spacing, y: (o.pos.y - p.endPos.y) / o.spacing }
      : null;
  }
  // Streams: notas seguidas a ritmo de 1/4 o más rápido y poco espaciadas.
  const fast = (o) => o.gap <= 110 && o.spacingR < 2.6 && !o.isSlider;
  let run = [];
  const flush = () => {
    if (run.length >= 3) run.forEach((o, k) => { o.stream = { length: run.length, pos: k }; });
    run = [];
  };
  for (let i = 0; i < objs.length; i++) {
    const o = objs[i];
    if (fast(o) && i > 0 && (run.length || !objs[i - 1].isSlider)) {
      if (!run.length) run.push(objs[i - 1]);
      run.push(o);
    } else flush();
  }
  flush();
  for (const o of objs) {
    if (o.stream) o.kind = o.stream.length >= 9 ? 'stream largo' : 'burst';
    else if (o.gap <= 260 && o.spacingR >= 3) o.kind = o.spacingR >= 7 ? 'salto grande' : 'salto';
    else o.kind = 'otro';
  }
  return objs;
}

// ---------- simulación de golpes (aproximación del juicio de osu! stable) ----------

function judge(objs, fr, od) {
  const w300 = hw(80 - 6 * od), w100 = hw(140 - 8 * od), w50 = hw(200 - 10 * od);
  let oi = 0;
  for (const press of fr.presses) {
    while (oi < objs.length && objs[oi].time + w50 < press.time) oi++;
    if (oi >= objs.length) break;
    const o = objs[oi];
    const err = press.time - o.time;
    const d = dist(press, o.pos);
    if (Math.abs(err) <= w50) {
      if (d <= o.radius) {
        o.hitError = err;
        o.result = Math.abs(err) <= w300 ? 300 : Math.abs(err) <= w100 ? 100 : 50;
        o.press = press;
        oi++;
      } else if (!o.attempt || d < dist(o.attempt, o.pos)) {
        o.attempt = press; // apretó a tiempo pero con el cursor afuera
      }
    } else if (err < 0 && d <= o.radius && err >= -w50 - 150) {
      o.earlyOnCircle = true; // apretó sobre el círculo pero muy temprano
    }
  }
  for (const o of objs) {
    if (o.result) continue;
    o.result = 0;
    if (o.attempt) o.missKind = 'aim';
    else if (o.earlyOnCircle) o.missKind = 'temprano';
    else o.missKind = 'sin tocar';
  }
  return { w300, w100, w50 };
}

// Juicio de lazer (sin el mod Classic): podés tocar una nota aunque la anterior no se haya juzgado,
// siempre que la anterior ya haya pasado (la anterior queda como miss). Tocar muy temprano (hasta 400 ms) es miss.
function judgeLazer(objs, fr, od) {
  const w300 = hw(80 - 6 * od), w100 = hw(140 - 8 * od), w50 = hw(200 - 10 * od), wMiss = 400;
  let oi = 0;
  const missUpTo = (j) => { for (; oi < j; oi++) if (objs[oi].result === undefined) objs[oi].result = 0; };
  for (const press of fr.presses) {
    while (oi < objs.length && (objs[oi].result !== undefined || objs[oi].time + w50 < press.time)) {
      if (objs[oi].result === undefined) objs[oi].result = 0;
      oi++;
    }
    for (let j = oi; j < objs.length && objs[j].time - wMiss <= press.time; j++) {
      const o = objs[j];
      const err = press.time - o.time;
      if (dist(press, o.pos) > o.radius) {
        if (Math.abs(err) <= w50 && (!o.attempt || dist(press, o.pos) < dist(o.attempt, o.pos))) o.attempt = press;
        continue;
      }
      if (j > oi && objs[j - 1].time > press.time) break; // bloqueada por una nota anterior que todavía no pasó
      missUpTo(j);
      if (err < -w50) { o.result = 0; o.earlyOnCircle = true; }
      else {
        o.hitError = err;
        o.result = Math.abs(err) <= w300 ? 300 : Math.abs(err) <= w100 ? 100 : 50;
        o.press = press;
      }
      oi = j + 1;
      break;
    }
  }
  for (const o of objs) {
    if (o.result === undefined) o.result = 0;
    if (o.result === 0) o.missKind = o.earlyOnCircle ? 'temprano' : o.attempt ? 'aim' : 'sin tocar';
  }
  return { w300, w100, w50 };
}

// Lazer: la cabeza del slider vale por su timing (ya juzgada como círculo);
// ticks/repeticiones y el final se cuentan aparte.
function trackSlidersLazer(objs, fr) {
  const stats = { ticks: 0, ticksMax: 0, ends: 0, endsMax: 0 };
  for (const o of objs) {
    if (!o.isSlider) continue;
    o.headHit = o.result > 0;
    if (!o.headHit) o.sliderBreak = { time: o.time, reason: 'cabeza' };
    for (const n of o.ho.nestedHitObjects) {
      if (n instanceof SliderHead) continue;
      const isTail = n instanceof SliderTail;
      const time = isTail ? Math.max(o.time + (o.endTime - o.time) / 2, o.endTime - 36) : n.startTime;
      const i = frameIndexAt(fr, time);
      const ok = fr.held[i] && dist(cursorAt(fr, time), isTail ? ballAt(o, time) : n.stackedStartPosition) <= o.radius * 2.4;
      if (isTail) { stats.endsMax++; if (ok) stats.ends++; else o.missedEnd = true; }
      else {
        stats.ticksMax++;
        if (ok) stats.ticks++;
        else if (!o.sliderBreak) o.sliderBreak = { time, reason: fr.held[i] ? 'cursor afuera' : 'soltaste la tecla' };
      }
    }
  }
  return stats;
}

// En stable el slider no se juzga por el timing de la cabeza sino por cuántas partes
// (cabeza, ticks, repeticiones, final) agarraste: todas = 300, la mitad o más = 100, alguna = 50.
// Perder la cabeza o un tick/repetición rompe el combo (slider break); perder el final no.
function judgeSliders(objs, fr) {
  for (const o of objs) {
    if (!o.isSlider) continue;
    const headHit = o.result > 0;
    let parts = 1, got = headHit ? 1 : 0;
    o.headHit = headHit;
    if (!headHit) o.sliderBreak = { time: o.time, reason: 'cabeza' };
    for (const n of o.ho.nestedHitObjects) {
      if (n instanceof SliderHead) continue;
      const isTail = n instanceof SliderTail;
      const time = isTail ? Math.max(o.time + (o.endTime - o.time) / 2, o.endTime - 36) : n.startTime;
      const i = frameIndexAt(fr, time);
      const ok = fr.held[i] && dist(cursorAt(fr, time), isTail ? ballAt(o, time) : n.stackedStartPosition) <= o.radius * 2.4;
      parts++;
      if (ok) got++;
      else if (!isTail && !o.sliderBreak) o.sliderBreak = { time, reason: fr.held[i] ? 'cursor afuera' : 'soltaste la tecla' };
      else if (isTail) o.missedEnd = true;
    }
    o.result = got === parts ? 300 : got * 2 >= parts ? 100 : got > 0 ? 50 : 0;
    if (o.result > 0) delete o.missKind;
  }
}

// ---------- estadísticas ----------

const mean = (a) => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
const std = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((v) => (v - m) ** 2))); };
const pct = (n, d) => d ? Math.round(1000 * n / d) / 10 : 0;

// Error que vino del slider (le pegaste a la cabeza pero soltaste la tecla o te saliste): no es culpa del patrón
// (salto, stream...) en el que cae la nota, así que no se cuenta ahí; tiene su propia conclusión ("Rompés sliders").
const sliderCaused = (o) => o.isSlider && o.headHit && (o.sliderBreak || o.missedEnd);

// patterns: true = estadística por tipo de patrón (no cuenta los errores que vinieron del slider).
function groupStats(list, patterns = false) {
  const n = list.length;
  const bad = (o) => !(patterns && sliderCaused(o));
  const miss = list.filter((o) => o.result === 0 && bad(o)).length;
  const meh = list.filter((o) => (o.result === 100 || o.result === 50) && bad(o)).length;
  return { n, miss, meh, missRate: pct(miss, n), badRate: pct(miss + meh, n) };
}

// replayInfo: resultado de readReplayExtra() (dice si el replay es de lazer y trae sus mods con ajustes).
export function analyze(score, beatmap, replayInfo = {}) {
  const info = score.info;
  const mods = ruleset.createModCombination(info.rawMods);
  const raw = info.rawMods;
  const extra = replayInfo.extra ?? null;
  const classic = (extra?.mods ?? []).some((m) => m.acronym === 'CL');
  // Mods que mueven las notas, cambian la dificultad a mano, varían la velocidad o juegan solos: el replay no coincide
  // con el mapa que tenemos y saldría lleno de misses que no fueron.
  const bad = extra?.mods?.length ? extra.mods.map((m) => String(m.acronym)).filter((a) => ODD_MODS.has(a)) : [raw & 128 && 'RX', raw & 8192 && 'AP', raw & (1 << 23) && 'TP'].filter(Boolean);
  if (bad.length) {
    const tpl = 'Este replay usa {m}. Ese mod cambia el mapa o la forma de jugar y todavía no lo puedo analizar bien: no lo sumo a tu historial.', m = bad.join(' + ');
    throw Object.assign(new Error(tpl.replace('{m}', m)), { tr: [tpl, { m }] });
  }
  const client = replayInfo.isLazer ? (classic ? 'lazer (Classic)' : 'lazer') : 'stable';
  const lazerRules = replayInfo.isLazer && !classic;
  const rate = replayInfo.isLazer ? lazerRate(extra, raw) : raw & (MOD.DT | MOD.NC) ? 1.5 : raw & MOD.HT ? 0.75 : 1;
  const sb = ruleset.applyToBeatmapWithMods(beatmap, mods);
  const attrs = ruleset.createDifficultyCalculator(beatmap).calculateWithMods(mods, rate);
  if (!score.replay?.frames?.length) throw new Error('Este replay no tiene datos del cursor (puede ser un score bajado sin replay).');

  // Con HR la librería no da vuelta todos los objetos de forma consistente, así que usamos
  // las posiciones sin HR y damos vuelta el cursor; el tamaño de círculo y la OD sí salen de HR.
  const hr = (raw & MOD.HR) !== 0;
  const posMap = hr ? ruleset.applyToBeatmapWithMods(beatmap, ruleset.createModCombination(raw & ~MOD.HR)) : sb;
  const fr = readFrames(score.replay.frames, hr);

  let objs = describeObjects(posMap.hitObjects, rate, sb.hitObjects[0]?.radius);
  const lastFrame = fr.t[fr.t.length - 1];
  const played = objs.filter((o) => o.time <= lastFrame); // si fue un fail/quit, solo lo jugado
  const od = sb.difficulty.overallDifficulty;
  let windows, sliderStats = null;
  if (lazerRules) {
    windows = judgeLazer(played, fr, od);
    sliderStats = trackSlidersLazer(played, fr);
  } else {
    windows = judge(played, fr, od);
    judgeSliders(played, fr);
  }
  objs = played;

  const hits = objs.filter((o) => o.hitError !== undefined);
  const errors = hits.map((o) => o.hitError);
  const streamHits = hits.filter((o) => o.stream && o.result > 0);

  // Tendencia de aim en saltos: + = te pasás (overaim), - = no llegás (underaim)
  // aimPts: dónde golpeaste cada salto, en radios: [adelante(+)/atrás(-) en la dirección del salto, costado, resultado]
  const along = [], aimPts = [];
  for (const o of objs) {
    if (!o.dir || (o.kind !== 'salto' && o.kind !== 'salto grande')) continue;
    const p = o.press || o.attempt;
    if (!p) continue;
    const fw = ((p.x - o.pos.x) * o.dir.x + (p.y - o.pos.y) * o.dir.y) / o.radius;
    along.push(fw);
    if (aimPts.length < 400) aimPts.push([Math.round(fw * 100) / 100, Math.round((((p.x - o.pos.x) * o.dir.y - (p.y - o.pos.y) * o.dir.x) / o.radius) * 100) / 100, o.result]);
  }

  // Cómo se mueve el cursor en los saltos (desde el objeto anterior hasta el golpe):
  //  - curve: cuánto se aleja el camino de la línea recta (desvío máximo / largo del salto). 0 = recto.
  //  - side: error de costado al golpear (perpendicular al salto), en radios.
  //  - overshoot: se pasó del círculo antes de golpear y tuvo que volver (corrección).
  const jumpMoves = [];
  for (const o of objs) {
    const hit = o.press || o.attempt;
    if (!o.dir || !hit || (o.kind !== 'salto' && o.kind !== 'salto grande')) continue;
    const prev = objs[o.index - 1];
    if (!prev) continue;
    const t0m = prev.press && !prev.isSlider ? prev.press.time : prev.endTime;
    const a = cursorAt(fr, t0m), b = hit;
    const L = dist(a, b);
    if (L < o.radius * 2 || hit.time - t0m < 30) continue;
    const cx = (b.x - a.x) / L, cy = (b.y - a.y) / L;
    let maxPerp = 0, maxAlong = -Infinity;
    for (let i = frameIndexAt(fr, t0m) + 1; i < fr.t.length && fr.t[i] < hit.time; i++) {
      const dx = fr.x[i] - a.x, dy = fr.y[i] - a.y;
      maxPerp = Math.max(maxPerp, Math.abs(dx * cy - dy * cx));
      maxAlong = Math.max(maxAlong, ((fr.x[i] - o.pos.x) * o.dir.x + (fr.y[i] - o.pos.y) * o.dir.y) / o.radius);
    }
    const hitAlong = ((b.x - o.pos.x) * o.dir.x + (b.y - o.pos.y) * o.dir.y) / o.radius;
    jumpMoves.push({
      curve: maxPerp / L,
      side: Math.abs((b.x - o.pos.x) * o.dir.y - (b.y - o.pos.y) * o.dir.x) / o.radius,
      along: Math.abs(hitAlong),
      maxAlong, hitAlong,
      overshoot: maxAlong > 0.5 && maxAlong - hitAlong > 0.4,
      result: o.result,
    });
  }
  const median = (a) => { if (!a.length) return 0; const v = [...a].sort((x, y) => x - y); return v[v.length >> 1]; };
  const aimMove = {
    n: jumpMoves.length,
    curve: median(jumpMoves.map((m) => m.curve)),
    side: mean(jumpMoves.map((m) => m.side)), along: mean(jumpMoves.map((m) => m.along)),
    overshoot: jumpMoves.length ? jumpMoves.filter((m) => m.overshoot).length / jumpMoves.length : 0,
    overN: jumpMoves.filter((m) => m.overshoot).length, curvyN: jumpMoves.filter((m) => m.curve >= 0.2).length,
    curvy: jumpMoves.length ? jumpMoves.filter((m) => m.curve >= 0.2).length / jumpMoves.length : 0,
    // errores (100/50) en saltos curvos contra rectos, y en saltos con corrección contra sin
    curvyBad: groupStats(jumpMoves.filter((m) => m.curve >= 0.2)).badRate, straightBad: groupStats(jumpMoves.filter((m) => m.curve < 0.2)).badRate,
    overBad: groupStats(jumpMoves.filter((m) => m.overshoot)).badRate, cleanBad: groupStats(jumpMoves.filter((m) => !m.overshoot)).badRate,
  };

  // Streams: golpes de más (mashing) y cómo le va a cada dedo (tecla 1 y tecla 2) cuando alternás.
  const runs = [];
  for (const o of objs) if (o.stream) { if (o.stream.pos === 0) runs.push([]); runs.at(-1)?.push(o); }
  let streamNotes = 0, streamPresses = 0;
  const keyErr = { 1: [], 2: [] };
  let pi = 0;
  const usedAll = new Set(objs.map((o) => o.press).filter(Boolean));
  for (const run of runs) {
    const from = run[0].time - windows.w50, to = run[run.length - 1].time + windows.w50;
    while (pi < fr.presses.length && fr.presses[pi].time < from) pi++;
    for (let k = pi; k < fr.presses.length && fr.presses[k].time <= to; k++) {
      const pr = fr.presses[k];
      if (pr.time >= run[0].time - windows.w50 / 2 && pr.time <= run[run.length - 1].time + windows.w50 / 2 && !usedAll.has(pr)) streamPresses++;
    }
    streamNotes += run.length;
    for (const o of run) if (o.press?.key && o.hitError !== undefined) keyErr[o.press.key].push(o.hitError);
  }
  const keyStat = (e) => ({ n: e.length, mean: mean(e), ur: std(e) * 10 / rate });
  const fingers = { k1: keyStat(keyErr[1]), k2: keyStat(keyErr[2]) };
  // noTap: notas de stream que ni tocaste (te quedaste corto de golpes)
  const noTap = runs.flat().filter((o) => o.missKind === 'sin tocar').length;
  const tapping = { streamNotes, extraPresses: streamPresses, extra: streamNotes ? streamPresses / streamNotes : 0, noTap, fingers };

  // Cuánto mantenés cada tecla en los círculos (en los sliders hay que mantener: no cuentan).
  // "De más": bastante más que lo normal para esa tecla en este replay.
  const holdMs = { 1: [], 2: [] }, held = [];
  objs.forEach((o, i) => {
    const p = o.press;
    if (!p || o.isSlider || !p.key || p.up == null) return;
    const ms = (p.up - p.time) / rate; // ms reales (con DT el replay va más rápido)
    holdMs[p.key].push(ms); held.push({ o, i, p, ms });
  });
  const holdStat = (a) => ({ n: a.length, med: Math.round(median(a)) });
  const normal = { 1: median(holdMs[1]), 2: median(holdMs[2]) };
  const longHolds = held.filter(({ p, ms }) => holdMs[p.key].length >= 20 && ms >= Math.max(150, 2 * normal[p.key], normal[p.key] + 80))
    .map(({ o, i, p, ms }) => {
      const next = objs[i + 1];
      const blocked = !!next && next.time < p.up; // todavía la tenías apretada cuando llegó la nota siguiente
      // next: cómo te fue en la nota siguiente (0 = miss) · nextT: cuándo era (para marcarla en la lista de errores)
      return { t: Math.round(o.time), key: p.key, ms: Math.round(ms), normal: Math.round(normal[p.key]), blocked, next: blocked ? next.result ?? 0 : null, nextT: blocked ? Math.round(next.time) : null };
    });
  const holds = {
    k1: holdStat(holdMs[1]), k2: holdStat(holdMs[2]), long: longHolds,
    marks: held.map(({ o, p, ms }) => [Math.round(o.time), Math.round(ms), p.key]), // [tiempo, ms, tecla] para dibujar
    // todos los toques (también sliders) para la "key overlay": [apretó, soltó, tecla (0 = las dos)]
    presses: fr.presses.map((p) => [Math.round(p.time), Math.round(p.up ?? fr.t.at(-1)), p.key]),
  };

  const byKind = {};
  for (const k of ['salto grande', 'salto', 'burst', 'stream largo', 'otro']) byKind[k] = groupStats(objs.filter((o) => o.kind === k), true);

  const jumps = objs.filter((o) => o.kind.startsWith('salto') && o.angle !== null);
  const byAngle = {
    'cerrado (<70°, ida y vuelta)': groupStats(jumps.filter((o) => o.angle < 70), true),
    'medio (70°-130°)': groupStats(jumps.filter((o) => o.angle >= 70 && o.angle <= 130), true),
    'abierto (>130°, casi en línea)': groupStats(jumps.filter((o) => o.angle > 130), true),
  };

  // Streams: ¿empeorás hacia el final? (fatiga / no aguantás la velocidad)
  const longStreamNotes = objs.filter((o) => o.stream && o.stream.length >= 9);
  const streamHalf = {
    inicio: groupStats(longStreamNotes.filter((o) => o.stream.pos < o.stream.length / 2)),
    final: groupStats(longStreamNotes.filter((o) => o.stream.pos >= o.stream.length / 2)),
  };
  const streamLate = streamHits.filter((o) => o.stream.length >= 9);

  // Mapa dividido en 4 partes
  const t0 = objs[0]?.time ?? 0, t1 = objs[objs.length - 1]?.time ?? 1;
  const quarters = [0, 1, 2, 3].map((q) => groupStats(objs.filter((o) => {
    const k = Math.min(3, Math.floor(4 * (o.time - t0) / Math.max(1, t1 - t0)));
    return k === q;
  })));

  // Timing por tipo de patrón y a lo largo del tiempo (sirve sobre todo en partidas limpias, con pocos misses).
  const tstats = (list) => {
    const e = list.map((o) => o.hitError);
    return { n: e.length, mean: mean(e), ur: std(e) * 10 / rate };
  };
  const timingByKind = {};
  for (const k of ['salto grande', 'salto', 'burst', 'stream largo']) {
    timingByKind[k] = { ...tstats(hits.filter((o) => o.kind === k)), rest: tstats(hits.filter((o) => o.kind !== k)) };
  }
  const mid = t0 + (t1 - t0) / 2;
  const timingHalves = [tstats(hits.filter((o) => o.time < mid)), tstats(hits.filter((o) => o.time >= mid))];
  const streamHits9 = hits.filter((o) => o.stream && o.stream.length >= 9);
  const timingStreamHalves = [tstats(streamHits9.filter((o) => o.stream.pos < o.stream.length / 2)), tstats(streamHits9.filter((o) => o.stream.pos >= o.stream.length / 2))];
  // 100s y 50s: en qué tipo de patrón caen y si son por tocar temprano o tarde.
  const mehs = objs.filter((o) => o.result === 100 || o.result === 50);
  const mehByKind = {};
  for (const o of mehs) mehByKind[o.kind] = (mehByKind[o.kind] || 0) + 1;
  const mehTimed = mehs.filter((o) => o.hitError !== undefined);

  // ---- Nervios: cortes de combo en partes tranquilas y "chokes" cerca del final ----
  // Densidad local: notas por segundo (reales) en ±2 s. Las partes "tranquilas" son las de densidad baja.
  const dens = objs.map((o, i) => {
    let a = i, b = i;
    while (a > 0 && o.time - objs[a - 1].time <= 2000 * rate) a--;
    while (b < objs.length - 1 && objs[b + 1].time - o.time <= 2000 * rate) b++;
    return (b - a + 1) / 4;
  });
  const sortedDens = [...dens].sort((x, y) => x - y);
  const dMed = sortedDens[sortedDens.length >> 1] ?? 0, dP75 = sortedDens[Math.floor(sortedDens.length * 0.75)] ?? 0;
  const breaks = []; // cada corte de combo: miss o slider roto, con el combo que venías haciendo
  let run = 0;
  objs.forEach((o, i) => {
    if (o.result === 0 || o.sliderBreak) {
      breaks.push({ i, t: o.time, combo: run, easy: dens[i] <= dMed, slider: !!o.sliderBreak && o.result !== 0, kind: o.kind });
      run = 0;
    } else run++;
  });
  const hardObjs = objs.filter((o, i) => dens[i] >= dP75);
  const hard = groupStats(hardObjs, true);
  // Choke: se cortó un combo largo (40%+ del mapa, mínimo 100) en el último 40% del mapa.
  const choke = breaks.filter((b) => b.combo >= Math.max(100, objs.length * 0.4) && b.i >= objs.length * 0.6).sort((a, b) => b.combo - a.combo)[0] ?? null;
  const nerves = {
    breaks: breaks.length, easyBreaks: breaks.filter((b) => b.easy).map((b) => ({ t: b.t, slider: b.slider })),
    hardBadRate: hard.badRate, hardN: hard.n,
    choke: choke && { t: choke.t, combo: choke.combo, at: Math.round((100 * choke.i) / objs.length), slider: choke.slider },
  };

  const misses = objs.filter((o) => o.result === 0);
  const missKinds = {};
  for (const o of misses) missKinds[o.missKind] = (missKinds[o.missKind] || 0) + 1;

  const result = {
    map: {
      title: `${beatmap.metadata.artist} - ${beatmap.metadata.title} [${beatmap.metadata.version}]`,
      mapper: beatmap.metadata.creator,
      beatmapId: beatmap.metadata.beatmapId, setId: beatmap.metadata.beatmapSetId || null,
      stars: attrs.starRating, aim: attrs.aimDifficulty, speed: attrs.speedDifficulty,
      ar: attrs.approachRate, od: attrs.overallDifficulty, cs: sb.difficulty.circleSize,
      bpm: Math.round(beatmap.bpm * rate), objects: objs.length,
      mods: extra?.mods?.length
        ? extra.mods.map((m) => m.acronym + (m.settings?.speed_change ? `(${m.settings.speed_change}x)` : '')).join('')
        : mods.acronyms?.join('') || 'NM',
      rate, span: [sb.hitObjects[0], sb.hitObjects.at(-1)].map((o) => o?.startTime ?? 0), // primera y última nota (ms)
    },
    client,
    score: {
      player: info.username, date: info.date,
      accuracy: info.accuracy, count300: info.count300, count100: info.count100,
      count50: info.count50, misses: info.countMiss, maxCombo: info.maxCombo,
      fullCombo: attrs.maxCombo, passed: info.passed, fullyPlayed: played.length === sb.hitObjects.filter((h) => !(h instanceof Spinner)).length,
      // Momento en que la vida llegó a 0 (si fue un fail). Las notas sin datos de cursor no se analizan.
      failedAt: score.replay.lifeBar?.find((l) => l.health <= 0)?.startTime ?? null,
      // Lazer guarda ticks y finales de slider: los dejamos para comparar.
      ...(extra?.statistics && {
        sliderTicks: extra.statistics.large_tick_hit ?? 0, sliderTicksMax: extra.maximum_statistics?.large_tick_hit ?? 0,
        sliderEnds: extra.statistics.slider_tail_hit ?? 0, sliderEndsMax: extra.maximum_statistics?.slider_tail_hit ?? 0,
      }),
    },
    simulated: {
      count300: objs.filter((o) => o.result === 300).length,
      count100: objs.filter((o) => o.result === 100).length,
      count50: objs.filter((o) => o.result === 50).length,
      misses: misses.length,
      sliderBreaks: objs.filter((o) => o.sliderBreak).length,
      ...(sliderStats && { sliderTicks: sliderStats.ticks, sliderTicksMax: sliderStats.ticksMax, sliderEnds: sliderStats.ends, sliderEndsMax: sliderStats.endsMax }),
    },
    timing: {
      meanError: mean(errors),
      unstableRate: std(errors) * 10 / rate,
      streamMeanError: mean(streamLate.map((o) => o.hitError)),
      windows,
      byKind: timingByKind, halves: timingHalves, streamHalves: timingStreamHalves,
      streams: streamRhythm(objs, rate), breaks: afterBreaks(objs, rate), hand: handTiming(objs, fr, rate),
    },
    meh: {
      total: mehs.length, byKind: mehByKind,
      early: mehTimed.filter((o) => o.hitError < 0).length, late: mehTimed.filter((o) => o.hitError > 0).length,
      notesByKind: Object.fromEntries(Object.entries(byKind).map(([k, g]) => [k, g.n])),
    },
    aim: { jumpSamples: along.length, overaim: mean(along), move: aimMove, points: aimPts },
    tapping, holds,
    byKind, byAngle, streamHalf, quarters, missKinds, nerves,
    // Línea de tiempo compacta (para gráficos en la interfaz)
    objects: objs.map((o) => ({
      t: Math.round(o.time), kind: o.kind, slider: o.isSlider, result: o.result,
      err: o.hitError === undefined ? null : Math.round(o.hitError),
      head: o.isSlider ? o.headHit : undefined, sliderBreak: !!o.sliderBreak, missedEnd: !!o.missedEnd,
      // dónde tocaste (o el intento más cercano si fue miss de aim), en coordenadas del mapa sin HR
      hit: (o.press || o.attempt) ? { x: Math.round((o.press || o.attempt).x * 10) / 10, y: Math.round((o.press || o.attempt).y * 10) / 10, t: (o.press || o.attempt).time } : null,
      missKind: o.missKind ?? null,
    })),
    missList: misses.map((o) => ({
      time: o.time, kind: o.kind, why: o.missKind,
      spacing: Math.round(o.spacing), angle: o.angle && Math.round(o.angle),
      offBy: o.attempt ? Math.round(dist(o.attempt, o.pos) - o.radius) : null,
    })),
  };
  result.findings = findings(result);
  result.profile = weaknessProfile(result);
  return result;
}

// ---------- ritmo dentro de cada stream ----------
// En un stream parejo el error de cada golpe no tiene tendencia. Si va bajando, te adelantás cada vez más (te apurás); si sube,
// te quedás atrás. Se mide stream por stream: en el promedio, uno apurado y otro atrasado se tapan.
// Devuelve [{ t (ms), n, bpm, tap (BPM al que tocaste), drift (ms de punta a punta, + = atrasado), off (se corrió de verdad), errs: [ms|null] }]
function streamRhythm(objs, rate) {
  const out = [];
  let run = [], gap = 0;
  const end = () => {
    const xs = run.map((o, i) => [i, o.hitError]).filter(([, e]) => e !== undefined).map(([i, e]) => [i, e / rate]);
    if (run.length >= 7 && xs.length >= 6) {
      const mx = mean(xs.map((x) => x[0])), my = mean(xs.map((x) => x[1])), v = xs.reduce((s, [a]) => s + (a - mx) ** 2, 0);
      const k = xs.reduce((s, [a, b]) => s + (a - mx) * (b - my), 0) / v; // ms que te corrés por nota
      const err = Math.sqrt(xs.reduce((s, [a, b]) => s + (b - my - k * (a - mx)) ** 2, 0) / (xs.length - 2) / v);
      const g = (run.at(-1).time - run[0].time) / rate / (run.length - 1), drift = k * (run.length - 1);
      out.push({ t: Math.round(run[0].time), n: run.length, bpm: Math.round(15000 / g), tap: Math.round(15000 / (g + k)), drift: Math.round(drift),
        off: Math.abs(drift) >= 22 && Math.abs(k) >= 2.5 * err, errs: run.map((o) => (o.hitError === undefined ? null : Math.round(o.hitError / rate))) });
    }
    run = [];
  };
  for (let i = 1; i < objs.length; i++) {
    const d = (objs[i].time - objs[i - 1].time) / rate;
    if (d <= 25 || d > 125) { end(); continue; } // más lento que 1/4 a 120 BPM ya no es un stream
    if (run.length && Math.abs(d - gap) > gap * 0.12) end();
    if (!run.length) { run = [objs[i - 1]]; gap = d; }
    run.push(objs[i]);
  }
  end();
  return out;
}
// La primera nota después de una pausa de 1 segundo o más: ¿entrás a tiempo?
function afterBreaks(objs, rate) {
  const e = objs.filter((o, i) => i && o.gap >= 1000 && o.hitError !== undefined).map((o) => o.hitError / rate);
  return { n: e.length, mean: e.length ? mean(e) : 0, se: e.length > 1 ? std(e) / Math.sqrt(e.length) : Infinity };
}

// ---------- la mano contra la canción ----------
// A veces el cursor hace bien el dibujo del patrón pero antes (o después) que las notas: los dedos tocan a tiempo e igual es miss.
// Cada 6 notas seguidas se busca cuánto hay que correr el cursor en el tiempo para que pase justo por ellas. Solo cuenta si así
// encaja mucho mejor y hubo misses de aim. Devuelve [{ t, end (ms del mapa), lead (ms reales, - = adelantada), gap (ms entre notas), miss }]
function handTiming(objs, fr, rate) {
  const W = 6, all = [];
  const median = (a) => [...a].sort((p, q) => p - q)[a.length >> 1];
  for (let i = 0; i + W <= objs.length; i++) {
    const w = objs.slice(i, i + W), gaps = w.slice(1).map((o, j) => (o.time - w[j].time) / rate);
    if (Math.max(...gaps) > 260 || Math.min(...gaps) < 100) continue; // muy separadas (se puede esperar) o streams
    if (w.some((o, j) => j < W - 1 && o.isSlider)) continue; // en un slider el cursor sigue la bola
    if (w.some((o, j) => j && dist(o.pos, w[j - 1].pos) < 45)) continue; // casi encimadas: no se sabe a cuál va
    const gap = median(gaps);
    const off = (k) => mean(w.map((o) => dist(cursorAt(fr, o.time + k * rate), o.pos)));
    let lead = 0, best = Infinity;
    for (let k = -gap * 1.15; k <= gap * 1.15; k += 6) { const c = off(k); if (c < best) { best = c; lead = k; } }
    all.push({ i, lead, gap, best, now: off(0), r: w[0].radius, miss: w.filter((o) => o.result === 0 && o.missKind === 'aim').length });
  }
  if (!all.length) return [];
  const usual = median(all.map((x) => x.lead)), out = []; // lo que te adelantás siempre en este mapa no es el problema
  for (const x of all) {
    if (x.miss < 2 || Math.abs(x.lead - usual) < x.gap * 0.3 || Math.abs(x.lead) < x.gap * 0.3 || x.best > x.r * 0.95 || x.now < x.r || x.best > x.now * 0.6) continue;
    const l = out.at(-1), end = x.i + W - 1;
    if (l && x.i <= l.b + 4 && Math.sign(l.lead) === Math.sign(x.lead)) { l.b = end; if (Math.abs(x.lead) > Math.abs(l.lead)) { l.lead = x.lead; l.gap = x.gap; } }
    else out.push({ a: x.i, b: end, lead: x.lead, gap: x.gap });
  }
  return out.map((g) => ({ t: Math.round(objs[g.a].time), end: Math.round(objs[g.b].time), lead: Math.round(g.lead), gap: Math.round(g.gap), miss: objs.slice(g.a, g.b + 1).filter((o) => o.result === 0).length }));
}

// ---------- conclusiones en español ----------

function findings(r) {
  const out = [];
  const total = Object.values(r.byKind).reduce((s, g) => ({ n: s.n + g.n, bad: s.bad + g.miss + g.meh }), { n: 0, bad: 0 });
  const base = pct(total.bad, total.n);
  // id: qué hay que entrenar (lo usa recommend.js para elegir mapas)
  // Cada texto va como [plantilla, valores]: así la página lo puede traducir (web/i18n.js) y acá queda en español.
  const fill = (x) => (Array.isArray(x) ? x[0].replace(/\{(\w+)\}/g, (m, k) => (k in x[1] ? x[1][k] : m)) : x);
  const add = (id, severity, title, detail, tip) => out.push({ id, severity, title: fill(title), detail: fill(detail), tip: tip && fill(tip), tr: { title, detail, tip } });

  // Te corrés del ritmo dentro de los streams. Va primero: muchas veces es la causa de los 100 y del UR que salen abajo.
  const ST = r.timing.streams, off = ST.filter((s) => s.off), drifts = off.length >= 2 && off.length >= ST.length * 0.2;
  if (drifts) {
    const w = off.reduce((a, b) => (Math.abs(b.drift) > Math.abs(a.drift) ? b : a)), fast = off.filter((s) => s.drift < 0).length / off.length;
    const at = Math.round(w.t / 1000);
    add('streams', off.length >= ST.length * 0.4 ? 'alta' : 'media',
      fast >= 0.7 ? 'Te apurás en los streams' : fast <= 0.3 ? 'Te vas quedando atrás en los streams' : 'Perdés el ritmo en los streams',
      [w.drift < 0 ? 'Te corrés del ritmo en {a} de {b} streams. El peor, en {t}: en {n} notas te adelantás {d} ms, porque tocás a {x} BPM y el stream va a {y}.'
        : 'Te corrés del ritmo en {a} de {b} streams. El peor, en {t}: en {n} notas te atrasás {d} ms, porque tocás a {x} BPM y el stream va a {y}.',
      { a: off.length, b: ST.length, t: `${Math.floor(at / 60)}:${String(at % 60).padStart(2, '0')}`, n: w.n, d: Math.abs(w.drift), x: w.tap, y: w.bpm }],
      fast >= 0.7 ? 'Practicá streams a 10-20 BPM menos escuchando la batería, no tus dedos: la última nota tiene que caer tan a tiempo como la primera. Tensar la mano hace que te apures.'
        : fast <= 0.3 ? 'La velocidad te queda justa: practicá a 10-20 BPM menos, con los dedos sueltos, y subí de a 5 cuando la última nota te caiga a tiempo.'
        : 'A veces te apurás y a veces te atrasás: los dedos no están siguiendo la canción. Practicá a 10-20 BPM menos y marcá en la cabeza la primera de cada 4 notas.');
  }
  // La mano va por delante (o por detrás) de la canción: parecen misses de aim, pero es timing.
  const HD = r.timing.hand;
  if (HD.length) {
    const w = HD.reduce((a, b) => (Math.abs(b.lead) > Math.abs(a.lead) ? b : a)), ahead = w.lead < 0, at = Math.round(w.t / 1000);
    add('hand-timing', w.miss >= 4 || HD.length >= 2 ? 'alta' : 'media', ahead ? 'La mano se te adelanta a la canción' : 'La mano se te queda atrás de la canción',
      [ahead ? 'En {t} tocás a tiempo, pero el cursor va hasta {d} ms adelantado (entre nota y nota hay {g} ms): {n} misses. Parecen de aim, pero el movimiento está bien: lo hacés antes de tiempo.'
        : 'En {t} tocás a tiempo, pero el cursor va hasta {d} ms atrasado (entre nota y nota hay {g} ms): {n} misses. Parecen de aim, pero el movimiento está bien: lo hacés tarde.',
      { t: `${Math.floor(at / 60)}:${String(at % 60).padStart(2, '0')}`, d: Math.abs(w.lead), g: w.gap, n: w.miss }],
      ahead ? 'Frená un instante en cada círculo y salí recién cuando tocás, sin girar de largo. Pasa mucho en patrones fáciles que se repiten: la mano entra en piloto automático.'
        : 'Mirá el círculo que viene, no el que estás tocando, y salí apenas tocás. Si no llegás, practicá el mismo patrón a 10-20 BPM menos.');
  }
  const br = r.timing.breaks;
  if (br.n >= 6 && Math.abs(br.mean) >= 15 && Math.abs(br.mean) >= 2.5 * br.se && Math.abs(br.mean - r.timing.meanError / r.map.rate) >= 12) {
    const early = br.mean < 0;
    add('after-break', 'media', early ? 'Entrás antes de tiempo después de las pausas' : 'Entrás tarde después de las pausas',
      [early ? 'La primera nota después de cada pausa la tocás {d} ms antes, en promedio ({n} pausas).' : 'La primera nota después de cada pausa la tocás {d} ms tarde, en promedio ({n} pausas).', { d: Math.abs(br.mean).toFixed(0), n: br.n }],
      'En las pausas seguí contando el ritmo o mové el pie: así entrás con la canción y no apenas ves el círculo.');
  }

  for (const [kind, g] of Object.entries(r.byKind)) {
    if (kind === 'otro' || g.n < 8) continue;
    if (g.badRate >= base * 1.6 && g.miss + g.meh >= 3) {
      const tips = {
        'salto grande': 'Practicá mapas con saltos anchos a un BPM más bajo que este y subí de a poco.',
        salto: 'Te cuestan los saltos: practicá mapas de aim con saltos medianos y constantes.',
        burst: 'Los bursts cortos te fallan: suele ser coordinación entre las dos teclas al empezar y terminar.',
        'stream largo': 'Te cuestan los streams largos: practicá streams a un BPM más bajo hasta que salgan limpios.',
      };
      const ids = { 'salto grande': 'big-jumps', salto: 'jumps', burst: 'bursts', 'stream largo': 'streams' };
      add(ids[kind], g.badRate >= base * 2.5 ? 'alta' : 'media',
        ['Problemas en {kind}', { kind }],
        ['{rate}% de errores (100/50/miss) en {kind} contra {base}% en todo el mapa ({miss} misses en {n} notas).', { rate: g.badRate, kind, base, miss: g.miss, n: g.n }],
        tips[kind]);
    }
  }

  const ang = Object.entries(r.byAngle).filter(([, g]) => g.n >= 8).sort((a, b) => b[1].badRate - a[1].badRate);
  if (ang.length >= 2 && ang[0][1].badRate >= ang[ang.length - 1][1].badRate * 1.8
    && ang[0][1].badRate - ang[ang.length - 1][1].badRate >= 3 && ang[0][1].miss + ang[0][1].meh >= 3) {
    const angId = ang[0][0].startsWith('cerrado') ? 'sharp-angles' : ang[0][0].startsWith('abierto') ? 'wide-angles' : 'mid-angles';
    add(angId, 'media', ['Saltos con ángulo {a}', { a: ang[0][0].split(' ')[0] }],
      ['En saltos con ángulo {a} tenés {rate}% de errores, contra {rate2}% en ángulo {a2}.', { a: ang[0][0], rate: ang[0][1].badRate, rate2: ang[ang.length - 1][1].badRate, a2: ang[ang.length - 1][0] }],
      ang[0][0].startsWith('cerrado')
        ? 'Te cuesta frenar y volver: practicá mapas con saltos de ida y vuelta (back-and-forth).'
        : 'Te cuestan los cambios de dirección: practicá mapas con saltos en ángulos variados.');
  }

  if (r.aim.jumpSamples >= 15 && Math.abs(r.aim.overaim) >= 0.25) {
    const over = r.aim.overaim > 0;
    add(over ? 'overaim' : 'underaim', 'media', over ? 'Te pasás en los saltos (overaim)' : 'No llegás en los saltos (underaim)',
      [over ? 'En promedio golpeás {p}% de un radio más allá del centro, en la dirección del salto.' : 'En promedio golpeás {p}% de un radio antes del centro, en la dirección del salto.', { p: Math.abs(r.aim.overaim * 100).toFixed(0) }],
      over ? 'Probá bajar un poco la sensibilidad o concentrate en frenar el cursor en el círculo.'
        : 'Probá subir un poco la sensibilidad o mover el cursor con más decisión.');
  }

  // Cómo se mueve el cursor en los saltos
  const mv = r.aim.move;
  if (mv && mv.n >= 30) {
    if (mv.curvyN >= 5 && mv.curvy >= 0.03 && mv.curvyBad >= Math.max(10, mv.straightBad * 2)) {
      add('aim-control', mv.curvyBad >= mv.straightBad * 4 ? 'media' : 'baja', 'Tu aim hace curvas en algunos saltos',
        ['En {p}% de tus saltos el cursor hace una curva en vez de ir derecho al círculo, y en esos tenés {a}% de errores contra {b}% en los rectos.', { p: Math.round(mv.curvy * 100), a: mv.curvyBad, b: mv.straightBad }],
        'Pensá en ir en línea recta de una nota a la otra. Practicá saltos a un BPM más bajo mirando el camino del cursor, no solo el círculo.');
    }
    if (mv.side >= 0.27 && mv.side >= mv.along) {
      add('aim-control', 'baja', 'Le errás de costado en los saltos',
        ['Al tocar quedás corrido hacia un costado del salto ({s}% de un radio en promedio), tanto o más que adelante o atrás ({a}%). Suele pasar cuando el cursor va en curva o la muñeca gira.', { s: Math.round(mv.side * 100), a: Math.round(mv.along * 100) }],
        'Fijate que la mano vaya derecho hacia el círculo. Una posición de muñeca más firme ayuda.');
    }
    if (mv.overN >= 5 && mv.overshoot >= 0.04 && mv.overBad >= Math.max(10, mv.cleanBad * 2)) {
      add('aim-control', 'baja', 'Te pasás y volvés en los saltos',
        ['En {p}% de tus saltos el cursor se pasa del círculo y tiene que volver antes de tocar. En esos tenés {a}% de errores contra {b}% en el resto.', { p: Math.round(mv.overshoot * 100), a: mv.overBad, b: mv.cleanBad }],
        'Es frenar tarde: probá bajar un poco la sensibilidad o practicá saltos pensando en frenar justo en el círculo.');
    }
  }

  // Streams: golpes de más (mashing) y diferencia entre las dos teclas
  const tp = r.tapping;
  if (tp && tp.streamNotes >= 50 && tp.extraPresses >= 8 && tp.extra >= 0.1) {
    add('streams', tp.extra >= 0.2 ? 'media' : 'baja', 'Apretás de más en los streams (mashing)',
      ['En los streams hiciste {n} golpes que no fueron a ninguna nota ({p}% de las notas de stream): estás aporreando las teclas en vez de seguir el ritmo.', { n: tp.extraPresses, p: Math.round(tp.extra * 100) }],
      'Bajá el BPM hasta poder tocar cada nota una sola vez y parejo. Después subí de a poco.');
  }
  const k1 = tp?.fingers.k1, k2 = tp?.fingers.k2;
  if (k1 && k1.n >= 60 && k2.n >= 60) {
    const late = k1.mean > k2.mean ? [1, k1, k2] : [2, k2, k1];
    const loose = k1.ur > k2.ur ? [1, k1, k2] : [2, k2, k1];
    if (late[1].mean - late[2].mean >= 8) {
      add('alt', 'baja', ['Con la tecla {k} tocás más tarde en los streams', { k: late[0] }],
        ['En los streams, con la tecla {k} tocás {ms} ms más tarde que con la otra ({a} ms contra {b} ms).', { k: late[0], ms: (late[1].mean - late[2].mean).toFixed(1), a: late[1].mean.toFixed(1), b: late[2].mean.toFixed(1) }],
        'Un dedo va más lento que el otro: practicá alternar despacio prestándole atención a ese dedo.');
    } else if (loose[1].ur >= loose[2].ur * 1.3) {
      add('alt', 'baja', ['Con la tecla {k} sos más irregular en los streams', { k: loose[0] }],
        ['En los streams, con la tecla {k} tu UR es {a} y con la otra {b}.', { k: loose[0], a: Math.round(loose[1].ur), b: Math.round(loose[2].ur) }],
        'Un dedo es menos parejo que el otro: practicá alternar despacio prestándole atención a ese dedo.');
    }
  }

  const sh = r.streamHalf;
  if (sh.final.n >= 20 && sh.inicio.n >= 20 && sh.final.badRate >= sh.inicio.badRate * 1.7 && sh.final.miss + sh.final.meh >= 3) {
    add('stamina', 'alta', 'Te cansás en los streams',
      ['En la segunda mitad de los streams largos tenés {a}% de errores, contra {b}% en la primera mitad.', { a: sh.final.badRate, b: sh.inicio.badRate }],
      'Es resistencia: practicá mapas con streams largos a un BPM 10-20 menor y subí de a poco.');
  }

  const t = r.timing;
  if (Math.abs(t.meanError) >= 6) {
    add('offset', 'baja', t.meanError > 0 ? 'Tocás tarde' : 'Tocás temprano',
      [t.meanError > 0 ? 'En promedio tocás {ms} ms tarde.' : 'En promedio tocás {ms} ms temprano.', { ms: Math.abs(t.meanError).toFixed(1) }],
      'Si siempre te pasa, ajustá el offset local del mapa (Alt + o +/-) o el offset global en Opciones.');
  }
  if (!drifts && sh.final.n + sh.inicio.n >= 10 && t.streamMeanError - t.meanError >= 8) {
    add('stream-speed', 'media', 'Llegás tarde en los streams',
      ['En los streams largos tocás {a} ms tarde (en el resto: {b} ms). Te cuesta mantener la velocidad.', { a: t.streamMeanError.toFixed(1), b: t.meanError.toFixed(1) }],
      'Practicá streams a menor BPM con metrónomo mental: buscá tocar parejo, no rápido.');
  }

  // ---- Partidas limpias: timing por patrón, UR a lo largo del tiempo y dónde caen los 100 ----
  // (con pocos misses lo de arriba casi no dice nada; esto sí: dónde perdés precisión)
  const has = (id) => out.some((f) => f.id === id);
  const KIND_ID = { 'salto grande': 'big-jumps', salto: 'jumps', burst: 'bursts', 'stream largo': 'streams' };
  const KIND_NAME = { 'salto grande': 'los saltos grandes', salto: 'los saltos', burst: 'los bursts', 'stream largo': 'los streams largos' };
  const ms = (v) => Math.abs(v).toFixed(1);

  // Temprano / tarde en un tipo de patrón, comparado con el resto del mapa (los 2 más marcados).
  const shifted = Object.entries(t.byKind)
    .filter(([, g]) => g.n >= 20 && g.rest.n >= 20 && Math.abs(g.mean - g.rest.mean) >= (g.n >= 40 ? 5 : 7))
    .sort((a, b) => Math.abs(b[1].mean - b[1].rest.mean) - Math.abs(a[1].mean - a[1].rest.mean)).slice(0, 2);
  for (const [kind, g] of shifted) {
    const early = g.mean < g.rest.mean, isJump = kind.startsWith('salto');
    if (!early && kind === 'stream largo' && has('stream-speed')) continue; // ya está dicho arriba
    if (drifts && (kind === 'stream largo' || kind === 'burst')) continue; // el promedio engaña: te corrés dentro de cada stream
    add(KIND_ID[kind], Math.abs(g.mean - g.rest.mean) >= 12 ? 'media' : 'baja',
      [early ? 'Tocás temprano en {k}' : 'Tocás tarde en {k}', { k: KIND_NAME[kind] }],
      [early ? 'En {k} tocás {d} ms antes que en el resto del mapa (error promedio {a} ms contra {b} ms; negativo = temprano).' : 'En {k} tocás {d} ms después que en el resto del mapa (error promedio {a} ms contra {b} ms; positivo = tarde).',
        { k: KIND_NAME[kind], d: ms(g.mean - g.rest.mean), a: g.mean.toFixed(1), b: g.rest.mean.toFixed(1) }],
      isJump
        ? (early ? 'Te apurás a tocar apenas llegás al círculo: guiate por el ritmo de la canción, no por la llegada del cursor.' : 'Llegás justo a los círculos: practicá saltos a menos BPM para que el cursor llegue antes que el golpe.')
        : (early ? 'Te apurás (rushing): practicá a un BPM un poco menor contando el ritmo, buscá tocar parejo.' : 'Te quedás atrás del ritmo: practicá a un BPM un poco menor hasta que salgan a tiempo.'));
  }

  // UR más alto en un tipo de patrón (el más marcado).
  const shaky = Object.entries(t.byKind)
    .filter(([, g]) => g.n >= 25 && g.rest.n >= 25 && g.ur >= g.rest.ur * 1.3 && g.ur - g.rest.ur >= 25)
    .sort((a, b) => b[1].ur / b[1].rest.ur - a[1].ur / a[1].rest.ur)[0];
  if (shaky && !(drifts && (shaky[0] === 'stream largo' || shaky[0] === 'burst'))) {
    const [kind, g] = shaky;
    add(KIND_ID[kind], 'media', ['Tu timing es más irregular en {k}', { k: KIND_NAME[kind] }],
      ['Tu UR en {k} es {a}, contra {b} en el resto del mapa (más bajo = más parejo).', { k: KIND_NAME[kind], a: g.ur.toFixed(0), b: g.rest.ur.toFixed(0) }],
      ['Practicá {k} a un BPM un poco más bajo buscando tocar parejo, no rápido.', { k: KIND_NAME[kind] }]);
  }

  // UR que sube dentro de los streams largos (aunque no falles notas).
  const [s1, s2] = t.streamHalves;
  if (!has('stamina') && s1.n >= 30 && s2.n >= 30 && s2.ur >= s1.ur * 1.2 && s2.ur - s1.ur >= 20) {
    add('stamina', 'media', 'Tu UR sube en la segunda mitad de los streams',
      ['En la primera mitad de los streams largos tu UR es {a}; en la segunda, {b}. Las notas salen, pero cada vez menos parejas.', { a: s1.ur.toFixed(0), b: s2.ur.toFixed(0) }],
      'Es resistencia: practicá streams largos a un BPM un poco menor hasta que el UR se mantenga.');
  }

  // UR que sube a lo largo del mapa.
  const [h1, h2] = t.halves;
  if (!has('endurance') && h1.n >= 60 && h2.n >= 60 && h2.ur >= h1.ur * 1.15 && h2.ur - h1.ur >= 15) {
    add('endurance', 'baja', 'Tu timing empeora en la segunda mitad del mapa',
      ['Tu UR es {a} en la primera mitad y {b} en la segunda.', { a: h1.ur.toFixed(0), b: h2.ur.toFixed(0) }],
      'Puede ser cansancio, concentración o que la segunda mitad sea más difícil: jugar mapas más largos ayuda.');
  }

  // Dónde caen los 100/50: un tipo de patrón con muchos más de los que le tocarían.
  const mh = r.meh, totalNotes = Object.values(mh.notesByKind).reduce((a, b) => a + b, 0);
  if (mh.total >= 5) {
    const conc = Object.entries(mh.byKind).filter(([k]) => KIND_ID[k] && !has(KIND_ID[k]))
      .map(([k, n]) => ({ k, n, share: n / mh.total, notes: (mh.notesByKind[k] || 0) / Math.max(1, totalNotes) }))
      .filter((x) => x.n >= 3 && x.share >= 0.4 && x.share >= x.notes * 2).sort((a, b) => b.share - a.share)[0];
    if (conc) {
      add(KIND_ID[conc.k], 'media', ['Muchos de tus 100 están en {k}', { k: KIND_NAME[conc.k] }],
        ['{a} de tus {n} 100/50 fueron en {k}, que son solo el {p}% de las notas del mapa.', { a: conc.n, n: mh.total, k: KIND_NAME[conc.k], p: Math.round(conc.notes * 100) }],
        ['Para subir la precisión, el lugar donde más rinde practicar es {k}.', { k: KIND_NAME[conc.k] }]);
    }
    // ¿Los 100 son por tocar temprano o tarde?
    const timed = mh.early + mh.late;
    if (!has('offset') && timed >= 6 && Math.max(mh.early, mh.late) / timed >= 0.7) {
      const early = mh.early > mh.late;
      add('timing-100', 'baja', early ? 'Tus 100 son casi todos por tocar temprano' : 'Tus 100 son casi todos por tocar tarde',
        [early ? '{a} de tus {n} 100/50 fueron por tocar antes de tiempo.' : '{a} de tus {n} 100/50 fueron por tocar después de tiempo.', { a: Math.max(mh.early, mh.late), n: timed }],
        early ? 'Esperá un poquito más el golpe, sobre todo en las partes que te emocionan.' : 'Anticipá un poquito el golpe; si te pasa en todos los mapas, probá ajustar el offset.');
    }
  }

  const sliders = r.objects.filter((o) => o.slider).length;
  if (r.simulated.sliderBreaks >= Math.max(3, sliders * 0.02)) {
    add('sliders', 'media', 'Rompés sliders',
      ['Se detectaron {n} sliders rotos (soltás la tecla antes o el cursor se sale del slider).', { n: r.simulated.sliderBreaks }],
      'Mantené apretada la tecla hasta el final del slider y seguí la bolita: practicá mapas con muchos sliders rápidos.');
  }

  const mk = r.missKinds;
  const nm = r.simulated.misses;
  if (nm >= 4 && (mk.aim || 0) / nm >= 0.6) {
    add('aim-misses', 'info', 'La mayoría de tus misses son de aim',
      ['{a} de {n} misses fueron tocando a tiempo pero con el cursor fuera del círculo.', { a: mk.aim, n: nm }], null);
  } else if (nm >= 4 && (mk['sin tocar'] || 0) / nm >= 0.5) {
    add('rhythm-misses', 'info', 'Muchos misses sin tocar',
      ['{a} de {n} misses fueron notas que no tocaste: suele pasar al perder el ritmo o desincronizar las teclas.', { a: mk['sin tocar'], n: nm }], null);
  }

  // Nervios: pocos cortes de combo, en partes tranquilas, mientras lo difícil salió bien. No es técnica.
  const nv = r.nerves, clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
  if (nv && nv.breaks >= 1 && nv.breaks <= 6 && nv.easyBreaks.length / nv.breaks >= 0.5 && nv.hardN >= 30 && nv.hardBadRate <= Math.max(2, base)) {
    const only = nv.easyBreaks.length === nv.breaks;
    add('nerves', only && nv.breaks <= 3 ? 'alta' : 'media', 'Cortaste el combo en partes tranquilas',
      [only ? 'Tus {n} cortes de combo fueron en partes lentas del mapa ({times}), y las partes más difíciles te salieron bien ({h}% de errores).'
        : '{a} de tus {n} cortes de combo fueron en partes lentas del mapa ({times}), y las partes más difíciles te salieron bien ({h}% de errores).',
      { a: nv.easyBreaks.length, n: nv.breaks, times: nv.easyBreaks.slice(0, 3).map((b) => clock(b.t)).join(', '), h: nv.hardBadRate }],
      'No parece falta de técnica sino nervios o desconcentración: en las partes lentas respirá, no aflojes la tecla en los sliders y seguí el ritmo con la cabeza. Jugar mapas largos ayuda a acostumbrarse a la presión.');
  }
  if (nv?.choke && r.score.fullyPlayed) { // en un fail/quit, "cerca del final" no tiene sentido
    add('choke', 'media', 'Se te cortó el combo cerca del final',
      [nv.choke.slider ? 'Ibas con {c}x y se cortó por un slider a los {t} ({p}% del mapa).' : 'Ibas con {c}x y se cortó a los {t} ({p}% del mapa).',
        { c: nv.choke.combo, t: clock(nv.choke.t), p: nv.choke.at }],
      'Es lo más común cuando un mapa ya te sale: la cabeza se adelanta al "lo voy a pasar". Practicá terminar mapas largos y jugá las partes del final con la misma calma que el principio.');
  }

  const q = r.quarters;
  if (q[3].n >= 20 && q[3].badRate >= Math.max(1, mean(q.slice(0, 3).map((g) => g.badRate))) * 1.8 && q[3].miss + q[3].meh >= 4) {
    add('endurance', 'baja', 'Empeorás al final del mapa',
      ['En el último cuarto tenés {rate}% de errores, bastante más que en el resto.', { rate: q[3].badRate }],
      'Puede ser cansancio o nervios: jugar mapas más largos ayuda con las dos cosas.');
  }

  const order = { alta: 0, media: 1, baja: 2, info: 3 };
  return out.sort((a, b) => order[a.severity] - order[b.severity]);
}

// Vector simple de debilidades (0 a 1) para recomendar mapas después.
function weaknessProfile(r) {
  const k = r.byKind;
  const rel = (g) => (g.n >= 8 ? g.badRate : 0);
  const total = Math.max(1, ...Object.values(k).map(rel));
  return {
    jumps: Math.max(rel(k.salto), rel(k['salto grande'])) / total,
    streams: rel(k['stream largo']) / total,
    bursts: rel(k.burst) / total,
    sliders: Math.min(1, r.simulated.sliderBreaks / 10),
    stamina: r.streamHalf.final.n >= 10 ? Math.min(1, Math.max(0, (r.streamHalf.final.badRate - r.streamHalf.inicio.badRate) / 20)) : 0,
  };
}


