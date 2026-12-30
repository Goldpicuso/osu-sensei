// osu!sensei de escritorio: muestra la misma página que la web (carpeta web/) y le da una API local
// en coach://localhost/api/... con lo que el navegador no puede leer solo: tus replays, skins y mapas
// de la carpeta de osu!. Lo demás (perfil, info de mapas, base de mapas) se pide a los servidores publicados.
// Es el equivalente de tools/serve.js, sin Node.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use md5::{Digest, Md5};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock, RwLock};
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::http::{Request, Response};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

const API: &str = "https://osu-coach-api.osucoach.workers.dev";
// Servidor de repuesto (Vercel, backup/): el mismo código, por si el de Cloudflare no contesta.
const BACKUP: &str = "https://osu-sensei-api.vercel.app";
const SITE: &str = "https://osu-coach.osucoach.workers.dev";

struct Ctx {
    data: PathBuf,        // carpeta de datos de la app (índice, base de mapas guardada)
}
static CTX: OnceLock<Ctx> = OnceLock::new();
// Carpeta de osu! (stable): se puede cambiar desde la app.
static OSU: RwLock<Option<PathBuf>> = RwLock::new(None);
fn osu_dir() -> Option<PathBuf> {
    OSU.read().unwrap().clone()
}
// Carpeta de osu!lazer elegida a mano (si no, se busca en el lugar de siempre).
static LAZER: RwLock<Option<PathBuf>> = RwLock::new(None);
fn ctx() -> &'static Ctx {
    CTX.get().expect("ctx")
}

// ---------- abrir links y archivos con los programas de la compu ----------
// En Linux, el AppImage apunta variables como LD_LIBRARY_PATH a las librerías que trae adentro. Si xdg-open las hereda,
// el navegador (o el mismo /bin/sh) carga esas librerías y no abre: se le sacan las rutas que son del AppImage.
#[cfg(any(target_os = "linux", test))]
fn without_appdir(value: &str, appdir: &str) -> Option<String> {
    let dir = appdir.trim_end_matches('/');
    let ours = |p: &str| p.strip_prefix(dir).is_some_and(|r| r.is_empty() || r.starts_with('/'));
    if dir.is_empty() || !value.split(':').any(ours) { return Some(value.to_string()); }
    let rest: Vec<&str> = value.split(':').filter(|p| !p.is_empty() && !ours(p)).collect();
    (!rest.is_empty()).then(|| rest.join(":"))
}

#[cfg(target_os = "linux")]
fn open_out(_app: &AppHandle, target: &str) -> Result<(), String> {
    let mut cmd = std::process::Command::new("xdg-open");
    cmd.arg(target);
    if let Ok(dir) = std::env::var("APPDIR") {
        for (k, v) in std::env::vars_os() {
            let Some(v) = v.to_str() else { continue };
            match without_appdir(v, &dir) {
                Some(clean) if clean == v => {}
                Some(clean) => { cmd.env(&k, clean); }
                None => { cmd.env_remove(&k); }
            }
        }
        // Estas las pone el arranque del AppImage para su propia ventana.
        for k in ["APPDIR", "APPIMAGE", "ARGV0", "GDK_BACKEND", "GTK_THEME"] { cmd.env_remove(k); }
    }
    let mut child = cmd.spawn().map_err(|e| format!("xdg-open: {e}"))?;
    // Si falla, falla enseguida. Si sigue andando (algunos navegadores quedan colgados de xdg-open), es que abrió.
    for _ in 0..20 {
        match child.try_wait() {
            Ok(Some(s)) if s.success() => return Ok(()),
            Ok(Some(s)) => return Err(format!("xdg-open: {s}")),
            Ok(None) => std::thread::sleep(Duration::from_millis(100)),
            Err(e) => return Err(e.to_string()),
        }
    }
    std::thread::spawn(move || { let _ = child.wait(); });
    Ok(())
}
#[cfg(not(target_os = "linux"))]
fn open_out(app: &AppHandle, target: &str) -> Result<(), String> {
    if target.starts_with("https://") || target.starts_with("http://") { app.opener().open_url(target, None::<&str>) }
    else { app.opener().open_path(target, None::<&str>) }.map_err(|e| e.to_string())
}

// ---------- dónde está osu! ----------
fn looks_like_osu(d: &Path) -> bool {
    d.join("osu!.exe").is_file() || d.join("Songs").is_dir()
}
// La carpeta de datos de lazer: tiene "files" (los archivos con nombre raro) y client.realm (su base).
fn looks_like_lazer(d: &Path) -> bool {
    d.join("files").is_dir() && (d.join("client.realm").is_file() || d.join("framework.ini").is_file())
}

/// settings.json: lo elegido a mano (osuDir, lazerDir).
fn settings(data: &Path) -> Value {
    fs::read_to_string(data.join("settings.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| json!({}))
}
fn save_setting(key: &str, val: &Path) {
    let data = &ctx().data;
    let mut s = settings(data);
    if !s.is_object() { s = json!({}); }
    s[key] = json!(val.to_string_lossy());
    let _ = fs::write(data.join("settings.json"), s.to_string());
}

fn find_osu_dir(data: &Path) -> Option<PathBuf> {
    // 1) elegida a mano (settings.json)  2) OSU_DIR  3) lugares habituales en todos los discos
    let saved = settings(data)["osuDir"].as_str().map(PathBuf::from);
    let mut cands: Vec<PathBuf> = saved.into_iter().collect();
    if let Ok(d) = std::env::var("OSU_DIR") { cands.push(d.into()); }
    #[cfg(windows)]
    {
        if let Ok(d) = std::env::var("LOCALAPPDATA") { cands.push(Path::new(&d).join("osu!")); }
        for l in b'C'..=b'Z' {
            let root = format!("{}:\\", l as char);
            for sub in ["osu!", "Games\\osu!", "Juegos\\osu!", "Program Files\\osu!", "Program Files (x86)\\osu!"] {
                cands.push(Path::new(&root).join(sub));
            }
        }
    }
    // En Linux, osu! stable corre con Wine: se busca en los lugares donde lo dejan osu-winello, Wine y Lutris.
    #[cfg(not(windows))]
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        let mut prefixes: Vec<PathBuf> = std::env::var_os("WINEPREFIX").map(PathBuf::from).into_iter().collect();
        prefixes.extend([home.join(".wine"), home.join("Games/osu"), home.join("Games/osu!"), home.join(".local/share/wineprefixes/osu")]);
        for sub in ["osu-wine/osu!", "osu-wine/OSU", "osu-wine/osu", "osu!"] { cands.push(home.join(".local/share").join(sub)); }
        for sub in ["osu!", "Games/osu!", "Juegos/osu!", ".osu"] { cands.push(home.join(sub)); }
        for p in prefixes {
            for sub in ["osu!", "Program Files/osu!", "Program Files (x86)/osu!"] {
                cands.push(p.join("drive_c").join(sub));
            }
            // Todos los usuarios del prefijo: con Proton se llama "steamuser", no como el de la compu.
            cands.extend(fs::read_dir(p.join("drive_c/users")).into_iter().flatten().flatten().map(|u| u.path().join("AppData/Local/osu!")));
        }
    }
    cands.into_iter().find(|d| looks_like_osu(d))
}

/// La carpeta de mapas de stable: Songs, o la que diga BeatmapDirectory en osu!.<usuario>.cfg.
#[cfg(not(windows))]
fn songs_dir() -> Option<PathBuf> {
    osu_dir().map(|osu| songs_of(&osu))
}
fn songs_of(osu: &Path) -> PathBuf {
    let custom = fs::read_dir(osu).into_iter().flatten().flatten()
        .filter(|e| { let n = e.file_name().to_string_lossy().to_lowercase(); n.starts_with("osu!.") && n.ends_with(".cfg") && n != "osu!.cfg" })
        .find_map(|e| {
            let text = String::from_utf8_lossy(&fs::read(e.path()).ok()?).into_owned();
            text.lines().find_map(|l| Some(l.strip_prefix("BeatmapDirectory")?.trim_start().strip_prefix('=')?.trim().replace('\\', "/")))
        });
    // Wine: Z: es la raíz del disco.
    let unix = |c: &str| if cfg!(unix) { c.strip_prefix("Z:").or_else(|| c.strip_prefix("z:")).unwrap_or(c).to_string() } else { c.to_string() };
    custom.filter(|c| !c.is_empty()).map(|c| osu.join(unix(&c))).filter(|d| d.is_dir()).unwrap_or_else(|| osu.join("Songs"))
}

/// Carpeta de datos de osu!lazer: %APPDATA%\osu en Windows; en Linux ~/.local/share/osu (o la de Flatpak).
fn lazer_dir(sub: &str) -> Option<PathBuf> {
    if let Some(d) = LAZER.read().unwrap().clone() { return Some(d.join(sub)).filter(|d| d.is_dir()); }
    #[cfg(windows)]
    let roots: Vec<PathBuf> = std::env::var_os("APPDATA").map(|d| PathBuf::from(d).join("osu")).into_iter().collect();
    #[cfg(not(windows))]
    let roots: Vec<PathBuf> = {
        let home = std::env::var_os("HOME").map(PathBuf::from);
        let xdg = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).or_else(|| home.as_ref().map(|h| h.join(".local/share")));
        xdg.map(|d| d.join("osu")).into_iter().chain(home.map(|h| h.join(".var/app/sh.ppy.osu/data/osu"))).collect()
    };
    roots.into_iter().map(|d| moved_lazer(&d).unwrap_or(d)).map(|d| d.join(sub)).find(|d| d.is_dir())
}
/// Si moviste los datos desde los ajustes de lazer, storage.ini (en la carpeta de siempre) dice adónde fueron.
fn moved_lazer(d: &Path) -> Option<PathBuf> {
    let t = fs::read_to_string(d.join("storage.ini")).ok()?;
    t.lines().find_map(|l| Some(PathBuf::from(l.strip_prefix("FullPath")?.trim_start().strip_prefix('=')?.trim()))).filter(|p| p.is_dir())
}

