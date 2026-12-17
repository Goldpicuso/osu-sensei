// Publica el servidor de repuesto (backup/) en Vercel con el código de worker/index.js.
// La primera vez pide iniciar sesión en Vercel y crear el proyecto (lo pregunta solo).
import { copyFile } from 'node:fs/promises';
import { execSync } from 'node:child_process';

await copyFile(new URL('../worker/index.js', import.meta.url), new URL('../backup/api/_worker.js', import.meta.url));
execSync('npx --yes vercel deploy --prod', { cwd: new URL('../backup/', import.meta.url), stdio: 'inherit' });
