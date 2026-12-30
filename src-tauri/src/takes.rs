//! Takes: a file as it was before an agent worked on it.
//!
//! Kept in the app's data folder and not in the project, so they never land
//! in a commit or in an agent's way. A take is a whole copy. A link to the
//! file would change with it when a program writes over it in place.

use std::fs::{self, File, OpenOptions};
use std::io::{self, BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::Manager as _;

use crate::{blocking, save, HostError};

/// A larger file is not kept: the copy would hold up the message.
const MAX_SIZE: u64 = 2 << 30;
const MAX_PER_FILE: usize = 20;
/// Over all files.
const MAX_TOTAL: u64 = 6 << 30;
const HOUR: Duration = Duration::from_secs(60 * 60);
/// What a result never pushes out: the file as it was before that result.
const FRESH: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Debug, Clone, Serialize)]
pub struct Take {
    /// Its name in the folder of takes of its file.
    id: String,
    /// Where it can be looked at.
    path: String,
    /// When it was kept, epoch ms.
    at: u64,
    size: u64,
    /// The file is still the same as this.
    current: bool,
}

/// What may go to make room for a new take.
#[derive(Clone, Copy)]
enum Room<'a> {
    /// For a file as it was before a message: all but these.
    Before(&'a [PathBuf]),
    /// For a result: only what is no longer fresh.
    Result,
}

/// One at a time, so that nothing goes while it is being put back.
fn alone() -> MutexGuard<'static, ()> {
    static ONE: Mutex<()> = Mutex::new(());
    ONE.lock().unwrap_or_else(PoisonError::into_inner)
}

fn dir(app: &tauri::AppHandle) -> Result<PathBuf, HostError> {
    let data = app.path().app_local_data_dir();
    data.map(|d| d.join("takes")).map_err(|e| HostError::Internal { message: e.to_string() })
}

/// The folder for the takes of `path`. FNV-1a: the name has to stay the same
/// from one build to the next, which std's hasher does not promise.
fn folder(dir: &Path, path: &Path) -> PathBuf {
    let hash = path.to_string_lossy().bytes().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
    });
    dir.join(format!("{hash:016x}"))
}

/// The take in `file`. A copy that was never finished has another name.
fn take_at(file: &Path) -> Option<Take> {
    let at = file.file_stem()?.to_str()?.parse().ok()?;
    let size = fs::metadata(file).ok()?.len();
    let id = file.file_name()?.to_str()?.to_owned();
    Some(Take { id, path: file.to_string_lossy().into_owned(), at, size, current: false })
}

/// Length and time of a file, which change when it is written.
fn stamp(path: &Path) -> Option<(u64, SystemTime)> {
    let meta = fs::metadata(path).ok()?;
    Some((meta.len(), meta.modified().ok()?))
}

fn files_in(dir: &Path) -> impl Iterator<Item = PathBuf> {
    fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path())
}

/// The takes in one folder, latest first.
fn takes_in(folder: &Path) -> Vec<Take> {
    let mut takes: Vec<Take> = files_in(folder).filter_map(|f| take_at(&f)).collect();
    takes.sort_by_key(|t| std::cmp::Reverse(t.at));
    takes
}

/// The takes of `path`, latest first.
fn list(dir: &Path, path: &Path) -> Vec<Take> {
    let mut takes = takes_in(&folder(dir, path));
    if let (Some(now), Some(last)) = (stamp(path), takes.first_mut()) {
        // A take has the time of what it was made from.
        last.current = stamp(Path::new(&last.path)) == Some(now);
    }
    takes
}

fn same(a: &Path, b: &Path) -> io::Result<bool> {
    if fs::metadata(a)?.len() != fs::metadata(b)?.len() {
        return Ok(false);
    }
    let (mut a, mut b) = (BufReader::new(File::open(a)?), BufReader::new(File::open(b)?));
    let (mut x, mut y) = (vec![0; 1 << 16], vec![0; 1 << 16]);
    loop {
        let n = a.read(&mut x)?;
        if n == 0 {
            return Ok(true);
        }
        b.read_exact(&mut y[..n])?;
        if x[..n] != y[..n] {
            return Ok(false);
        }
    }
}

