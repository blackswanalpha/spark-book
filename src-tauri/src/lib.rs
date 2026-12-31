mod agent;
mod backdrop;
mod checkpoint;
mod console;
#[cfg(target_os = "linux")]
mod media;
mod drafts;
mod environments;
mod library;
mod page;
mod project;
mod project_new;
mod pty;
mod pty_io;
mod pty_sink;
mod save;
mod takes;
mod update_env;
mod watch;

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::Manager;
use tauri_plugin_store::StoreExt;
use thiserror::Error;

#[derive(Error, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", content = "data")]
pub enum HostError {
    #[error("not found: {path}")]
    NotFound { path: String },
    #[error("permission denied: {path}")]
    PermissionDenied { path: String },
    #[error("not utf-8: {path}")]
    NotUtf8 { path: String },
    #[error("is a directory: {path}")]
    IsADirectory { path: String },
    #[error("already exists: {path}")]
    AlreadyExists { path: String },
    #[error("invalid path: {path}: {reason}")]
    InvalidPath { path: String, reason: String },
    #[error("internal: {message}")]
    Internal { message: String },
}

impl HostError {
    /// The error `e` met on `path`, as the kind the UI has words for.
    fn at(path: impl AsRef<std::path::Path>, e: std::io::Error) -> Self {
        use std::io::ErrorKind;
        let path = path.as_ref().to_string_lossy().into_owned();
        match e.kind() {
            ErrorKind::NotFound => HostError::NotFound { path },
            ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => {
                HostError::PermissionDenied { path }
            }
            ErrorKind::AlreadyExists => HostError::AlreadyExists { path },
            ErrorKind::IsADirectory => HostError::IsADirectory { path },
            ErrorKind::NotADirectory | ErrorKind::InvalidInput | ErrorKind::InvalidFilename => {
                HostError::InvalidPath {
                    path,
                    reason: e.to_string(),
                }
            }
            _ => HostError::Internal {
                message: e.to_string(),
            },
        }
    }
}

/// For a call that has no one path to name. Prefer `HostError::at`.
impl From<std::io::Error> for HostError {
    fn from(e: std::io::Error) -> Self {
        HostError::at("", e)
    }
}

#[derive(Serialize, Deserialize)]
pub struct WriteReceipt {
    pub path: String,
    pub bytes: usize,
    pub mtime: String,
    pub device: u64,
    pub inode: u64,
}

impl WriteReceipt {
    fn of(path: String, bytes: usize) -> Result<Self, HostError> {
        let meta = std::fs::metadata(&path).map_err(|e| HostError::at(&path, e))?;
        Ok(Self {
            path,
            bytes,
            mtime: mtime_iso(&meta),
            device: 0,
            inode: 0,
        })
    }
}

/// Basic ISO 8601 UTC, or nothing where the filesystem keeps no time.
fn mtime_iso(meta: &std::fs::Metadata) -> String {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .and_then(|d| chrono::DateTime::<chrono::Utc>::from_timestamp(d.as_secs() as i64, 0))
        .map(|dt| dt.to_rfc3339())
        .unwrap_or_default()
}

/// Run filesystem work on the blocking pool. A plain command runs on the
/// main thread, so browsing outside the project froze every window: a
/// listing of a stalled FUSE or network mount, or a read of a FIFO such as
/// `/run/user/<uid>/gnome-session-leader-fifo`, never returned.
async fn blocking<T, F>(work: F) -> Result<T, HostError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, HostError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| HostError::Internal {
            message: e.to_string(),
        })?
}

/// Largest file opened as text, and as base64. The read itself is bounded
/// because the size on disk cannot be trusted: procfs and sysfs report 0
/// for files that read back gigabytes (`/proc/self/pagemap`).
const MAX_TEXT_READ: u64 = 64 << 20;
const MAX_BINARY_READ: u64 = 256 << 20;

