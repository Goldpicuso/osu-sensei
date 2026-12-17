# Cómo se publica osu!sensei

Todo gratis, en Cloudflare (cuenta conectada con `npx wrangler login`). No hace falta dejar la PC prendida.

| Pieza | Dirección | Config |
|---|---|---|
| La página (`dist/`) | https://osu-coach.osucoach.workers.dev | `wrangler.jsonc` (carpeta principal) |
| La API (intermediario con osu!) | https://osu-coach-api.osucoach.workers.dev | `worker/wrangler.toml` |

## Actualizar la página (por ejemplo, cuando la base de mapas creció)

```
npm run build
node tools/build-pp.js
node tools/export-site.js https://osu-coach-api.osucoach.workers.dev
npx wrangler deploy
```

**Si solo cambiaste la página** (no la base), usá `node tools/export-site.js https://osu-coach-api.osucoach.workers.dev --solo-pagina`
en vez del paso 3: deja la base que ya está publicada tal cual.

Ojo: `export-site.js` (sin `--solo-pagina`) arma la base desde `cache/`. Si tu `cache/` está atrasada respecto de lo que ya sumó
la actualización automática, esos mapas desaparecen hasta la próxima corrida automática (que los vuelve a sumar).
Para no perder nada, antes corré `node tools/fetch-ranked.js` (baja solo lo que falta).
Además, la base armada desde `cache/` sale **sin los tags de osu!** (votados por jugadores): la actualización automática
los vuelve a pedir de a poco (unos días). Por eso, para cambios de la página usá siempre `--solo-pagina`.

**Freno:** `npx wrangler deploy` corre antes `tools/check-dist.js` (`build` en `wrangler.jsonc`) y no publica si la base
de `dist/` es más vieja que la publicada o tiene más de 500 mapas menos (pasó: una `dist/` vieja pisó ~8.600 mapas
que había sumado la actualización automática). Si de verdad querés pisarla: `DEPLOY_FORCE=1 npx wrangler deploy`.
Si ya pasó, se vuelve a la versión anterior con `npx wrangler deployments list` y `npx wrangler rollback <id>`.

## Tags de osu! (votados por jugadores)

La actualización automática también pide los tags de cada set (`/api/v2/beatmapsets/{id}`, campo `top_tag_ids` de cada
dificultad) y la lista de nombres (`/api/v2/tags`). Hasta 5000 sets por corrida (`--max-tags`): primero los que nunca se
pidieron, después los que hace más de 30 días que no se actualizan. En `data/maps.json` van en la columna `tags`
(`[día, idTag, votos, …]`) y los nombres en `tagNames`.

**¿Coinciden nuestras medidas con la comunidad?** `node tools/check-skills.js` compara cada habilidad de "Por habilidad"
con los mapas votados con su tag (75%+ = coinciden). Sirve para ajustar los pesos de `FOCUS` en `src/recommend.js` a medida que hay más tags.

## La base de mapas

Tiene los mapas de osu!standard de 3.5★ para arriba (sin tope) en cuatro estados: **ranked** (incluye approved), **loved**,
**qualified** y **pending** (cada mapa guarda su `status`; la página muestra RANKED año / ✦ NUEVO / LOVED ♥ /
QUALIFIED / PENDING y en "Mapas parecidos" hay un filtro de estado, por defecto ranked + loved).
Los qualified/pending pueden cambiar: si su `.osu` cambia (otro md5) se vuelve a bajar, y si se van a
graveyard se sacan. Las recomendaciones usan solo ranked/approved/loved.

- Base completa, en tu PC: `node tools/fetch-ranked.js` (se puede cortar y retomar; guarda en `cache/`).

## Actualización automática (GitHub Actions)

Los mapas nuevos entran solos, sin la PC: `.github/workflows/update-maps.yml` corre **cada 6 horas** en
GitHub (gratis) y ejecuta `node tools/update-maps.js`, que:

