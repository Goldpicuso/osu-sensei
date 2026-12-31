// Visor de replays de osu!standard en un <canvas>.
// Uso: const v = new ReplayViewer(canvas, data, { audioSrc, onTime }); v.play(); v.seek(ms); v.setSpeed(0.5);
// data = salida de src/viewerData.js
(function () {
  const W = 640, H = 480, OX = 64, OY = 48; // playfield 512x384 centrado en 640x480, como en osu!

  class ReplayViewer {
    constructor(canvas, data, opts = {}) {
      this.c = canvas;
      this.ctx = canvas.getContext('2d');
      this.d = data;
      this.opts = opts;
      this.speed = 1;
      this.playing = false;
      this.objs = data.objects;
      this.r = data.radius;
      const f = data.frames;
      this.ft = []; this.fx = []; this.fy = []; this.fk = [];
      for (let i = 0; i < f.length; i += 4) {
        this.ft.push(f[i]); this.fx.push(f[i + 1]); this.fy.push(data.hardRock ? 384 - f[i + 2] : f[i + 2]); this.fk.push(f[i + 3]);
      }
      this.start = Math.max(0, this.objs[0].t - 1500);
      this.endT = Math.max(...this.objs.map((o) => o.end ?? o.t)) + 1500;
      this.time = this.start;
      this.audioAt = 0; // en qué momento del mapa empieza el audio (la muestra de osu! arranca en el estribillo)
      this.ofx = 0;
      if (opts.audioSrc) {
        this.audio = new Audio(opts.audioSrc);
        this.audio.preload = 'auto';
        this.audio.volume = 0.35;
        this.audio.preservesPitch = true;
        this.watchAudio();
      }
      this.loop = this.loop.bind(this);
      this.raf = null;
      this._resize = () => this.resize();
      window.addEventListener('resize', this._resize);
      this.ro = new ResizeObserver(this._resize); this.ro.observe(canvas); // también al volver a mostrarse la sección
      this.resize(); // pide el primer cuadro
    }

    // ---------- reloj ----------
    now() {
      if (this.audio && this.playing && !this.audio.paused) return this.audio.currentTime * 1000 + this.audioAt;
      if (this.playing) return this.time + (performance.now() - this.t0) * this.speed * this.d.rate;
      return this.time;
    }
    play() {
      if (this.playing) return;
      this.playing = true;
      this.t0 = performance.now();
      if (this.audio) {
        this.audio.currentTime = Math.max(0, (this.time - this.audioAt) / 1000);
        this.audio.playbackRate = this.speed * this.d.rate;
        this.startAudio();
      }
      this.kick();
      this.opts.onState?.(true);
    }
    pause() {
      if (!this.playing) return;
      this.time = this.now();
      this.playing = false;
      this.audio?.pause();
      this.kick();
      this.opts.onState?.(false);
    }
    toggle() { this.playing ? this.pause() : this.play(); }
    seek(ms) {
      const was = this.playing;
      if (was) this.pause();
      this.time = Math.max(this.start, Math.min(this.endT, ms));
      if (was) this.play();
      this.kick();
    }
    setSpeed(s) {
      const was = this.playing;
      if (was) this.pause();
      this.speed = s;
      if (was) this.play();
    }
    // Repite un pedazo del mapa (null = sigue hasta el final).
    setLoop(from, to) { this.loopAt = from == null ? null : [from, to]; }
    dropAudio() { this.time = this.now(); this.t0 = performance.now(); this.audio?.pause(); this.audio = null; }
    setVolume(v) { if (this.audio) this.audio.volume = v; }
    // Música que llega después de abrir el visor (por ejemplo, bajada del espejo): si ya está sonando, sigue desde acá.
    // at: momento del mapa en que empieza ese audio.
    setAudio(src, volume = 0.35, at = 0) {
      const t = this.now();
      this.audioAt = at;
      this.audio?.pause();
      this.audio = new Audio(src);
      this.audio.preload = 'auto';
      this.audio.volume = volume;
      this.audio.preservesPitch = true;
      this.watchAudio();
      if (this.playing) {
        this.time = t; this.t0 = performance.now();
        this.audio.currentTime = Math.max(0, (t - at) / 1000);
        this.audio.playbackRate = this.speed * this.d.rate;
        this.startAudio();
      }
    }
    // Pausar enseguida corta el play (AbortError) y el navegador puede pedir un clic antes: eso no es una falla.
    startAudio() {
      const a = this.audio;
      a.play().catch((e) => { if (!/AbortError|NotAllowedError/.test(e.name)) this.audioFail(a, e); });
    }
    // Si la canción falla (al empezar o a mitad), el replay sigue con su propio reloj.
    watchAudio() { const a = this.audio; a.onerror = () => this.audioFail(a, a.error); }
    audioFail(a, e) {
      if (a !== this.audio || this.dead) return;
      if (this.playing) { this.time = Math.max(this.time, this.now()); this.t0 = performance.now(); }
      this.audio = null;
      this.opts.onAudioError?.(e);
    }
    // skin: objeto de OsuSkin (o null para el aspecto por defecto). skinColors: usar los colores de combo del skin.
    setSkin(skin, skinColors = true) { this.skin = skin; this.skinColors = skinColors; this.kick(); }
    // Fondo del mapa: se oscurece y se desenfoca una sola vez (acá y si cambia el tamaño) y después solo se copia.
    // Con un filtro de CSS, en Linux se volvía a calcular en cada cuadro.
    setBackground(src) {
      const im = new Image();
      im.onload = () => { if (this.dead) return; this.bgImg = im; this.paintBg(); this.kick(); };
      im.src = src;
    }
    paintBg() {
      const im = this.bgImg;
      if (!im) return;
      const w = this.c.width, h = this.c.height, small = document.createElement('canvas'), out = this.bg = document.createElement('canvas');
      const sh = Math.round((260 * h) / w);
      small.width = 260; small.height = sh; // achicar y agrandar = desenfoque
      const k = Math.max(260 / im.width, sh / im.height) * 1.03, iw = im.width * k, ih = im.height * k;
      small.getContext('2d').drawImage(im, (260 - iw) / 2, (sh - ih) / 2, iw, ih);
      out.width = w; out.height = h;
      const x = out.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.drawImage(small, 0, 0, w, h);
      x.fillStyle = `rgba(0,0,0,${this.opts.dim ?? 0.82})`; x.fillRect(0, 0, w, h);
    }

    // Dibuja una imagen del skin centrada. mult: escala extra; en "unidades 1x" de osu! (640x480).
    img(e, x, y, px1x, mult = 1, alpha = 1, rot = 0) {
      if (!e || alpha <= 0) return;
      const ctx = this.ctx, w = e.img.width * e.k * px1x * mult, h = e.img.height * e.k * px1x * mult;
      ctx.globalAlpha = alpha;
      if (rot) { ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.drawImage(e.img, -w / 2, -h / 2, w, h); ctx.restore(); }
      else ctx.drawImage(e.img, x - w / 2, y - h / 2, w, h);
      ctx.globalAlpha = 1;
    }

    // ---------- dibujo ----------
    resize() {
      const dpr = window.devicePixelRatio || 1;
      if (!this.c.clientWidth && this.scale) return; // escondido: se mide al volver a mostrarse
      const w = this.c.clientWidth || 800, cw = Math.round(w * dpr);
      if (this.scale && cw === this.c.width) return;
      this.c.width = cw;
      this.c.height = Math.round(w * (this.opts.ratio ?? 0.75) * dpr); // ratio: alto / ancho (4:3 si no se dice)
      this.scale = Math.min(this.c.width / W, this.c.height / H);
      this.ofx = (this.c.width - W * this.scale) / 2;
      this.paintBg();
      this.kick();
    }
    destroy() {
      this.dead = true;
      this.audio?.pause();
      if (this.audio) this.audio.src = '';
      window.removeEventListener('resize', this._resize);
      this.ro.disconnect();
    }
    // Pide un cuadro. Mientras se reproduce se piden solos; en pausa, solo cuando algo cambia.
    kick() { this.raf ??= requestAnimationFrame(this.loop); }
    loop() {
      this.raf = null;
      if (this.dead) return;
      const t = this.now();
      if (this.playing && this.loopAt && t >= this.loopAt[1]) { this.seek(this.loopAt[0]); return; }
      if (this.playing && t >= this.endT) { this.pause(); this.time = this.endT; }
      this.draw(t);
      this.opts.onTime?.(t);
      this.onDraw?.(t);
      if (this.playing) this.kick();
    }
    px(x) { return (OX + x) * this.scale + this.ofx; }
    py(y) { return (OY + y) * this.scale; }

    draw(t) {
      const ctx = this.ctx, s = this.scale, r = this.r * s;
      if (this.bg) ctx.drawImage(this.bg, 0, 0); else ctx.clearRect(0, 0, this.c.width, this.c.height);
      // borde del área de juego
      if (!this.d.preview) {
        ctx.strokeStyle = '#ffffff12'; ctx.lineWidth = 1;
        ctx.strokeRect(this.px(0), this.py(0), 512 * s, 384 * s);
      }

      const pre = this.d.preempt, fade = this.d.fadeIn;
      const visible = [];
      for (const o of this.objs) {
        if (o.t - pre > t) break;
        if ((o.end ?? o.t) + 800 < t) continue;
        visible.push(o);
      }
      // los más nuevos van abajo
      for (let i = visible.length - 1; i >= 0; i--) this.drawObject(visible[i], t, pre, fade, r);
      if (!this.d.preview) for (const o of visible) this.drawFeedback(o, t, r); // en la vista previa no hay partida que corregir
      this.drawCursor(t);
      if (!this.d.preview) this.drawKeys(t);
    }

    color(o) {
      const list = this.skin && this.skinColors && this.skin.combo.length ? this.skin.combo : this.d.colors;
      return list[o.color % list.length];
    }

    drawObject(o, t, pre, fade, r) {
      const ctx = this.ctx;
      const appear = Math.min(1, Math.max(0, (t - (o.t - pre)) / fade));
      if (o.type === 'spinner') {
        if (t > o.end + 200) return;
        ctx.globalAlpha = appear;
        const left = Math.max(0, Math.min(1, (o.end - t) / (o.end - o.t)));
        ctx.strokeStyle = '#ffffffaa'; ctx.lineWidth = 3 * this.scale;
        ctx.beginPath(); ctx.arc(this.px(256), this.py(192), (40 + 140 * left) * this.scale, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
        return;
      }
      const col = this.color(o);
      const hitT = o.result > 0 && o.hit ? o.hit.t : null;

      if (o.type === 'slider') {
        const endFade = t > o.end ? 1 - (t - o.end) / 200 : 1;
        if (endFade <= 0) return;
        const a = appear * endFade;
        this.drawSliderBody(o, col, a, r);
        // cabeza: hasta que se toca (o hasta que pasa)
        const headGone = hitT !== null ? t > hitT + 150 : t > o.t + 200;
        if (!headGone) this.drawCircle(o.x, o.y, col, a * this.hitFade(o, t, hitT), r, o.combo, hitT !== null && t > hitT ? (t - hitT) / 150 : 0, true);
        if (t >= o.t && t <= o.end) this.drawBall(o, t, col, r);
      } else {
        const gone = hitT !== null ? t > hitT + 150 : t > o.t + 250;
        if (gone) return;
        this.drawCircle(o.x, o.y, col, appear * this.hitFade(o, t, hitT), r, o.combo, hitT !== null && t > hitT ? (t - hitT) / 150 : 0);
      }
      // approach circle
      if (t < o.t && (hitT === null || t < hitT)) {
        const k = 1 + 3 * Math.max(0, (o.t - t) / pre);
        const ap = this.skin && this.skin.tinted('approachcircle', col);
        if (this.skin) { if (ap) this.img(ap, this.px(o.x), this.py(o.y), r / 64, k, appear * 0.9); return; }
        ctx.globalAlpha = appear * 0.9;
        ctx.strokeStyle = col; ctx.lineWidth = 2.5 * this.scale;
        ctx.beginPath(); ctx.arc(this.px(o.x), this.py(o.y), r * k, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }

    hitFade(o, t, hitT) {
      if (hitT !== null && t > hitT) return Math.max(0, 1 - (t - hitT) / 150);
      if (o.result === 0 && t > o.t) return Math.max(0, 1 - (t - o.t) / 250);
      return 1;
    }

    drawCircle(x, y, col, alpha, r, n, pop, head = false) {
      if (alpha <= 0) return;
      if (this.skin) return this.drawSkinCircle(x, y, col, alpha, r, n, pop, head);
      const ctx = this.ctx, cx = this.px(x), cy = this.py(y), rr = r * (1 + pop * 0.35);
      ctx.globalAlpha = alpha;
      const g = ctx.createRadialGradient(cx, cy - rr * 0.4, rr * 0.1, cx, cy, rr);
      g.addColorStop(0, col); g.addColorStop(1, shade(col, -0.35));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(cx, cy, rr * 0.93, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = rr * 0.13;
      ctx.beginPath(); ctx.arc(cx, cy, rr * 0.9, 0, Math.PI * 2); ctx.stroke();
      if (!pop) {
        ctx.fillStyle = '#fff';
        ctx.font = `800 ${Math.round(rr * 0.8)}px Nunito, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(n, cx, cy + rr * 0.04);
      }
      ctx.globalAlpha = 1;
    }

    // Círculo con las imágenes del skin: base teñida + overlay + número (con la fuente del skin).
    drawSkinCircle(x, y, col, alpha, r, n, pop, head) {
      const S = this.skin, cx = this.px(x), cy = this.py(y), u = r / 64, m = 1 + pop * 0.35;
      const baseImg = (head && S.tinted('sliderstartcircle', col)) || S.tinted('hitcircle', col);
      const over = (head && S.get('sliderstartcircleoverlay')) || S.get('hitcircleoverlay');
      this.img(baseImg, cx, cy, u, m, alpha);
      if (!S.overlayAboveNumber && over) this.img(over, cx, cy, u, m, alpha);
      if (!pop) this.drawNumber(n, cx, cy, u * 0.8, alpha);
      if (S.overlayAboveNumber && over) this.img(over, cx, cy, u, m, alpha);
    }

    drawNumber(n, cx, cy, u, alpha) {
      const S = this.skin;
      const digits = String(n).split('').map((d) => S.get(`${S.numberPrefix}-${d}`));
      if (digits.some((d) => !d)) { // el skin no trae números: texto común
        const ctx = this.ctx;
        ctx.globalAlpha = alpha; ctx.fillStyle = '#fff';
        ctx.font = `800 ${Math.round(u * 64)}px Nunito, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(n, cx, cy); ctx.globalAlpha = 1;
        return;
      }
      const widths = digits.map((d) => d.img.width * d.k * u);
      const ov = S.numberOverlap * u;
      const total = widths.reduce((s, w) => s + w, 0) - ov * (digits.length - 1);
      let x = cx - total / 2;
      digits.forEach((d, i) => { this.img(d, x + widths[i] / 2, cy, u, 1, alpha); x += widths[i] - ov; });
    }

    pathPoint(o, p) {
      const pts = o.path, n = pts.length / 2 - 1;
      const f = Math.max(0, Math.min(1, p)) * n, i = Math.min(n - 1, Math.floor(f)), k = f - i;
      return { x: o.x + pts[i * 2] + (pts[i * 2 + 2] - pts[i * 2]) * k, y: o.y + pts[i * 2 + 1] + (pts[i * 2 + 3] - pts[i * 2 + 1]) * k };
    }

    drawSliderBody(o, col, alpha, r) {
      const ctx = this.ctx;
      ctx.globalAlpha = alpha * 0.85;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < o.path.length; i += 2) {
        const x = this.px(o.x + o.path[i]), y = this.py(o.y + o.path[i + 1]);
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      const S = this.skin;
      ctx.strokeStyle = (S && S.sliderBorder) || '#fff'; ctx.lineWidth = r * 1.86; ctx.stroke();
      ctx.strokeStyle = (S && S.sliderTrack) || shade(col, -0.55); ctx.lineWidth = r * 1.62; ctx.stroke();
      const endP = this.pathPoint(o, o.spans % 2 ? 1 : 0);
      if (S) {
        ctx.globalAlpha = 1;
        const u = r / 64, ex = this.px(endP.x), ey = this.py(endP.y);
        const endC = S.tinted('sliderendcircle', col);
        if (endC) { this.img(endC, ex, ey, u, 1, alpha); this.img(S.get('sliderendcircleoverlay'), ex, ey, u, 1, alpha); }
        if (o.spans > 1) {
          const e = this.pathPoint(o, 1), e2 = this.pathPoint(o, 0.97);
          this.img(S.get('reversearrow'), this.px(e.x), this.py(e.y), u, 1, alpha, Math.atan2(e2.y - e.y, e2.x - e.x));
        }
        return;
      }
      // final y flecha de repetición
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#ffffffcc'; ctx.lineWidth = r * 0.12;
      ctx.beginPath(); ctx.arc(this.px(endP.x), this.py(endP.y), r * 0.88, 0, Math.PI * 2); ctx.stroke();
      if (o.spans > 1) {
        const e = this.pathPoint(o, 1);
        ctx.fillStyle = '#fff'; ctx.font = `900 ${Math.round(r * 0.9)}px Nunito, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('↻', this.px(e.x), this.py(e.y));
      }
      ctx.globalAlpha = 1;
    }

    drawBall(o, t, col, r) {
      const ctx = this.ctx;
      const prog = ((t - o.t) / Math.max(1, o.end - o.t)) * o.spans;
      const span = Math.min(o.spans - 1, Math.floor(prog));
      const p = span % 2 ? 1 - (prog - span) : prog - span;
      const b = this.pathPoint(o, p);
      const cx = this.px(b.x), cy = this.py(b.y);
      if (this.skin) {
        const S = this.skin, u = r / 64, fr = S.anim.sliderb;
        if (fr.length) {
          const f = fr[Math.floor((t - o.t) / 1000 * (S.fps || 60)) % fr.length];
          const b2 = this.pathPoint(o, Math.min(1, p + 0.01));
          this.img(f, cx, cy, u, 1, 1, Math.atan2(b2.y - b.y, b2.x - b.x));
        }
        if (this.keysAt(t)) this.img(S.get('sliderfollowcircle'), cx, cy, u, 1, 0.9);
        return;
      }
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.8, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = r * 0.12; ctx.stroke();
      if (this.keysAt(t)) {
        ctx.strokeStyle = '#ffffff88'; ctx.lineWidth = 2 * this.scale;
        ctx.beginPath(); ctx.arc(cx, cy, r * 2.4, 0, Math.PI * 2); ctx.stroke();
      }
    }

    // Resultado (100/50/miss) y dónde tocaste
    drawFeedback(o, t, r) {
      if (o.type === 'spinner' || o.result === undefined) return;
      const ctx = this.ctx;
      const jt = o.hit && o.result > 0 ? o.hit.t : o.t + 150;
      // marca de dónde tocaste (visible ~1.2 s)
      if (o.hit && t >= o.hit.t && t < o.hit.t + 1200) {
        const a = 1 - (t - o.hit.t) / 1200;
        const hx = this.px(o.hit.x), hy = this.py(o.hit.y);
        const c = o.result === 0 ? '#ff5566' : o.result === 300 ? '#66ccff' : o.result === 100 ? '#88dd55' : '#ffcc33';
        ctx.globalAlpha = a;
        if (o.result === 0) { // línea del intento al centro: cuánto te faltó
          ctx.strokeStyle = '#ff556699'; ctx.lineWidth = 1.5 * this.scale; ctx.setLineDash([4 * this.scale, 3 * this.scale]);
          ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(this.px(o.x), this.py(o.y)); ctx.stroke(); ctx.setLineDash([]);
        }
        ctx.strokeStyle = c; ctx.lineWidth = 2 * this.scale;
        const k = 5 * this.scale;
        ctx.beginPath(); ctx.moveTo(hx - k, hy - k); ctx.lineTo(hx + k, hy + k); ctx.moveTo(hx + k, hy - k); ctx.lineTo(hx - k, hy + k); ctx.stroke();
        ctx.globalAlpha = 1;
      }
      if (this.skin && t >= jt) {
        const fr = this.skin.anim[o.result === 0 ? 'hit0' : `hit${o.result}`];
        if (fr && fr.length) {
          const fps = this.skin.fps || 60, dur = Math.max(600, (fr.length / fps) * 1000);
          if (t > jt + dur) return;
          const f = fr[Math.min(fr.length - 1, Math.floor((t - jt) / 1000 * fps))];
          this.img(f, this.px(o.x), this.py(o.y), r / 64, 1, fr.length > 1 ? 1 : 1 - (t - jt) / dur);
          return;
        }
        if (o.result === 300) return;
      }
      if (o.result === 300 || t < jt || t > jt + 700) return;
      const a = 1 - (t - jt) / 700;
      const label = o.result === 0 ? '✕' : String(o.result);
      const c = o.result === 0 ? '#ff5566' : o.result === 100 ? '#88dd55' : '#ffcc33';
      ctx.globalAlpha = a;
      ctx.fillStyle = c;
      ctx.font = `900 ${Math.round(r * (o.result === 0 ? 1.1 : 0.75))}px Nunito, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, this.px(o.x), this.py(o.y) - (t - jt) * 0.02 * this.scale);
      ctx.globalAlpha = 1;
    }

    frameAt(t) {
      const ft = this.ft;
      let lo = 0, hi = ft.length - 1;
      if (t <= ft[0]) return 0;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ft[m] <= t) lo = m; else hi = m - 1; }
      return lo;
    }
    keysAt(t) { return this.fk[this.frameAt(t)]; }

    drawCursor(t) {
      const ctx = this.ctx, s = this.scale;
      const i = this.frameAt(t), j = Math.min(i + 1, this.ft.length - 1);
      const span = this.ft[j] - this.ft[i], k = span > 0 ? Math.min(1, Math.max(0, (t - this.ft[i]) / span)) : 0;
      const x = this.fx[i] + (this.fx[j] - this.fx[i]) * k, y = this.fy[i] + (this.fy[j] - this.fy[i]) * k;
      const S = this.skin;
      if (S && S.get('cursor')) {
        const trail = S.get('cursortrail');
        if (trail) for (let q = i; q >= 0 && t - this.ft[q] < 150; q--) {
          this.img(trail, this.px(this.fx[q]), this.py(this.fy[q]), s, 1, 0.8 * (1 - (t - this.ft[q]) / 150));
        }
        const cur = S.get('cursor'), held = this.fk[i];
        const m = held ? 1.15 : 1;
        if (S.cursorCentre) this.img(cur, this.px(x), this.py(y), s, m, 1, S.cursorRotate ? (t / 1000) % (Math.PI * 2) : 0);
        else ctx.drawImage(cur.img, this.px(x), this.py(y), cur.img.width * cur.k * s * m, cur.img.height * cur.k * s * m);
        this.img(S.get('cursormiddle'), this.px(x), this.py(y), s);
        return;
      }
      // estela: últimos ~150 ms
      ctx.lineCap = 'round';
      let prev = null;
      for (let q = i; q >= 0 && t - this.ft[q] < 150; q--) {
        const p = { x: this.px(this.fx[q]), y: this.py(this.fy[q]) };
        if (prev) {
          ctx.globalAlpha = 0.5 * (1 - (t - this.ft[q]) / 150);
          ctx.strokeStyle = '#ff66aa'; ctx.lineWidth = 6 * s;
          ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(p.x, p.y); ctx.stroke();
        }
        prev = p;
      }
      ctx.globalAlpha = 1;
      const held = this.fk[i];
      ctx.fillStyle = held ? '#ffd6ea' : '#ff66aa';
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * s;
      ctx.beginPath(); ctx.arc(this.px(x), this.py(y), (held ? 9 : 7.5) * s, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }

    drawKeys(t) {
      const ctx = this.ctx, s = this.scale, k = this.keysAt(t);
      const keys = [['K1', (k & 5) !== 0], ['K2', (k & 10) !== 0]];
      keys.forEach(([name, on], i) => {
        const x = (W - 34) * s, y = (H / 2 - 30 + i * 36) * s;
        ctx.fillStyle = on ? '#ff66aa' : '#00000066';
        ctx.strokeStyle = '#ffffff44'; ctx.lineWidth = 1.5 * s;
        roundRect(ctx, x, y, 28 * s, 28 * s, 6 * s); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.font = `800 ${Math.round(11 * s)}px Nunito, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(name, x + 14 * s, y + 14.5 * s);
      });
    }
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  // oscurece (k<0) o aclara (k>0) un color rgb()
  const shadeCache = new Map();
  function shade(col, k) {
    const key = col + k;
    if (shadeCache.has(key)) return shadeCache.get(key);
    const m = col.match(/\d+/g).map(Number);
    const out = `rgb(${m.slice(0, 3).map((v) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k)).join(',')})`;
    shadeCache.set(key, out);
    return out;
  }

  window.ReplayViewer = ReplayViewer;
})();