/// The bytes of the regular file at `path`, refusing anything past `limit`.
fn read_bounded(path: &str, limit: u64) -> Result<Vec<u8>, HostError> {
    use std::io::Read;
    let io_err = |e: std::io::Error| HostError::at(path, e);
    // metadata() follows symlinks, so a link to a file still opens. A
    // device, FIFO or socket does not: `/dev/zero` never ends and a FIFO
    // blocks the open until a writer appears.
    let meta = std::fs::metadata(path).map_err(io_err)?;
    if meta.is_dir() {
        return Err(HostError::IsADirectory { path: path.into() });
    }
    if !meta.is_file() {
        return Err(HostError::InvalidPath {
            path: path.into(),
            reason: "not a regular file".into(),
        });
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .map_err(io_err)?
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(io_err)?;
    if bytes.len() as u64 > limit {
        return Err(HostError::InvalidPath {
            path: path.into(),
            reason: format!("larger than {} MiB", limit >> 20),
        });
    }
    Ok(bytes)
}

#[tauri::command]
async fn read_file(path: String) -> Result<String, HostError> {
    blocking(move || {
        let bytes = read_bounded(&path, MAX_TEXT_READ)?;
        String::from_utf8(bytes).map_err(|_| HostError::NotUtf8 { path })
    })
    .await
}

#[tauri::command]
async fn read_dir(path: String) -> Result<Vec<DirEntry>, HostError> {
    blocking(move || read_dir_blocking(&path)).await
}

fn read_dir_blocking(path: &str) -> Result<Vec<DirEntry>, HostError> {
    let mut out = vec![];
    for entry in std::fs::read_dir(path).map_err(|e| HostError::at(path, e))? {
        let entry = entry.map_err(|e| HostError::at(path, e))?;
        if save::is_temp(&entry.path()) {
            continue;
        }
        let is_symlink = entry.file_type().is_ok_and(|t| t.is_symlink());
        // DirEntry::metadata describes the link itself, and then a linked
        // folder is neither a file nor a folder. A broken link is neither.
        let meta = if is_symlink {
            std::fs::metadata(entry.path()).ok()
        } else {
            entry.metadata().ok()
        };
        out.push(DirEntry {
            name: entry.file_name().to_string_lossy().to_string(),
            is_file: meta.as_ref().map(|m| m.is_file()).unwrap_or(false),
            is_dir: meta.as_ref().map(|m| m.is_dir()).unwrap_or(false),
            is_symlink,
        });
    }
    out.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.cmp(&b.name)));
    Ok(out)
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    pub name: String,
    /// Of what a link points at. Both are false when that is missing.
    pub is_file: bool,
    pub is_dir: bool,
    pub is_symlink: bool,
}

#[tauri::command]
async fn stat(path: String) -> Result<FileStat, HostError> {
    blocking(move || stat_blocking(path)).await
}

fn stat_blocking(path: String) -> Result<FileStat, HostError> {
    let meta = std::fs::metadata(&path).map_err(|e| HostError::at(&path, e))?;
    Ok(FileStat {
        path,
        is_file: meta.is_file(),
        is_dir: meta.is_dir(),
        size: meta.len(),
        mtime: mtime_iso(&meta),
    })
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStat {
    pub path: String,
    pub is_file: bool,
    pub is_dir: bool,
    pub size: u64,
    pub mtime: String,
}

#[tauri::command]
async fn create_file(path: String, contents: Option<String>) -> Result<FileStat, HostError> {
    blocking(move || create_file_blocking(path, contents)).await
}

fn create_file_blocking(path: String, contents: Option<String>) -> Result<FileStat, HostError> {
    let file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| HostError::at(&path, e))?;
    if let Some(contents) = contents.as_deref() {
        std::io::Write::write_all(&mut &file, contents.as_bytes())
            .map_err(|e| HostError::at(&path, e))?;
    }
    drop(file);
    stat_blocking(path)
}

#[tauri::command]
async fn mkdir(path: String) -> Result<(), HostError> {
    blocking(move || mkdir_blocking(path)).await
}

fn mkdir_blocking(path: String) -> Result<(), HostError> {
    std::fs::create_dir_all(&path).map_err(|e| HostError::at(&path, e))
}

/// Whether something has this name, a broken link included.
fn taken(path: &str) -> bool {
    std::fs::symlink_metadata(path).is_ok()
}

fn make_parent(path: &str) -> Result<(), HostError> {
    match std::path::Path::new(path).parent() {
        Some(parent) => std::fs::create_dir_all(parent).map_err(|e| HostError::at(parent, e)),
        None => Ok(()),
    }
}

#[tauri::command]
async fn rename(from: String, to: String) -> Result<(), HostError> {
    blocking(move || rename_blocking(from, to)).await
}

fn rename_blocking(from: String, to: String) -> Result<(), HostError> {
    if taken(&to) {
        return Err(HostError::AlreadyExists { path: to });
    }
    make_parent(&to)?;
    std::fs::rename(&from, &to).map_err(|e| HostError::at(&from, e))
}

/// Remove `path`. By default it goes to the OS trash so the user can
/// restore it; `permanent` skips the trash (Shift+Delete in the explorer).
/// A trash failure is reported rather than silently falling back to a
/// permanent delete: the user asked for something recoverable.
#[tauri::command]
async fn delete(path: String, permanent: Option<bool>) -> Result<(), HostError> {
    blocking(move || delete_blocking(path, permanent)).await
}

fn delete_blocking(path: String, permanent: Option<bool>) -> Result<(), HostError> {
    // Of the link itself: what it points at may be gone, and is never what
    // is being deleted.
    let meta = std::fs::symlink_metadata(&path).map_err(|e| HostError::at(&path, e))?;
    if !permanent.unwrap_or(false) {
        return trash::delete(&path).map_err(|e| HostError::Internal {
            message: format!("could not move to trash: {e}"),
        });
    }
    let removed = if meta.is_dir() {
        std::fs::remove_dir_all(&path)
    } else {
        remove_leaf(&path)
    };
    removed.map_err(|e| HostError::at(&path, e))
}

/// Windows removes a link to a folder the way it removes a folder.
fn remove_leaf(path: &str) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Err(_) if cfg!(windows) && std::fs::metadata(path).is_ok_and(|m| m.is_dir()) => {
            std::fs::remove_dir(path)
        }
        done => done,
    }
}

