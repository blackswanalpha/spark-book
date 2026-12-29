/* ============================================================
   sparkBook · src-tauri/src/watch.rs

   Filesystem watching for the explorer.

   The renderer already had the whole client half of this — a
   `watch_path` / `unwatch_path` bridge and a `file:changed`
   subscription wired up in App.tsx — but no host command existed,
   so `watchPath` would have thrown and the subscription listened
   for an event nothing ever emitted. The tree therefore showed
   whatever was on disk when a directory was last expanded, and
   never noticed a change made outside the app.

   Events are coalesced over a short window: a single `git checkout`
   or `npm install` produces thousands of raw notifications, and
   forwarding each one would make the renderer re-read directories
   faster than it can paint them.

   The subscription is NOT a blanket recursive watch. Opening a
   real project — a Flutter tree with `.plugin_symlinks` pointing
   into the pub cache, a repo with `node_modules`, anything with a
   populated `build/` — made notify walk hundreds of thousands of
   directories, follow symlinks out of the project entirely, and
   register an inotify watch for each one. Instead the host walks
   the tree itself: it skips build and dependency directories, never
   descends through a symlink, stops at a fixed budget, and adds one
   non-recursive watch per surviving directory. A directory that
   appears later is walked the same way, and one that goes gives its
   part of the budget back.
   ============================================================ */

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::{save, HostError};

/// How long to gather events before emitting. Long enough to collapse a
/// bulk operation, short enough that a single save still feels immediate.
const COALESCE: Duration = Duration::from_millis(120);

/// How often to check that the watched root is still there, and to look
/// for one that went away. Moving a folder further up takes the root with
/// it and reports nothing.
const ROOT_CHECK: Duration = Duration::from_secs(1);

/// Ceiling on directories watched per subscription. A project big enough
/// to pass this is one where the explorer's own lazy directory reads are
/// the better refresh path anyway; watching every leaf of it costs kernel
/// watch descriptors and buys almost nothing.
const WATCH_BUDGET: usize = 4_096;

/// Depth cap, so a pathological tree cannot reach the budget through
/// nesting alone and leave the top levels of the project unwatched.
const MAX_DEPTH: usize = 12;

/// Most changes the renderer is told about per flush. Past this the
/// explorer is told to refresh rather than handed a list it would only
/// use to refresh anyway — a `git checkout` of a large repo should not
/// become thousands of IPC messages.
const MAX_CHANGES_PER_FLUSH: usize = 64;

/// Directory names never worth watching: build output, dependency
/// caches, VCS internals, and editor/tooling scratch space. They churn
/// constantly, they are usually the largest part of a tree by directory
/// count, and a change inside one is not something the explorer shows.
const SKIP_DIRS: &[&str] = &[
    ".git",
    ".hg",
    ".svn",
    ".jj",
    "node_modules",
    "bower_components",
    "vendor",
    "target",
    "build",
    "dist",
    "out",
    "coverage",
    ".dart_tool",
    ".plugin_symlinks",
    "ephemeral",
    ".pub-cache",
    "Pods",
    "DerivedData",
    ".gradle",
    ".idea",
    ".vscode-test",
    ".next",
    ".nuxt",
    ".svelte-kit",
    ".turbo",
    ".angular",
    ".parcel-cache",
    ".cache",
    "__pycache__",
    ".venv",
    "venv",
    ".mypy_cache",
    ".pytest_cache",
    ".tox",
    ".terraform",
    ".stack-work",
    ".ccls-cache",
    ".cargo",
];

fn is_skipped(name: &std::ffi::OsStr) -> bool {
    let Some(name) = name.to_str() else {
        return false;
    };
    SKIP_DIRS.contains(&name)
}