// ---------- índice de mapas: md5 del .osu -> ruta ----------
// Igual que src/songsIndex.js: Songs de stable + archivos de lazer (sin nombre: se reconocen por el encabezado).
// Se arma en dos pasos: primero Songs (rápido) y después lazer, que puede tener cientos de miles de archivos.
// Lo ya revisado se guarda en songs-index.json (ruta -> [fecha, md5]) para no volver a leerlo.
type Files = HashMap<String, (u64, Option<String>)>;
struct Index {
    by_md5: HashMap<String, PathBuf>,
    built: Instant,
}
static INDEX: RwLock<Option<Index>> = RwLock::new(None);
static BUILD: Mutex<Option<Files>> = Mutex::new(None); // lo último revisado; además, uno arma a la vez
static LAZER_AT: Mutex<Option<Instant>> = Mutex::new(None);

fn mtime_ms(m: &fs::Metadata) -> u64 {
    m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn is_osu_file(p: &Path) -> bool {
    let mut buf = [0u8; 32];
    let n = fs::File::open(p).and_then(|mut f| f.read(&mut buf)).unwrap_or(0);
    let s = String::from_utf8_lossy(&buf[..n]);
    s.trim_start_matches('\u{feff}').starts_with("osu file format")
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        match e.file_type() {
            Ok(t) if t.is_dir() => walk(&p, out),
            Ok(_) => out.push(p),
            Err(_) => {}
        }
    }
}

fn check(files: &mut Files, old: &Files, p: PathBuf, lazer: bool) {
    let Ok(meta) = fs::metadata(&p) else { return };
    let key = p.to_string_lossy().to_string();
    let mt = mtime_ms(&meta);
    if let Some(o) = old.get(&key) {
        if o.0 == mt { files.insert(key, o.clone()); return; }
    }
    let md5 = if !lazer || (meta.len() < 5_000_000 && is_osu_file(&p)) {
        fs::read(&p).ok().map(|b| format!("{:x}", Md5::digest(&b)))
    } else { None };
    files.insert(key, (mt, md5));
}

fn publish(files: &Files) {
    let mut by_md5 = HashMap::new();
    for (p, (_, md5)) in files {
        if let Some(m) = md5 { by_md5.entry(m.clone()).or_insert_with(|| PathBuf::from(p)); }
    }
    *INDEX.write().unwrap() = Some(Index { by_md5, built: Instant::now() });
}

fn cache_file() -> PathBuf {
    ctx().data.join("songs-index.json")
}

/// Paso 1: Songs. Lo de lazer se toma de lo guardado y, si hace falta, se revisa después en segundo plano.
fn rebuild(force: bool) {
    let mut g = BUILD.lock().unwrap();
    // Si mientras esperaba otro ya lo rehízo, alcanza con ese.
    if INDEX.read().unwrap().as_ref().is_some_and(|i| !force || i.built.elapsed() < Duration::from_secs(20)) { return; }
    let old: Files = g.take().unwrap_or_else(|| fs::read_to_string(cache_file()).ok()
        .and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default());
    let lz = lazer_dir("files");
    let is_lz = |k: &str| lz.as_ref().map(|d| Path::new(k).starts_with(d)).unwrap_or(false);
    let mut files: Files = old.iter().filter(|(k, _)| is_lz(k)).map(|(k, v)| (k.clone(), v.clone())).collect();
    let osu = osu_dir();
    if let Some(songs) = osu.as_deref().map(songs_of) {
        for d in fs::read_dir(songs).into_iter().flatten().flatten() {
            if osu_dir() != osu || lazer_dir("files") != lz { break; } // elegiste otra carpeta: pick_osu descarta este índice
            if !d.file_type().is_ok_and(|t| t.is_dir() || t.is_symlink() && d.path().is_dir()) { continue; } // también las carpetas enlazadas
            for f in fs::read_dir(d.path()).into_iter().flatten().flatten() {
                if f.file_name().to_string_lossy().to_lowercase().ends_with(".osu") { check(&mut files, &old, f.path(), false); }
            }
        }
    }
    publish(&files);
    if files != old { let _ = fs::write(cache_file(), serde_json::to_string(&files).unwrap_or_default()); }
    *g = Some(files);
    drop(g);
    // Paso 2: lazer, como mucho cada 5 minutos.
    let mut at = LAZER_AT.lock().unwrap();
    if lz.is_some() && lz == lazer_dir("files") && at.map(|t| t.elapsed() > Duration::from_secs(300)).unwrap_or(true) {
        *at = Some(Instant::now());
        std::thread::spawn(move || {
            let mut paths = vec![];
            walk(lz.as_ref().unwrap(), &mut paths);
            let old = BUILD.lock().unwrap().clone().unwrap_or_default();
            let mut lzf = Files::new();
            for p in paths { check(&mut lzf, &old, p, true); } // sin trabar las búsquedas mientras tanto
            let mut g = BUILD.lock().unwrap();
            if lazer_dir("files") != lz { return; } // mientras tanto elegiste otra carpeta de lazer
            let mut files: Files = g.take().unwrap_or_default().into_iter().filter(|(k, _)| !is_lz_dir(k)).collect();
            files.extend(lzf);
            publish(&files);
            if files != old { let _ = fs::write(cache_file(), serde_json::to_string(&files).unwrap_or_default()); }
            *g = Some(files);
        });
    }
}
fn is_lz_dir(k: &str) -> bool {
    lazer_dir("files").map(|d| Path::new(k).starts_with(d)).unwrap_or(false)
}

/// Busca un mapa por md5. Si no está, vuelve a mirar Songs (quizás lo bajaste recién), como mucho cada 20 s.
fn lookup(md5: &str) -> Option<PathBuf> {
    if INDEX.read().unwrap().is_none() { rebuild(false); }
    let (hit, age) = {
        let g = INDEX.read().unwrap();
        let Some(i) = g.as_ref() else { return None }; // justo se cambió la carpeta de osu!
        (i.by_md5.get(md5).cloned(), i.built.elapsed())
    };
    if hit.is_some() || md5.is_empty() || age < Duration::from_secs(20) { return hit; }
    rebuild(true);
    INDEX.read().unwrap().as_ref().and_then(|i| i.by_md5.get(md5).cloned())
}