/// Folders and files of takes are for their owner alone.
fn make_folder(path: &Path) -> io::Result<()> {
    fs::create_dir_all(path)?;
    #[cfg(unix)]
    fs::set_permissions(path, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
    Ok(())
}

/// A whole copy of `path` as `to`, or an error and nothing.
fn copy(path: &Path, to: &Path) -> io::Result<()> {
    let before = stamp(path);
    // The dot keeps an unfinished copy from being read as a take.
    let temp = to.with_file_name(format!(".{}.part", to.file_name().unwrap_or_default().to_string_lossy()));
    let work = || {
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(&temp)?;
        io::copy(&mut File::open(path)?, &mut file)?;
        if stamp(path) != before {
            return Err(io::Error::other("Another program is writing it."));
        }
        if let Some((_, time)) = before {
            file.set_modified(time)?;
        }
        file.sync_all()?;
        fs::rename(&temp, to)
    };
    work().inspect_err(|_| {
        let _ = fs::remove_file(&temp);
    })
}

/// Keep `path` as it is now. None when it is too large, or when there is no
/// room for it. The same contents are not kept twice in a row.
fn keep(dir: &Path, path: &Path, room: Room) -> Result<Option<Take>, HostError> {
    let work = || -> io::Result<Option<Take>> {
        let meta = fs::metadata(path)?;
        if !meta.is_file() {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "not a regular file"));
        }
        if meta.len() > MAX_SIZE {
            return Ok(None);
        }
        let last = list(dir, path).into_iter().next();
        if let Some(last) = &last {
            if last.current {
                return Ok(Some(last.clone()));
            }
            if same(Path::new(&last.path), path)? {
                let file = File::options().write(true).open(&last.path)?;
                file.set_modified(meta.modified()?)?;
                return Ok(Some(Take { current: true, ..last.clone() }));
            }
        }
        if !make_room(dir, meta.len(), MAX_TOTAL, room) {
            return Ok(None);
        }
        let into = folder(dir, path);
        make_folder(dir)?;
        make_folder(&into)?;
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
        let at = now.max(last.map_or(0, |t| t.at + 1));
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("bin");
        let file = into.join(format!("{at}.{ext}"));
        copy(path, &file)?;
        for old in takes_in(&into).iter().skip(MAX_PER_FILE).filter(|t| !spared(t, room)) {
            let _ = fs::remove_file(&old.path);
        }
        Ok(take_at(&file).map(|t| Take { current: true, ..t }))
    };
    work().map_err(|e| HostError::at(path, e))
}

fn spared(take: &Take, room: Room) -> bool {
    match room {
        Room::Before(these) => these.iter().any(|p| p == Path::new(&take.path)),
        Room::Result => {
            let age = SystemTime::now().duration_since(UNIX_EPOCH + Duration::from_millis(take.at));
            age.map_or(true, |a| a < FRESH)
        }
    }
}

/// Whether `size` more bytes fit in `most`, once what may go is gone. What
/// has a later take of the same file goes first, and then the oldest.
fn make_room(dir: &Path, size: u64, most: u64, room: Room) -> bool {
    let mut all: Vec<(bool, Take)> = Vec::new();
    for folder in files_in(dir) {
        all.extend(takes_in(&folder).into_iter().enumerate().map(|(i, t)| (i == 0, t)));
        // Left behind by an app that was closed in the middle of a copy.
        for part in files_in(&folder).filter(|f| f.extension().is_some_and(|e| e == "part")) {
            let old = stamp(&part).and_then(|(_, time)| time.elapsed().ok()).is_some_and(|a| a > HOUR);
            if old {
                let _ = fs::remove_file(&part);
            }
        }
    }
    all.sort_by_key(|(last, take)| (*last, take.at));
    let mut total = size + all.iter().map(|(_, t)| t.size).sum::<u64>();
    for (_, take) in all.iter().filter(|(_, t)| !spared(t, room)) {
        if total <= most {
            break;
        }
        if fs::remove_file(&take.path).is_ok() {
            total -= take.size;
        }
    }
    total <= most
}

