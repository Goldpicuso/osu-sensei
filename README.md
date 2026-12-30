<div align="center">

<img src="web/logo.svg" width="96" alt="osu!sensei logo">

# osu!sensei

**Drop an osu!standard replay. It finds out why you miss, and picks the maps to fix it.**

<a href="https://osu-coach.osucoach.workers.dev"><img alt="Open the website" src="https://img.shields.io/badge/Open_the_website-ff66aa?style=for-the-badge&logo=googlechrome&logoColor=white"></a>
<a href="https://github.com/Goldpicuso/osu-coach/releases/latest"><img alt="Download for Windows" src="https://img.shields.io/badge/Download_for_Windows-5865f2?style=for-the-badge&logo=windows&logoColor=white"></a>
<a href="https://discord.gg/hcRPJT7tSR"><img alt="Join the Discord" src="https://img.shields.io/badge/Join_the_Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>

Free · runs in your browser · works with stable & lazer replays

<a href="https://github.com/Goldpicuso/osu-coach/raw/main/trailer/osu-sensei-trailer-16x9.mp4"><img src="docs/readme/trailer.gif" width="640" alt="osu!sensei trailer (click to watch the full video)"></a>

<sub>▶ <a href="https://github.com/Goldpicuso/osu-coach/raw/main/trailer/osu-sensei-trailer-16x9.mp4">Watch the full 47 s trailer</a></sub>

</div>

## What it does

| | |
|---|---|
| <img src="docs/readme/rewatch.jpg" width="420" alt="Replay viewer showing a miss"> | **Rewatch every mistake in slow motion**<br>Your cursor and keys on top of the map. Jump straight to each miss, 100 or slider break and see *why* it happened: too early, too late, or a few pixels outside the circle. |
| <img src="docs/readme/why.jpg" width="420" alt="Findings: you get tired in long streams"> | **It tells you why**<br>Jumps, bursts, long streams, timing, aim angles, stamina… osu!sensei measures them all and turns the numbers into plain advice, most important first. |
| <img src="docs/readme/maps.jpg" width="420" alt="Maps to practice"> | **Maps picked for your weak spots**<br>Ranked and loved maps that train exactly what went wrong, at a difficulty that fits you, with pp and download links. |
| <img src="docs/readme/live.jpg" width="420" alt="Finished-a-map popup in the Windows app"> | **Just finished a map? See what you missed**<br>The Windows app reads your osu! folder and pops up as soon as you finish a play. Your profile, last replays and skins load on their own. |
| <img src="docs/readme/similar.jpg" width="420" alt="Similar maps search"> | **Find similar maps**<br>Pick one or more maps you like and get others that play the same way. Filter by stars, AR, BPM, length, status or plain text. |
| <img src="docs/readme/pack.jpg" width="420" alt="Map pack"> | **Share your map pack with one link**<br>Collect maps with “+ pack”, download them all together, or send the pack to a friend. |

There is also a **Full analysis** tab that looks at your last N replays at once, and a profile page when you log in with osu!.

## Get it

- 🌐 **Website:** [osu-coach.osucoach.workers.dev](https://osu-coach.osucoach.workers.dev) — nothing to install, the analysis runs in your browser.
- 🪟 **Windows app:** [latest release](https://github.com/Goldpicuso/osu-coach/releases/latest) — finds your osu! folder by itself, imports downloaded maps straight into osu!, and updates itself.
- 💬 **Discord:** [discord.gg/hcRPJT7tSR](https://discord.gg/hcRPJT7tSR) — feedback, bugs and ideas.

## Credits

Made by **[GoldPicuso](https://osu.ppy.sh/users/GoldPicuso)**. If it helped you, you can [support me on Ko-fi ☕](https://ko-fi.com/goldpicuso).

Russian translation by **qwizzy** — thank you! 🇷🇺

Linux testing, bug reports and code by **[Dominiozzz](https://github.com/Dominiozzz)**, and feedback by **Guareni** — thank you! 💜

Fan-made project, **not affiliated with osu! or ppy**. Map downloads come from the [osu.direct](https://osu.direct) mirror; beatmap covers and previews belong to their owners.

© 2026 GoldPicuso. All rights reserved.

---

## En español

**osu!sensei** analiza tus replays de osu!standard, te dice por qué fallás (saltos, streams, timing, cansancio…) y te recomienda mapas para practicar justo eso. Es gratis: usalo en la [página web](https://osu-coach.osucoach.workers.dev) o bajate la [app para Windows](https://github.com/Goldpicuso/osu-coach/releases/latest), que lee sola tu carpeta de osu! y te avisa al terminar cada mapa. Dudas e ideas en el [Discord](https://discord.gg/hcRPJT7tSR). Hecho por GoldPicuso; proyecto de fan, sin relación con osu! ni ppy.

---

## For developers

<details>
<summary>Command-line tools, local web app and how the analysis works</summary>

Publishing the site, the API worker and the desktop app is documented (in Spanish) in [PUBLICAR.md](PUBLICAR.md).

### Analyze a replay from the terminal

```
npm install
node cli.js "D:\osu!\Replays\my replay.osr" "D:\osu!\Songs"
```

The first run indexes your Songs folder to find the map of each replay (takes a few minutes; then it uses `cache/`).

### What to practice

```
node practice.js "D:\osu!\Replays\my replay.osr"     (one map)
node practice.js --last 30                            (full analysis: your last 30 replays)
```

Options: `--mine` (only maps you have), `--n 5` (maps per section), `--dir` (replays folder), `--player`.

### Ranked map database

Needs a `.env` with `OSU_CLIENT_ID` and `OSU_CLIENT_SECRET` (a free osu! OAuth app).
`node tools/fetch-ranked.js` downloads osu!standard maps from 3.5★ up (no upper limit) (most played first) at ~1 per second;
you can stop it and resume later.

### Local web app

```
npm run build     (bundles src/ for the browser → web/lib.js)
npm start         (http://localhost:5173)
```

The analysis runs in the browser; the local server (`tools/serve.js`) only serves what the browser can't read:
your maps, the music, your replays, your skins and the ranked database.

### Desktop app (Tauri)

```
npm run app          (dev mode; the first build takes a few minutes)
npm run app:build    (installer → src-tauri/target/release/bundle/nsis/)
```

Needs Rust (rustup) and the "Desktop development with C++" workload of Visual Studio Build Tools.

### Similar maps

```
node tools/build-map-db.js "D:\osu!\Songs"      (once: fingerprints every map → cache/maps.json)
node similar.js "Fata Morgana" --stars 5.5-7.5 --bpm 180-220 --n 10
node similar.js "Ano Band" "From Under Cover"    (several reference maps: finds something in between)
```

Filters: `--stars --ar --cs --od --bpm --len` with `min-max` ranges (`9-`, `-240`, etc.).

### How it works

- `src/analyze.js` replays every hit (cursor position + keys) against the map with osu! stable's rules:
  hit windows by OD, notelock, sliders judged by parts, HR/DT/HT/EZ mods.
- It classifies each note (jump, big jump, burst, long stream, other), measures timing (UR, early/late),
  aim (overaim/underaim, angles) and stamina (first vs. second half of streams), and writes the findings.
- `tools/validate.js` compares the simulation with what osu! saved in your replays, to calibrate it.
- `src/analyze.js` uses nothing from Node, so the same code runs in the browser.

### Trailer

The trailer is rendered from code: see [trailer/README.md](trailer/README.md).

</details>