fn owned_md5s() -> Vec<String> {
    lookup("");
    INDEX.read().unwrap().as_ref().map(|i| i.by_md5.keys().cloned().collect()).unwrap_or_default()
}

// ---------- respuestas ----------
type Res = Response<Vec<u8>>;

fn res(code: u16, ctype: &str, cache: &str, body: Vec<u8>) -> Res {
    Response::builder().status(code).header("Content-Type", ctype).header("Cache-Control", cache)
        .body(body).unwrap()
}
fn json_res(code: u16, v: Value) -> Res {
    res(code, "application/json; charset=utf-8", "no-store", v.to_string().into_bytes())
}
fn empty(code: u16) -> Res {
    res(code, "text/plain", "no-store", vec![])
}

fn mime(p: &Path) -> &'static str {
    match p.extension().map(|e| e.to_string_lossy().to_lowercase()).as_deref() {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") | Some("map") => "application/json",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("mp3") => "audio/mpeg",
        Some("ogg") => "audio/ogg",
        Some("wav") => "audio/wav",
        _ => "application/octet-stream",
    }
}

const MAX_FILE: u64 = 300 * 1024 * 1024;

/// Un archivo que nombra un mapa, solo si de verdad está adentro de la carpeta de ese mapa.
/// Los mapas se hacen en Windows: "\\" separa carpetas y no importan las mayúsculas.
fn inside(dir: &Path, name: &str) -> Option<PathBuf> {
    let d = dir.canonicalize().ok()?;
    let mut p = d.clone();
    for part in name.replace('\\', "/").split('/').filter(|s| !s.is_empty() && *s != ".") {
        let exact = p.join(part);
        p = if exact.exists() { exact } else {
            fs::read_dir(&p).ok()?.flatten().find(|e| e.file_name().to_string_lossy().to_lowercase() == part.to_lowercase())?.path()
        };
    }
    let p = p.canonicalize().ok()?;
    p.starts_with(&d).then_some(p)
}

/// Manda un archivo, con pedidos por partes (el visor los usa para adelantar el audio).
fn send_file(req: &Request<Vec<u8>>, p: &Path, cache: &str) -> Res {
    // Solo archivos normales y de tamaño razonable: algo como /dev/zero no termina nunca y llena la memoria.
    if !fs::metadata(p).map(|m| m.is_file() && m.len() <= MAX_FILE).unwrap_or(false) { return empty(404) }
    let Ok(body) = fs::read(p) else { return empty(404) };
    let len = body.len();
    let range = req.headers().get("range").and_then(|v| v.to_str().ok()).and_then(|r| r.strip_prefix("bytes="))
        .and_then(|r| r.split_once('-'));
    if let Some((a, b)) = range {
        let (start, end) = match (a.parse::<usize>().ok(), b.parse::<usize>().ok()) {
            (Some(s), Some(e)) => (s, e.min(len.saturating_sub(1))),
            (Some(s), None) => (s, len.saturating_sub(1)),
            (None, Some(n)) => (len.saturating_sub(n), len.saturating_sub(1)),
            _ => (0, len.saturating_sub(1)),
        };
        if start <= end && end < len {
            return Response::builder().status(206).header("Content-Type", mime(p)).header("Cache-Control", cache)
                .header("Accept-Ranges", "bytes").header("Content-Range", format!("bytes {start}-{end}/{len}"))
                .body(body[start..=end].to_vec()).unwrap();
        }
        return Response::builder().status(416).header("Content-Range", format!("bytes */{len}")).body(vec![]).unwrap();
    }
    Response::builder().status(200).header("Content-Type", mime(p)).header("Cache-Control", cache)
        .header("Accept-Ranges", "bytes").body(body).unwrap()
}

/// Reenvía el pedido a los servidores publicados de osu!sensei.
fn fetch(url: &str) -> Result<(u16, String, Vec<u8>), String> {
    fetch_t(url, 60)
}
/// Junta la respuesta, con un máximo: sin tope, un servidor roto podría llenar la memoria.
fn read_body(r: ureq::Response) -> Result<Vec<u8>, String> {
    let mut body = vec![];
    r.into_reader().take(MAX_FILE + 1).read_to_end(&mut body).map_err(|e| e.to_string())?;
    if body.len() as u64 > MAX_FILE { return Err("respuesta demasiado grande".into()); }
    Ok(body)
}
fn fetch_t(url: &str, secs: u64) -> Result<(u16, String, Vec<u8>), String> {
    let r = match ureq::get(url).timeout(Duration::from_secs(secs)).call() {
        Ok(r) | Err(ureq::Error::Status(_, r)) => r,
        Err(e) => return Err(e.to_string()),
    };
    let code = r.status();
    let ctype = r.header("Content-Type").unwrap_or("application/octet-stream").to_string();
    Ok((code, ctype, read_body(r)?))
}
fn proxy(url: &str) -> Res {
    let first = fetch(url);
    // Sin respuesta del servidor de Cloudflare (o un error suyo): se prueba el repuesto.
    if !matches!(first, Ok((code, _, _)) if code < 500) {
        if let Some(rest) = url.strip_prefix(API) {
            if let Ok((code, ctype, body)) = fetch(&format!("{BACKUP}{rest}")) {
                if code < 500 { return res(code, &ctype, "no-store", body); }
            }
        }
    }
    match first {
        Ok((code, ctype, body)) => res(code, &ctype, "no-store", body),
        Err(_) => json_res(502, json!({ "error": "No hay conexión con el servidor de osu!sensei." })),
    }
}

fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 3 <= b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}
fn hex(b: &[u8]) -> String {
    b.iter().map(|b| format!("{b:02x}")).collect()
}
/// Una ruta escrita con hex(). En Linux un nombre puede no ser UTF-8.
fn unhex(s: &str) -> Option<PathBuf> {
    if s.len() % 2 != 0 { return None; }
    let bytes: Option<Vec<u8>> = (0..s.len()).step_by(2).map(|i| u8::from_str_radix(s.get(i..i + 2)?, 16).ok()).collect();
    #[cfg(unix)]
    return Some(<std::ffi::OsString as std::os::unix::ffi::OsStringExt>::from_vec(bytes?).into());
    #[cfg(not(unix))]
    String::from_utf8(bytes?).ok().map(PathBuf::from)
}
// Un solo nombre, sin salir de la carpeta. Los puntos suspensivos ("Mapa... [Hard]") valen; ".." solo, no.
fn safe_name(s: &str) -> bool {
    !s.is_empty() && s != "." && s != ".." && !s.contains(['/', '\\']) && !(cfg!(windows) && s.contains(':'))
}
fn goes_up(p: &Path) -> bool {
    p.components().any(|c| matches!(c, std::path::Component::ParentDir))
}

/// Los archivos de un skin, más los números que estén en subcarpetas ("fonts/hitcircle/default-1.png"), hasta 3 niveles.
fn skin_files(dir: &Path) -> Vec<String> {
    let (mut out, mut dirs) = (Vec::new(), vec![(dir.to_path_buf(), String::new(), 0)]);
    while let Some((d, pre, depth)) = dirs.pop() {
        for e in fs::read_dir(&d).into_iter().flatten().flatten() {
            let (Ok(t), n) = (e.file_type(), e.file_name().to_string_lossy().into_owned()) else { continue };
            if t.is_dir() && depth < 3 { dirs.push((e.path(), format!("{pre}{n}/"), depth + 1)); }
            if t.is_file() && (depth == 0 || is_number_img(&n)) { out.push(format!("{pre}{n}")); }
        }
    }
    out
}
/// "algo-7.png" o "algo-7@2x.png"
fn is_number_img(n: &str) -> bool {
    let n = n.to_lowercase();
    let Some(s) = n.strip_suffix(".png").or_else(|| n.strip_suffix(".jpg")) else { return false };
    let b = s.strip_suffix("@2x").unwrap_or(s).as_bytes();
    b.len() > 2 && b[b.len() - 1].is_ascii_digit() && b[b.len() - 2] == b'-'
}