#[tauri::command]
async fn copy(from: String, to: String) -> Result<(), HostError> {
    blocking(move || copy_blocking(from, to)).await
}

fn copy_blocking(from: String, to: String) -> Result<(), HostError> {
    use std::path::Path;
    if taken(&to) {
        return Err(HostError::AlreadyExists { path: to });
    }
    let link = std::fs::symlink_metadata(&from)
        .map_err(|e| HostError::at(&from, e))?
        .is_symlink();
    let meta = std::fs::metadata(&from);
    let dir = !link && meta.as_ref().is_ok_and(|m| m.is_dir());
    // The copy is created before the source is listed, so a copy inside
    // the source finds itself and recurses until the path is too long.
    if dir && lands_inside(Path::new(&from), Path::new(&to)) {
        return Err(HostError::InvalidPath {
            path: to,
            reason: "a folder cannot be copied into itself".into(),
        });
    }
    make_parent(&to)?;
    if dir {
        return copy_dir_recursive(Path::new(&from), Path::new(&to));
    }
    // A link to a file is copied as the file: Save As on a document opened
    // through one ends up here, and wants a second file.
    if link && !meta.is_ok_and(|m| m.is_file()) {
        return copy_link(Path::new(&from), Path::new(&to)).map_err(|e| HostError::at(&from, e));
    }
    std::fs::copy(&from, &to)
        .map(|_| ())
        .map_err(|e| HostError::at(&from, e))
}

/// Make `to` a link to what `from` links to, whether that exists or not.
fn copy_link(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    let target = std::fs::read_link(from)?;
    #[cfg(unix)]
    return std::os::unix::fs::symlink(target, to);
    // Windows keeps a link to a folder apart from a link to a file.
    #[cfg(windows)]
    return if std::fs::metadata(from).is_ok_and(|m| m.is_dir()) {
        std::os::windows::fs::symlink_dir(target, to)
    } else {
        std::os::windows::fs::symlink_file(target, to)
    };
}

/// Whether `to` would sit inside the directory `from`. Both sides are
/// resolved, so a destination reached through a symlink into the source
/// is caught too. `to` does not exist yet: its nearest existing ancestor
/// is resolved and the rest appended.
fn lands_inside(from: &std::path::Path, to: &std::path::Path) -> bool {
    let Ok(from) = std::fs::canonicalize(from) else {
        return false;
    };
    let mut existing = to;
    let mut rest = Vec::new();
    loop {
        if let Ok(resolved) = std::fs::canonicalize(existing) {
            let full = rest.iter().rev().fold(resolved, |acc, part| acc.join(part));
            return full.starts_with(&from);
        }
        match (existing.parent(), existing.file_name()) {
            (Some(parent), Some(name)) => {
                rest.push(name);
                existing = parent;
            }
            _ => return false,
        }
    }
}

/// Links inside are recreated rather than followed: one can lead out of
/// the folder, back into it, or nowhere.
fn copy_dir_recursive(src: &std::path::Path, dst: &std::path::Path) -> Result<(), HostError> {
    std::fs::create_dir_all(dst).map_err(|e| HostError::at(dst, e))?;
    for entry in std::fs::read_dir(src).map_err(|e| HostError::at(src, e))? {
        let entry = entry.map_err(|e| HostError::at(src, e))?;
        let from = entry.path();
        let to = dst.join(entry.file_name());
        let ty = entry.file_type().map_err(|e| HostError::at(&from, e))?;
        if ty.is_dir() {
            copy_dir_recursive(&from, &to)?;
            continue;
        }
        let copied = if ty.is_symlink() {
            copy_link(&from, &to)
        } else {
            std::fs::copy(&from, &to).map(|_| ())
        };
        copied.map_err(|e| HostError::at(&from, e))?;
    }
    Ok(())
}

#[tauri::command]
fn open_in_terminal(cwd: String) -> Result<(), HostError> {
    use std::process::Command;
    let (shell, args) = if cfg!(target_os = "macos") {
        // `open -a Terminal <cwd>` opens Terminal.app at `cwd`.
        ("open".to_string(), vec!["-a".to_string(), "Terminal".to_string(), cwd.clone()])
    } else if cfg!(target_os = "windows") {
        // `cmd /K cd /d <cwd>` opens a new console window rooted at `cwd`.
        ("cmd".to_string(), vec!["/C".to_string(), "start".to_string(), "cmd".to_string(), "/K".to_string(), format!("cd /d {}", cwd)])
    } else {
        // Linux / *BSD: try common terminal emulators; fall back to x-terminal-emulator.
        for term in ["x-terminal-emulator", "gnome-terminal", "konsole", "alacritty", "xterm"] {
            if Command::new("which").arg(term).output().map(|o| o.status.success()).unwrap_or(false) {
                let arg = match term {
                    "gnome-terminal" => format!("--working-directory={}", cwd),
                    "konsole" => format!("--workdir {}", cwd),
                    "alacritty" => format!("--working-directory {}", cwd),
                    _ => cwd.clone(),
                };
                return Command::new(term)
                    .args([arg.as_str()])
                    .spawn()
                    .map(|_| ())
                    .map_err(|e| HostError::Internal { message: e.to_string() });
            }
        }
        return Err(HostError::Internal { message: "No terminal emulator found".to_string() });
    };
    Command::new(&shell)
        .args(&args)
        .spawn()
        .map(|_| ())
        .map_err(|e| HostError::Internal { message: e.to_string() })
}