1. baja la base publicada (`data/maps.json`) y los archivos de la página tal como están publicados
   (así nunca pisa la página con código viejo del repositorio),
2. pregunta a la API de osu! por los ranked de la última semana y todos los loved, qualified y pending,
3. baja los `.osu` nuevos o cambiados, calcula huella (`src/fingerprint.js`) y pp (`src/pp.js`), saca los
   que se fueron a graveyard y actualiza el estado de los que cambiaron (qualified → ranked),
4. si cambió algo, republica con `npx wrangler deploy` (hasta 4000 mapas por corrida; el resto, en la siguiente).

¿Por qué no en Cloudflare? El plan gratis de Workers da **10 ms de CPU** por ejecución (también en los
Cron Triggers) y calcular huella + pp de un mapa lleva ~40 ms; además los archivos de la página solo
cambian con un deploy. GitHub Actions es gratis (repos públicos: sin límite de minutos).

- **Correrlo a mano:** en GitHub → pestaña *Actions* → *Actualizar base de mapas* → *Run workflow*.
- **Ver si anduvo:** en la misma pestaña, cada corrida muestra cuántos mapas sumó.
- **Probarlo en tu PC** (sin publicar): `node tools/update-maps.js https://osu-coach.osucoach.workers.dev --max-new 20 --out prueba-dist`
- **Secretos que usa** (GitHub → repo → *Settings* → *Secrets and variables* → *Actions*):
  `OSU_CLIENT_ID`, `OSU_CLIENT_SECRET` (los mismos del `.env`), `CLOUDFLARE_API_TOKEN` (token de Cloudflare
  con la plantilla *Edit Cloudflare Workers*) y `CLOUDFLARE_ACCOUNT_ID`.
- Si GitHub manda un mail diciendo que desactivó el workflow (pasa en repos sin actividad por 60 días;
  el último paso del workflow intenta evitarlo), entrá a *Actions* y tocá *Enable workflow*.
- Cuando cambies código y quieras que el repositorio lo tenga: `git add -A`, `git commit -m "..."`, `git push`.
  (La página se sigue publicando desde tu PC con los pasos de arriba; el workflow solo toca `data/maps.json`.)

## Iniciar sesión con osu! y descargas

- **Iniciar sesión:** el botón "Iniciar sesión con osu!" va a `/api/login` del Worker, que manda a osu! (OAuth,
  permiso `identify`). osu! vuelve a `/api/callback`; el Worker pregunta quién sos y vuelve a la página con tu
  id, nombre y avatar, que quedan guardados en el navegador. "Tu perfil" se carga solo. No se guardan tokens.
  En la app de OAuth de osu! (osu.ppy.sh → Configuración → OAuth) la **Application Callback URL** tiene que ser
  `https://osu-coach-api.osucoach.workers.dev/api/callback`.
- **Descargas (.osz):** salen del espejo **osu.direct** (`https://osu.direct/api/d/<setId>`), sin iniciar sesión.

## Actualizar la API (si cambia worker/index.js)

```
npx wrangler deploy --config worker/wrangler.toml
```

## Servidor de repuesto (Vercel)

`backup/` es el mismo código de `worker/index.js` corriendo en Vercel (gratis, plan Hobby; otra empresa y otras
direcciones que Cloudflare). Sirve para dos cosas:

- **osu! bloquea a Cloudflare** (contesta 429/403; pasó en diciembre de 2026): el Worker manda ese pedido por el repuesto
  (`/api/relay`, protegido con la clave `RELAY_KEY`, solo hacia osu.ppy.sh) y por 10 minutos los siguientes también.
  El Worker necesita la variable `BACKUP_URL` (en `worker/wrangler.toml`) y el secreto `RELAY_KEY`.
- **Cloudflare no contesta**: la app de escritorio (`BACKUP` en `src-tauri/src/main.rs`) y la página
  (`COACH_API_BACKUP` en `config.js`) piden lo mismo al repuesto. El inicio de sesión sigue yendo solo por Cloudflare
  (osu! acepta una sola dirección de vuelta).

