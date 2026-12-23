// Música del trailer, sintetizada desde cero con código (sin samples ni canciones de nadie).
// 128 BPM, La menor (Am – F – C – G). Sigue las escenas de timeline.js y suma un "tic" en cada toque
// de la página (lista en rec/<v|h>/taps.json, la escribe render.mjs).
// Uso: node music.mjs [v|h]  → out/music-<v|h>.wav
//      CUT=06 node music.mjs v  → la del trailer de la actualización (timeline-06.js) → out/music06-v.wav
import { writeFileSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
const CUT = process.env.CUT || '';
const TL = await import(CUT ? `./timeline-${CUT}.js` : './timeline.js');
const { BEAT, BAR, SCENES, DURATION, HOOK_WORDS } = TL;

const O = process.argv[2] || 'v';
const SR = 44100;
const N = Math.ceil((DURATION + 1.5) * SR);
const L = new Float32Array(N), R = new Float32Array(N);
const REC = `rec${CUT}/${O}`;
const taps = existsSync(`${REC}/taps.json`) ? JSON.parse(readFileSync(`${REC}/taps.json`, 'utf8')) : [];

// ---------- utilidades ----------
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
const put = (i, l, r = l) => { if (i >= 0 && i < N) { L[i] += l; R[i] += r; } };
const bt = (bar, beat = 0) => bar * BAR + beat * BEAT; // segundos
function polySaw(phase, dt) { // diente de sierra con menos aliasing
  let v = 2 * phase - 1;
  if (phase < dt) { const t = phase / dt; v -= t + t - t * t - 1; } else if (phase > 1 - dt) { const t = (phase - 1) / dt; v -= t * t + t + t + 1; }
  return v;
}

// ---------- instrumentos ----------
function kick(t, amp = 1) {
  const s0 = Math.floor(t * SR);
  let ph = 0;
  for (let i = 0; i < SR * 0.45; i++) {
    const x = i / SR;
    const f = 48 + 120 * Math.exp(-x * 28);
    ph += f / SR;
    const env = Math.exp(-x * 7.5) * (x < 0.002 ? x / 0.002 : 1);
    const click = i < 90 ? rnd() * 0.25 * (1 - i / 90) : 0;
    const v = (Math.sin(2 * Math.PI * ph) * env + click) * 0.9 * amp;
    put(s0 + i, v);
  }
}
function noiseHit(t, { dur = 0.15, amp = 0.3, hp = 0.6, decay = 25, pan = 0, tone = 0 }) {
  const s0 = Math.floor(t * SR);
  let lp = 0, ph = 0;
  for (let i = 0; i < SR * dur; i++) {
    const x = i / SR;
    const n = rnd();
    lp += (n - lp) * (1 - hp);
    ph += 190 / SR;
    const v = ((n - lp) + (tone ? Math.sin(2 * Math.PI * ph) * tone * Math.exp(-x * 40) : 0)) * Math.exp(-x * decay) * amp;
    put(s0 + i, v * (1 - pan) , v * (1 + pan));
  }
}
const clap = (t, a = 1) => { for (const d of [0, 0.011, 0.023]) noiseHit(t + d, { dur: 0.22, amp: 0.22 * a, hp: 0.35, decay: d ? 60 : 18, tone: 0.5 }); };
const hat = (t, a = 1, pan = 0) => noiseHit(t, { dur: 0.06, amp: 0.11 * a, hp: 0.05, decay: 70, pan });
function crash(t, amp = 0.35) { noiseHit(t, { dur: 2.2, amp, hp: 0.12, decay: 2.2, pan: 0 }); noiseHit(t, { dur: 1.8, amp: amp * 0.6, hp: 0.12, decay: 2.6, pan: 0.5 }); }
function sub(t, dur, amp = 0.5) { // golpe grave del impacto
  const s0 = Math.floor(t * SR);
  for (let i = 0; i < SR * dur; i++) { const x = i / SR; put(s0 + i, Math.sin(2 * Math.PI * (38 + 30 * Math.exp(-x * 6)) * x) * Math.exp(-x * 2.2) * amp); }
}
function riser(t0, t1, amp = 0.25) { // ruido que sube antes de un corte
  const a = Math.floor(t0 * SR), b = Math.floor(t1 * SR);
  let lp = 0, lp2 = 0;
  for (let i = a; i < b; i++) {
    const k = (i - a) / (b - a);
    const cut = 0.02 + 0.5 * k * k;
    const n = rnd(); lp += (n - lp) * cut; lp2 += (lp - lp2) * cut;
    const v = (lp - lp2 * 0.5) * amp * k * k;
    put(i, v * (1 - 0.6 * Math.sin(k * 20)), v * (1 + 0.6 * Math.sin(k * 20)));
  }
}
function whoosh(t, amp = 0.18) { riser(t - BEAT * 1.0, t, amp); }
function tick(t, amp = 0.16) { // "tic" de un toque en la pantalla
  const s0 = Math.floor(t * SR);
  for (let i = 0; i < SR * 0.05; i++) { const x = i / SR; put(s0 + i, Math.sin(2 * Math.PI * 1750 * x) * Math.exp(-x * 120) * amp + Math.sin(2 * Math.PI * 880 * x) * Math.exp(-x * 90) * amp * 0.5); }
}
function pop(t, note, amp = 0.2) { // nota corta para las palabras del principio
  const s0 = Math.floor(t * SR), f = midi(note);
  for (let i = 0; i < SR * 0.35; i++) { const x = i / SR; const e = Math.exp(-x * 9); put(s0 + i, (Math.sin(2 * Math.PI * f * x) + 0.3 * Math.sin(4 * Math.PI * f * x)) * e * amp); }
}

// Acordes (uno por compás): Am F C G
const CHORDS = TL.MUSIC?.chords ?? [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
const ROOTS = TL.MUSIC?.roots ?? [45, 41, 48, 43];
const chordAt = (bar) => CHORDS[((bar % 4) + 4) % 4];

// Bombo para el "sidechain" (el pad respira con el bombo)
const kicks = [];
const OUT = SCENES.find((s) => s.id === 'outro').from; // compás donde empieza el final
// partes del arreglo (el trailer de la actualización trae las suyas en timeline-06.js)
const M = { grooveFrom: 3, arpFrom: 5, cutsFrom: 3, impactBar: 2, finalHit: bt(OUT + 2), ...(TL.MUSIC ?? {}) };
const GROOVE = [M.grooveFrom, OUT]; // compases con ritmo completo
const quiet = (bar) => !!M.breaks?.includes(bar); // compases sin batería ni bajo
const lastKickBefore = (t) => { let k = -9; for (const x of kicks) { if (x <= t) k = x; else break; } return k; };

// ---------- arreglo ----------
const totalBars = Math.ceil(DURATION / BAR);
for (let bar = 0; bar < totalBars; bar++) {
  const groove = bar >= GROOVE[0] && bar < GROOVE[1] && !quiet(bar);
  const outro = bar >= GROOVE[1];
  for (let b = 0; b < 4; b++) {
    const t = bt(bar, b);
    if (t > DURATION - 0.3) continue;
    if (groove || (outro && t < M.finalHit - 0.01)) { kicks.push(t); kick(t, outro ? 0.75 : 1); }
    if (bar < M.impactBar && (b === 0 || b === 2)) { kicks.push(t); kick(t, 0.45); } // latido del gancho
    if (groove && (b === 1 || b === 3)) clap(t, bar >= M.arpFrom ? 1 : 0.7);
    if (groove) { hat(t + BEAT / 2, 1, 0.2); if (bar >= M.arpFrom) { hat(t + BEAT / 4, 0.35, -0.3); hat(t + BEAT * 3 / 4, 0.35, -0.3); } }
  }
}
kicks.sort((a, b) => a - b);

// Pad: 3 sierras desafinadas por nota, filtro que se abre, respira con el bombo
{
  const voices = [];
  for (let bar = 0; bar < totalBars; bar++) for (const n of chordAt(bar)) for (const det of [-0.11, 0, 0.12]) voices.push({ bar, f: midi(n + 12) * Math.pow(2, det / 12), pan: det * 5 });
  const lpL = { v: 0 }, lpR = { v: 0 };
  const phases = new Map();
  for (let i = 0; i < Math.min(N, Math.floor((DURATION + 1.2) * SR)); i++) {
    const t = i / SR, bar = Math.floor(t / BAR);
    let l = 0, r = 0;
    for (const n of chordAt(bar)) for (const det of [-0.11, 0, 0.12]) {
      const key = n * 10 + det; const f = midi(n + 12) * Math.pow(2, det / 12);
      const p = ((phases.get(key) ?? Math.abs(rnd())) + f / SR) % 1; phases.set(key, p);
      const v = polySaw(p, f / SR);
      l += v * (1 - det * 4); r += v * (1 + det * 4);
    }
    // filtro: cerrado en el gancho, se abre en el logo; un poco más cerrado en el final
    const IB = bt(M.impactBar);
    const open = t < IB ? 0.015 + 0.05 * (t / IB) ** 2 : t < bt(OUT) ? 0.11 : 0.11 - 0.08 * Math.min(1, (t - bt(OUT)) / (BAR * 3));
    lpL.v += (l - lpL.v) * open; lpR.v += (r - lpR.v) * open;
    const since = t - lastKickBefore(t);
    const duck = t >= bt(M.grooveFrom) ? 1 - 0.7 * Math.exp(-since / 0.11) : 1;
    const fadeEnd = Math.min(1, Math.max(0, (DURATION + 1.2 - t) / 1.4));
    const amp = 0.055 * duck * fadeEnd * (t < IB ? 0.5 + 0.5 * t / IB : 1);
    L[i] += lpL.v * amp; R[i] += lpR.v * amp;
  }
}

// Bajo: corcheas a contratiempo
for (let bar = GROOVE[0]; bar < GROOVE[1]; bar++) {
  if (quiet(bar)) continue;
  const root = ROOTS[bar % 4];
  for (let k = 0; k < 4; k++) {
    const t = bt(bar, k) + BEAT / 2, s0 = Math.floor(t * SR), f = midi(root);
    let p = 0, lp = 0;
    for (let i = 0; i < SR * BEAT * 0.45; i++) { p = (p + f / SR) % 1; lp += (polySaw(p, f / SR) - lp) * 0.08; const x = i / SR; put(s0 + i, lp * 0.32 * Math.min(1, x * 300) * Math.exp(-x * 4)); }
  }
}

// Arpegio en semicorcheas con eco (desde el visor)
{
  const echo = [];
  for (let bar = M.arpFrom; bar < Math.ceil(M.finalHit / BAR); bar++) {
    const ch = chordAt(bar), pat = [0, 1, 2, 1, 2, 0, 1, 2, 0, 2, 1, 2, 0, 1, 2, 1];
    for (let k = 0; k < 16; k++) {
      const t = bt(bar) + k * BEAT / 4; if (t > DURATION - 0.5 || t >= M.finalHit) break;
      const n = ch[pat[k]] + 24 + (k % 8 === 7 ? 12 : 0), f = midi(n), s0 = Math.floor(t * SR);
      const a = (k % 4 === 0 ? 0.09 : 0.06) * (bar >= OUT ? 0.8 : 1);
      let p = 0, lp = 0;
      for (let i = 0; i < SR * 0.16; i++) { p = (p + f / SR) % 1; const sq = p < 0.5 ? 1 : -1; lp += (sq - lp) * 0.25; const x = i / SR; const v = lp * Math.exp(-x * 22) * a; put(s0 + i, v * 0.8, v * 1.2); echo.push([s0 + i, v]); }
    }
  }
  const d = Math.floor(BEAT * 0.75 * SR); // eco de corchea con puntillo, de lado a lado
  for (const [i, v] of echo) { put(i + d, v * 0.35, 0); put(i + 2 * d, 0, v * 0.2); }
}

// Melodía (si el trailer trae una): onda suave con un poco de vibrato y eco
for (const [a, b] of M.leadBars ?? []) for (let bar = a; bar < b; bar++) {
  if (quiet(bar)) continue;
  for (const [n, beat, len] of M.lead[bar % M.lead.length]) {
    const f = midi(n), s0 = Math.floor(bt(bar, beat) * SR), dur = len * BEAT * 0.95, d = Math.floor(BEAT * 0.75 * SR);
    let p = 0;
    for (let i = 0; i < SR * (dur + 0.12); i++) {
      const x = i / SR; p = (p + (f * (1 + 0.004 * Math.sin(2 * Math.PI * 5.5 * x) * Math.min(1, x * 4))) / SR) % 1;
      const env = Math.min(1, x * 120) * (x < dur ? 0.55 + 0.45 * Math.exp(-x * 6) : Math.max(0, 1 - (x - dur) / 0.12) * 0.55);
      const v = (Math.sin(2 * Math.PI * p) + 0.35 * Math.sin(4 * Math.PI * p) + 0.18 * Math.sin(6 * Math.PI * p)) * env * 0.085;
      put(s0 + i, v * 1.05, v * 0.95); put(s0 + i + d, v * 0.28, v * 0.12); put(s0 + i + 2 * d, v * 0.06, v * 0.16);
    }
  }
}

// Efectos de la historia
const sc = Object.fromEntries(SCENES.map((s) => [s.id, s]));
// gancho: notas en cada palabra (las mismas marcas que comp.html)
for (const w of HOOK_WORDS) pop(w.t, w.note, w.big ? 0.2 : 0.13);
riser(bt(M.impactBar - 1), bt(M.impactBar), 0.3);
// impacto con el logo
crash(bt(M.impactBar), 0.4); sub(bt(M.impactBar), 1.6, 0.55); kick(bt(M.impactBar), 1.1);
// título que se arma letra por letra (trailer de la actualización)
for (const p of TL.TITLE_POPS ?? []) pop(p.t, p.note, 0.11);
// cortes de escena
for (const s of SCENES.slice(M.cutsFrom)) { if (s.from === M.impactBar) continue; whoosh(s.t0, 0.14); crash(s.t0, 0.12); }
// cortes rápidos dentro de una escena
if (TL.QUICK && sc.quick) for (const b of TL.QUICK.slice(1)) { whoosh(sc.quick.t0 + b * BEAT, 0.1); crash(sc.quick.t0 + b * BEAT, 0.08); }
crash(sc.outro.t0, 0.3); sub(sc.outro.t0, 1.2, 0.35);
// final
crash(M.finalHit, 0.25); kick(M.finalHit, 0.9); sub(M.finalHit, 1.5, 0.4);
// toques
for (const t of taps) tick(t);

// ---------- mezcla y archivo ----------
let peak = 0; for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
const g = 0.9 / peak;
const sat = (x) => Math.tanh(x * 1.15) / Math.tanh(1.15);
const out = Buffer.alloc(44 + N * 4);
out.write('RIFF', 0); out.writeUInt32LE(36 + N * 4, 4); out.write('WAVE', 8); out.write('fmt ', 12);
out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22); out.writeUInt32LE(SR, 24);
out.writeUInt32LE(SR * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sat(L[i] * g))) * 32000), 44 + i * 4);
  out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sat(R[i] * g))) * 32000), 46 + i * 4);
}
mkdirSync('out', { recursive: true });
writeFileSync(`out/music${CUT}-${O}.wav`, out);
console.log(`out/music${CUT}-${O}.wav: ${(N / SR).toFixed(1)} s, ${taps.length} toques`);
