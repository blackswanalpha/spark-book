//! Unsaved text, kept so that a crash or a power cut does not take it.
//!
//! One file per document in the app's data folder. The renderer writes a
//! moment after typing stops and removes the file once the document is
//! saved or let go, so whatever is here at launch was lost by the last run.
//! The text can come from a file nobody else may read, so nobody else may
//! read these either.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use tauri::Manager as _;

use crate::{blocking, HostError};

fn dir(app: &tauri::AppHandle) -> Result<PathBuf, HostError> {
    let data = app.path().app_local_data_dir();
    data.map(|d| d.join("drafts"))
        .map_err(|e| HostError::Internal {
            message: e.to_string(),
        })
}

/// The file of draft `id`. An id is a name the renderer made up, never a path.
fn file(dir: &Path, id: &str) -> Result<PathBuf, HostError> {
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
    if id.is_empty() || !id.chars().all(plain) {
        return Err(HostError::InvalidPath {
            path: id.into(),
            reason: "not a draft id".into(),
        });
    }
    Ok(dir.join(format!("{id}.json")))
}

fn create_private(path: &Path) -> io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)
}

fn save(dir: &Path, id: &str, contents: &str) -> Result<(), HostError> {
    let path = file(dir, id)?;
    let write = || {
        fs::create_dir_all(dir)?;
        #[cfg(unix)]
        fs::set_permissions(dir, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
        let temp = path.with_extension("tmp");
        let mut out = create_private(&temp)?;
        out.write_all(contents.as_bytes())?;
        out.sync_all()?;
        fs::rename(&temp, &path)
    };
    write().map_err(|e| HostError::at(&path, e))
}

fn remove(dir: &Path, id: &str) -> Result<(), HostError> {
    let path = file(dir, id)?;
    match fs::remove_file(&path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(HostError::at(&path, e)),
        _ => Ok(()),
    }
}

/// Every draft that can be read. One that cannot stays where it is.
fn load(dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut paths: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    paths.retain(|p| p.extension().is_some_and(|x| x == "json"));
    paths.sort();
    paths
        .iter()
        .filter_map(|p| fs::read_to_string(p).ok())
        .collect()
}

#[tauri::command]
pub async fn draft_save(
    app: tauri::AppHandle,
    id: String,
    contents: String,
) -> Result<(), HostError> {
    let dir = dir(&app)?;
    blocking(move || save(&dir, &id, &contents)).await
}

#[tauri::command]
pub async fn draft_remove(app: tauri::AppHandle, id: String) -> Result<(), HostError> {
    let dir = dir(&app)?;
    blocking(move || remove(&dir, &id)).await
}

#[tauri::command]
pub async fn drafts_load(app: tauri::AppHandle) -> Result<Vec<String>, HostError> {
    let dir = dir(&app)?;
    blocking(move || Ok(load(&dir))).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("spark-drafts-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn come_back_until_they_are_removed() {
        let dir = scratch("cycle");
        assert!(load(&dir).is_empty());
        save(&dir, "a", "one").unwrap();
        save(&dir, "a", "one, longer than before").unwrap();
        save(&dir, "b", "two").unwrap();
        // A write that never finished.
        fs::write(dir.join("c.tmp"), "half").unwrap();
        assert_eq!(load(&dir), ["one, longer than before", "two"]);
        remove(&dir, "a").unwrap();
        remove(&dir, "a").unwrap();
        assert_eq!(load(&dir), ["two"]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn are_for_their_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch("private");
        save(&dir, "a", "secret").unwrap();
        let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!((mode(&dir), mode(&dir.join("a.json"))), (0o700, 0o600));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_id_cannot_leave_the_folder() {
        for id in ["", "../a", "a/b", "a.b", "c:a"] {
            assert!(
                matches!(
                    file(Path::new("/d"), id),
                    Err(HostError::InvalidPath { .. })
                ),
                "{id}"
            );
        }
    }
}