#[tauri::command]
fn reveal_in_folder(path: String) -> Result<(), HostError> {
    use std::process::Command;
    if cfg!(target_os = "macos") {
        Command::new("open")
            .args(["-R", &path])
            .spawn()
            .map(|_| ())
            .map_err(|e| HostError::Internal { message: e.to_string() })
    } else if cfg!(target_os = "windows") {
        Command::new("explorer")
            .arg(format!("/select,{}", path))
            .spawn()
            .map(|_| ())
            .map_err(|e| HostError::Internal { message: e.to_string() })
    } else {
        let parent = std::path::Path::new(&path)
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| "/".to_string());
        Command::new("xdg-open")
            .arg(&parent)
            .spawn()
            .map(|_| ())
            .map_err(|e| HostError::Internal { message: e.to_string() })
    }
}

#[tauri::command(async)]
fn open_with_os(path: String) -> Result<(), HostError> {
    hand_to_os(&path)
}

/// Have the OS open `target`, a path or an address, with whatever is
/// registered for it. It is passed on as one value that no shell reads,
/// because a file name or an address may hold an `&`.
#[cfg(not(windows))]
fn hand_to_os(target: &str) -> Result<(), HostError> {
    let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    std::process::Command::new(opener).arg(target).spawn().map(|_| ()).map_err(|e| HostError::Internal {
        message: e.to_string(),
    })
}

#[cfg(windows)]
fn hand_to_os(target: &str) -> Result<(), HostError> {
    use windows_sys::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows_sys::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW};
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    if target.contains('\0') {
        return Err(HostError::InvalidPath {
            path: target.to_string(),
            reason: "it holds a null character".into(),
        });
    }
    let file: Vec<u16> = target.encode_utf16().chain(Some(0)).collect();
    // SAFETY: a zeroed SHELLEXECUTEINFOW is its documented empty value, and
    // `file` ends in a null and outlives the call that reads it.
    let opened = unsafe {
        // Some of what the shell loads to open a file needs COM. This
        // thread runs no message loop, which NOASYNC tells the shell.
        let com = CoInitializeEx(std::ptr::null(), (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32);
        let mut info: SHELLEXECUTEINFOW = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
        info.fMask = SEE_MASK_NOASYNC;
        info.lpFile = file.as_ptr();
        info.nShow = SW_SHOWNORMAL;
        let opened = if ShellExecuteExW(&mut info) == 0 {
            Err(std::io::Error::last_os_error())
        } else {
            Ok(())
        };
        if com >= 0 {
            CoUninitialize();
        }
        opened
    };
    opened.map_err(|e| HostError::at(target, e))
}

/// Whether a link from a terminal or a document may be handed to the OS.
///
/// Both are untrusted text. Only web and mail links pass, written the way
/// a browser would send them: no spaces, quotes or control characters.
fn safe_url(url: &str) -> bool {
    let has_scheme = |scheme: &str| url.get(..scheme.len()).is_some_and(|s| s.eq_ignore_ascii_case(scheme));
    ["https://", "http://", "mailto:"].into_iter().any(has_scheme)
        && url.len() <= 4096
        && !url
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '"' | '`' | '<' | '>'))
}

/// Open a web link in the default browser, or a mail link in the mail app.
#[tauri::command(async)]
fn open_url(url: String) -> Result<(), HostError> {
    if !safe_url(&url) {
        return Err(HostError::InvalidPath {
            path: url,
            reason: "only http(s) and mailto links can be opened".into(),
        });
    }
    hand_to_os(&url)
}

/// Let the webview stream one file through the asset protocol. The
/// configured scope is empty, so the media player can reach exactly the
/// files the user opened and nothing else on disk.
#[tauri::command]
fn media_allow(app: tauri::AppHandle, path: String) -> Result<(), HostError> {
    let p = std::path::Path::new(&path);
    if !p.is_file() {
        return Err(HostError::NotFound { path });
    }
    app.asset_protocol_scope()
        .allow_file(p)
        .map_err(|e| HostError::Internal {
            message: e.to_string(),
        })
}

/// Where the webview plays the film or sound at `path` from, or nothing where
/// it can play the asset protocol. That one is opened up either way, because
/// the page reads the file's header through it.
#[tauri::command]
async fn media_url(app: tauri::AppHandle, path: String) -> Result<Option<String>, HostError> {
    blocking(move || {
        media_allow(app.clone(), path.clone())?;
        #[cfg(target_os = "linux")]
        let url = app
            .state::<media::MediaServer>()
            .address(std::path::Path::new(&path))
            .map(Some)
            .map_err(|e| HostError::Internal {
                message: e.to_string(),
            });
        #[cfg(not(target_os = "linux"))]
        let url = Ok(None);
        url
    })
    .await
}