/// Visit `top` and the directories under it, breadth-first. `enter` is
/// called before a directory is read and ends the walk by returning
/// false; `found` gets every entry that was in it.
///
/// `DirEntry::file_type` does not resolve symlinks, so a symlinked
/// directory reports as a symlink and is never descended into. That is
/// what stops a Flutter project's `.plugin_symlinks` from dragging the
/// whole pub cache into the watch set — and it also makes a symlink
/// cycle impossible to walk into.
///
/// The walk also stays on the filesystem of `root`, the folder that was
/// opened. Browsing up to `/` used to spend most of the budget inside
/// `/proc` and `/sys` (thousands of per-process directories that never
/// report a change) and could stall on a FUSE or network mount under
/// `/run/user` or `/mnt`.
fn walk(
    root: &Path,
    top: &Path,
    mut enter: impl FnMut(&Path) -> bool,
    mut found: impl FnMut(&Path),
) {
    #[cfg(unix)]
    let root_dev = {
        use std::os::unix::fs::MetadataExt;
        std::fs::metadata(root).ok().map(|m| m.dev())
    };
    let mut depth = top
        .strip_prefix(root)
        .map_or(0, |below| below.components().count());
    let mut frontier = vec![top.to_path_buf()];

    while !frontier.is_empty() && depth <= MAX_DEPTH {
        let mut next = Vec::new();
        for dir in frontier.drain(..) {
            if !enter(&dir) {
                return;
            }
            if depth == MAX_DEPTH {
                continue;
            }
            let Ok(entries) = std::fs::read_dir(&dir) else {
                // An unreadable directory is not an error worth failing the
                // whole subscription over; it just cannot be watched.
                continue;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                found(&path);
                let Ok(ft) = entry.file_type() else { continue };
                if !ft.is_dir() || is_skipped(&entry.file_name()) {
                    continue;
                }
                // DirEntry::metadata does not follow symlinks, and a mount
                // point reports the mounted filesystem's device.
                #[cfg(unix)]
                {
                    use std::os::unix::fs::MetadataExt;
                    if entry.metadata().ok().map(|m| m.dev()) != root_dev {
                        continue;
                    }
                }
                next.push(path);
            }
        }
        frontier = next;
        depth += 1;
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    /// "created" | "removed" | "modified" | "renamed", or "bulk" (empty
    /// path) when a flush held more changes than are sent one by one, or
    /// when changes were lost and only the disk knows what they were.
    pub kind: String,
    pub path: String,
    /// Previous path, for a rename the OS reported as a pair.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
}

struct Watch {
    /// Ends the thread that owns the watcher, and with it the OS-level
    /// subscription.
    stop: Arc<AtomicBool>,
    /// The window that asked for it. A watcher outlives its window only
    /// if nobody claims it, and with several editor windows open that is
    /// a thread and an inotify budget leaked per window closed.
    owner: String,
}

#[derive(Default)]
pub struct WatchManager {
    watches: Mutex<HashMap<String, Watch>>,
    next_id: AtomicU64,
}

fn poisoned<T>(_: T) -> HostError {
    HostError::Internal {
        message: "watch manager lock poisoned".into(),
    }
}

fn kind_name(kind: &EventKind) -> Option<&'static str> {
    match kind {
        EventKind::Create(_) => Some("created"),
        EventKind::Remove(_) => Some("removed"),
        EventKind::Modify(notify::event::ModifyKind::Name(_)) => Some("renamed"),
        EventKind::Modify(_) => Some("modified"),
        // Access events fire on every read; forwarding them would make the
        // explorer refresh whenever anything merely opened a file.
        EventKind::Access(_) | EventKind::Any | EventKind::Other => None,
    }
}

/// Turn a batch of raw notify events into the smallest set of changes the
/// renderer needs. The explorer refreshes a whole directory per event, so
/// one change per (kind, path) is all that can matter.
fn coalesce(events: Vec<Event>) -> Vec<FileChange> {
    let mut seen: Vec<FileChange> = Vec::new();
    // A save writes a temp file and renames it over the real one. All that
    // changed is the real one, so that is all that is reported.
    let saved: HashSet<PathBuf> = events
        .iter()
        .filter(|e| e.paths.len() == 2 && save::is_temp(&e.paths[0]))
        .map(|e| e.paths[1].clone())
        .collect();
    for event in events {
        let Some(mut kind) = kind_name(&event.kind) else {
            continue;
        };
        // notify reports a rename as one event carrying both paths.
        let (path, from) = match (event.paths.first(), event.paths.get(1)) {
            (Some(a), Some(b)) if save::is_temp(a) => {
                kind = "modified";
                (b.clone(), None)
            }
            (Some(a), Some(b)) => (b.clone(), Some(a.to_string_lossy().to_string())),
            (Some(a), None) if save::is_temp(a) => continue,
            (Some(a), None) if kind == "renamed" && saved.contains(a) => continue,
            (Some(a), None) => (a.clone(), None),
            _ => continue,
        };
        let path = path.to_string_lossy().to_string();
        if seen
            .iter()
            .any(|c| c.kind == kind && c.path == path && c.from == from)
        {
            continue;
        }
        seen.push(FileChange {
            kind: kind.to_string(),
            path,
            from,
        });
    }
    seen
}

