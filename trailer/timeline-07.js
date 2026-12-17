// Tiempos del trailer de la actualización 0.6 → 0.7 (comp-07.html y music.mjs con CUT=07).
// 128 BPM, 4 tiempos por compás; cada corte cae en un bombo.
export const BPM = 128;
export const BEAT = 60 / BPM;
export const BAR = BEAT * 4;

// Escenas en compases [desde, hasta)
export const SCENES = [
  { id: 'hook', from: 0, to: 2 },
  { id: 'title', from: 2, to: 4 },
  { id: 'progress', from: 4, to: 7 },
  { id: 'compare', from: 7, to: 11 },
  { id: 'plan', from: 11, to: 14 },
  { id: 'attempts', from: 14, to: 16 },
  { id: 'newweek', from: 16, to: 18 },
  { id: 'start', from: 18, to: 20 },
  { id: 'quick', from: 20, to: 22 },
  { id: 'outro', from: 22, to: 24 },
].map((s) => ({ ...s, t0: s.from * BAR, t1: s.to * BAR }));

// "Rápidas": tres cortes dentro de la escena, en tiempos (3 + 3 + 2)
export const QUICK = [0, 3, 6];

// Gancho: la pregunta entra palabra por palabra; una nota por palabra
export const HOOK_WORDS = [
  { t: 0.2, text: 'Are you', note: 69 },
  { t: 0.62, text: 'actually', note: 72 },
  { t: 1.2, text: 'getting', note: 74 },
  { t: 1.65, text: 'BETTER?', note: 79, big: true },
];

// Título: cada letra del nombre hace "pop" en una corchea
export const TITLE_POPS = 'osu!sensei'.split('').map((ch, k) => ({ t: 2 * BAR + BEAT * 0.5 + k * BEAT / 2, ch, note: [69, 72, 76, 79, 81, 79, 76, 81, 84, 88][k] }));

export const FINAL_HIT = 23 * BAR + 2 * BEAT;
export const MUSIC = { grooveFrom: 4, arpFrom: 4, cutsFrom: 2, impactBar: 2, finalHit: FINAL_HIT };

export const DURATION = SCENES.at(-1).t1 + 0.6;