#[tauri::command]
async fn read_file_base64(path: String) -> Result<String, HostError> {
    blocking(move || {
        let bytes = read_bounded(&path, MAX_BINARY_READ)?;
        // base64 encode without extra deps: use base64 crate if available, else manual
        // Use `base64` via `tauri`'s dependency if present; fallback to manual.
        // We add base64 crate as optional; implement simple encode.
        Ok(encode_base64(&bytes))
    })
    .await
}

/// Decode standard base64 (with or without `=` padding). Whitespace and
/// newlines are skipped so a wrapped data-URI payload decodes as-is.
/// Returns `None` on any character outside the alphabet.
fn decode_base64(input: &str) -> Option<Vec<u8>> {
    fn val(c: u8) -> Option<u32> {
        match c {
            b'A'..=b'Z' => Some((c - b'A') as u32),
            b'a'..=b'z' => Some((c - b'a') as u32 + 26),
            b'0'..=b'9' => Some((c - b'0') as u32 + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let mut out = Vec::with_capacity(input.len() / 4 * 3);
    let mut acc: u32 = 0;
    let mut bits = 0u32;
    for &c in input.as_bytes() {
        if c == b'=' || c.is_ascii_whitespace() {
            continue;
        }
        let v = val(c)?;
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((acc >> bits) & 0xFF) as u8);
        }
    }
    Some(out)
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i] as u32;
        let b1 = if i + 1 < input.len() {
            input[i + 1] as u32
        } else {
            0
        };
        let b2 = if i + 2 < input.len() {
            input[i + 2] as u32
        } else {
            0
        };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        out.push(if i + 1 < input.len() {
            TABLE[((triple >> 6) & 0x3F) as usize] as char
        } else {
            '='
        });
        out.push(if i + 2 < input.len() {
            TABLE[(triple & 0x3F) as usize] as char
        } else {
            '='
        });
        i += 3;
    }
    out
}

const RECENTS_STORE: &str = "recents.json";
const RECENTS_KEY: &str = "paths";
const RECENTS_MAX: usize = 25;

fn recents_load(app: &tauri::AppHandle) -> Result<Vec<String>, HostError> {
    let store = app.store(RECENTS_STORE).map_err(|e| HostError::Internal {
        message: e.to_string(),
    })?;
    let list = store
        .get(RECENTS_KEY)
        .and_then(|v| serde_json::from_value::<Vec<String>>(v).ok())
        .unwrap_or_default();
    Ok(list)
}

fn recents_save(app: &tauri::AppHandle, list: &[String]) -> Result<(), HostError> {
    let store = app.store(RECENTS_STORE).map_err(|e| HostError::Internal {
        message: e.to_string(),
    })?;
    store.set(RECENTS_KEY, json!(list));
    store.save().map_err(|e| HostError::Internal {
        message: e.to_string(),
    })?;
    Ok(())
}

#[tauri::command]
fn recents_get(app: tauri::AppHandle) -> Result<Vec<String>, HostError> {
    recents_load(&app)
}

#[tauri::command]
fn recents_add(app: tauri::AppHandle, path: String) -> Result<Vec<String>, HostError> {
    let mut list = recents_load(&app)?;
    if path.is_empty() {
        return Ok(list);
    }
    list.retain(|p| p != &path);
    list.insert(0, path);
    if list.len() > RECENTS_MAX {
        list.truncate(RECENTS_MAX);
    }
    recents_save(&app, &list)?;
    Ok(list)
}

#[tauri::command]
fn recents_clear(app: tauri::AppHandle) -> Result<(), HostError> {
    recents_save(&app, &[])?;
    Ok(())
}

