//! Writing the user's files.
//!
//! A save goes to a temp file beside the target and is renamed over it, so
//! a crash, a full disk or a reader at the wrong moment finds one whole
//! version of the file. It runs off the main thread, and saves of one path
//! run one after the other in the order they were asked for.

use std::collections::{HashMap, VecDeque};
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde_json::Value;

use crate::{decode_base64, HostError, WriteReceipt};

/// How long the app's exit waits for saves that are still being written.
pub const EXIT_WAIT: Duration = Duration::from_secs(5);

const TEMP_PREFIX: &str = ".spark-save-";

/// Whether `path` is the temp file of a save, which is nobody's business.
pub fn is_temp(path: &Path) -> bool {
    path.file_name()
        .is_some_and(|name| name.to_string_lossy().starts_with(TEMP_PREFIX))
}

/// Replace the contents of `path`, or create it.
pub fn write(path: &Path, bytes: &[u8]) -> Result<(), HostError> {
    put(&link_target(path), bytes).map_err(|e| HostError::at(path, e))
}

/// The file behind a symlink, which the save must not turn into a plain
/// file. The target may not exist: a link to a file yet to be made is
/// written through like any other.
fn link_target(path: &Path) -> PathBuf {
    let mut at = path.to_path_buf();
    // Past this the links go in circles, and opening the file says so.
    for _ in 0..40 {
        match fs::read_link(&at) {
            Ok(to) => at = at.parent().unwrap_or(Path::new("")).join(to),
            Err(_) => break,
        }
    }
    at
}

fn put(target: &Path, bytes: &[u8]) -> io::Result<()> {
    match fs::metadata(target) {
        Ok(meta) if meta.is_dir() => return Err(ErrorKind::IsADirectory.into()),
        Ok(meta) if !meta.is_file() => {
            return Err(io::Error::new(ErrorKind::InvalidInput, "not a regular file"));
        }
        _ => {}
    }
    // Opened first because a rename asks only the folder for permission and
    // would replace a read-only file without a word.
    let open = |new: bool| OpenOptions::new().write(true).create_new(new).open(target);
    let (file, created) = match open(false) {
        Err(e) if e.kind() == ErrorKind::NotFound => (open(true)?, true),
        opened => (opened?, false),
    };
    let done = match replace(target, &file, bytes) {
        Ok(true) => Ok(()),
        Ok(false) => overwrite(file, bytes),
        Err(e) => Err(e),
    };
    if done.is_err() && created {
        let _ = fs::remove_file(target);
    }
    done
}

/// Put a finished copy in the place of `old`. False when this file can
/// only be written where it is: the folder takes no new files, or a new
/// one would lose its owner or its other names.
fn replace(target: &Path, old: &File, bytes: &[u8]) -> io::Result<bool> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let meta = old.metadata()?;
    if link_count(&meta) > 1 {
        return Ok(false);
    }
    // Short whatever the file is called, since names have a limit too.
    let temp = target.with_file_name(format!(
        "{TEMP_PREFIX}{}-{}-{}.tmp",
        std::process::id(),
        chrono::Utc::now().timestamp_millis(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let swapped = fill(&temp, &meta, bytes).and_then(|alike| {
        if alike {
            fs::rename(&temp, target)?;
        }
        Ok(alike)
    });
    if !matches!(swapped, Ok(true)) {
        let _ = fs::remove_file(&temp);
    }
    match swapped {
        // Busy and crossing devices: something is mounted on the file.
        Err(e)
            if matches!(
                e.kind(),
                ErrorKind::PermissionDenied
                    | ErrorKind::ReadOnlyFilesystem
                    | ErrorKind::ResourceBusy
                    | ErrorKind::CrossesDevices
            ) =>
        {
            Ok(false)
        }
        done => done,
    }
}

/// Write the copy. False when it cannot be given the file's owner.
fn fill(temp: &Path, like: &Metadata, bytes: &[u8]) -> io::Result<bool> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    // From the start, so a private file has no moment of being readable.
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
        options.mode(like.mode() & 0o777);
    }
    let mut file = options.open(temp)?;
    if !match_owner(&file, like)? {
        return Ok(false);
    }
    file.set_permissions(like.permissions())?;
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok(true)
}

fn overwrite(mut file: File, bytes: &[u8]) -> io::Result<()> {
    file.set_len(0)?;
    file.write_all(bytes)?;
    file.sync_all()
}

#[cfg(unix)]
fn link_count(meta: &Metadata) -> u64 {
    use std::os::unix::fs::MetadataExt;
    meta.nlink()
}

#[cfg(unix)]
fn match_owner(file: &File, like: &Metadata) -> io::Result<bool> {
    use std::os::unix::fs::{fchown, MetadataExt};
    let meta = file.metadata()?;
    Ok((meta.uid(), meta.gid()) == (like.uid(), like.gid())
        || fchown(file, Some(like.uid()), Some(like.gid())).is_ok())
}