// Replays exportados (F2 en stable, "exportar" en lazer) y bajados de otros jugadores.
fn export_dirs() -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = osu_dir().iter().map(|o| o.join("Replays")).collect();
    v.extend(lazer_dir("exports"));
    v
}
// osu! stable guarda acá cada partida que terminás: <md5 del mapa>-<fecha FILETIME de Windows>.osr
fn data_r() -> Option<PathBuf> {
    osu_dir().map(|o| o.join("Data").join("r")).filter(|d| d.is_dir())
}
fn replay_dirs() -> Vec<PathBuf> {
    let mut v = export_dirs();
    v.extend(data_r());
    v
}

/// La fecha sale del nombre del archivo (mirar la fecha de miles de archivos es lento en algunos discos).
fn ticks_ms(name: &str) -> Option<u64> {
    let t: u64 = name.strip_suffix(".osr")?.rsplit('-').next()?.parse().ok()?;
    t.checked_sub(116_444_736_000_000_000).map(|x| x / 10_000) // FILETIME de Windows (desde 1601)
}

struct Rep {
    path: PathBuf,
    mtime: u64,
    md5: Option<String>, // mapa (solo en Data/r, por el nombre)
}

/// Todas tus partidas, la más nueva primero.
fn list_replays() -> Vec<Rep> {
    let mut out = vec![];
    if let Some(d) = data_r() {
        for e in fs::read_dir(&d).into_iter().flatten().flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if let Some(ms) = ticks_ms(&name) {
                out.push(Rep { path: e.path(), mtime: ms, md5: name.split('-').next().map(str::to_string) });
            }
        }
    }
    for d in export_dirs() {
        let mut v = vec![];
        walk(&d, &mut v);
        for p in v.into_iter().filter(|p| p.extension().map(|e| e.eq_ignore_ascii_case("osr")).unwrap_or(false)) {
            let mtime = fs::metadata(&p).map(|m| mtime_ms(&m)).unwrap_or(0);
            out.push(Rep { path: p, mtime, md5: None });
        }
    }
    out.sort_by(|a, b| b.mtime.cmp(&a.mtime));
    out
}

/// Encabezado de un .osr de osu!standard: [fecha, md5 del mapa, jugador, 300, 100, 50, misses, mods]. Sin leer la partida entera.
fn replay_head(p: &Path, md5: &str, ms: u64) -> Option<Value> {
    let mut b = Vec::with_capacity(512);
    fs::File::open(p).ok()?.take(512).read_to_end(&mut b).ok()?;
    if *b.first()? != 0 { return None; } // otro modo de juego
    let mut o = 5; // modo (1) + versión (4)
    let mut text = || -> Option<String> {
        o += 1;
        if *b.get(o - 1)? != 11 { return Some(String::new()); }
        let n = *b.get(o)? as usize; // md5 y nombres: siempre menos de 128 bytes
        o += 1 + n;
        Some(String::from_utf8_lossy(b.get(o - n..o)?).into_owned())
    };
    text()?;
    let player = text()?;
    text()?;
    let short = |i: usize| Some(u16::from_le_bytes([*b.get(o + 2 * i)?, *b.get(o + 2 * i + 1)?]));
    // 300, 100, 50, geki, katu, miss (2 cada uno) + puntaje (4) + combo (2) + perfecto (1) = 19
    let mods = i32::from_le_bytes(b.get(o + 19..o + 23)?.try_into().ok()?);
    Some(json!([ms, md5, player, short(0)?, short(1)?, short(2)?, short(5)?, mods]))
}

/// Tus partidas terminadas (Data/r) posteriores a `since`, para la pestaña Sesiones. Las 3000 más nuevas.
fn plays_since(since: u64) -> Vec<Value> {
    let Some(d) = data_r() else { return vec![] };
    let mut v: Vec<(u64, String)> = fs::read_dir(&d).into_iter().flatten().flatten().filter_map(|e| {
        let name = e.file_name().to_string_lossy().into_owned();
        let ms = ticks_ms(&name)?;
        (ms > since && name.as_bytes().get(32) == Some(&b'-') && name.is_char_boundary(32)).then_some((ms, name))
    }).collect();
    v.sort_by(|a, b| b.0.cmp(&a.0));
    v.truncate(3000);
    v.iter().filter_map(|(ms, name)| replay_head(&d.join(name), &name[..32], *ms)).collect()
}

/// "Artista - Título [Dificultad]" desde el .osu que tenés.
fn map_name(md5: &str) -> Option<String> {
    if INDEX.read().unwrap().is_none() { lookup(""); } // al abrir la app: esperar a que esté el índice
    let path = INDEX.read().ok()?.as_ref()?.by_md5.get(md5)?.clone();
    let text = String::from_utf8_lossy(&fs::read(path).ok()?).into_owned();
    let get = |k: &str| text.lines().find_map(|l| l.strip_prefix(k)).map(|v| v.trim().to_string());
    Some(format!("{} - {} [{}]", get("Artist:")?, get("Title:")?, get("Version:")?))
}

fn rep_json(r: &Rep) -> Value {
    let name = r.md5.as_deref().and_then(map_name)
        .or_else(|| r.md5.is_none().then(|| r.path.file_stem().map(|s| s.to_string_lossy().into_owned())).flatten())
        .unwrap_or_else(|| "Partida (mapa que no está en tu carpeta)".into());
    json!({ "id": hex(r.path.as_os_str().as_encoded_bytes()), "name": name, "mtime": r.mtime, "mine": r.md5.is_some(), "md5": r.md5 })
}

// ---------- segundo plano (Windows): al cerrar, la app puede quedar en un ícono al lado del reloj ----------
// settings.json, onClose: "tray" (segundo plano), "close" (cerrar) o nada (la página pregunta).
#[cfg(windows)]
mod background {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::SeqCst};
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    static HIDDEN: AtomicBool = AtomicBool::new(false);
    static ASKED: AtomicBool = AtomicBool::new(false);
    static TURN: AtomicU32 = AtomicU32::new(0);
    static LABELS: Mutex<Option<(String, String)>> = Mutex::new(None); // "Abrir" y "Cerrar" en el idioma de la página

    fn js(app: &AppHandle, code: &str) {
        if let Some(w) = app.get_webview_window("main") { let _ = w.eval(code); }
    }
    pub fn labels(open: String, quit: String) { *LABELS.lock().unwrap() = Some((open, quit)); }
    pub fn stay() { ASKED.store(false, SeqCst); }

    fn tray(app: &AppHandle) -> tauri::Result<()> {
        let (open, quit) = LABELS.lock().unwrap().clone().unwrap_or(("Abrir".into(), "Cerrar".into()));
        let menu = Menu::with_items(app, &[&MenuItem::with_id(app, "open", open, true, None::<&str>)?, &MenuItem::with_id(app, "quit", quit, true, None::<&str>)?])?;
        let mut b = TrayIconBuilder::with_id("bg").tooltip("osu!sensei").menu(&menu).show_menu_on_left_click(false)
            .on_menu_event(|app, e| if e.id.as_ref() == "quit" { app.exit(0) } else { show(app) })
            .on_tray_icon_event(|t, e| if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e { show(t.app_handle()) });
        if let Some(i) = app.default_window_icon() { b = b.icon(i.clone()); }
        b.build(app).map(|_| ())
    }

    pub fn hide(app: &AppHandle) {
        let app = app.clone();
        std::thread::spawn(move || {
            let a = app.clone();
            let _ = app.run_on_main_thread(move || {
                stay();
                let Some(w) = a.get_webview_window("main") else { return };
                if HIDDEN.load(SeqCst) { return; }
                if tray(&a).is_err() { let _ = w.minimize(); return; } // sin ícono no habría cómo volver
                HIDDEN.store(true, SeqCst);
                js(&a, "window.osuBg?.(true)");
                let _ = w.hide();
                let page: &tauri::Webview = w.as_ref();
                let _ = page.hide(); // que tampoco dibuje: si no, sigue gastando placa de video mientras jugás
                // Escondida, el navegador frena los relojes de la página: la app le avisa cada 5 segundos que mire si hay partidas.
                let turn = TURN.fetch_add(1, SeqCst) + 1;
                std::thread::spawn(move || loop {
                    std::thread::sleep(Duration::from_secs(5));
                    if !HIDDEN.load(SeqCst) || TURN.load(SeqCst) != turn { break; }
                    js(&a, "window.osuTick?.()");
                });
            });
        });
    }

    pub fn show(app: &AppHandle) {
        let app = app.clone();
        // En otro hilo: el ícono no se puede sacar mientras atiende su propio clic.
        std::thread::spawn(move || {
            let a = app.clone();
            let _ = app.run_on_main_thread(move || {
                stay();
                HIDDEN.store(false, SeqCst);
                a.remove_tray_by_id("bg");
                if let Some(w) = a.get_webview_window("main") { let page: &tauri::Webview = w.as_ref(); let _ = page.show(); let _ = w.show(); let _ = w.unminimize(); let _ = w.set_focus(); }
                js(&a, "window.osuBg?.(false)");
            });
        });
    }

    /// La X. Si la página no contesta (se colgó), la segunda X cierra.
    pub fn on_close(w: &tauri::Window, api: &tauri::CloseRequestApi) {
        let app = w.app_handle();
        match settings(&ctx().data)["onClose"].as_str() {
            Some("close") => {}
            Some("tray") => { api.prevent_close(); hide(app); }
            _ => if !ASKED.swap(true, SeqCst) { api.prevent_close(); js(app, "window.osuClosing?.()"); }
        }
    }

    /// Aviso de Windows sin sonido y corto. Solo en segundo plano: con la ventana abierta avisa la página.
    pub fn notify(app: &AppHandle, title: &str, text: &str) -> bool {
        use tauri_winrt_notification::{Duration as Len, Toast};
        if !HIDDEN.load(SeqCst) { return false; }
        // Sin instalar, Windows no conoce la app y no mostraría nada: mientras se programa sale como PowerShell.
        let id = if cfg!(debug_assertions) { Toast::POWERSHELL_APP_ID.to_string() } else { app.config().identifier.clone() };
        let a = app.clone();
        Toast::new(&id).title(title).text1(text).sound(None).duration(Len::Short)
            .on_activated(move |_| { show(&a); Ok(()) }).show().is_ok()
    }
}