/// Async so the walk runs on the blocking pool: as a plain command it ran
/// on the main thread, and every window froze while it walked.
#[tauri::command]
pub async fn watch_path(
    app: AppHandle,
    window: tauri::Window,
    path: String,
) -> Result<String, HostError> {
    let owner = window.label().to_string();
    tauri::async_runtime::spawn_blocking(move || start_watch(app, owner, path))
        .await
        .map_err(|e| HostError::Internal {
            message: e.to_string(),
        })?
}

fn start_watch(app: AppHandle, owner: String, path: String) -> Result<String, HostError> {
    let manager = app.state::<WatchManager>();
    let tree = Tree::open(&path)?;
    let id = format!("watch-{}", manager.next_id.fetch_add(1, Ordering::SeqCst) + 1);
    let stop = Arc::new(AtomicBool::new(false));
    {
        let stop = stop.clone();
        let owner = owner.clone();
        let app = app.clone();
        std::thread::spawn(move || {
            // Addressed to the window that asked. Broadcasting would make
            // every other window re-read directories for a project it does
            // not have open.
            tree.run(&stop, |change| {
                let _ = app.emit_to(owner.as_str(), "file:changed", change);
            });
        });
    }

    manager
        .watches
        .lock()
        .map_err(poisoned)?
        .insert(id.clone(), Watch { stop, owner });
    Ok(id)
}

/// One subscription: a folder, and a watch on every directory in it that
/// is worth one.
struct Tree {
    root: PathBuf,
    watcher: RecommendedWatcher,
    /// Kept so that a replacement watcher reports into the same queue.
    report: mpsc::Sender<notify::Result<Event>>,
    events: mpsc::Receiver<notify::Result<Event>>,
    watched: HashSet<PathBuf>,
    /// The root is not there, so nothing is watched until it is.
    lost: bool,
}

fn new_watcher(report: &mpsc::Sender<notify::Result<Event>>) -> notify::Result<RecommendedWatcher> {
    RecommendedWatcher::new(report.clone(), Config::default())
}

impl Tree {
    fn open(path: &str) -> Result<Self, HostError> {
        let root = PathBuf::from(path);
        if !root.exists() {
            return Err(HostError::NotFound { path: path.into() });
        }
        let (report, events) = mpsc::channel();
        let mut watcher = new_watcher(&report).map_err(|e| HostError::Internal {
            message: format!("watcher: {e}"),
        })?;
        // The root must be watchable; the rest is best effort, because a
        // directory can disappear between the walk and the registration and
        // that is not a reason to leave the project unwatched.
        watcher
            .watch(&root, RecursiveMode::NonRecursive)
            .map_err(|e| match e.kind {
                notify::ErrorKind::PathNotFound => HostError::NotFound { path: path.into() },
                notify::ErrorKind::MaxFilesWatch => HostError::Internal {
                    message: "the system watch limit was reached (raise fs.inotify.max_user_watches)"
                        .into(),
                },
                _ => HostError::Internal {
                    message: format!("watch {path}: {e}"),
                },
            })?;
        let mut tree = Self {
            root: root.clone(),
            watcher,
            report,
            events,
            watched: HashSet::new(),
            lost: false,
        };
        tree.grow(&root, |_| {});
        if tree.watched.len() >= WATCH_BUDGET {
            log::info!(
                "watch {path}: tree exceeded the watch budget; watching {} directories",
                tree.watched.len()
            );
        }
        Ok(tree)
    }

