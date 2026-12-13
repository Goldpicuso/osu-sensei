// Tiempos del trailer de la actualización 0.4 → 0.6 (comp-06.html y music.mjs con CUT=06).
// 128 BPM, 4 tiempos por compás; cada corte cae en un bombo.
export const BPM = 128;
export const BEAT = 60 / BPM;
export const BAR = BEAT * 4;

// Escenas en compases [desde, hasta)
export const SCENES = [
  { id: 'hook', from: 0, to: 2 },
  { id: 'title', from: 2, to: 4 },
  { id: 'aim', from: 4, to: 8 },
  { id: 'mash', from: 8, to: 11 },
  { id: 'bytype', from: 11, to: 14 },
  { id: 'skill', from: 14, to: 18 },
  { id: 'pp', from: 18, to: 21 },
  { id: 'quick', from: 21, to: 23 },
  { id: 'outro', from: 23, to: 25 },
].map((s) => ({ ...s, t0: s.from * BAR, t1: s.to * BAR }));

// "Rápidas": tres cortes dentro de la escena, en tiempos (3 + 3 + 2)
export const QUICK = [0, 3, 6];

// Gancho: la conclusión se escribe sola; una nota por palabra
export const HOOK_TEXT = 'Your aim curves on some jumps';
export const HOOK_TYPE = { from: 1.25, cps: 17 }; // empieza a escribirse en 1,25 s, 17 letras por segundo
export const HOOK_WORDS = (() => {
  const out = []; let i = 0;
  const notes = [69, 72, 74, 76, 74, 79];
  HOOK_TEXT.split(' ').forEach((w, k) => { out.push({ t: HOOK_TYPE.from + i / HOOK_TYPE.cps, text: w, note: notes[k % notes.length] }); i += w.length + 1; });
  return out;
})();

// Título: cada letra del nombre hace "pop" en una corchea (como tocar notas)
export const TITLE_LETTERS = 'osu!sensei'.split('');
export const TITLE_POPS = TITLE_LETTERS.map((ch, k) => ({ t: 2 * BAR + BEAT * 0.5 + k * BEAT / 2, ch, note: [69, 72, 76, 79, 81, 79, 76, 81, 84, 88][k] }));

// Último golpe (los círculos del final explotan) y música
export const FINAL_HIT = 24 * BAR + 2 * BEAT;
export const MUSIC = { grooveFrom: 4, arpFrom: 4, cutsFrom: 2, impactBar: 2, finalHit: FINAL_HIT };

export const DURATION = SCENES.at(-1).t1 + 0.6;