#[cfg(not(unix))]
fn link_count(_: &Metadata) -> u64 {
    1
}

#[cfg(not(unix))]
fn match_owner(_: &File, _: &Metadata) -> io::Result<bool> {
    Ok(true)
}

/* ---------- Order ---------- */

type Job = Box<dyn FnOnce() + Send>;

/// Saves waiting for an earlier one of the same path.
///
/// `submit` is called on the main thread, where calls from the window
/// arrive in order. An async command would not do: each one is a task of
/// its own, and which of two starts first is up to the scheduler.
pub struct SaveQueue {
    /// A path is in here for as long as something writes it.
    waiting: Mutex<Option<HashMap<String, VecDeque<Job>>>>,
    idle: Condvar,
}

pub static SAVES: SaveQueue = SaveQueue::new();

impl SaveQueue {
    pub const fn new() -> Self {
        Self {
            waiting: Mutex::new(None),
            idle: Condvar::new(),
        }
    }

    fn guard(&self) -> MutexGuard<'_, Option<HashMap<String, VecDeque<Job>>>> {
        self.waiting.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn submit(&'static self, path: String, job: impl FnOnce() + Send + 'static) {
        let mut waiting = self.guard();
        let paths = waiting.get_or_insert_with(HashMap::new);
        if let Some(queue) = paths.get_mut(&path) {
            queue.push_back(Box::new(job));
            return;
        }
        paths.insert(path.clone(), VecDeque::new());
        drop(waiting);
        tauri::async_runtime::spawn_blocking(move || {
            let mut job: Job = Box::new(job);
            loop {
                job();
                let mut waiting = self.guard();
                let Some(paths) = waiting.as_mut() else { return };
                match paths.get_mut(&path).and_then(VecDeque::pop_front) {
                    Some(next) => job = next,
                    None => {
                        paths.remove(&path);
                        self.idle.notify_all();
                        return;
                    }
                }
            }
        });
    }

    /// Wait for every save to be written. False when `limit` passed first.
    pub fn drain(&self, limit: Duration) -> bool {
        let deadline = Instant::now() + limit;
        let mut waiting = self.guard();
        while waiting.as_ref().is_some_and(|paths| !paths.is_empty()) {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return false;
            }
            waiting = match self.idle.wait_timeout(waiting, left) {
                Ok((guard, _)) => guard,
                Err(poisoned) => poisoned.into_inner().0,
            };
        }
        true
    }
}

/* ---------- Commands ---------- */

/// `write_file(path, contents)` and `write_file_base64(path, contents)`,
/// both answered with a `WriteReceipt`. Handled apart from the other
/// commands so they join the queue in the order they were sent. Hands the
/// call back when it is for another command.
pub fn command(invoke: tauri::ipc::Invoke) -> Option<tauri::ipc::Invoke> {
    let base64 = match invoke.message.command() {
        "write_file" => false,
        "write_file_base64" => true,
        _ => return Some(invoke),
    };
    let tauri::ipc::Invoke { message, resolver, .. } = invoke;
    let text = |key: &str| match message.payload() {
        tauri::ipc::InvokeBody::Json(args) => args.get(key).and_then(Value::as_str).map(str::to_owned),
        tauri::ipc::InvokeBody::Raw(_) => None,
    };
    let (Some(path), Some(contents)) = (text("path"), text("contents")) else {
        resolver.reject(format!("{} needs a path and contents", message.command()));
        return None;
    };
    SAVES.submit(path.clone(), move || match save(path, contents, base64) {
        Ok(receipt) => resolver.resolve(receipt),
        Err(e) => resolver.reject(e),
    });
    None
}

