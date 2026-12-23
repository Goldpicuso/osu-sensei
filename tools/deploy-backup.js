// Publica el servidor de repuesto (backup/) en Vercel con el código de worker/index.js.
// La primera vez pide iniciar sesión en Vercel y crear el proyecto (lo pregunta solo).
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { execSync } from 'node:child_process';

const at = (p) => new URL(`../${p}`, import.meta.url);
// Vercel solo recibe backup/: lo que el worker importa de src/ se copia al lado (con "_" adelante no es una ruta).
const code = await readFile(at('worker/index.js'), 'utf8');
await writeFile(at('backup/api/_worker.js'), code.replace("'../src/recentScores.js'", "'./_recentScores.js'"));
await copyFile(at('src/recentScores.js'), at('backup/api/_recentScores.js'));
if (!process.argv.includes('--solo-copiar')) execSync('npx --yes vercel deploy --prod', { cwd: at('backup/'), stdio: 'inherit' });
