# Trailer de osu!sensei

- `osu-sensei-trailer-vertical.mp4`: 1080x1920, ~47 s, para TikTok (y Reels/Shorts).
- `osu-sensei-trailer-16x9.mp4`: 1920x1080, para Reddit (r/osugame), Discord y el README de GitHub.

Todo lo que se ve es la página de verdad funcionando (servidor local), grabada cuadro por cuadro,
con los títulos y transiciones dibujados con código. Textos en inglés.

## Volver a armarlo

Necesita Node, ffmpeg y Google Chrome instalados, y la web local andando (`npm start` en la carpeta del proyecto,
http://localhost:5173), con tus carpetas de osu! en `D:\osu!` (el replay y su mapa).

```
cd trailer
npm install
node record.mjs v      (graba las tomas en vertical → rec/v/, ~8 min)
node record.mjs h      (lo mismo en horizontal → rec/h/)
node render.mjs v      (arma el video vertical con música → osu-sensei-trailer-vertical.mp4)
node render.mjs h      (→ osu-sensei-trailer-16x9.mp4)
```

Para rehacer una sola toma: `node record.mjs v viewer`. Para revisar cuadros sueltos sin renderizar todo:
`node render.mjs v stills 1.5 12 30` (deja imágenes en `shots/`).

## Archivos

- `timeline.js`: tiempos de cada escena (todo va al compás de la música, 128 BPM) y las palabras del gancho.
- `record.mjs`: abre la página sin ventana, suelta el replay, toca los botones y saca una captura por cuadro.
  El reloj de la página está congelado y avanza 1/30 s entre capturas, así queda fluido y nítido.
  La canción del mapa no se carga (tiene dueño).
- `comp.html`: dibuja cada cuadro del trailer (fondo, títulos, la grabación dentro de la tarjeta, toques, cortes).
  Se puede mirar en el navegador con `comp.html?o=v&play=1` si lo servís desde la carpeta del proyecto.
- `render.mjs`: pasa los cuadros a ffmpeg, genera la música y junta todo.
- `music.mjs`: la música.

## Música y licencia

La música **no es de nadie más**: está sintetizada desde cero por `music.mjs` (osciladores y ruido, sin samples
ni canciones de osu!), así que no hay problema de derechos en TikTok, YouTube ni Reddit. Es parte del proyecto,
© 2026 GoldPicuso, igual que el resto.

## Replay usado

Goldpicuso – Foreground Eclipse – From Under Cover (Caught Up In A Love Song) [Linada's Extra], 6/12/2026, 95,36 %.
Elegido con el usuario.

## Trailer de la actualización (0.4 → 0.6)

- `osu-sensei-0.6-update-16x9.mp4` (Reddit) y `osu-sensei-0.6-update-vertical.mp4`, ~47 s, textos en inglés.
- Escenas: gancho ("Your aim curves on some jumps"), título, aim curvo, golpes de más y teclas, según el tipo de mapa,
  "Quiero practicar" con tags, "Para sumar pp", tres cortes rápidos (DT, música en el visor, chokes) y cierre.
- Archivos propios: `timeline-06.js`, `record-06.mjs` (graba en `rec06/`), `comp-06.html`. `render.mjs` y `music.mjs`
  son los mismos, con `CUT=06`.

```
node ../tools/serve.js 5173          (en otra terminal: la web local)
node record-06.mjs v                 (→ rec06/v/; tarda bastante: ~3 s por cuadro)
node record-06.mjs h
CUT=06 node render.mjs v             (→ osu-sensei-0.6-update-vertical.mp4)
CUT=06 node render.mjs h             (→ osu-sensei-0.6-update-16x9.mp4)
```

La grabación pone la página en modo app (usa la base de mapas publicada, que trae los tags votados por los jugadores)
y maneja el visor desde afuera para dibujar encima la línea recta ideal y el camino real del cursor.
Todos los datos son reales, de replays de Goldpicuso:
- Aim curvo: LeaF – Paraclete [Another] (88 %): 40 % de errores en saltos curvos contra 9 % en los rectos.
- Teclas: GALNERYUS – RAISE MY SWORD [AnimLoli's Expert]: en los streams, tecla 1 a 7,9 ms y tecla 2 a 18,9 ms (11 ms más tarde).
- Chokes y música en el visor: Atarayo – Kyokuya [Moonlight].
- Según el tipo de mapa: análisis completo de los últimos 50 replays. "Para sumar pp": perfil de Goldpicuso.

## Trailer de la actualización (0.6 → 0.7)

- `osu-sensei-0.7-update-16x9.mp4` y `osu-sensei-0.7-update-vertical.mp4`, ~46 s.
- Escenas: gancho ("Are you actually getting better?"), título, Tu progreso, Antes → Ahora (comparar dos replays),
  plan de práctica, intentos por mapa, nuevos esta semana, Empezando ("easier steps: maps coming soon!"),
  tres cortes rápidos (teclas en vivo, ruso, Windows y Linux) y cierre.
- Archivos propios: `timeline-07.js`, `record-07.mjs` (graba en `rec07/`), `comp-07.html`.

```
node record-07.mjs v                 (todas las tomas, de la página publicada → rec07/v/)
node record-07.mjs h
node record-07.mjs v attempts        (intentos por mapa: con la web local, node ../tools/serve.js 5173)
node record-07.mjs h attempts
CUT=07 node render.mjs v             (→ osu-sensei-0.7-update-vertical.mp4)
CUT=07 node render.mjs h             (→ osu-sensei-0.7-update-16x9.mp4)
```

Datos reales de Goldpicuso:
- Tu progreso y el plan: historial armado con el análisis completo de los últimos 50 replays (45 entran).
- Antes → Ahora: Pist*SMILE NonStoP!! [apoqalypse], 15/12 a las 15:15 y 15:16 (UR 164.4 → 147.9, misses 22 → 19).
- Intentos por mapa: Hoshi Syoko [Collab Expert!], 14/5 (90.5 %) y 24/5 (93.6 %). Para que el plan los cuente, la toma
  pone el reloj de la página el 25/5/2026, arma un plan con fecha 13/5 y le pone ese mapa en la primera sesión.

## Trailer de la actualización (0.7 → 0.9)

- `osu-sensei-0.9-update-16x9.mp4` y `osu-sensei-0.9-update-vertical.mp4`, ~59 s, textos en inglés.
- Escenas: gancho ("That one map you just can't pass"), título, Snipe (elegir mapa, tries, trofeo), Sesiones, entrar en calor,
  nivel por habilidad, plan de práctica, aim y ritmo, favoritos y colecciones, seis cortes rápidos (mods, velocidad y, de la 0.7,
  progreso, Antes → Ahora, mapas nuevos y teclas: usan las tomas de `rec07/`), la app en segundo plano y cierre.
- Archivos propios: `timeline-09.js`, `record-09.mjs`, `grabar-09.sh` (graba en `rec09/`), `comp-09.html`. `music.mjs` ahora
  acepta acordes, melodía y compases sin batería desde el timeline.

```
node ../tools/serve.js 5173          (en otra terminal: la web local)
node record-09.mjs h setup           (una vez: tu perfil y los últimos 50 replays, en un navegador aparte)
node record-09.mjs h setup2          (una vez: los 10 primeros tries del snipe)
sh grabar-09.sh h                    (todas las tomas; o algunas: sh grabar-09.sh h aim favs)
sh grabar-09.sh v
CUT=09 node render.mjs h             (→ osu-sensei-0.9-update-16x9.mp4)
CUT=09 node render.mjs v             (→ osu-sensei-0.9-update-vertical.mp4)
```

Datos reales de Goldpicuso:
- Snipe: Thaehan – Insert Coin [Sonoda's Game Over], 11 partidas del 18/7 al 2/10/2026: de 84.9 % y 9 misses a 95.7 % y 0 (S).
  El snipe se crea en la grabación con fecha de julio, para que cuente esas partidas.
- Sesiones: 16/10/2026, 26 partidas en 146 minutos, con el aviso de descanso que da la página.
- Aim y ritmo: Sewerslvt – Cyberia Lyr3 [expert], 23/12/2026. Los favoritos y las colecciones se arman en la grabación, de ejemplo.

El logo y el nombre de osu! aparecen solo como referencia al juego; el final dice
"fan-made project · not affiliated with osu! or ppy". Las portadas de los mapas son las que muestra la página.