/// The single-instance plugin unwraps the session bus address, so one it
/// cannot parse, like the `disabled:` that some launchers set, would keep
/// the app from starting at all. Such a session goes without the guard.
fn bus_is_usable(address: Option<&str>) -> bool {
    !cfg!(target_os = "linux")
        || address.is_none_or(|a| a.starts_with("unix:path=") || a.starts_with("unix:abstract="))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    // First, so that a second launch ends before it has opened anything. A
    // second process would write its own table over this one's checkpoint.
    let bus = std::env::var("DBUS_SESSION_BUS_ADDRESS").ok();
    if bus_is_usable(bus.as_deref()) {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window(checkpoint::MAIN_LABEL) {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }));
    }
    let commands: fn(tauri::ipc::Invoke) -> bool = tauri::generate_handler![
        read_file,
        read_file_base64,
        media_allow,
        media_url,
        read_dir,
        stat,
        create_file,
        mkdir,
        rename,
        delete,
        copy,
        open_in_terminal,
        reveal_in_folder,
        open_with_os,
        open_url,
        recents_get,
        recents_add,
        recents_clear,
        checkpoint::checkpoint_load,
        checkpoint::checkpoint_claim_restore,
        checkpoint::checkpoint_save_window,
        checkpoint::checkpoint_save_project,
        checkpoint::checkpoint_remove_project,
        drafts::draft_save,
        drafts::draft_remove,
        drafts::drafts_load,
        library::media_list,
        takes::take_keep,
        takes::take_list,
        takes::take_restore,
        page::page_recovery,
        page::page_error,
        pty::pty_spawn,
        pty::pty_write,
        pty::pty_resize,
        pty::pty_refresh,
        pty::pty_set_visible,
        pty::pty_scroll,
        pty::pty_kill,
        pty::pty_adopt,
        pty::pty_list,
        pty::pty_root_support,
        pty::pty_default_shell,
        pty::pty_set_palette,
        pty::pty_search,
        pty::pty_use,
        project::list_project_files,
        project::search_project,
        project_new::project_create,
        project_new::project_clone,
        project_new::project_clone_cancel,
        project_new::project_git_branches,
        agent::agent_find,
        agent::agent_open,
        agent::agent_start,
        agent::agent_send,
        agent::agent_close,
        agent::agent_stop,
        agent::agent_forget,
        console::history::console_sessions,
        console::history::console_session,
        console::history::console_search,
        console::history::console_activity,
        console::live::console_live,
        console::repos::console_repos,
        console::repos::console_commits,
        console::repos::console_pulls,
        environments::env_local,
        environments::env_hosts,
        environments::env_check,
        update_env::update_environment,
        update_env::restart_app,
        watch::watch_path,
        watch::unwatch_path,
    ];

    #[cfg(target_os = "linux")]
    {
        builder = builder.manage(media::MediaServer::default());
    }
    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_process::init())
        .plugin(page::plugin())
        // Trace is far too loud for a shipped app: notify alone logs a
        // line per inotify registration, which on a large project means
        // tens of thousands of lines written to stdout and to a 40 KB
        // rotating file before the window is even usable. Debug builds
        // keep app-level detail; the noisy dependencies are capped in
        // both.
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(if cfg!(debug_assertions) {
                    log::LevelFilter::Debug
                } else {
                    log::LevelFilter::Info
                })
                .level_for("notify", log::LevelFilter::Warn)
                .level_for("notify_types", log::LevelFilter::Warn)
                .level_for("notify::inotify", log::LevelFilter::Warn)
                .level_for("tao", log::LevelFilter::Warn)
                .level_for("wry", log::LevelFilter::Warn)
                .level_for("hyper", log::LevelFilter::Warn)
                .level_for("polling", log::LevelFilter::Warn)
                .build(),
        )
        .manage(checkpoint::CheckpointManager::default())
        .manage(pty::PtyManager::default())
        .manage(watch::WatchManager::default())
        .manage(project_new::CloneManager::default())
        .manage(agent::AgentManager::default())
        .invoke_handler(move |invoke| match save::command(invoke) {
            Some(invoke) => commands(invoke),
            None => true,
        })
        .setup(|app| {
            let handle = app.handle().clone();
            let manager = app.state::<checkpoint::CheckpointManager>();
            checkpoint::init(&handle, &manager);
            if let Some(window) = app.get_webview_window(checkpoint::MAIN_LABEL) {
                backdrop::paint(&window);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                let handle = window.app_handle();
                let label = window.label();
                // The editor is the app. A popped out terminal would keep
                // the process running with nothing to open a file in. Its
                // shells and everything else end in the exit event below.
                if label == checkpoint::MAIN_LABEL {
                    handle.exit(0);
                    return;
                }
                // Any other window takes its own resources and nothing else.
                if let Some(manager) = handle.try_state::<pty::PtyManager>() {
                    pty::shutdown_window(&manager, label);
                }
                if let Some(manager) = handle.try_state::<watch::WatchManager>() {
                    watch::shutdown_window(&manager, label);
                }
                if let Some(manager) = handle.try_state::<project_new::CloneManager>() {
                    project_new::shutdown_window(&manager, label);
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            match event {
                tauri::RunEvent::ExitRequested { .. } => {
                    if let Some(manager) = app.try_state::<checkpoint::CheckpointManager>() {
                        checkpoint::mark_exiting(&manager);
                    }
                }
                tauri::RunEvent::Exit => {
                    if let Some(manager) = app.try_state::<checkpoint::CheckpointManager>() {
                        checkpoint::mark_exiting(&manager);
                    }
                    if !save::SAVES.drain(save::EXIT_WAIT) {
                        log::warn!("exiting with a file still being saved");
                    }
                    if let Some(manager) = app.try_state::<pty::PtyManager>() {
                        pty::shutdown_all(&manager);
                    }
                    if let Some(manager) = app.try_state::<agent::AgentManager>() {
                        agent::shutdown_all(&manager);
                    }
                    if let Some(manager) = app.try_state::<watch::WatchManager>() {
                        watch::shutdown_all(&manager);
                    }
                    if let Some(manager) = app.try_state::<project_new::CloneManager>() {
                        project_new::shutdown_all(&manager);
                    }
                }
                _ => {}
            }
        });
}

#[cfg(test)]
mod url_tests {
    use super::safe_url;

    #[test]
    fn only_plain_links_pass() {
        assert!(safe_url("https://example.com/a?b=1&c=2#x"));
        assert!(safe_url("http://localhost:1420/"));
        assert!(!safe_url("file:///etc/passwd"));
        assert!(!safe_url("javascript:alert(1)"));
        assert!(!safe_url("https://a.com/ x"));
        assert!(!safe_url("https://a.com/\"&calc"));
        assert!(!safe_url("https://a.com/\ncalc"));
    }

    #[test]
    fn mail_links_pass_whole_and_under_the_same_rules() {
        assert!(safe_url("mailto:a@example.com?subject=Hi%20there&body=one%0Atwo"));
        assert!(!safe_url("mailto:a@example.com?subject=Hi there"));
        assert!(!safe_url("mailto:a@example.com\"&calc"));
        assert!(!safe_url("mailto:a@example.com\ncalc"));
    }

    #[test]
    fn a_scheme_counts_in_any_case_and_only_at_the_start() {
        assert!(safe_url("HTTPS://example.com/"));
        assert!(safe_url("Mailto:a@example.com"));
        assert!(!safe_url("mailto"));
        assert!(!safe_url("https:example.com"));
        assert!(!safe_url("file:///etc/passwd?mailto:a@example.com"));
        assert!(!safe_url("ms-msdt:/id?https://example.com"));
        assert!(!safe_url("é"));
    }
}

#[cfg(test)]
mod bus_tests {
    use super::bus_is_usable;

    #[test]
    fn an_address_the_plugin_cannot_parse_turns_the_guard_off() {
        assert!(bus_is_usable(None));
        assert!(bus_is_usable(Some("unix:path=/run/user/1000/bus")));
        assert!(bus_is_usable(Some("unix:abstract=/tmp/dbus-x,guid=0a")));
        assert_eq!(bus_is_usable(Some("disabled:")), !cfg!(target_os = "linux"));
        assert_eq!(bus_is_usable(Some("")), !cfg!(target_os = "linux"));
    }
}

#[cfg(test)]
mod read_tests {
    use super::{read_bounded, HostError};

    #[cfg(unix)]
    #[test]
    fn devices_are_refused_instead_of_read_forever() {
        assert!(matches!(
            read_bounded("/dev/zero", 1024),
            Err(HostError::InvalidPath { .. })
        ));
    }

    #[test]
    fn a_file_past_the_limit_is_refused() {
        let path = std::env::temp_dir().join(format!("spark-read-{}", std::process::id()));
        std::fs::write(&path, vec![b'x'; 2048]).unwrap();
        let p = path.to_str().unwrap();
        assert!(matches!(read_bounded(p, 1024), Err(HostError::InvalidPath { .. })));
        assert_eq!(read_bounded(p, 4096).unwrap().len(), 2048);
        let _ = std::fs::remove_file(path);
    }

    /// procfs reports 0 bytes for files that read back far more.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_proc_file_is_bounded_by_what_it_reads_not_its_size() {
        assert_eq!(std::fs::metadata("/proc/self/maps").unwrap().len(), 0);
        assert!(matches!(
            read_bounded("/proc/self/maps", 16),
            Err(HostError::InvalidPath { .. })
        ));
    }
}

