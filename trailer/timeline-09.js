// Tiempos del trailer de la actualización 0.7 → 0.9 (comp-09.html y music.mjs con CUT=09).
// 128 BPM, 4 tiempos por compás; cada corte cae en un bombo.
export const BPM = 128;
export const BEAT = 60 / BPM;
export const BAR = BEAT * 4;

// Escenas en compases [desde, hasta)
let bar = 0;
export const SCENES = [
  ['hook', 2], ['title', 2], ['snpick', 2], ['sntries', 4], ['sesiones', 3], ['warm', 2], ['nivel', 2], ['plan', 3],
  ['aim', 2], ['favs', 2], ['quick', 3], ['fondo', 2], ['outro', 2],
].map(([id, n]) => { const from = bar; bar += n; return { id, from, to: bar, t0: from * BAR, t1: bar * BAR }; });
const at = (id) => SCENES.find((s) => s.id === id).from;

// "Rápidas": seis cortes de dos tiempos
export const QUICK = [0, 2, 4, 6, 8, 10];

export const HOOK_WORDS = [
  { t: 0.2, text: 'That', note: 69 }, { t: 0.45, text: 'one', note: 72 }, { t: 0.7, text: 'map', note: 76 },
  { t: 1.2, text: 'you just', note: 74 },
  { t: 1.88, text: 'CAN’T PASS', note: 81, big: true },
];
export const TITLE_POPS = 'osu!sensei'.split('').map((ch, k) => ({ t: 2 * BAR + BEAT * 0.5 + k * BEAT / 2, ch, note: [69, 72, 76, 79, 81, 79, 76, 81, 84, 88][k] }));
export const FINAL_HIT = (at('outro') + 1) * BAR + 2 * BEAT;

export const MUSIC = {
  grooveFrom: 4, arpFrom: 4, cutsFrom: 2, impactBar: 2, finalHit: FINAL_HIT,
  chords: [[53, 57, 60], [55, 59, 62], [52, 55, 59], [57, 60, 64]], roots: [41, 43, 40, 45], // Fa – Sol – Mim – Lam
  breaks: [at('warm')], // un compás sin batería: entrar en calor, tranquilo
  leadBars: [[at('sntries'), at('warm')], [at('plan'), at('outro')]],
  lead: [ // [nota, tiempo, duración] de cada compás
    [[81, 0, 1], [84, 1.5, .5], [83, 2, 1], [79, 3, 1]], [[79, 0, .5], [83, .5, .5], [86, 1, 1.5], [83, 3, 1]],
    [[83, 0, 1], [79, 1.5, .5], [76, 2, 1], [79, 3, 1]], [[81, 0, 1.5], [76, 2, .5], [79, 2.5, .5], [81, 3, 1]],
  ],
};
export const DURATION = SCENES.at(-1).t1 + 0.6;