/// Put take `id` back at `path`. What is there now is kept first, so this can
/// be undone in the same way.
fn restore(dir: &Path, path: &Path, id: &str) -> Result<(), HostError> {
    let Some(take) = list(dir, path).into_iter().find(|t| t.id == id) else {
        return Err(HostError::NotFound { path: id.into() });
    };
    let take = PathBuf::from(take.path);
    let mut now = None;
    if path.exists() {
        let Some(kept) = keep(dir, path, Room::Before(std::slice::from_ref(&take)))? else {
            return Err(HostError::Internal {
                message: "The file is too large now to be kept, and going back would lose it.".into(),
            });
        };
        now = stamp(Path::new(&kept.path));
    }
    save::copy(&take, path, &|| now.is_none() || stamp(path) == now)
}

/// Keep `path` as it is now. `with` are the files that the same message is
/// about, itself among them. Without it this is the result of a turn.
#[tauri::command]
pub async fn take_keep(
    app: tauri::AppHandle,
    path: String,
    with: Option<Vec<String>>,
) -> Result<Option<Take>, HostError> {
    let dir = dir(&app)?;
    blocking(move || {
        let _alone = alone();
        let Some(with) = with else { return keep(&dir, Path::new(&path), Room::Result) };
        let last = |p: &String| list(&dir, Path::new(p)).into_iter().next().map(|t| t.path.into());
        let spare: Vec<PathBuf> = with.iter().filter_map(last).collect();
        keep(&dir, Path::new(&path), Room::Before(&spare))
    })
    .await
}

#[tauri::command]
pub async fn take_list(app: tauri::AppHandle, path: String) -> Result<Vec<Take>, HostError> {
    let dir = dir(&app)?;
    blocking(move || Ok(list(&dir, Path::new(&path)))).await
}