Publicarlo (después de cambiar `worker/index.js`): `node tools/deploy-backup.js`.
Variables en Vercel (Settings → Environment Variables): `OSU_CLIENT_ID`, `OSU_CLIENT_SECRET`, `RELAY_KEY` (la misma
que el secreto `RELAY_KEY` del Worker).

## Cambiar la clave de osu! del Worker

Poné la clave nueva en `.env` y cargala **con Node** (PowerShell agrega un salto de línea al final y osu! la rechaza):

```
node -e "const {spawnSync}=require('child_process');const e=require('fs').readFileSync('.env','utf8');for(const k of ['OSU_CLIENT_ID','OSU_CLIENT_SECRET']){const v=e.match(new RegExp('^'+k+'=(.*)$','m'))[1].trim();spawnSync('npx',['wrangler','secret','put',k,'--config','worker/wrangler.toml'],{input:v,shell:true,stdio:['pipe','inherit','inherit']})}"
```

## Probar en tu PC como si estuviera publicada

```
npx wrangler dev --config worker/wrangler.toml --port 8787    (usa worker/.dev.vars)
node tools/export-site.js http://127.0.0.1:8787
```
y en otra terminal: `STATIC=1 node tools/serve.js 5180` → http://localhost:5180

## App de escritorio (Tauri)

Muestra la misma página (`web/`) y lee sola la carpeta de osu! (`src-tauri/src/main.rs`, el equivalente de
`tools/serve.js` sin Node). Lo que no está en tu PC (perfil, base de mapas, .osu que no tenés) lo pide a la web publicada.

- Abrirla mientras se programa: `npm run app` (la primera compilación tarda unos minutos).
- Armar el instalador: `npm run app:build` → `src-tauri/target/release/bundle/nsis/`.
- Busca osu! en `settings.json` (carpeta de datos de la app), `OSU_DIR` y lugares habituales de todos los discos.
  Si no la encuentra, la página muestra un aviso para elegirla (también se cambia desde el pie de página).
- **Iniciar sesión:** abre tu navegador en `/api/login` del Worker con `return=http://127.0.0.1:<puerto>/`
  (el Worker ya acepta esa dirección); la app escucha en ese puerto, recibe el `#/perfil?login=...` y se recarga.
- **Descargas:** los ⬇ .osz los baja la app (osu.direct) y se los pasa a `osu!.exe`, que los importa.
- Los links externos (osu.ppy.sh, Discord, `osu://`) se abren en el navegador o en osu!, no dentro de la app.
- Necesita Rust (rustup) y "Desarrollo para el escritorio con C++" de Visual Studio Build Tools.

### Publicar una versión nueva de la app

1. Cambiá la versión: `npm run app:version 0.2.0` (tiene que ser mayor que la publicada), commit y `git push`.
2. En GitHub → *Actions* → **Publicar app de escritorio** → *Run workflow*. Tarda unos 15 minutos.
3. Queda en *Releases* (`app-v0.2.0`) con el instalador y `latest.json`. Las apps instaladas muestran
   "Hay una versión nueva" al abrirse, y el botón "⬇ App para Windows" de la web lleva siempre a la última.

La primera vez se publica la 0.1.0 tal cual (sin cambiar la versión).

**La llave que firma las versiones** está en `C:\Users\Dylan\.tauri\osu-coach.key` (la parte pública va en
`src-tauri/tauri.conf.json`). Guardá una copia en un lugar seguro (pendrive, Drive): **si se pierde, las apps ya
instaladas no pueden actualizarse más** (habría que reinstalar a mano). No la subas al repositorio ni la compartas.
En GitHub va como secreto `TAURI_SIGNING_PRIVATE_KEY` (Settings → Secrets and variables → Actions → New repository
secret; el valor es el contenido entero del archivo).

Probar el instalador en tu PC sin publicar: `npm run app:build` → `src-tauri/target/release/bundle/nsis/`.
