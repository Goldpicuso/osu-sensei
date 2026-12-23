// Renderiza el trailer: abre comp.html sin ventana, saca cada cuadro y lo pasa a ffmpeg; después suma la música.
// Uso: node render.mjs v           → osu-sensei-trailer-vertical.mp4  (1080x1920, TikTok)
//      node render.mjs h           → osu-sensei-trailer-16x9.mp4          (1920x1080, Reddit/Discord/GitHub)
//      node render.mjs v stills 1.2 5 9.8   → shots/still-v-<t>.jpg (cuadros sueltos para revisar)
//      CUT=06 node render.mjs v|h           → el trailer de la actualización 0.4 → 0.6 (comp-06.html); CUT=07 → 0.6 → 0.7; CUT=09 → 0.7 → 0.9
//                                             → osu-sensei-0.6-update-vertical.mp4 / -16x9.mp4
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawn, execFileSync } from 'node:child_process';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const O = process.argv[2] || 'v';
const MODE = process.argv[3] || 'video';
const FPS = 30;
const CUT = process.env.CUT || '';
const COMP = CUT ? `comp-${CUT}.html` : 'comp.html';
const REC = `rec${CUT}/${O}`;
const NAME = CUT ? `osu-sensei-0.${Number(CUT)}-update` : 'osu-sensei-trailer'; // CUT=06 → osu-sensei-0.6-update
const MUSIC = `out/music${CUT}-${O}.wav`;
const [W, H] = O === 'v' ? [1080, 1920] : [1920, 1080];
const ROOT = fileURLToPath(new URL('..', import.meta.url)); // carpeta del proyecto (para ../web/logo.svg)
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.png': 'image/png' };

const server = createServer(async (req, res) => {
  const p = normalize(join(ROOT, decodeURIComponent(req.url.split('?')[0])));
  if (!p.startsWith(normalize(ROOT))) { res.writeHead(403).end(); return; }
  let body; try { body = await readFile(p); } catch { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }).end(body);
}).listen(0);
const port = server.address().port;

const browser = await chromium.launch({ executablePath: CHROME, args: ['--disable-gpu'] }); // sin la placa de video: capturas mucho más rápidas
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.error('error en comp.html:', e.message));
await page.goto(`http://localhost:${port}/trailer/${COMP}?o=${O}&t=0`);
await page.waitForFunction(() => window.READY === true, null, { timeout: 60000 });
const DURATION = await page.evaluate(() => window.DURATION);
await mkdir('out', { recursive: true }); await mkdir('shots', { recursive: true });

if (MODE === 'stills') {
  for (const t of process.argv.slice(4).map(Number)) {
    await page.evaluate((t) => window.renderAt(t), t);
    await page.screenshot({ path: `shots/still${CUT}-${O}-${t}.jpg`, type: 'jpeg', quality: 90 });
  }
} else if (MODE === 'tail') {
  // Rehace solo el final (desde el segundo dado) y lo pega al video que ya estaba, con la misma música.
  // Uso: node render.mjs h tail 41   (sirve si solo cambió algo del final, por ejemplo el link del Discord)
  const i0 = Math.round(Number(process.argv[4] || 41) * FPS);
  const n = Math.round(DURATION * FPS);
  const tail = `out/_tail${CUT}-${O}.mp4`, silent = `out/_video${CUT}-${O}.mp4`, joined = `out/_joined${CUT}-${O}.mp4`;
  const ff = spawn('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', tail], { stdio: ['pipe', 'inherit', 'inherit'] });
  for (let i = i0; i < n; i++) {
    await page.evaluate((t) => window.renderAt(t), i / FPS);
    const buf = await page.screenshot({ type: 'jpeg', quality: 95 });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  await new Promise((r) => ff.on('close', r));
  // toques: los de antes del corte quedan, los de después salen de este render; la música se vuelve a generar
  const from = i0 / FPS;
  const oldTaps = JSON.parse(await readFile(`${REC}/taps.json`, 'utf8')).filter((t) => t < from);
  const newTaps = await page.evaluate((from) => [...new Set(window.TAPS)].filter((t) => t >= from), from);
  await writeFile(`${REC}/taps.json`, JSON.stringify([...oldTaps, ...newTaps].sort((a, b) => a - b)));
  execFileSync('node', ['music.mjs', O], { stdio: 'inherit', env: { ...process.env, CUT } });
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', silent, '-i', tail, '-filter_complex',
    `[0:v]trim=end_frame=${i0},setpts=PTS-STARTPTS[a];[1:v]setpts=PTS-STARTPTS[b];[a][b]concat=n=2:v=1[v]`, '-map', '[v]',
    '-r', String(FPS), '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', joined], { stdio: 'inherit' });
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', joined, '-c', 'copy', silent], { stdio: 'inherit' });
  const final = `${NAME}-${O === 'v' ? 'vertical' : '16x9'}.mp4`;
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', silent, '-i', MUSIC,
    '-filter:a', 'loudnorm=I=-14:TP=-1.5:LRA=9,afade=t=out:st=' + (DURATION - 0.8).toFixed(2) + ':d=0.8',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest', '-movflags', '+faststart', final], { stdio: 'inherit' });
  console.log(`listo: ${final}`);
} else {
  const silent = `out/_video${CUT}-${O}.mp4`;
  const ff = spawn('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', silent], { stdio: ['pipe', 'inherit', 'inherit'] });
  const n = Math.round(DURATION * FPS);
  const t0 = Date.now();
  for (let i = 0; i < n; i++) {
    await page.evaluate((t) => window.renderAt(t), i / FPS);
    const buf = await page.screenshot({ type: 'jpeg', quality: 95 });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    if (i % 150 === 0) console.log(`cuadro ${i}/${n} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  }
  ff.stdin.end();
  await new Promise((r) => ff.on('close', r));
  // toques para la música
  const taps = await page.evaluate(() => [...new Set(window.TAPS)].sort((a, b) => a - b));
  await writeFile(`${REC}/taps.json`, JSON.stringify(taps));
  execFileSync('node', ['music.mjs', O], { stdio: 'inherit', env: { ...process.env, CUT } });
  const final = `${NAME}-${O === 'v' ? 'vertical' : '16x9'}.mp4`;
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', silent, '-i', MUSIC,
    '-filter:a', 'loudnorm=I=-14:TP=-1.5:LRA=9,afade=t=out:st=' + (DURATION - 0.8).toFixed(2) + ':d=0.8',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest', '-movflags', '+faststart', final], { stdio: 'inherit' });
  console.log(`listo: ${final}`);
}
await browser.close();
server.close();