// ---------- API local ----------
fn api(app: &AppHandle, req: &Request<Vec<u8>>, parts: &[String], query: &str) -> Res {
    let what = parts.first().map(String::as_str).unwrap_or("");
    let arg = parts.get(1).map(String::as_str).unwrap_or("");
    // Lo que hace algo (bajar, abrir, actualizar…) solo por POST: una imagen o un link metidos en la página no alcanzan.
    if ["window", "applogin", "download", "open", "pickosu", "savedata", "update-install"].contains(&what) && req.method() != "POST" { return empty(405); }
    match what {
        "status" => {
            // try_lock: mientras se arma el índice no hay que esperar
            let n = INDEX.try_read().ok().and_then(|g| g.as_ref().map(|i| i.by_md5.len())).unwrap_or(0);
            json_res(200, json!({ "local": true, "desktop": true, "online": true,
                "osuDir": osu_dir().map(|p| p.to_string_lossy().into_owned()),
                "lazerDir": lazer_dir("").map(|p| p.to_string_lossy().trim_end_matches(['/', '\\']).to_string()), "mapsIndexed": n,
                "onClose": if cfg!(windows) { json!(settings(&ctx().data)["onClose"].as_str().unwrap_or("ask")) } else { Value::Null } }))
        }
        #[cfg(windows)]
        "window" => {
            let q = |k: &str| query.split('&').find_map(|kv| kv.strip_prefix(k)?.strip_prefix('=')).map(pct_decode).unwrap_or_default();
            if ["tray", "close", "ask"].contains(&q("save").as_str()) { save_setting("onClose", Path::new(&q("save"))); }
            match arg {
                "tray" => background::hide(app),
                "close" => app.exit(0),
                "stay" => background::stay(),
                "labels" => background::labels(q("open"), q("quit")),
                "notify" => return json_res(200, json!({ "ok": background::notify(app, &q("title"), &q("text")) })),
                _ => {}
            }
            json_res(200, json!({ "ok": true }))
        }
        "owned" => json_res(200, json!({ "md5s": owned_md5s() })),
        "applogin" => match app_login(app.clone()) {
            Ok(()) => json_res(200, json!({ "ok": true })),
            Err(e) => json_res(500, json!({ "error": e })),
        },
        "download" => download(app, arg),
        // Links de afuera (Discord, Ko-fi, osu.ppy.sh...): se abren en tu navegador. Solo http/https.
        "open" => {
            let url = query.split('&').find_map(|kv| kv.strip_prefix("url=")).map(pct_decode).unwrap_or_default();
            if !(url.starts_with("https://") || url.starts_with("http://")) { return json_res(400, json!({ "error": "Link no válido." })); }
            match open_out(app, &url) {
                Ok(()) => json_res(200, json!({ "ok": true })),
                Err(e) => json_res(500, json!({ "error": e })),
            }
        }
        "pickosu" => pick_osu(app),
        "savedata" => save_data(app, req),
        "update" => check_update(app),
        "update-install" => install_update(app),
        "beatmap" if arg.len() == 32 && arg.bytes().all(|c| c.is_ascii_hexdigit()) => {
            if let Some(p) = lookup(arg) {
                if let Ok(b) = fs::read(&p) {
                    let audio = p.extension().map(|e| e.eq_ignore_ascii_case("osu")).unwrap_or(false)
                        .then(|| format!("/api/audio/{arg}"));
                    return json_res(200, json!({ "osu": String::from_utf8_lossy(&b), "audio": audio, "source": "local" }));
                }
            }
            proxy(&format!("{API}/api/beatmap/{arg}"))
        }
        "audio" => {
            let Some(p) = lookup(arg) else { return empty(404) };
            let text = String::from_utf8_lossy(&fs::read(&p).unwrap_or_default()).into_owned();
            let name = text.lines().find_map(|l| l.strip_prefix("AudioFilename:")).map(|s| s.trim().to_string());
            match (name, p.parent()) {
                (Some(n), Some(dir)) => inside(dir, &n).map_or_else(|| empty(404), |f| send_file(req, &f, "no-store")),
                _ => empty(404),
            }
        }
        "replays" => {
            let limit = query.split('&').find_map(|kv| kv.strip_prefix("limit=")).and_then(|v| v.parse().ok()).unwrap_or(50usize);
            let mut all = list_replays();
            // ?md5=: solo las partidas de ese mapa (y las exportadas, que no dicen de qué mapa son)
            if let Some(m) = query.split('&').find_map(|kv| kv.strip_prefix("md5=")) { all.retain(|r| r.md5.as_deref().map_or(true, |x| x == m)); }
            let list: Vec<Value> = all.iter().take(limit).map(rep_json).collect();
            json_res(200, json!({ "replays": list, "total": all.len() }))
        }
        "plays" => {
            let since = query.split('&').find_map(|kv| kv.strip_prefix("since=")).and_then(|v| v.parse().ok()).unwrap_or(0u64);
            json_res(200, json!({ "plays": plays_since(since) }))
        }
        // La partida más nueva (la página pregunta cada pocos segundos para avisarte cuando terminás un mapa).
        "latest" => json_res(200, json!({ "replay": list_replays().first().map(rep_json) })),
        "replay" => {
            let Some(p) = unhex(arg) else { return empty(400) };
            let ok = p.extension().map(|e| e.eq_ignore_ascii_case("osr")).unwrap_or(false)
                && !goes_up(&p)
                && replay_dirs().iter().any(|d| p.starts_with(d));
            if ok { send_file(req, &p, "no-store") } else { empty(403) }
        }
        "skins" => {
            let Some(skins) = osu_dir().map(|o| o.join("Skins")) else { return json_res(200, json!({ "skins": [] })) };
            if arg.is_empty() {
                let mut names: Vec<String> = fs::read_dir(&skins).into_iter().flatten().flatten()
                    .filter(|e| e.path().is_dir())
                    .map(|e| e.file_name().to_string_lossy().into_owned()).collect();
                names.sort_by_key(|n| n.to_lowercase());
                return json_res(200, json!({ "skins": names }));
            }
            if !safe_name(arg) { return empty(403); }
            let dir = skins.join(arg);
            match parts.get(2) {
                None => {
                    let files = skin_files(&dir);
                    json_res(200, json!({ "name": arg, "files": files }))
                }
                Some(_) if parts[2..].iter().all(|p| safe_name(p)) => send_file(req, &parts[2..].iter().fold(dir, |d, p| d.join(p)), "max-age=3600"),
                _ => empty(403),
            }
        }
        // Todo lo demás (perfil, .osu por id, ...) lo resuelve el servidor publicado.
        _ => {
            let path = req.uri().path();
            proxy(&format!("{API}{path}{}", if query.is_empty() { String::new() } else { format!("?{query}") }))
        }
    }
}

