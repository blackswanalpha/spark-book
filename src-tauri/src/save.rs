//! Writing the user's files.
//!
//! A save goes to a temp file beside the target and is renamed over it, so
//! a crash, a full disk or a reader at the wrong moment finds one whole
//! version of the file. A file that cannot be replaced is written where it
//! is: a save that fails there puts the old text back, but a crash or a
//! reader in the middle of it finds a mix. Saves run off the main thread,
//! those of one path one after the other in the order they were asked for.

use std::collections::{HashMap, VecDeque};
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, ErrorKind, Read, Seek, Write};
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

/// Replace the contents of `path` with those of the file `from`, by the
/// same rules. `still` says whether `path` is yet what the caller saw.
/// Where it can only be written in place, a failure leaves a mix, so the
/// caller has to have the old contents somewhere.
pub fn copy(from: &Path, path: &Path, still: &dyn Fn() -> bool) -> Result<(), HostError> {
    let target = link_target(path);
    let expected = || match still() {
        true => Ok(()),
        false => Err(io::Error::other("Another program is writing it. Try again when it is done.")),
    };
    let work = || {
        let mut source = File::open(from)?;
        let (mut file, created) = open(&target)?;
        let done = replace(&target, &file, |temp| {
            io::copy(&mut source, temp)?;
            expected()
        })
        .and_then(|replaced| {
            if replaced {
                return Ok(());
            }
            expected()?;
            source.rewind()?;
            let length = io::copy(&mut source, &mut file)?;
            file.set_len(length)?;
            file.sync_all()
        });
        if done.is_err() && created {
            let _ = fs::remove_file(&target);
        }
        done
    };
    work().map_err(|e| HostError::at(path, e))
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

/// The file to write to, and whether it is new.
fn open(target: &Path) -> io::Result<(File, bool)> {
    match fs::metadata(target) {
        Ok(meta) if meta.is_dir() => return Err(ErrorKind::IsADirectory.into()),
        Ok(meta) if !meta.is_file() => {
            return Err(io::Error::new(ErrorKind::InvalidInput, "not a regular file"));
        }
        _ => {}
    }
    // Opened first because a rename asks only the folder for permission and
    // would replace a read-only file without a word. For reading too: what
    // cannot be read could not be put back.
    let open = |new: bool| OpenOptions::new().read(true).write(true).create_new(new).open(target);
    match open(false) {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok((open(true)?, true)),
        opened => Ok((opened?, false)),
    }
}

fn put(target: &Path, bytes: &[u8]) -> io::Result<()> {
    let (file, created) = open(target)?;
    let done = match replace(target, &file, |temp| temp.write_all(bytes)) {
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
/// one would lose its owner, its attributes or its other names.
fn replace(
    target: &Path,
    old: &File,
    write: impl FnOnce(&mut File) -> io::Result<()>,
) -> io::Result<bool> {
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
    let swapped = fill(&temp, old, &meta, write).and_then(|alike| {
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

/// Write the copy. False when it cannot be made to belong to the same
/// people, with the same rights.
fn fill(
    temp: &Path,
    old: &File,
    like: &Metadata,
    write: impl FnOnce(&mut File) -> io::Result<()>,
) -> io::Result<bool> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    // Nobody else's until it has the rights of the old one: where there is
    // an access list, the group bits of the mode say what the list allows
    // at most, and without the list they would let the group in.
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(temp)?;
    if !match_owner(&file, like)? || match_attributes(&file, old).is_err() {
        return Ok(false);
    }
    file.set_permissions(like.permissions())?;
    write(&mut file)?;
    file.sync_all()?;
    Ok(true)
}

/// Write over the file's own bytes, or leave it as it was.
///
/// What is longer than the old text goes first, behind its end. There a
/// full disk shows while nothing is lost yet, and what follows needs no
/// more room. The old end is cut off last, once the new text is safe: only
/// what it writes over is kept in memory.
fn overwrite(mut file: File, bytes: &[u8]) -> io::Result<()> {
    let length = file.metadata()?.len();
    let shared = bytes.len().min(usize::try_from(length).unwrap_or(usize::MAX));
    let (head, tail) = bytes.split_at(shared);
    let shorter = (bytes.len() as u64) < length;
    let mut old = vec![0; shared];
    file.read_exact(&mut old)?;

    let mut replaced = 0;
    let done = (|| {
        if !tail.is_empty() {
            file.seek(io::SeekFrom::Start(length))?;
            file.write_all(tail)?;
            // Over a network the disk's answer may come only now.
            file.sync_data()?;
        }
        file.rewind()?;
        while replaced < head.len() {
            match file.write(&head[replaced..]) {
                Ok(0) => return Err(ErrorKind::WriteZero.into()),
                Ok(n) => replaced += n,
                Err(e) if e.kind() == ErrorKind::Interrupted => {}
                Err(e) => return Err(e),
            }
        }
        file.sync_all()?;
        if shorter { file.set_len(bytes.len() as u64) } else { Ok(()) }
    })();
    if let Err(e) = done {
        let restored = file
            .rewind()
            .and_then(|()| file.write_all(&old[..replaced]))
            .and_then(|()| file.set_len(length))
            .and_then(|()| file.sync_all());
        return Err(match restored {
            Ok(()) => e,
            Err(why) => io::Error::other(format!("{e}, and the old text could not be put back: {why}")),
        });
    }
    if shorter { file.sync_all() } else { Ok(()) }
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

/// Give `new` the access list and the other extended attributes of `old`,
/// and take away what it got from its folder instead.
#[cfg(target_os = "linux")]
fn match_attributes(new: &File, old: &File) -> io::Result<()> {
    let wanted = attributes::names(old)?;
    for name in &wanted {
        let value = attributes::get(old, name)?;
        // The kernel sets some itself and may not let us touch those, which
        // is no matter when they are right.
        if attributes::get(new, name).ok().as_ref() != Some(&value) {
            attributes::set(new, name, &value)?;
        }
    }
    for name in attributes::names(new)? {
        if !wanted.contains(&name) {
            attributes::remove(new, &name)?;
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn match_attributes(new: &File, old: &File) -> io::Result<()> {
    use std::os::fd::AsRawFd;
    // SAFETY: both descriptors are open, and no state is passed.
    let res = unsafe {
        libc::fcopyfile(
            old.as_raw_fd(),
            new.as_raw_fd(),
            std::ptr::null_mut(),
            libc::COPYFILE_ACL | libc::COPYFILE_XATTR,
        )
    };
    if res < 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn match_attributes(_: &File, _: &File) -> io::Result<()> {
    Ok(())
}

/// Extended attributes, which std has no calls for. An access list is one
/// of them.
#[cfg(target_os = "linux")]
mod attributes {
    use std::ffi::{CStr, CString};
    use std::fs::File;
    use std::io;
    use std::os::fd::AsRawFd;

    /// Ask with no room for the size, then with that much room. A value
    /// that grew in between is an error like any other.
    fn read(call: impl Fn(*mut u8, usize) -> isize) -> io::Result<Vec<u8>> {
        let answer = |len: isize| usize::try_from(len).map_err(|_| io::Error::last_os_error());
        let mut buf = vec![0; answer(call(std::ptr::null_mut(), 0))?];
        if !buf.is_empty() {
            let len = answer(call(buf.as_mut_ptr(), buf.len()))?;
            buf.truncate(len);
        }
        Ok(buf)
    }

    fn check(res: i32) -> io::Result<()> {
        if res < 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
    }

    pub fn names(file: &File) -> io::Result<Vec<CString>> {
        // SAFETY: `read` passes a buffer and its length, or nothing and 0.
        let list = read(|buf, len| unsafe { libc::flistxattr(file.as_raw_fd(), buf.cast(), len) });
        match list {
            Ok(list) => Ok(list
                .split_inclusive(|b| *b == 0)
                .filter_map(|name| CStr::from_bytes_with_nul(name).ok().map(CStr::to_owned))
                .collect()),
            // This filesystem has none.
            Err(e) if e.raw_os_error() == Some(libc::ENOTSUP) => Ok(Vec::new()),
            Err(e) => Err(e),
        }
    }

    pub fn get(file: &File, name: &CStr) -> io::Result<Vec<u8>> {
        // SAFETY: as above, and `name` ends in a null.
        read(|buf, len| unsafe { libc::fgetxattr(file.as_raw_fd(), name.as_ptr(), buf.cast(), len) })
    }

    pub fn set(file: &File, name: &CStr, value: &[u8]) -> io::Result<()> {
        // SAFETY: `name` ends in a null and `value` is as long as said.
        check(unsafe {
            libc::fsetxattr(file.as_raw_fd(), name.as_ptr(), value.as_ptr().cast(), value.len(), 0)
        })
    }

    pub fn remove(file: &File, name: &CStr) -> io::Result<()> {
        // SAFETY: `name` ends in a null.
        check(unsafe { libc::fremovexattr(file.as_raw_fd(), name.as_ptr()) })
    }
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

    /// A limit on the size of files stands in for the full disk. It holds for
    /// a whole process, so this test runs itself again in one of its own.
    #[test]
    fn a_full_disk_leaves_the_old_text_of_a_file_written_in_place() {
        use std::os::unix::process::CommandExt;
        const ROOM: usize = 64 << 10;
        const DIR: &str = "SPARK_TEST_FULL_DISK";
        // Longer than before, shorter, and a file that is past the limit
        // already: the last two fail in the middle of the old text.
        let sizes = [(20_000, 200_000), (100_000, 90_000), (100_000, 200_000)];
        let old = |len: usize| (0..len).map(|i| b'a' + (i % 23) as u8).collect::<Vec<_>>();

        if let Some(dir) = std::env::var_os(DIR) {
            let dir = PathBuf::from(dir);
            for (i, (before, after)) in sizes.into_iter().enumerate() {
                for path in [dir.join(format!("linked{i}")), dir.join(format!("locked/{i}"))] {
                    let res = write(&path, &vec![b'n'; after]);
                    assert!(res.is_err(), "{after} bytes fit into {ROOM}");
                    let left = fs::read(&path).unwrap();
                    assert!(left == old(before), "{path:?}: {before} bytes became {}", left.len());
                }
            }
            return;
        }

        let dir = scratch("full");
        let locked = dir.join("locked");
        fs::create_dir(&locked).unwrap();
        for (i, (before, _)) in sizes.into_iter().enumerate() {
            fs::write(dir.join(format!("linked{i}")), old(before)).unwrap();
            fs::hard_link(dir.join(format!("linked{i}")), dir.join(format!("other{i}"))).unwrap();
            fs::write(locked.join(i.to_string()), old(before)).unwrap();
        }
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o555)).unwrap();
        let mut again = std::process::Command::new(std::env::current_exe().unwrap());
        again.args(["--exact", "save::tests::a_full_disk_leaves_the_old_text_of_a_file_written_in_place"]);
        again.env(DIR, &dir);
        // SAFETY: both calls are allowed between fork and exec.
        unsafe {
            again.pre_exec(|| {
                libc::signal(libc::SIGXFSZ, libc::SIG_IGN);
                let limit = libc::rlimit { rlim_cur: ROOM as _, rlim_max: ROOM as _ };
                match libc::setrlimit(libc::RLIMIT_FSIZE, &limit) {
                    0 => Ok(()),
                    _ => Err(io::Error::last_os_error()),
                }
            });
        }
        let out = again.output().unwrap();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
        let _ = fs::remove_dir_all(dir);
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stdout));
    }

    #[test]
    fn a_shorter_text_written_in_place_leaves_nothing_of_the_longer_one() {
        let dir = scratch("shorter");
        fs::write(dir.join("a"), "a long old text").unwrap();
        fs::hard_link(dir.join("a"), dir.join("b")).unwrap();
        write(&dir.join("a"), b"new").unwrap();
        assert_eq!(fs::read(dir.join("b")).unwrap(), b"new");
        write(&dir.join("a"), b"").unwrap();
        assert_eq!(fs::read(dir.join("b")).unwrap(), b"");
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "linux")]
    mod attributes {
        use super::*;
        use std::ffi::CString;
        use std::os::unix::ffi::OsStrExt;

        const ACL: &str = "system.posix_acl_access";
        const FOLDER_ACL: &str = "system.posix_acl_default";

        fn set(path: &Path, name: &str, value: &[u8]) {
            let c = |s: &[u8]| CString::new(s).unwrap();
            let (path, name) = (c(path.as_os_str().as_bytes()), c(name.as_bytes()));
            // SAFETY: both strings end in a null and `value` is as long as said.
            let res = unsafe {
                libc::setxattr(path.as_ptr(), name.as_ptr(), value.as_ptr().cast(), value.len(), 0)
            };
            assert_eq!(res, 0, "{name:?}: {}", io::Error::last_os_error());
        }

        fn get(path: &Path, name: &str) -> Option<Vec<u8>> {
            let c = |s: &[u8]| CString::new(s).unwrap();
            let (path, name) = (c(path.as_os_str().as_bytes()), c(name.as_bytes()));
            let mut value = vec![0u8; 1024];
            // SAFETY: as above, and `value` has the room it says.
            let len = unsafe {
                libc::getxattr(path.as_ptr(), name.as_ptr(), value.as_mut_ptr().cast(), value.len())
            };
            usize::try_from(len).ok().map(|len| value[..len].to_vec())
        }

        /// An access list as the kernel takes it: what the owner, one more
        /// user, the group, the mask and everyone else may do.
        fn acl(owner: u16, someone: u16, group: u16, mask: u16, other: u16) -> Vec<u8> {
            const NOBODY: u32 = 65534;
            let none = u32::MAX;
            let mut out = 2u32.to_le_bytes().to_vec();
            for (tag, may, id) in [
                (0x01u16, owner, none),
                (0x02, someone, NOBODY),
                (0x04, group, none),
                (0x10, mask, none),
                (0x20, other, none),
            ] {
                out.extend(tag.to_le_bytes());
                out.extend(may.to_le_bytes());
                out.extend(id.to_le_bytes());
            }
            out
        }

        #[test]
        fn a_save_keeps_the_access_list_and_the_attributes() {
            let dir = scratch("acl");
            let path = dir.join("a.md");
            fs::write(&path, "old").unwrap();
            let list = acl(6, 6, 0, 6, 0);
            set(&path, ACL, &list);
            set(&path, "user.xdg.tags", b"client");
            set(&path, "user.empty", b"");
            assert_eq!(fs::metadata(&path).unwrap().mode() & 0o777, 0o660, "the mask shows as group");
            let inode = fs::metadata(&path).unwrap().ino();

            write(&path, b"new").unwrap();
            assert_eq!(fs::read(&path).unwrap(), b"new");
            assert_ne!(fs::metadata(&path).unwrap().ino(), inode, "it was written in place");
            assert_eq!(get(&path, ACL), Some(list), "the group may read what it could not");
            assert_eq!(get(&path, "user.xdg.tags").as_deref(), Some(&b"client"[..]));
            assert_eq!(get(&path, "user.empty").as_deref(), Some(&b""[..]));
            assert_eq!(fs::metadata(&path).unwrap().mode() & 0o777, 0o660);
            assert_eq!(names(&dir), ["a.md"]);
            let _ = fs::remove_dir_all(dir);
        }

        /// New files in this folder are open to one more user. This one was
        /// closed to them.
        #[test]
        fn a_save_does_not_take_on_the_folders_access_list() {
            let dir = scratch("folder-acl");
            set(&dir, FOLDER_ACL, &acl(7, 7, 7, 7, 0));
            let path = dir.join("private.md");
            fs::write(&path, "old").unwrap();
            assert!(get(&path, ACL).is_some(), "the folder hands its list on");
            let plain = CString::new(path.as_os_str().as_bytes()).unwrap();
            let name = CString::new(ACL).unwrap();
            // SAFETY: both strings end in a null.
            unsafe { libc::removexattr(plain.as_ptr(), name.as_ptr()) };
            fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();

            write(&path, b"new").unwrap();
            assert_eq!(get(&path, ACL), None);
            assert_eq!(fs::metadata(&path).unwrap().mode() & 0o777, 0o640);
            let _ = fs::remove_dir_all(dir);
        }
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