#[cfg(test)]
mod copy_tests {
    use super::HostError;

    fn scratch(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("spark-copy-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("box/inner")).unwrap();
        std::fs::write(dir.join("box/a.txt"), "a").unwrap();
        dir
    }

    #[test]
    fn a_folder_is_not_copied_into_itself() {
        let dir = scratch("self");
        let from = dir.join("box").to_string_lossy().into_owned();
        for to in ["box/box copy", "box/inner/box", "box/new/deeper/box"] {
            let to = dir.join(to).to_string_lossy().into_owned();
            assert!(matches!(
                super::copy_blocking(from.clone(), to.clone()),
                Err(HostError::InvalidPath { .. })
            ));
            assert!(!std::path::Path::new(&to).exists(), "nothing is created for {to}");
        }
        // Beside the original is fine.
        let beside = dir.join("box copy");
        super::copy_blocking(from, beside.to_string_lossy().into_owned()).unwrap();
        assert!(beside.join("a.txt").is_file() && beside.join("inner").is_dir());
        let _ = std::fs::remove_dir_all(dir);
    }

    /// A link into the source hides the loop from a plain path check.
    #[cfg(unix)]
    #[test]
    fn a_symlink_into_the_source_is_caught() {
        let dir = scratch("link");
        std::os::unix::fs::symlink(dir.join("box/inner"), dir.join("shortcut")).unwrap();
        let res = super::copy_blocking(
            dir.join("box").to_string_lossy().into_owned(),
            dir.join("shortcut/box").to_string_lossy().into_owned(),
        );
        assert!(matches!(res, Err(HostError::InvalidPath { .. })));
        let _ = std::fs::remove_dir_all(dir);
    }
}

#[cfg(all(test, unix))]
mod link_tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::symlink;
    use std::path::{Path, PathBuf};