// ---------- iniciar sesión con osu! ----------
// Se abre el navegador de siempre (ahí ya tenés la sesión de osu! iniciada). El Worker hace el OAuth y vuelve a
// http://127.0.0.1:<puerto>/ con #/perfil?login=... ; esa página chiquita nos manda el # y la app lo usa.
const LOGIN_PAGE: &str = r#"<!doctype html><meta charset="utf-8"><title>osu!sensei</title>
<body style="background:#131118;color:#ece8f4;font:600 20px system-ui;display:grid;place-items:center;height:100vh;margin:0">
<div id="m">Un momento…</div>
<script>fetch('/done' + location.search + '&h=' + encodeURIComponent(location.hash)).then(function () {
  document.getElementById('m').textContent = location.hash.indexOf('login=') >= 0
    ? '¡Listo! Ya podés cerrar esta pestaña y volver a osu!sensei.' : 'No se pudo iniciar sesión. Volvé a osu!sensei y probá de nuevo.';
});</script>"#;

fn pct_encode(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

/// Un número al azar (la semilla de RandomState la da el sistema).
fn random() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    std::collections::hash_map::RandomState::new().build_hasher().finish()
}

fn app_login(app: AppHandle) -> Result<(), String> {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    // Un código al azar en la dirección de vuelta: otra página no puede contestar en lugar de osu!.
    let key = format!("{:016x}{:016x}", random(), random());
    let url = format!("{API}/api/login?return={}", pct_encode(&format!("http://127.0.0.1:{port}/?k={key}")));
    open_out(&app, &url)?;
    // Espera 10 minutos como mucho, y solo el último intento: si cancelás y probás de nuevo, el anterior se cierra.
    static TRY: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let mine = TRY.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let start = Instant::now();
    std::thread::spawn(move || {
        let wait = || start.elapsed() < Duration::from_secs(600) && TRY.load(std::sync::atomic::Ordering::SeqCst) == mine;
        let Some(hash) = login_wait(&listener, &key, wait) else { return };
        if let Some(w) = app.get_webview_window("main") {
            let t = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
            let _ = w.eval(format!("location.replace('/?l={t}' + {})", serde_json::to_string(&hash).unwrap()));
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
    });
    Ok(())
}

/// Atiende la vuelta del inicio de sesión hasta que llega la respuesta con el código de este intento.
fn login_wait(listener: &std::net::TcpListener, key: &str, wait: impl Fn() -> bool) -> Option<String> {
    use std::io::{BufRead, BufReader, Write};
    let (home, done) = (format!("/?k={key}"), format!("/done?k={key}&h="));
    while wait() {
        let Ok((mut stream, _)) = listener.accept() else { std::thread::sleep(Duration::from_millis(100)); continue };
        // Quien se conecta y no manda nada no puede dejar esperando a los demás.
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
        let mut line = String::new();
        let _ = BufReader::new(std::io::Read::take(&stream, 16384)).read_line(&mut line);
        let path = line.split_whitespace().nth(1).unwrap_or("/").to_string();
        let reply = |stream: &mut std::net::TcpStream, code: &str, ctype: &str, body: &str| {
            let _ = write!(stream, "HTTP/1.1 {code}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        };
        if let Some(h) = path.strip_prefix(done.as_str()) {
            reply(&mut stream, "200 OK", "text/plain", "ok");
            // solo lo que manda el Worker: #/perfil?login=<base64url> o #login-error
            return Some(pct_decode(h).chars().filter(|c| c.is_ascii_alphanumeric() || "#/?=_-".contains(*c)).collect());
        } else if path == home {
            reply(&mut stream, "200 OK", "text/html; charset=utf-8", LOGIN_PAGE);
        } else {
            reply(&mut stream, "404 Not Found", "text/plain", "");
        }
    }
    None
}

// ---------- descargas: bajar el .osz y pasárselo a osu! para que lo importe ----------
/// En el disco y no en /tmp, que en muchas distros de Linux es memoria RAM. Se vacía al abrir la app.
fn downloads_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_cache_dir().ok().map(|d| d.join("descargas"))
}

fn download(app: &AppHandle, set: &str) -> Res {
    if set.is_empty() || !set.bytes().all(|c| c.is_ascii_digit()) { return empty(400); }
    let body = match fetch_t(&format!("https://osu.direct/api/d/{set}"), 300) {
        Ok((200, _, b)) if b.starts_with(b"PK") => b, // un .osz es un .zip
        _ => return json_res(502, json!({ "error": "No se pudo bajar el mapa. Probá de nuevo en un rato." })),
    };
    let Some(dir) = downloads_dir(app) else { return json_res(500, json!({ "error": "No pude guardar el mapa." })) };
    let _ = fs::create_dir_all(&dir);
    let file = dir.join(format!("{set}.osz"));
    if fs::write(&file, &body).is_err() { return json_res(500, json!({ "error": "No pude guardar el mapa." })); }
    // Windows, con osu! stable: osu!.exe <archivo.osz> lo importa (y abre osu! si estaba cerrado).
    #[cfg(windows)]
    let stable = osu_dir().map(|d| d.join("osu!.exe")).filter(|p| p.is_file())
        .map(|e| std::process::Command::new(e).arg(&file).spawn().is_ok()).unwrap_or(false);
    // Linux (osu! stable con Wine): se deja el .osz en Songs y osu! lo importa solo cuando vuelve a mirar esa carpeta.
    #[cfg(not(windows))]
    let stable = songs_dir().filter(|d| d.is_dir())
        .map(|d| fs::copy(&file, d.join(format!("{set}.osz"))).is_ok()).unwrap_or(false);
    #[cfg(not(windows))]
    if stable { let _ = fs::remove_file(&file); }
    // Si no, se abre con el programa que tenga la compu para .osz (por ejemplo lazer).
    let opened = stable || open_out(app, &file.to_string_lossy()).is_ok();
    if opened { json_res(200, json!({ "ok": true, "copied": cfg!(not(windows)) && stable })) } else {
        let _ = app.opener().reveal_item_in_dir(&file);
        json_res(200, json!({ "ok": false, "error": "Lo bajé, pero no pude abrir osu!: te muestro el archivo." }))
    }
}

// ---------- elegir la carpeta de osu! a mano ----------
// ---------- guardar tus datos (exportar): la página manda el archivo y acá elegís dónde guardarlo ----------
fn save_data(app: &AppHandle, req: &Request<Vec<u8>>) -> Res {
    if req.body().is_empty() || !req.body().starts_with(b"{") { return json_res(400, json!({ "error": "No hay datos para guardar." })); }
    let picked = app.dialog().file().set_title("Guardar tus datos de osu!sensei").set_file_name("osu-sensei-mis-datos.json")
        .add_filter("JSON", &["json"]).blocking_save_file();
    let Some(p) = picked.and_then(|f| f.into_path().ok()) else { return json_res(200, json!({ "ok": false, "cancel": true })) };
    match fs::write(&p, req.body()) {
        Ok(()) => json_res(200, json!({ "ok": true })),
        Err(e) => json_res(500, json!({ "error": e.to_string() })),
    }
}

fn pick_osu(app: &AppHandle) -> Res {
    let picked = app.dialog().file().set_title("Elegí la carpeta de osu! (donde está osu!.exe) o la de osu!lazer").blocking_pick_folder();
    let Some(p) = picked.and_then(|f| f.into_path().ok()) else { return json_res(200, json!({ "ok": false, "cancel": true })) };
    if looks_like_osu(&p) {
        save_setting("osuDir", &p);
        *OSU.write().unwrap() = Some(p.clone());
    } else if looks_like_lazer(&p) {
        save_setting("lazerDir", &p);
        *LAZER.write().unwrap() = Some(p.clone());
        *LAZER_AT.lock().unwrap() = None; // revisar lazer de nuevo ya
    } else {
        return json_res(200, json!({ "ok": false, "error": "Esa carpeta no parece la de osu!: tiene que tener osu!.exe o la carpeta Songs (o ser la carpeta de osu!lazer)." }));
    }
    // Se vuelve a armar con la carpeta nueva. BUILD: primero termina el que esté armando con la anterior.
    { let _g = BUILD.lock().unwrap(); *INDEX.write().unwrap() = None; }
    std::thread::spawn(|| { lookup(""); });
    json_res(200, json!({ "ok": true, "osuDir": p.to_string_lossy() }))
}

// ---------- versiones nuevas (GitHub Releases, firmadas con la llave de ~/.tauri/osu-coach.key) ----------
fn check_update(app: &AppHandle) -> Res {
    let r = tauri::async_runtime::block_on(async { app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string()) });
    match r {
        Ok(Some(u)) => json_res(200, json!({ "available": true, "version": u.version, "current": u.current_version })),
        Ok(None) => json_res(200, json!({ "available": false })),
        Err(e) => json_res(200, json!({ "available": false, "error": e })),
    }
}

/// Baja el instalador nuevo y lo corre (en Windows cierra la app, actualiza y la vuelve a abrir).
fn install_update(app: &AppHandle) -> Res {
    let r: Result<bool, String> = tauri::async_runtime::block_on(async {
        let Some(u) = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())? else { return Ok(false) };
        u.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
        Ok(true)
    });
    match r {
        Ok(true) => app.restart(),
        Ok(false) => json_res(200, json!({ "ok": false, "error": "Ya tenés la última versión." })),
        Err(e) => json_res(200, json!({ "ok": false, "error": format!("No se pudo actualizar: {e}") })),
    }
}

