// Empaqueta src/ para el navegador → web/lib.js (window.CoachLib).
// rosu-pp-js viene compilado para Node (lee su .wasm con fs). Acá le damos versiones de navegador
// de fs / path / util: el .wasm queda embebido en el paquete y se lee de memoria.
import { build } from 'esbuild';

const nodeShims = {
  name: 'node-shims',
  setup(b) {
    // rosu-pp (pp y estrellas) necesita WebAssembly y lo prende apenas carga. En algunas compus eso falla: sin este
    // try se caía lib.js entera ("reading 'decodeMaps'"). Así solo falta el pp y el resto anda.
    b.onResolve({ filter: /^rosu-pp-js$/ }, (a) => (a.namespace === 'shim-pp' ? null : { path: a.path, namespace: 'shim-pp' }));
    b.onLoad({ filter: /.*/, namespace: 'shim-pp' }, () => ({ resolveDir: process.cwd(), contents: `
      let r = {};
      try { r = require('rosu-pp-js'); } catch (e) { globalThis.osuSenseiNoPP = String(e); console.warn('osu!sensei: sin pp (WebAssembly no arrancó):', e); }
      export const { Beatmap, Difficulty, Performance } = r;` }));
    b.onResolve({ filter: /^(fs|path|util)$/ }, (a) => ({ path: a.path, namespace: 'shim' }));
    b.onLoad({ filter: /.*/, namespace: 'shim' }, (a) => {
      if (a.path === 'fs') return { contents: 'import w from "rosu-pp-js/rosu_pp_js_bg.wasm"; export function readFileSync() { return w; }', resolveDir: process.cwd() };
      if (a.path === 'path') return { contents: 'export function join(...p) { return p.join("/"); }' };
      return { contents: 'export const TextDecoder = globalThis.TextDecoder, TextEncoder = globalThis.TextEncoder; export function inspect(x) { return String(x); }' };
    });
  },
};

await build({
  entryPoints: ['web/src/lib.js'],
  bundle: true,
  format: 'iife',
  globalName: 'CoachLib',
  platform: 'browser',
  minify: true,
  sourcemap: true,
  outfile: 'web/lib.js',
  loader: { '.wasm': 'binary' },
  define: { __dirname: '""' },
  plugins: [nodeShims],
  logLevel: 'info',
});