    /// `tree` holds a folder, a file, and one link of each sort.
    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("spark-links-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("tree/folder")).unwrap();
        fs::write(dir.join("tree/folder/in.txt"), "in").unwrap();
        fs::write(dir.join("tree/file.txt"), "text").unwrap();
        symlink("folder", dir.join("tree/a-dir-link")).unwrap();
        symlink("file.txt", dir.join("tree/b-file-link")).unwrap();
        symlink("nowhere", dir.join("tree/c-broken")).unwrap();
        fs::write(dir.join("tree/z-last.txt"), "last").unwrap();
        dir
    }

    fn s(p: impl AsRef<Path>) -> String {
        p.as_ref().to_string_lossy().into_owned()
    }

    #[test]
    fn a_link_is_listed_as_what_it_points_at() {
        let dir = scratch("list");
        let list = read_dir_blocking(&s(dir.join("tree"))).unwrap();
        let kind = |n: &str| {
            let e = list.iter().find(|e| e.name == n).unwrap();
            (e.is_dir, e.is_file, e.is_symlink)
        };
        assert_eq!(kind("folder"), (true, false, false));
        assert_eq!(kind("a-dir-link"), (true, false, true));
        assert_eq!(kind("b-file-link"), (false, true, true));
        assert_eq!(kind("c-broken"), (false, false, true));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn copying_a_tree_recreates_its_links() {
        let dir = scratch("copy");
        copy_blocking(s(dir.join("tree")), s(dir.join("twin"))).unwrap();
        let twin = dir.join("twin");
        for (link, to) in [("a-dir-link", "folder"), ("b-file-link", "file.txt"), ("c-broken", "nowhere")] {
            assert_eq!(fs::read_link(twin.join(link)).unwrap(), Path::new(to));
        }
        assert_eq!(fs::read(twin.join("folder/in.txt")).unwrap(), b"in");
        assert_eq!(fs::read(twin.join("z-last.txt")).unwrap(), b"last");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn copying_a_link_itself_copies_a_files_text_and_a_folders_link() {
        let dir = scratch("single");
        let tree = dir.join("tree");
        // Save As of a document opened through a link is this copy, and
        // the new file must not be the old one under another name.
        copy_blocking(s(tree.join("b-file-link")), s(tree.join("own.txt"))).unwrap();
        assert!(fs::symlink_metadata(tree.join("own.txt")).unwrap().is_file());
        copy_blocking(s(tree.join("a-dir-link")), s(tree.join("dir2"))).unwrap();
        assert_eq!(fs::read_link(tree.join("dir2")).unwrap(), Path::new("folder"));
        copy_blocking(s(tree.join("c-broken")), s(tree.join("broken2"))).unwrap();
        assert_eq!(fs::read_link(tree.join("broken2")).unwrap(), Path::new("nowhere"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn deleting_a_link_leaves_what_it_points_at() {
        let dir = scratch("delete");
        let tree = dir.join("tree");
        for link in ["a-dir-link", "b-file-link", "c-broken"] {
            delete_blocking(s(tree.join(link)), Some(true)).unwrap_or_else(|e| panic!("{link}: {e}"));
            assert!(fs::symlink_metadata(tree.join(link)).is_err(), "{link} is gone");
        }
        assert!(tree.join("folder/in.txt").exists() && tree.join("file.txt").exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_broken_link_counts_as_a_name_already_taken() {
        let dir = scratch("taken");
        let tree = dir.join("tree");
        let to = s(tree.join("c-broken"));
        for res in [
            rename_blocking(s(tree.join("file.txt")), to.clone()),
            copy_blocking(s(tree.join("file.txt")), to.clone()),
        ] {
            assert!(matches!(res, Err(HostError::AlreadyExists { .. })), "{res:?}");
        }
        assert!(tree.join("file.txt").exists() && !tree.join("nowhere").exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_failed_call_names_the_problem_and_the_path() {
        let dir = scratch("errors");
        let gone = s(dir.join("gone"));
        assert!(matches!(read_dir_blocking(&gone), Err(HostError::NotFound { path }) if path == gone));
        assert!(matches!(stat_blocking(gone.clone()), Err(HostError::NotFound { path }) if path == gone));
        assert!(matches!(
            delete_blocking(gone.clone(), Some(true)),
            Err(HostError::NotFound { path }) if path == gone
        ));
        assert!(matches!(
            copy_blocking(gone.clone(), s(dir.join("x"))),
            Err(HostError::NotFound { path }) if path == gone
        ));
        for (kind, want) in [
            (std::io::ErrorKind::NotFound, "NotFound"),
            (std::io::ErrorKind::PermissionDenied, "PermissionDenied"),
            (std::io::ErrorKind::AlreadyExists, "AlreadyExists"),
            (std::io::ErrorKind::IsADirectory, "IsADirectory"),
        ] {
            let wire = serde_json::to_value(HostError::from(std::io::Error::from(kind))).unwrap();
            assert_eq!(wire["kind"], want);
        }
        let _ = fs::remove_dir_all(dir);
    }
}
