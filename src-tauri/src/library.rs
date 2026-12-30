//! What a project holds to look at: films, pictures, sounds, 3D models and
//! documents, with the time each was last written.
//!
//! Agents make most of these with other programs (ffmpeg, Blender, a script),
//! often into folders the watcher leaves out. So the renderer asks for the
//! list instead of waiting to be told, and sees what is new by its time.

use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;

use crate::{blocking, HostError};

const MAX_DEPTH: usize = 10;
/// A folder with more in it than this is no media project.
const MAX_FOLDERS: usize = 8_000;
const MAX_FILES: usize = 4_000;

/// Dependencies and build output. `out` is not among them: renders go there.
const SKIP: [&str; 9] = [
    "node_modules", "bower_components", "vendor", "target", "build", "dist", "venv", "__pycache__", "Pods",
];

/// As the kinds of `src/studio/kinds.ts`, which a test there holds this to.
const KINDS: &[&str] = &[
    "mp4", "m4v", "mov", "webm", "mkv", "avi", "ogv", "wmv", "flv", "3gp", "mpg", "mpeg", "m2ts", "vob", "mxf", //
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "svg", "tif", "tiff", "psd", "psb", "tga", "exr",
    "hdr", "heic", "heif", "jxl", "jp2", "j2k", "eps", "ai", "dng", "cr2", "cr3", "nef", "arw", "raf",
    "orf", "rw2", //
    "mp3", "wav", "flac", "ogg", "oga", "opus", "m4a", "m4b", "aac", "aif", "aiff", "wma", "weba", "mka", "mp2",
    "ac3", "au", "wv", "mid", "midi", "caf", //
    "glb", "gltf", "obj", "stl", "fbx", "ply", "3mf", "dae", "usdz", "usda", "usdc", "usd", "blend", //
    "pdf", "docx", "doc", "odt", "pages", "epub", "pptx", "ppt", "odp", "xlsx", "xls", "ods", "html", "htm", "md", "markdown", "sparkanim",
];

#[derive(Debug, Serialize)]
pub struct Media {
    path: String,
    size: u64,
    /// Epoch ms.
    modified: u64,
}

fn is_media(path: &Path) -> bool {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
    KINDS.contains(&ext.as_str())
}

/// The media under `root`, what was written last first. A folder that cannot
/// be read is passed over, and links are not followed.
fn list(root: &Path) -> Result<Vec<Media>, HostError> {
    std::fs::read_dir(root).map_err(|e| HostError::at(root, e))?;
    let mut found = Vec::new();
    let mut folders = 0;
    let mut level = vec![root.to_path_buf()];
    for _ in 0..=MAX_DEPTH {
        let mut below: Vec<PathBuf> = Vec::new();
        for dir in level.drain(..) {
            folders += 1;
            if folders > MAX_FOLDERS {
                break;
            }
            for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                let Ok(kind) = entry.file_type() else { continue };
                if name.starts_with('.') {
                    continue;
                }
                if kind.is_dir() {
                    if !SKIP.contains(&&*name) {
                        below.push(entry.path());
                    }
                } else if kind.is_file() && is_media(&entry.path()) {
                    let Ok(meta) = entry.metadata() else { continue };
                    let since = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok());
                    found.push(Media {
                        path: entry.path().to_string_lossy().into_owned(),
                        size: meta.len(),
                        modified: since.map_or(0, |d| d.as_millis() as u64),
                    });
                }
            }
        }
        if below.is_empty() {
            break;
        }
        level = below;
    }
    found.sort_by(|a, b| b.modified.cmp(&a.modified).then_with(|| a.path.cmp(&b.path)));
    found.truncate(MAX_FILES);
    Ok(found)
}

#[tauri::command]
pub async fn media_list(root: String) -> Result<Vec<Media>, HostError> {
    blocking(move || list(Path::new(&root))).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn finds_media_where_agents_put_it_and_nothing_else() {
        let root = std::env::temp_dir().join(format!("spark-library-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for (path, text) in [
            ("clip.MP4", "a"), ("out/render.webm", "b"), ("models/ship.glb", "c"), ("brief.docx", "d"),
            ("main.rs", "x"), ("node_modules/pkg/logo.png", "x"), (".git/x.png", "x"), (".hidden.png", "x"),
        ] {
            let file = root.join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, text).unwrap();
        }
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(60);
        fs::File::options().write(true).open(root.join("out/render.webm")).unwrap().set_modified(later).unwrap();
        let found = list(&root).unwrap();
        let mut names: Vec<String> = found
            .iter()
            .map(|m| Path::new(&m.path).strip_prefix(&root).unwrap().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names[0], "out/render.webm");
        names.sort();
        assert_eq!(names, ["brief.docx", "clip.MP4", "models/ship.glb", "out/render.webm"]);
        fs::remove_dir_all(&root).unwrap();
        assert!(matches!(list(&root), Err(HostError::NotFound { .. })));
    }
}