#[tauri::command]
pub async fn take_restore(app: tauri::AppHandle, path: String, id: String) -> Result<(), HostError> {
    let dir = dir(&app)?;
    blocking(move || {
        let _alone = alone();
        restore(&dir, Path::new(&path), &id)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    const ANY: Room = Room::Before(&[]);

    fn scratch(name: &str) -> (PathBuf, PathBuf) {
        let root = std::env::temp_dir().join(format!("spark-takes-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        (root.join("takes"), root.join("clip.mp4"))
    }

    fn clear(dir: &Path) {
        fs::remove_dir_all(dir.parent().unwrap()).unwrap();
    }

    /// Write in place, at a time of its own: the clock of a disk is slower
    /// than a test.
    fn write(file: &Path, text: &str) {
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(1);
        fs::write(file, text).unwrap();
        let time = SystemTime::now() + Duration::from_secs(NEXT.fetch_add(1, Ordering::Relaxed));
        File::options().write(true).open(file).unwrap().set_modified(time).unwrap();
    }

    fn kept(dir: &Path, file: &Path) -> Take {
        keep(dir, file, ANY).unwrap().unwrap()
    }

    #[test]
    fn a_take_stays_when_the_file_is_written_over_in_place() {
        let (dir, file) = scratch("cycle");
        write(&file, "first");
        let first = kept(&dir, &file);
        // Unchanged, so there is nothing new to keep, also with a new time.
        assert_eq!(kept(&dir, &file).id, first.id);
        write(&file, "first");
        assert_eq!(kept(&dir, &file).id, first.id);
        assert!(list(&dir, &file)[0].current);
        write(&file, "secnd");
        assert!(!list(&dir, &file)[0].current);
        assert_eq!(fs::read(&first.path).unwrap(), b"first");

        restore(&dir, &file, &first.id).unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"first");
        // What was replaced can be gone back to.
        let takes = list(&dir, &file);
        assert_eq!(takes.len(), 2);
        restore(&dir, &file, &takes[0].id).unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"secnd");
        clear(&dir);
    }

    #[test]
    fn a_deleted_file_comes_back_and_a_made_up_take_does_not() {
        let (dir, file) = scratch("gone");
        write(&file, "one");
        let take = kept(&dir, &file);
        fs::remove_file(&file).unwrap();
        assert!(matches!(keep(&dir, &file, ANY), Err(HostError::NotFound { .. })));
        restore(&dir, &file, &take.id).unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"one");
        assert!(matches!(restore(&dir, &file, "../../clip.mp4"), Err(HostError::NotFound { .. })));
        clear(&dir);
    }

    #[test]
    fn the_oldest_of_all_that_are_kept_can_be_gone_back_to() {
        let (dir, file) = scratch("many");
        for n in 0..MAX_PER_FILE + 5 {
            write(&file, &format!("take {n}"));
            kept(&dir, &file);
        }
        let takes = list(&dir, &file);
        assert_eq!(takes.len(), MAX_PER_FILE);
        assert_eq!(fs::read_to_string(&takes[0].path).unwrap(), "take 24");
        // Keeping what is there now is one too many. The one asked for stays.
        write(&file, "not kept yet");
        restore(&dir, &file, &takes[MAX_PER_FILE - 1].id).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "take 5");
        clear(&dir);
    }

    #[test]
    fn a_result_never_pushes_out_what_was_there_before_it() {
        let (dir, file) = scratch("room");
        let other = file.with_file_name("other.mp4");
        write(&file, "aaaa");
        let first = kept(&dir, &file);
        write(&file, "bbbb");
        let second = kept(&dir, &file);
        write(&other, "cccc");
        kept(&dir, &other);
        let there = |t: &Take| Path::new(&t.path).exists();

        assert!(!make_room(&dir, 4, 12, Room::Result));
        assert!(there(&first) && there(&second));
        // A message makes room: first for what has a later take.
        assert!(make_room(&dir, 4, 12, ANY));
        assert!(!there(&first) && there(&second));
        // Not at the cost of the files it is about.
        let spare = [PathBuf::from(&second.path)];
        assert!(make_room(&dir, 4, 8, Room::Before(&spare)));
        assert!(there(&second) && list(&dir, &other).is_empty());
        assert!(!make_room(&dir, 8, 8, Room::Before(&spare)));
        clear(&dir);
    }

    #[test]
    fn half_a_copy_is_no_take_and_goes_in_time() {
        let (dir, file) = scratch("half");
        write(&file, "whole");
        kept(&dir, &file);
        let part = folder(&dir, &file).join(".99.mp4.part");
        fs::write(&part, "wh").unwrap();
        assert_eq!(list(&dir, &file).len(), 1);
        make_room(&dir, 0, MAX_TOTAL, ANY);
        assert!(part.exists(), "another window may be writing it");
        let long_ago = SystemTime::now() - 2 * HOUR;
        File::options().write(true).open(&part).unwrap().set_modified(long_ago).unwrap();
        make_room(&dir, 0, MAX_TOTAL, ANY);
        assert!(!part.exists());
        clear(&dir);
    }

    #[test]
    fn nothing_is_put_over_a_file_that_is_being_written() {
        let (dir, file) = scratch("busy");
        write(&file, "one");
        let take = kept(&dir, &file);
        write(&file, "two");
        assert!(save::copy(Path::new(&take.path), &file, &|| false).is_err());
        assert_eq!(fs::read(&file).unwrap(), b"two");
        assert_eq!(files_in(file.parent().unwrap()).count(), 2, "no temp file stays");
        clear(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn takes_are_for_their_owner_and_the_file_keeps_its_rights_and_names() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, file) = scratch("rights");
        write(&file, "one");
        fs::set_permissions(&file, fs::Permissions::from_mode(0o640)).unwrap();
        let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
        let take = kept(&dir, &file);
        assert_eq!((mode(&dir), mode(Path::new(&take.path))), (0o700, 0o600));
        write(&file, "two");
        restore(&dir, &file, &take.id).unwrap();
        assert_eq!(mode(&file), 0o640);

        // Written in place where it has a second name, and through a link.
        let (twin, link) = (file.with_file_name("twin.mp4"), file.with_file_name("link.mp4"));
        fs::hard_link(&file, &twin).unwrap();
        std::os::unix::fs::symlink(&file, &link).unwrap();
        write(&link, "three");
        let before = kept(&dir, &link);
        write(&link, "a longer text");
        restore(&dir, &link, &before.id).unwrap();
        assert_eq!(fs::read(&twin).unwrap(), b"three");
        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        clear(&dir);
    }
}
