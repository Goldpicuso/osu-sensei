// Servidor de repuesto en Vercel: el mismo código que worker/index.js (se copia a _worker.js al publicar).
// Lo usa el servidor de Cloudflare cuando osu! lo bloquea (/api/relay) y la app si Cloudflare no contesta.
// Publicar: node tools/deploy-backup.js   (variables en Vercel: OSU_CLIENT_ID, OSU_CLIENT_SECRET, RELAY_KEY)
import worker from './_worker.js';
import { get } from 'node:https';

// Algunos .osu vienen con caracteres inválidos en la cabecera Content-Disposition y fetch de Node los rechaza.
const lenientGet = (url) => new Promise((ok, fail) => {
  get(url, { headers: { 'User-Agent': 'osu-coach' }, insecureHTTPParser: true }, (res) => {
    if (res.statusCode !== 200) { res.resume(); return fail(new Error(`osu ${res.statusCode}`)); }
    const parts = [];
    res.on('data', (c) => parts.push(c)).on('end', () => ok(Buffer.concat(parts).toString('utf8'))).on('error', fail);
  }).on('error', fail);
});
const env = { OSU_CLIENT_ID: process.env.OSU_CLIENT_ID, OSU_CLIENT_SECRET: process.env.OSU_CLIENT_SECRET, RELAY_KEY: process.env.RELAY_KEY, lenientGet };
export default { fetch: (req) => worker.fetch(req, env, { waitUntil() {} }) };