/// Links que no son de la app (osu.ppy.sh, Discord, osu://...) se abren afuera, en el navegador o en osu!.
fn is_internal(url: &tauri::Url) -> bool {
    url.host_str() == Some("coach.localhost") || ["coach", "about", "blob", "data"].contains(&url.scheme())
}

/// La base de mapas publicada (se actualiza sola). Viene partida: data/maps.json, data/maps-2.json…
/// Se guarda una copia de cada parte para usar sin internet.
fn maps_db(name: &str) -> Res {
    let (copy, tag) = (ctx().data.join(name), ctx().data.join(format!("{name}.etag")));
    // Si ya está la última copia, el servidor contesta 304 y no se baja de nuevo (son decenas de MB por apertura).
    let t = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let mut q = ureq::get(&format!("{SITE}/data/{name}?t={t}")).timeout(Duration::from_secs(60));
    let saved = fs::read(&copy).ok().filter(|b| b.starts_with(b"{") && b.trim_ascii_end().ends_with(b"}")); // si está cortada, se baja de nuevo
    if saved.is_some() { if let Ok(t) = fs::read_to_string(&tag) { q = q.set("If-None-Match", &t); } }
    if let Ok(r) = q.call() {
        if r.status() == 200 {
            let etag = r.header("ETag").map(str::to_string);
            if let Some(body) = read_body(r).ok().filter(|b| b.starts_with(b"{")) {
                // Con otro nombre y se renombra al final: si la app se cierra justo ahí, queda la copia anterior entera.
                let tmp = ctx().data.join(format!("{name}.nuevo"));
                let _ = fs::remove_file(&tag);
                if fs::write(&tmp, &body).is_ok() && fs::rename(&tmp, &copy).is_ok() { if let Some(e) = etag { let _ = fs::write(&tag, e); } }
                return res(200, "application/json", "no-store", body);
            }
        }
    }
    match saved {
        Some(b) => res(200, "application/json", "no-store", b),
        None => json_res(503, json!({ "error": "No pude bajar la base de mapas." })),
    }
}

fn handle(app: &AppHandle, req: &Request<Vec<u8>>) -> Res {
    let uri = req.uri();
    let query = uri.query().unwrap_or("").to_string();
    let path = uri.path().trim_start_matches('/');
    if let Some(rest) = path.strip_prefix("api/") {
        let parts: Vec<String> = rest.split('/').filter(|s| !s.is_empty()).map(pct_decode).collect();
        return api(app, req, &parts, &query);
    }
    if let Some(name) = path.strip_prefix("data/") {
        let n = name.strip_prefix("maps").and_then(|s| s.strip_suffix(".json")).unwrap_or("x");
        if n.is_empty() || n.strip_prefix('-').is_some_and(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit())) {
            return maps_db(name);
        }
    }
    let file = if path.is_empty() { "index.html".to_string() } else { pct_decode(path) };
    if file.contains("..") { return empty(403); }
    // Archivos de la página: dentro del programa (versión instalada) o en web/ (mientras se programa).
    if let Some(a) = app.asset_resolver().get(file.clone()) {
        let mut r = res(200, &a.mime_type, "no-store", a.bytes);
        // Qué puede cargar la página (tauri.conf.json, "csp"): Tauri le agrega los hashes de los scripts de index.html.
        if let Some(v) = a.csp_header.and_then(|c| c.parse().ok()) { r.headers_mut().insert("Content-Security-Policy", v); }
        return r;
    }
    let disk = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("web").join(&file);
    if cfg!(debug_assertions) && disk.is_file() { return send_file(req, &disk, "no-store"); }
    empty(404)
}

// Desde la ventana: en otro hilo, para no congelarla mientras se abre el navegador.
fn open_later(app: &AppHandle, url: &str) {
    if !["https:", "http:", "osu:", "mailto:"].iter().any(|s| url.starts_with(s)) { return; }
    let (app, url) = (app.clone(), url.to_string());
    std::thread::spawn(move || { let _ = open_out(&app, &url); });
}