    fn run(mut self, stop: &AtomicBool, emit: impl Fn(FileChange)) {
        let mut batch: Vec<Event> = Vec::new();
        let mut window_opened: Option<Instant> = None;
        let mut checked = Instant::now();
        while !stop.load(Ordering::SeqCst) {
            match self.events.recv_timeout(Duration::from_millis(60)) {
                Ok(Ok(event)) => {
                    batch.push(event);
                    window_opened.get_or_insert_with(Instant::now);
                }
                Ok(Err(_)) => {}
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
            if window_opened.is_some_and(|t| t.elapsed() >= COALESCE) {
                window_opened = None;
                self.flush(std::mem::take(&mut batch), &emit);
            }
            if checked.elapsed() >= ROOT_CHECK {
                checked = Instant::now();
                self.check_root(&emit);
            }
        }
    }

    fn check_root(&mut self, emit: &impl Fn(FileChange)) {
        if self.root.exists() == self.lost {
            self.rewatch();
            emit(if self.lost {
                FileChange {
                    kind: "removed".to_string(),
                    path: self.root.to_string_lossy().into_owned(),
                    from: None,
                }
            } else {
                bulk()
            });
        }
    }

    fn flush(&mut self, batch: Vec<Event>, emit: &impl Fn(FileChange)) {
        // The kernel's queue overflowed, so folders may have come and gone
        // without a word.
        let missed = batch.iter().any(Event::need_rescan);
        let mut changes = coalesce(batch);
        let root = self.root.to_string_lossy();
        let uprooted = changes.iter().any(|c| {
            matches!(c.kind.as_str(), "removed" | "renamed")
                && (c.path == root || c.from.as_deref() == Some(&*root))
        });
        let mut again = false;
        if missed || uprooted {
            self.rewatch();
            again = !self.lost;
        } else {
            self.follow(&mut changes);
        }

        again |= changes.len() > MAX_CHANGES_PER_FLUSH;
        for change in changes.into_iter().take(MAX_CHANGES_PER_FLUSH) {
            emit(change);
        }
        if again {
            emit(bulk());
        }
    }

    /// Move the watches along with the folders these changes are about, and
    /// add what turned up in new folders before they had one.
    fn follow(&mut self, changes: &mut Vec<FileChange>) {
        for change in changes.iter() {
            let gone = match change.kind.as_str() {
                "removed" => &change.path,
                // Half of a pair names either end. The end that is still
                // there is watched again below.
                "renamed" => change.from.as_ref().unwrap_or(&change.path),
                _ => continue,
            };
            self.drop_below(Path::new(gone));
        }

        let mut grown: Vec<PathBuf> = Vec::new();
        let mut arrived: Vec<String> = Vec::new();
        for change in changes.iter() {
            if change.kind != "created" && change.kind != "renamed" {
                continue;
            }
            let top = PathBuf::from(&change.path);
            // Checked without following links: a symlinked directory
            // leads out of the project and is never watched.
            let is_dir = std::fs::symlink_metadata(&top).is_ok_and(|m| m.is_dir());
            if !is_dir
                || top.file_name().is_some_and(is_skipped)
                || grown.iter().any(|done| top.starts_with(done))
            {
                continue;
            }
            let new = change.kind == "created";
            self.grow(&top, |entry| {
                if new && arrived.len() <= MAX_CHANGES_PER_FLUSH && !save::is_temp(entry) {
                    arrived.push(entry.to_string_lossy().into_owned());
                }
            });
            grown.push(top);
        }
        for path in arrived {
            if !changes.iter().any(|c| c.kind == "created" && c.path == path) {
                changes.push(FileChange {
                    kind: "created".into(),
                    path,
                    from: None,
                });
            }
        }
    }

    /// Watch `top` and the directories under it. Each is watched before it
    /// is read, so an entry made in between shows up in one or the other.
    fn grow(&mut self, top: &Path, found: impl FnMut(&Path)) {
        let Self { root, watcher, watched, .. } = self;
        walk(
            root,
            top,
            |dir| {
                if watched.len() >= WATCH_BUDGET && !watched.contains(dir) {
                    return false;
                }
                if watcher.watch(dir, RecursiveMode::NonRecursive).is_ok() {
                    watched.insert(dir.to_path_buf());
                }
                true
            },
            found,
        );
    }

    fn drop_below(&mut self, top: &Path) {
        let Self { watcher, watched, .. } = self;
        // Most paths that go are files, and nothing is watched without the
        // folder it is in.
        if !watched.contains(top) {
            return;
        }
        watched.retain(|dir| {
            let gone = dir.starts_with(top);
            if gone {
                // Usually dropped by the OS already.
                let _ = watcher.unwatch(dir);
            }
            !gone
        });
    }

    /// Start over from what is on disk. A new watcher, because the old one
    /// may still be attached to a root that was moved elsewhere and would
    /// report changes there under the paths it had here.
    fn rewatch(&mut self) {
        match new_watcher(&self.report) {
            Ok(watcher) => {
                self.watcher = watcher;
                self.watched.clear();
                self.lost = !self.root.exists();
                if !self.lost {
                    let root = self.root.clone();
                    self.grow(&root, |_| {});
                }
            }
            Err(e) => {
                // Tried again at the next check.
                self.lost = true;
                log::warn!("{}: could not watch again: {e}", self.root.display());
            }
        }
    }

    #[cfg(test)]
    fn count(&self) -> usize {
        self.watched.len()
    }
}

/// Tells the renderer to read again rather than what changed.
fn bulk() -> FileChange {
    FileChange {
        kind: "bulk".to_string(),
        path: String::new(),
        from: None,
    }
}

#[tauri::command]
pub fn unwatch_path(
    manager: tauri::State<'_, WatchManager>,
    id: String,
) -> Result<(), HostError> {
    // Unwatching an unknown id is documented as a no-op: callers unwatch
    // during teardown, where racing with an earlier cleanup is normal.
    if let Some(watch) = manager.watches.lock().map_err(poisoned)?.remove(&id) {
        watch.stop.store(true, Ordering::SeqCst);
    }
    Ok(())
}

/// Stop the watchers one window asked for. Called when that window is
/// destroyed, so its threads go with it and the others carry on.
pub fn shutdown_window(manager: &WatchManager, label: &str) {
    if let Ok(mut watches) = manager.watches.lock() {
        watches.retain(|_, watch| {
            if watch.owner != label {
                return true;
            }
            watch.stop.store(true, Ordering::SeqCst);
            false
        });
    }
}

/// Stop every watcher. Called on exit so no thread outlives the app.
pub fn shutdown_all(manager: &WatchManager) {
    if let Ok(mut watches) = manager.watches.lock() {
        for (_, watch) in watches.drain() {
            watch.stop.store(true, Ordering::SeqCst);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use notify::event::{CreateKind, ModifyKind, RenameMode};
    use std::path::PathBuf;

    fn watchable_dirs(root: &Path) -> Vec<PathBuf> {
        let mut out = Vec::new();
        walk(
            root,
            root,
            |dir| {
                out.push(dir.to_path_buf());
                out.len() < WATCH_BUDGET
            },
            |_| {},
        );
        out
    }

    fn ev(kind: EventKind, paths: &[&str]) -> Event {
        Event {
            kind,
            paths: paths.iter().map(PathBuf::from).collect(),
            attrs: Default::default(),
        }
    }

    #[test]
    fn access_events_are_dropped() {
        // Otherwise merely reading a file would refresh the explorer.
        assert!(kind_name(&EventKind::Access(notify::event::AccessKind::Read)).is_none());
        assert_eq!(kind_name(&EventKind::Create(CreateKind::File)), Some("created"));
        assert_eq!(
            kind_name(&EventKind::Modify(ModifyKind::Name(RenameMode::Both))),
            Some("renamed")
        );
    }

    #[test]
    fn duplicate_events_collapse_to_one() {
        // A single save can emit several identical modify events.
        let batch = vec![
            ev(EventKind::Modify(ModifyKind::Any), &["/w/a.md"]),
            ev(EventKind::Modify(ModifyKind::Any), &["/w/a.md"]),
            ev(EventKind::Modify(ModifyKind::Any), &["/w/a.md"]),
        ];
        let out = coalesce(batch);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].path, "/w/a.md");
        assert_eq!(out[0].kind, "modified");
    }

    #[test]
    fn distinct_paths_are_all_reported() {
        let batch = vec![
            ev(EventKind::Create(CreateKind::File), &["/w/a.md"]),
            ev(EventKind::Create(CreateKind::File), &["/w/b.md"]),
        ];
        assert_eq!(coalesce(batch).len(), 2);
    }

    #[test]
    fn a_rename_carries_both_paths() {
        let batch = vec![ev(
            EventKind::Modify(ModifyKind::Name(RenameMode::Both)),
            &["/w/old.md", "/w/new.md"],
        )];
        let out = coalesce(batch);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].kind, "renamed");
        assert_eq!(out[0].path, "/w/new.md");
        assert_eq!(out[0].from.as_deref(), Some("/w/old.md"));
    }

    #[test]
    fn access_noise_is_filtered_out_of_a_batch() {
        let batch = vec![
            ev(
                EventKind::Access(notify::event::AccessKind::Read),
                &["/w/a.md"],
            ),
            ev(EventKind::Remove(notify::event::RemoveKind::File), &["/w/a.md"]),
        ];
        let out = coalesce(batch);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].kind, "removed");
    }

    /// The walk is what stops a project like a Flutter app — whose
    /// `.plugin_symlinks` point into the pub cache — from turning one
    /// "open folder" into tens of thousands of inotify watches.
    #[test]
    fn the_walk_skips_build_dirs_and_never_follows_a_symlink() {
        let root = std::env::temp_dir().join(format!("spark-walk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("lib/src")).expect("mkdir");
        std::fs::create_dir_all(root.join("node_modules/left-pad")).expect("mkdir");
        std::fs::create_dir_all(root.join("build/intermediates")).expect("mkdir");
        std::fs::create_dir_all(root.join(".git/objects")).expect("mkdir");

        // Somewhere outside the project, reached only through a symlink.
        let outside = std::env::temp_dir().join(format!("spark-walk-out-{}", std::process::id()));
        std::fs::create_dir_all(outside.join("deep/deeper")).expect("mkdir");
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, root.join("linked")).expect("symlink");

        let dirs = watchable_dirs(&root);

        let has = |suffix: &str| dirs.iter().any(|d| d.ends_with(suffix));
        assert!(has("lib"), "the project's own directories are watched");
        assert!(has("lib/src"), "and so are their children");
        assert!(!has("node_modules"), "dependency trees are skipped");
        assert!(!has("build"), "build output is skipped");
        assert!(!has(".git"), "VCS internals are skipped");
        #[cfg(unix)]
        assert!(
            !dirs.iter().any(|d| d.starts_with(&outside)) && !has("linked"),
            "a symlinked directory is never descended into: {dirs:?}"
        );

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&outside);
    }

    /// Exercises the real OS watcher: create a file in a temp dir and
    /// confirm notify reports it through the same filter the command uses.
    #[test]
    fn a_real_file_creation_is_reported() {
        let dir = std::env::temp_dir().join(format!("spark-watch-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("mkdir");

        let (tx, rx) = mpsc::channel::<notify::Result<Event>>();
        let mut watcher = RecommendedWatcher::new(tx, Config::default()).expect("watcher");
        watcher
            .watch(&dir, RecursiveMode::Recursive)
            .expect("watch");

        // inotify registration is asynchronous; write after a beat or the
        // event can land before the watch is armed.
        std::thread::sleep(Duration::from_millis(150));
        std::fs::write(dir.join("created.txt"), b"hi").expect("write");

        let deadline = Instant::now() + Duration::from_secs(5);
        let mut batch = Vec::new();
        while Instant::now() < deadline {
            match rx.recv_timeout(Duration::from_millis(200)) {
                Ok(Ok(e)) => batch.push(e),
                Ok(Err(_)) => {}
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if !batch.is_empty() {
                        break;
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }

        drop(watcher);
        let changes = coalesce(batch);
        let _ = std::fs::remove_dir_all(&dir);

        assert!(
            changes.iter().any(|c| c.path.ends_with("created.txt")),
            "watcher never reported the new file; got {changes:?}"
        );
    }

    #[test]
    fn an_event_with_no_path_is_skipped() {
        assert!(coalesce(vec![ev(EventKind::Create(CreateKind::File), &[])]).is_empty());
    }

    /// Browsing up to `/` spent most of the budget on `/proc` and `/sys`.
    #[cfg(target_os = "linux")]
    #[test]
    fn the_walk_stays_on_the_root_filesystem() {
        let dirs = watchable_dirs(std::path::Path::new("/"));
        assert!(!dirs.iter().any(|d| d.starts_with("/proc") || d.starts_with("/sys")));
    }
}

/// The watcher over real folders, with its changes collected.
#[cfg(all(test, target_os = "linux"))]
mod tree_tests {
    use super::*;
    use std::fs;

    struct Run {
        root: PathBuf,
        stop: Arc<AtomicBool>,
        changes: mpsc::Receiver<FileChange>,
        thread: Option<std::thread::JoinHandle<()>>,
    }

    fn scratch(tag: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("spark-tree-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("mkdir");
        root
    }

    fn watch(root: &Path) -> Run {
        let tree = Tree::open(root.to_str().unwrap()).expect("watch");
        let stop = Arc::new(AtomicBool::new(false));
        let (tx, changes) = mpsc::channel();
        let flag = stop.clone();
        let thread = std::thread::spawn(move || {
            tree.run(&flag, move |c| {
                let _ = tx.send(c);
            });
        });
        Run {
            root: root.to_path_buf(),
            stop,
            changes,
            thread: Some(thread),
        }
    }

    impl Run {
        fn sees(&self, limit: Duration, mut want: impl FnMut(&FileChange) -> bool) -> bool {
            let deadline = Instant::now() + limit;
            while let Ok(c) = self.changes.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
                if want(&c) {
                    return true;
                }
            }
            false
        }

        /// Wait out the reaction to what was just done, so that the next
        /// write is seen by a watch and not by the walk that adds it.
        fn settle(&self) {
            while self.changes.recv_timeout(Duration::from_millis(700)).is_ok() {}
        }

        /// Whether a file written at `rel` now is reported.
        fn reports(&self, rel: &str) -> bool {
            self.settle();
            let path = self.root.join(rel);
            fs::write(&path, "x").expect("write");
            let path = path.to_string_lossy().into_owned();
            self.sees(Duration::from_secs(3), |c| c.path == path)
        }
    }

    impl Drop for Run {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::SeqCst);
            if let Some(t) = self.thread.take() {
                let _ = t.join();
            }
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn folders_created_together_are_all_watched() {
        let run = watch(&scratch("nested"));
        fs::create_dir_all(run.root.join("a/b/c")).unwrap();
        assert!(run.reports("a/b/c/f.txt"));
    }

    /// Written before the watch on its folder could exist.
    #[test]
    fn files_that_arrive_with_a_new_folder_are_reported() {
        let run = watch(&scratch("arrive"));
        fs::create_dir_all(run.root.join("a/b")).unwrap();
        fs::write(run.root.join("a/b/f.txt"), "x").unwrap();
        assert!(run.sees(Duration::from_secs(3), |c| c.path.ends_with("a/b/f.txt")));
    }

    #[test]
    fn a_renamed_folder_keeps_its_subfolders_watched() {
        let root = scratch("rename");
        fs::create_dir_all(root.join("old/sub/deep")).unwrap();
        let run = watch(&root);
        fs::rename(root.join("old"), root.join("new")).unwrap();
        assert!(run.reports("new/sub/deep/f.txt"));
    }

    #[test]
    fn a_folder_that_was_deleted_and_made_again_is_watched() {
        let root = scratch("again");
        fs::create_dir_all(root.join("a/b")).unwrap();
        let run = watch(&root);
        fs::remove_dir_all(root.join("a")).unwrap();
        fs::create_dir_all(root.join("a/b")).unwrap();
        assert!(run.reports("a/b/f.txt"));
    }

    #[test]
    fn a_root_that_comes_back_is_watched_again() {
        let root = scratch("root");
        fs::create_dir_all(root.join("sub")).unwrap();
        let run = watch(&root);
        fs::remove_dir_all(&root).unwrap();
        run.settle();
        fs::create_dir_all(root.join("sub")).unwrap();
        assert!(
            run.sees(Duration::from_secs(5), |c| c.kind == "bulk"),
            "its return is announced"
        );
        assert!(run.reports("sub/f.txt"));
    }

    /// The root itself hears nothing of this.
    #[test]
    fn a_root_whose_parent_was_moved_is_found_again() {
        let outer = scratch("outer");
        let away = outer.with_extension("away");
        let _ = fs::remove_dir_all(&away);
        let root = outer.join("project");
        fs::create_dir_all(&root).unwrap();
        let run = watch(&root);
        fs::rename(&outer, &away).unwrap();
        let path = root.to_string_lossy().into_owned();
        let gone = run.sees(Duration::from_secs(4), |c| c.kind == "removed" && c.path == path);
        fs::rename(&away, &outer).unwrap();
        let back = run.sees(Duration::from_secs(4), |c| c.kind == "bulk");
        let heard = run.reports("f.txt");
        let _ = fs::remove_dir_all(&outer);
        assert!((gone, back, heard) == (true, true, true), "{:?}", (gone, back, heard));
    }

    #[test]
    fn a_root_moved_away_no_longer_speaks_for_the_path() {
        let root = scratch("moved");
        let away = root.with_extension("away");
        let _ = fs::remove_dir_all(&away);
        let run = watch(&root);
        fs::rename(&root, &away).unwrap();
        fs::create_dir_all(&root).unwrap();
        let fresh = run.reports("f.txt");
        run.settle();
        fs::write(away.join("elsewhere.txt"), "x").unwrap();
        let stale = run.sees(Duration::from_millis(800), |c| c.path.ends_with("elsewhere.txt"));
        let _ = fs::remove_dir_all(&away);
        assert!(fresh, "the new folder at the path is watched");
        assert!(!stale, "the folder that left is not");
    }

    #[test]
    fn folders_that_are_gone_give_their_budget_back() {
        let root = scratch("budget");
        let mut tree = Tree::open(root.to_str().unwrap()).unwrap();
        let before = tree.count();
        for i in 0..5 {
            let dir = root.join(format!("d{i}/sub"));
            fs::create_dir_all(&dir).unwrap();
            std::thread::sleep(Duration::from_millis(60));
            let made: Vec<Event> = tree.events.try_iter().flatten().collect();
            tree.flush(made, &|_| {});
            fs::remove_dir_all(root.join(format!("d{i}"))).unwrap();
            std::thread::sleep(Duration::from_millis(60));
            let gone: Vec<Event> = tree.events.try_iter().flatten().collect();
            tree.flush(gone, &|_| {});
        }
        assert_eq!(tree.count(), before);
        let _ = fs::remove_dir_all(&root);
    }

    /// The kernel dropped events, so nothing known about the tree holds.
    #[test]
    fn a_rescan_becomes_a_bulk_change_and_finds_what_was_missed() {
        let root = scratch("rescan");
        let mut tree = Tree::open(root.to_str().unwrap()).unwrap();
        fs::create_dir_all(root.join("missed/deep")).unwrap();
        std::thread::sleep(Duration::from_millis(60));
        while tree.events.try_recv().is_ok() {}

        let seen = std::cell::RefCell::new(Vec::new());
        let rescan = Event::new(EventKind::Other).set_flag(notify::event::Flag::Rescan);
        tree.flush(vec![rescan], &|c| seen.borrow_mut().push(c.kind));
        assert_eq!(*seen.borrow(), ["bulk"]);

        fs::write(root.join("missed/deep/f.txt"), "x").unwrap();
        std::thread::sleep(Duration::from_millis(100));
        let heard = tree
            .events
            .try_iter()
            .flatten()
            .any(|e| e.paths.iter().any(|p| p.ends_with("missed/deep/f.txt")));
        let _ = fs::remove_dir_all(&root);
        assert!(heard, "folders made while events were lost are watched now");
    }

    #[test]
    fn a_save_shows_as_one_change_to_the_saved_file() {
        let root = scratch("save");
        let file = root.join("note.md");
        fs::write(&file, "old").unwrap();
        let run = watch(&root);
        crate::save::write(&file, b"new").unwrap();
        let mut seen = Vec::new();
        run.sees(Duration::from_millis(900), |c| {
            seen.push((c.kind.clone(), c.path.clone(), c.from.clone()));
            false
        });
        let file = file.to_string_lossy().into_owned();
        assert_eq!(seen, [("modified".to_string(), file, None)]);
    }
}