fn save(path: String, contents: String, base64: bool) -> Result<WriteReceipt, HostError> {
    let bytes = if base64 {
        decode_base64(&contents).ok_or_else(|| HostError::Internal {
            message: "contents is not valid base64".to_string(),
        })?
    } else {
        contents.into_bytes()
    };
    write(Path::new(&path), &bytes)?;
    WriteReceipt::of(path, bytes.len())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::{symlink, MetadataExt, PermissionsExt};
    use std::path::PathBuf;
    use std::sync::mpsc;

    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("spark-save-test-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut out: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        out.sort();
        out
    }

    /// What a program sees that is in the middle of the file, and what a
    /// crash in the middle of the save would leave behind.
    #[test]
    fn a_save_never_touches_the_version_it_replaces() {
        use std::io::Read;
        let dir = scratch("whole");
        let path = dir.join("doc.txt");
        fs::write(&path, vec![b'a'; 1 << 20]).unwrap();
        let mut reader = fs::File::open(&path).unwrap();
        let mut seen = vec![0; 1 << 19];
        reader.read_exact(&mut seen).unwrap();
        write(&path, b"short").unwrap();
        reader.read_to_end(&mut seen).unwrap();
        assert_eq!(seen.len(), 1 << 20, "the old version was cut");
        assert!(seen.iter().all(|b| *b == b'a'), "two versions were mixed");
        assert_eq!(fs::read(&path).unwrap(), b"short");
        assert_eq!(names(&dir), ["doc.txt"], "nothing is left beside it");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn mode_bits_survive_a_save() {
        let dir = scratch("mode");
        let path = dir.join("run.sh");
        fs::write(&path, "old").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o751)).unwrap();
        write(&path, b"new").unwrap();
        assert_eq!(fs::metadata(&path).unwrap().mode() & 0o7777, 0o751);
        assert_eq!(fs::read(&path).unwrap(), b"new");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_new_file_gets_the_mode_any_program_would_give_it() {
        let dir = scratch("umask");
        fs::write(dir.join("plain"), "x").unwrap();
        write(&dir.join("saved"), b"x").unwrap();
        let mode = |n: &str| fs::metadata(dir.join(n)).unwrap().mode();
        assert_eq!(mode("saved"), mode("plain"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_save_through_a_link_lands_in_what_it_points_at() {
        let dir = scratch("link");
        fs::create_dir_all(dir.join("real")).unwrap();
        fs::write(dir.join("real/a.txt"), "old").unwrap();
        symlink("real/a.txt", dir.join("one")).unwrap();
        symlink("one", dir.join("two")).unwrap();
        write(&dir.join("two"), b"new").unwrap();
        assert_eq!(fs::read(dir.join("real/a.txt")).unwrap(), b"new");
        assert!(fs::symlink_metadata(dir.join("two")).unwrap().is_symlink());
        assert_eq!(names(&dir.join("real")), ["a.txt"]);

        symlink("real/later.txt", dir.join("dangling")).unwrap();
        write(&dir.join("dangling"), b"made").unwrap();
        assert_eq!(fs::read(dir.join("real/later.txt")).unwrap(), b"made");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn every_name_of_a_hard_linked_file_sees_the_save() {
        let dir = scratch("hard");
        fs::write(dir.join("a"), "old").unwrap();
        fs::hard_link(dir.join("a"), dir.join("b")).unwrap();
        write(&dir.join("a"), b"new").unwrap();
        assert_eq!(fs::read(dir.join("b")).unwrap(), b"new");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_file_in_a_folder_that_takes_no_new_files_can_still_be_saved() {
        let dir = scratch("locked");
        let path = dir.join("a.txt");
        fs::write(&path, "old").unwrap();
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o555)).unwrap();
        let res = write(&path, b"new");
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
        res.unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new");
        let _ = fs::remove_dir_all(dir);
    }

    /// A rename would replace it without asking.
    #[test]
    fn a_read_only_file_is_refused_by_name() {
        let dir = scratch("readonly");
        let path = dir.join("a.txt");
        fs::write(&path, "old").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o444)).unwrap();
        let res = write(&path, b"new");
        assert!(
            matches!(&res, Err(HostError::PermissionDenied { path: p }) if *p == path.to_string_lossy()),
            "{res:?}"
        );
        assert_eq!(fs::read(&path).unwrap(), b"old");
        assert_eq!(names(&dir), ["a.txt"]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn what_went_wrong_is_named() {
        let dir = scratch("kinds");
        let missing = write(&dir.join("no/such/a.txt"), b"x");
        assert!(matches!(missing, Err(HostError::NotFound { .. })), "{missing:?}");
        let folder = write(&dir, b"x");
        assert!(matches!(folder, Err(HostError::IsADirectory { .. })), "{folder:?}");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn saves_of_one_file_run_in_the_order_they_arrived() {
        static QUEUE: SaveQueue = SaveQueue::new();
        let (tx, rx) = mpsc::channel();
        let (go, gate) = mpsc::channel::<()>();
        let first = tx.clone();
        let submitted = std::thread::spawn(move || {
            QUEUE.submit("/a".into(), move || {
                let _ = gate.recv_timeout(Duration::from_secs(5));
                first.send("a1").unwrap();
            });
            let a2 = tx.clone();
            QUEUE.submit("/a".into(), move || a2.send("a2").unwrap());
            QUEUE.submit("/b".into(), move || tx.send("b").unwrap());
        });
        let next = || rx.recv_timeout(Duration::from_secs(3)).ok();
        assert_eq!(next(), Some("b"), "another file does not wait, nor does the caller");
        assert!(!QUEUE.drain(Duration::from_millis(50)), "a save is still running");
        go.send(()).unwrap();
        assert_eq!((next(), next()), (Some("a1"), Some("a2")));
        assert!(QUEUE.drain(Duration::from_secs(3)));
        submitted.join().unwrap();
    }
}
