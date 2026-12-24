// Carga de skins de osu! en el navegador: desde una carpeta, un .osk (zip) o una lista de URLs.
// Lee skin.ini y las imágenes (prefiere @2x) y prepara versiones teñidas con el color de combo.
(function () {
  const IMG = /\.(png|jpg|jpeg)$/i;

  function parseIni(text) {
    // Sin prototipo: una sección o clave "__proto__" en el skin.ini no puede tocar el resto de la página.
    const obj = () => Object.create(null), ini = obj();
    for (const k of ['General', 'Colours', 'Fonts']) ini[k] = obj();
    let sec = 'General';
    for (let line of text.split(/\r?\n/)) {
      line = line.replace(/\/\/.*$/, '').trim();
      if (!line) continue;
      const s = line.match(/^\[(.+)\]$/);
      if (s) { sec = s[1]; ini[sec] ??= obj(); continue; }
      const kv = line.match(/^([^:]+):\s*(.*)$/);
      if (kv) ini[sec][kv[1].trim()] = kv[2].trim();
    }
    return ini;
  }
  // Solo los archivos que usa el visor (un skin puede traer cientos de imágenes de menús, puntajes, etc.)
  const ELEMENTS = /^(hitcircle|hitcircleoverlay|approachcircle|sliderstartcircle|sliderstartcircleoverlay|sliderendcircle|sliderendcircleoverlay|sliderfollowcircle|reversearrow|cursor|cursormiddle|cursortrail|spinner-circle|spinner-approachcircle|sliderb\d*|sliderb-\d+|hit(0|50|100|300)(-\d+)?)(@2x)?\.(png|jpg|jpeg)$/i;
  function wanted(name, numberPrefix) {
    if (name === 'skin.ini' || ELEMENTS.test(name)) return true;
    const m = name.match(/^(.*)-\d(@2x)?\.(png|jpg)$/i);
    return !!m && m[1].toLowerCase() === numberPrefix;
  }
  async function iniNumberPrefix(blob) {
    if (!blob) return 'default';
    const f = parseIni(await blob.text()).Fonts || {};
    return numbersAt(f.HitCirclePrefix);
  }
  // Los números pueden estar en una subcarpeta: "fonts\\hitcircle\\default" → fonts/hitcircle/default
  const slashes = (p) => p.replace(/[\\/]+/g, '/').replace(/^(\.?\/)+/, '').toLowerCase();
  const numbersAt = (prefix) => slashes(prefix || 'default');
  async function pool(items, n, fn) {
    const q = [...items];
    await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); }));
  }

  const rgb = (v) => { const m = v?.match(/\d+/g); return m && m.length >= 3 ? `rgb(${m[0]},${m[1]},${m[2]})` : null; };

  class Skin {
    // files: Map<nombre en minúsculas, Blob>
    constructor(name, files) {
      this.name = name;
      this.files = files;
      this.cache = new Map();
      this.tints = new Map();
    }

    async init() {
      const iniBlob = this.files.get('skin.ini');
      const ini = this.ini = parseIni(iniBlob ? await iniBlob.text() : '');
      const g = ini.General, c = ini.Colours, f = ini.Fonts;
      if (g.Name) this.name = g.Name;
      this.combo = [];
      for (let i = 1; i <= 8; i++) { const col = rgb(c[`Combo${i}`]); if (col) this.combo.push(col); }
      this.sliderBorder = rgb(c.SliderBorder);
      this.sliderTrack = rgb(c.SliderTrackOverride);
      this.numberPrefix = numbersAt(f.HitCirclePrefix);
      this.numberOverlap = Number(f.HitCircleOverlap ?? -2);
      this.overlayAboveNumber = (g.HitCircleOverlayAboveNumber ?? g.HitCircleOverlayAboveNumer ?? '1') !== '0';
      this.cursorCentre = (g.CursorCentre ?? '1') !== '0';
      this.cursorRotate = (g.CursorRotate ?? '1') !== '0';
      this.fps = Number(g.AnimationFramerate) || 0;
      this.ballTint = (g.AllowSliderBallTint ?? '0') !== '0';
      // Precarga de lo que usa el visor
      const names = ['hitcircle', 'hitcircleoverlay', 'approachcircle', 'sliderstartcircle', 'sliderstartcircleoverlay',
        'sliderendcircle', 'sliderendcircleoverlay', 'sliderfollowcircle', 'reversearrow', 'cursor', 'cursormiddle', 'cursortrail',
        'spinner-circle', 'spinner-approachcircle'];
      for (let d = 0; d <= 9; d++) names.push(`${this.numberPrefix}-${d}`);
      await Promise.all(names.map((n) => this.image(n)));
      this.anim = {};
      for (const n of ['sliderb', 'hit0', 'hit50', 'hit100', 'hit300']) this.anim[n] = await this.frames(n);
      return this;
    }

    // { img, k }: k = 0.5 para imágenes @2x (miden el doble), 1 para normales. null si no existe o está vacía.
    async image(name) {
      if (this.cache.has(name)) return this.cache.get(name);
      const p = (async () => {
        for (const [file, k] of [[`${name}@2x.png`, 0.5], [`${name}.png`, 1], [`${name}@2x.jpg`, 0.5], [`${name}.jpg`, 1]]) {
          const blob = this.files.get(file);
          if (!blob) continue;
          try {
            const img = await createImageBitmap(blob);
            if (img.width <= 2 && img.height <= 2) return null; // imagen "vacía" para ocultar el elemento
            return { img, k };
          } catch { /* imagen dañada */ }
        }
        return null;
      })();
      this.cache.set(name, p);
      const v = await p;
      this.cache.set(name, v);
      return v;
    }
    get(name) { const v = this.cache.get(name); return v instanceof Promise ? null : v ?? null; }

    // Animaciones: nombre-0, nombre-1, ... (o la imagen sola)
    async frames(name) {
      const out = [];
      for (let i = 0; this.files.has(`${name}-${i}.png`) || this.files.has(`${name}-${i}@2x.png`); i++) {
        out.push(await this.image(`${name}-${i}`));
      }
      if (!out.length) { const one = await this.image(name); if (one) out.push(one); }
      if (name === 'sliderb' && !out.length) {
        for (let i = 0; this.files.has(`sliderb${i}.png`) || this.files.has(`sliderb${i}@2x.png`); i++) out.push(await this.image(`sliderb${i}`));
      }
      return out.filter(Boolean).length ? out : [];
    }

    // Versión teñida (multiplicar por el color, respetando la transparencia)
    tinted(name, color) {
      const e = this.get(name);
      if (!e) return null;
      const key = `${name}|${color}`;
      if (this.tints.has(key)) return this.tints.get(key);
      const c = document.createElement('canvas');
      c.width = e.img.width; c.height = e.img.height;
      const x = c.getContext('2d');
      x.drawImage(e.img, 0, 0);
      x.globalCompositeOperation = 'multiply';
      x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
      x.globalCompositeOperation = 'destination-in';
      x.drawImage(e.img, 0, 0);
      const out = { img: c, k: e.k };
      this.tints.set(key, out);
      return out;
    }
  }

  // Un .osk puede traer todo adentro de una carpeta: la raíz del skin es donde está el skin.ini.
  // Devuelve cómo se llama cada archivo visto desde esa raíz, en minúsculas (los skins no distinguen mayúsculas).
  function fromRoot(paths) {
    const ini = paths.map(slashes).filter((p) => /(^|\/)skin\.ini$/.test(p)).sort((a, b) => a.split('/').length - b.split('/').length)[0];
    const root = ini?.slice(0, -'skin.ini'.length);
    return (p) => { const s = slashes(p); return root == null ? s.split('/').pop() : s.startsWith(root) ? s.slice(root.length) : ''; };
  }

  // Se queda solo con lo que usa el visor (también pesa menos al guardarlo).
  async function prune(files) {
    const prefix = await iniNumberPrefix(files.get('skin.ini'));
    for (const k of [...files.keys()]) if (!wanted(k, prefix)) files.delete(k);
    return files;
  }

  async function fromFileList(fileList) {
    const files = new Map();
    let name = 'Skin';
    for (const f of fileList) {
      const rel = slashes((f.webkitRelativePath || f.name).replace(/^[^/]*\//, '')); // sin el nombre de la carpeta elegida
      if (IMG.test(rel) || rel === 'skin.ini') files.set(rel, f);
      if (f.webkitRelativePath) name = f.webkitRelativePath.split('/')[0];
    }
    return new Skin(name, await prune(files)).init();
  }

  async function fromOsk(file) {
    if (!window.fflate) throw new Error('No se pudo cargar el lector de .osk');
    const data = new Uint8Array(await file.arrayBuffer());
    // Primero el skin.ini (dice cómo se llaman los números) y después solo las imágenes que usa el visor, con un máximo:
    // un .osk de pocos KB puede ocupar cientos de MB al abrirlo.
    const files = new Map();
    const names = [];
    fflate.unzipSync(data, { filter: (f) => { names.push(f.name); return false; } });
    const rel = fromRoot(names);
    let room = 150e6;
    const take = (ok) => {
      const unz = fflate.unzipSync(data, { filter: (f) => {
        if (f.originalSize > 30e6 || f.originalSize > room || !ok(rel(f.name))) return false;
        room -= f.originalSize;
        return true;
      } });
      for (const [path, bytes] of Object.entries(unz)) files.set(rel(path), new Blob([bytes]));
    };
    take((n) => n === 'skin.ini');
    const prefix = await iniNumberPrefix(files.get('skin.ini'));
    take((n) => IMG.test(n) && wanted(n, prefix));
    return new Skin(file.name.replace(/\.osk$/i, ''), await prune(files)).init();
  }

  // Para la versión local / app de escritorio: el servidor lista los archivos de una carpeta de skin
  // (GET baseUrl → { name, files }, GET baseUrl + archivo → la imagen).
  async function fromUrl(baseUrl) {
    const list = await (await fetch(baseUrl)).json();
    const files = new Map();
    const iniName = list.files.find((n) => n.toLowerCase() === 'skin.ini');
    if (iniName) { const r = await fetch(baseUrl + encodeURIComponent(iniName)); if (r.ok) files.set('skin.ini', await r.blob()); }
    const prefix = await iniNumberPrefix(files.get('skin.ini'));
    const need = list.files.filter((n) => n.toLowerCase() !== 'skin.ini' && wanted(n.toLowerCase(), prefix));
    await pool(need, 8, async (n) => {
      const r = await fetch(baseUrl + n.split('/').map(encodeURIComponent).join('/'));
      if (r.ok) files.set(n.toLowerCase(), await r.blob());
    });
    return new Skin(list.name, files).init();
  }

  // Guardar el último skin en el navegador (IndexedDB) para no tener que elegirlo cada vez.
  const DB = 'osu-coach', STORE = 'skins';
  const open = () => new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  async function save(skin) {
    const db = await open();
    await new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ name: skin.name, files: [...skin.files] }, 'current');
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    });
  }
  async function loadSaved() {
    const db = await open();
    const rec = await new Promise((res) => {
      const r = db.transaction(STORE).objectStore(STORE).get('current');
      r.onsuccess = () => res(r.result); r.onerror = () => res(null);
    });
    return rec ? new Skin(rec.name, new Map(rec.files)).init() : null;
  }
  async function clearSaved() {
    const db = await open();
    db.transaction(STORE, 'readwrite').objectStore(STORE).delete('current');
  }

  window.OsuSkin = { fromFileList, fromOsk, fromUrl, save, loadSaved, clearSaved };
})();