fn main() {
    // Linux: con algunas placas (Intel) WebKit pierde memoria de video con DMA-BUF hasta que la app se cuelga.
    // Para volver a prenderlo: WEBKIT_DISABLE_DMABUF_RENDERER=0 antes de abrir la app.
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
    let app = tauri::Builder::default();
    // Abrirla de nuevo trae la ventana que ya está (tiene que ser el primer plugin).
    #[cfg(windows)]
    let app = app.plugin(tauri_plugin_single_instance::init(|app, _, _| background::show(app)))
        .on_window_event(|w, e| if let tauri::WindowEvent::CloseRequested { api, .. } = e { background::on_close(w, api) });
    #[cfg(target_os = "linux")]
    let app = app.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        if let Some(w) = app.get_webview_window("main") { let _ = w.unminimize(); let _ = w.show(); let _ = w.set_focus(); }
    }));
    app.plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .register_asynchronous_uri_scheme_protocol("coach", |ctx, req, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(handle(&app, &req)));
        })
        .setup(|app| {
            let data = app.path().app_data_dir()?;
            fs::create_dir_all(&data)?;
            if let Some(d) = downloads_dir(app.handle()) { let _ = fs::remove_dir_all(d); } // las descargas de la vez anterior
            let osu = find_osu_dir(&data);
            *OSU.write().unwrap() = osu;
            *LAZER.write().unwrap() = settings(&data)["lazerDir"].as_str().map(PathBuf::from).filter(|d| looks_like_lazer(d));
            let _ = CTX.set(Ctx { data });
            std::thread::spawn(|| { lookup(""); }); // arma el índice de mapas en segundo plano
            let (h1, h2) = (app.handle().clone(), app.handle().clone());
            WebviewWindowBuilder::new(app, "main", WebviewUrl::CustomProtocol("coach://localhost/".parse().unwrap()))
                .on_navigation(move |url| {
                    let ok = is_internal(url);
                    if !ok { open_later(&h1, url.as_str()); }
                    ok
                })
                .on_new_window(move |url, _| {
                    open_later(&h2, url.as_str());
                    NewWindowResponse::Deny
                })
                // Los replays que se arrastran los recibe la página (web/app.js), no Tauri.
                .disable_drag_drop_handler()
                .title("osu!sensei")
                .inner_size(1280.0, 860.0)
                .min_inner_size(900.0, 600.0)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("no se pudo abrir osu!sensei");
}

#[cfg(test)]
mod tests {
    use super::{replay_head, without_appdir};
    #[test]
    fn lee_el_encabezado_de_un_replay() {
        let mut b = vec![0u8, 1, 2, 3, 4];
        for s in ["0123456789abcdef0123456789abcdef", "Jugador", "fedcba9876543210fedcba9876543210"] { b.push(11); b.push(s.len() as u8); b.extend(s.as_bytes()); }
        for n in [300u16, 20, 3, 0, 0, 7] { b.extend(n.to_le_bytes()); }
        b.extend(123456i32.to_le_bytes()); b.extend(250u16.to_le_bytes()); b.push(0); b.extend(72i32.to_le_bytes());
        let p = std::env::temp_dir().join("osu-sensei-prueba.osr");
        std::fs::write(&p, &b).unwrap();
        let ok = replay_head(&p, "abc", 5);
        std::fs::write(&p, &b[..60]).unwrap(); // cortado: no tiene que romperse
        let cut = replay_head(&p, "abc", 5);
        std::fs::remove_file(&p).unwrap();
        assert_eq!(ok, Some(serde_json::json!([5, "abc", "Jugador", 300, 20, 3, 7, 72])));
        assert_eq!(cut, None);
    }
    #[test]
    fn saca_solo_lo_del_appimage() {
        let d = "/tmp/.mount_osu1";
        assert_eq!(without_appdir("/tmp/.mount_osu1/usr/lib:/opt/lib", d).as_deref(), Some("/opt/lib"));
        assert_eq!(without_appdir("/tmp/.mount_osu1/usr/lib:", d), None);
        assert_eq!(without_appdir("/tmp/.mount_osu12/lib", d).as_deref(), Some("/tmp/.mount_osu12/lib"));
        assert_eq!(without_appdir("a::b", d).as_deref(), Some("a::b"));
    }
}

#[cfg(test)]
mod tests_archivos {
    use super::*;

    #[test]
    fn numeros_del_skin_en_subcarpetas() {
        let d = std::env::temp_dir().join(format!("sensei-skin-{}", std::process::id()));
        fs::create_dir_all(d.join("Fonts/hit")).unwrap();
        for f in ["skin.ini", "cursor.png", "Fonts/hit/default-1@2x.png", "Fonts/hit/otra.png"] { fs::write(d.join(f), "x").unwrap(); }
        let mut v = skin_files(&d);
        v.sort();
        let _ = fs::remove_dir_all(&d);
        assert_eq!(v, ["Fonts/hit/default-1@2x.png", "cursor.png", "skin.ini"]);
    }

    #[test]
    fn el_login_solo_acepta_su_codigo() {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let at = l.local_addr().unwrap();
        l.set_nonblocking(true).unwrap();
        let t = Instant::now();
        let h = std::thread::spawn(move || login_wait(&l, "abc", || t.elapsed() < Duration::from_secs(15)));
        let ask = |p: &str| { let mut s = std::net::TcpStream::connect(at).unwrap(); write!(s, "GET {p} HTTP/1.1\r\n\r\n").unwrap(); let mut o = String::new(); let _ = s.read_to_string(&mut o); o };
        let _mudo = std::net::TcpStream::connect(at).unwrap(); // se conecta y no manda nada
        assert!(ask("/done?h=%23%2Fperfil%3Flogin%3Dmalo").contains("404"));
        assert!(ask("/done?k=otro&h=%23x").contains("404"));
        assert!(ask("/?k=abc").contains("Un momento"));
        assert!(ask("/done?k=abc&h=%23%2Fperfil%3Flogin%3Dbien").contains("200 OK"));
        assert_eq!(h.join().unwrap().as_deref(), Some("#/perfil?login=bien"));
        assert!(t.elapsed() < Duration::from_secs(10));
    }
    #[test]
    fn nombres_con_puntos() {
        assert!(safe_name("Artista - Mapa... [Hard].osr") && safe_name("..skin"));
        assert!(!safe_name("..") && !safe_name("a/../b") && !safe_name("..\\b") && !safe_name(""));
        assert!(!goes_up(Path::new("Replays/Mapa... (2026).osr")) && goes_up(Path::new("Replays/../secreto.osr")));
    }
    #[test]
    fn la_cancion_no_sale_de_la_carpeta() {
        let base = std::env::temp_dir().join(format!("osu-sensei-test-{}", std::process::id()));
        let dir = base.join("mapa");
        fs::create_dir_all(dir.join("sub")).unwrap();
        for f in ["mapa/a...b.mp3", "mapa/sub/c.mp3", "afuera.mp3"] { fs::write(base.join(f), b"x").unwrap(); }
        assert!(inside(&dir, "a...b.mp3").is_some() && inside(&dir, "sub/c.mp3").is_some());
        assert!(inside(&dir, "../afuera.mp3").is_none() && inside(&dir, &base.join("afuera.mp3").to_string_lossy()).is_none());
        let req = Request::builder().body(vec![]).unwrap();
        assert_eq!(send_file(&req, &dir.join("a...b.mp3"), "no-store").status(), 200);
        assert_eq!(send_file(&req, &dir.join("sub"), "no-store").status(), 404); // una carpeta no es un archivo
        fs::remove_dir_all(&base).unwrap();
    }
    #[test]
    fn la_cancion_se_encuentra_como_en_windows() {
        let d = std::env::temp_dir().join(format!("sensei-audio-{}", std::process::id()));
        fs::create_dir_all(d.join("SFX")).unwrap();
        for f in ["audio.mp3", "SFX/a...b.mp3"] { fs::write(d.join(f), b"x").unwrap(); }
        let ok = [inside(&d, "Audio.MP3"), inside(&d, "sfx\\A...b.mp3"), inside(&d, "./audio.mp3")].iter().all(Option::is_some);
        let bad = [inside(&d, "..\\x"), inside(&d, "../../etc/hostname"), inside(&d, "/etc/hostname"), inside(&d, "no.mp3")].iter().all(Option::is_none);
        let req = Request::builder().header("range", "bytes=50-60").body(vec![]).unwrap();
        let range = send_file(&req, &d.join("audio.mp3"), "no-store").status();
        fs::remove_dir_all(&d).unwrap();
        assert!(ok && bad);
        assert_eq!(range, 416);
    }
    #[test]
    fn carpeta_de_mapas_y_lazer_movidos() {
        let d = std::env::temp_dir().join(format!("sensei-dirs-{}", std::process::id()));
        fs::create_dir_all(d.join("Otra/Mapas")).unwrap();
        assert_eq!(songs_of(&d), d.join("Songs"));
        fs::write(d.join("osu!.cfg"), "BeatmapDirectory = Mal").unwrap();
        fs::write(d.join("osu!.ana.cfg"), "Volume = 1\r\nBeatmapDirectory = Otra\\Mapas\r\n").unwrap();
        let songs = songs_of(&d);
        fs::write(d.join("osu!.ana.cfg"), format!("BeatmapDirectory = Z:{}\r\n", d.join("Otra/Mapas").display()).replace('/', "\\")).unwrap();
        if cfg!(unix) { assert_eq!(songs_of(&d), d.join("Otra/Mapas")); } // Z: de Wine
        assert_eq!(moved_lazer(&d), None);
        fs::write(d.join("storage.ini"), format!("FullPath = {}\n", d.join("Otra").display())).unwrap();
        let lazer = moved_lazer(&d);
        fs::remove_dir_all(&d).unwrap();
        assert_eq!((songs, lazer), (d.join("Otra/Mapas"), Some(d.join("Otra"))));
    }
    #[cfg(unix)]
    #[test]
    fn ruta_que_no_es_utf8() {
        use std::os::unix::ffi::OsStrExt;
        let p = Path::new(std::ffi::OsStr::from_bytes(b"/r/a\xff.osr"));
        assert_eq!(unhex(&hex(p.as_os_str().as_encoded_bytes())).as_deref(), Some(p));
        assert_eq!(unhex("abc"), None);
    }
}
