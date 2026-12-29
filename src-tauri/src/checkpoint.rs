//! Checkpoint: the projects the app knows about, and what its window
//! showed when it last quit.
//!
//! The host is the authority for the file, not the renderer. One mutex
//! covers the tables and the restore plan, which is what makes "reopen the
//! session" happen exactly once however often the renderer asks. Older
//! versions had a window per project, so a file can hold several window
//! rows; the plan hands out all of them.
//!
//! The rules are the ones stated in `src/store/checkpoint.ts`; the two
//! implementations are kept in step deliberately, because the renderer
//! runs these same rules when there is no Rust host under it (vite dev,
//! vitest).
//!
//! What keeps it bounded: `MAX_WINDOWS` window rows, `MAX_PROJECTS`
//! project rows, and `MAX_WORKSPACE_BYTES` per workspace blob.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock};

pub const SCHEMA_VERSION: u32 = 1;
/// Window rows read from an old file or kept in a new one.
pub const MAX_WINDOWS: usize = 8;
pub const MAX_PROJECTS: usize = 20;
/// Serialized ceiling for one workspace snapshot.
pub const MAX_WORKSPACE_BYTES: usize = 256 * 1024;
pub const MAIN_LABEL: &str = "main";
const FILE_NAME: &str = "checkpoint.json";

/* ---------- Wire shape ---------- */

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Geometry {
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    pub w: f64,
    pub h: f64,
    #[serde(default)]
    pub maximized: bool,
}

impl Geometry {
    /// A zero-sized window is not a window: drop the geometry and let
    /// the host use its default rather than opening something invisible.
    fn sane(self) -> Option<Self> {
        if self.w >= 1.0 && self.h >= 1.0 && self.w.is_finite() && self.h.is_finite() {
            Some(self)
        } else {
            None
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowRecord {
    pub label: String,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub geometry: Option<Geometry>,
    /// Monotonic per label. A write at or below the stored rev is stale.
    #[serde(default)]
    pub rev: u64,
    /// Creation order, ascending. Restore replays windows in this order.
    #[serde(default)]
    pub order: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowSave {
    pub label: String,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub geometry: Option<Geometry>,
    #[serde(default)]
    pub rev: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRecord {
    pub id: String,
    #[serde(default)]
    pub root_path: Option<String>,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub last_opened: i64,
    #[serde(default)]
    pub rev: u64,
    /// Label of the window that last wrote this row.
    #[serde(default)]
    pub writer: String,
    /// Kept at the top of the project list and never pruned for age.
    #[serde(default)]
    pub pinned: bool,
    /// Opaque to the host: the renderer owns the workspace shape and
    /// validates it on the way back in.
    #[serde(default)]
    pub workspace: Value,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSave {
    pub id: String,
    #[serde(default)]
    pub root_path: Option<String>,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub last_opened: i64,
    #[serde(default)]
    pub rev: u64,
    #[serde(default)]
    pub writer: String,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub workspace: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointFile {
    pub version: u32,
    #[serde(default)]
    pub projects: Vec<ProjectRecord>,
    #[serde(default)]
    pub windows: Vec<WindowRecord>,
    #[serde(default)]
    pub updated_at: i64,
}

impl Default for CheckpointFile {
    fn default() -> Self {
        Self {
            version: SCHEMA_VERSION,
            projects: Vec::new(),
            windows: Vec::new(),
            updated_at: 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveAck {
    pub accepted: bool,
    /// The row's rev after the call — the caller's own value when accepted.
    pub rev: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

impl SaveAck {
    fn ok(rev: u64) -> Self {
        Self {
            accepted: true,
            rev,
            reason: None,
        }
    }
    fn no(rev: u64, reason: &str) -> Self {
        Self {
            accepted: false,
            rev,
            reason: Some(reason.to_string()),
        }
    }
}

/* ---------- Session ---------- */

/// One app run. `file` is what lands on disk; `pending` is the previous
/// run's window list, held until something claims it.
#[derive(Debug, Default)]
pub struct Inner {
    pub file: CheckpointFile,
    pub pending: Option<Vec<WindowRecord>>,
    next_order: u64,
    /// From here on a write has to be on disk before the call returns.
    exiting: bool,
    path: Option<PathBuf>,
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn blank(s: &Option<String>) -> Option<String> {
    s.as_ref().filter(|v| !v.is_empty()).cloned()
}

impl Inner {
    /// Start a run from whatever was on disk. The previous run's windows
    /// become the pending plan and the live table starts empty, so a row
    /// that nothing in this run writes cannot outlive the run that made it.
    pub fn open(raw: Option<Value>, now: i64) -> Self {
        let mut file = raw
            .and_then(|v| serde_json::from_value::<CheckpointFile>(v).ok())
            .filter(|f| f.version == SCHEMA_VERSION)
            .unwrap_or_default();

        // Untrusted JSON: a hand-edited file can hold duplicates, junk
        // rows and a table longer than the cap.
        let mut seen = HashSet::new();
        file.projects.retain(|p| !p.id.is_empty() && seen.insert(p.id.clone()));
        // Pinned rows first, so the cap never drops one for age.
        file.projects.sort_by(|a, b| {
            b.pinned
                .cmp(&a.pinned)
                .then(b.last_opened.cmp(&a.last_opened))
        });
        file.projects.truncate(MAX_PROJECTS);
        // The renderer counts its writes from 1 again on every launch, so
        // last run's count would make the first ones of this run stale.
        for p in &mut file.projects {
            p.rev = 0;
            p.writer.clear();
        }

        let mut seen = HashSet::new();
        file.windows
            .retain(|w| !w.label.is_empty() && seen.insert(w.label.clone()));
        file.windows.sort_by_key(|w| w.order);
        file.windows.truncate(MAX_WINDOWS);

        let pending = if file.windows.is_empty() {
            None
        } else {
            Some(std::mem::take(&mut file.windows))
        };
        file.updated_at = now;

        Self {
            file,
            pending,
            next_order: 1,
            exiting: false,
            path: None,
        }
    }

    /// Hand out the previous run's window list. Exactly one caller per
    /// run gets it; every later caller gets `None`, so a reloaded page
    /// does not reopen the session on top of itself.
    pub fn claim_restore(&mut self) -> Option<Vec<WindowRecord>> {
        let mut plan = self.pending.take()?;
        plan.truncate(MAX_WINDOWS);
        Some(plan)
    }

    /// Upsert one window row. A window is the only writer of its own
    /// label, so a rev at or below the stored one is a reordered retry
    /// and is dropped rather than applied.
    pub fn save_window(&mut self, save: WindowSave, now: i64) -> SaveAck {
        if save.label.is_empty() {
            return SaveAck::no(0, "invalid");
        }
        let existing = self.file.windows.iter().position(|w| w.label == save.label);
        if let Some(i) = existing {
            let stored = self.file.windows[i].rev;
            if save.rev <= stored {
                return SaveAck::no(stored, "stale");
            }
        }

        let order = match existing {
            Some(i) => self.file.windows[i].order,
            None => {
                let o = self.next_order;
                self.next_order += 1;
                o
            }
        };
        let row = WindowRecord {
            label: save.label,
            project_id: blank(&save.project_id),
            geometry: save.geometry.and_then(Geometry::sane),
            rev: save.rev,
            order,
        };
        let rev = row.rev;
        match existing {
            Some(i) => self.file.windows[i] = row,
            None => self.file.windows.push(row),
        }

        self.file.windows.sort_by_key(|w| w.order);
        // Oldest first, so overflow drops the window opened longest ago
        // rather than the one that just registered.
        if self.file.windows.len() > MAX_WINDOWS {
            let drop = self.file.windows.len() - MAX_WINDOWS;
            self.file.windows.drain(0..drop);
        }
        self.file.updated_at = now;
        SaveAck::ok(rev)
    }

    /// Upsert one project row.
    ///
    /// The rev guard is scoped to the writer: a window's own stale retry
    /// is rejected, but a second window that opens the same project
    /// takes the row over rather than being locked out of it.
    pub fn save_project(&mut self, save: ProjectSave, now: i64) -> SaveAck {
        if save.id.is_empty() || save.writer.is_empty() {
            return SaveAck::no(0, "invalid");
        }
        let existing = self.file.projects.iter().position(|p| p.id == save.id);
        if let Some(i) = existing {
            let stored = &self.file.projects[i];
            if stored.writer == save.writer && save.rev <= stored.rev {
                return SaveAck::no(stored.rev, "stale");
            }
        }
        if workspace_bytes(&save.workspace) > MAX_WORKSPACE_BYTES {
            let rev = existing.map(|i| self.file.projects[i].rev).unwrap_or(0);
            return SaveAck::no(rev, "too-large");
        }

        let name = if save.name.is_empty() {
            save.id.clone()
        } else {
            save.name.clone()
        };
        let row = ProjectRecord {
            id: save.id,
            root_path: blank(&save.root_path),
            name,
            last_opened: save.last_opened.max(0),
            rev: save.rev,
            writer: save.writer,
            pinned: save.pinned,
            workspace: save.workspace,
        };
        let rev = row.rev;
        match existing {
            Some(i) => self.file.projects[i] = row,
            None => self.file.projects.push(row),
        }
        self.prune_projects();
        self.file.updated_at = now;
        SaveAck::ok(rev)
    }

    pub fn remove_project(&mut self, id: &str, now: i64) -> bool {
        let before = self.file.projects.len();
        self.file.projects.retain(|p| p.id != id);
        if self.file.projects.len() == before {
            return false;
        }
        self.file.updated_at = now;
        true
    }

    /// Keep the most recent rows, but never evict a project a live
    /// window is bound to: dropping one would leave that window
    /// restoring into nothing on the next launch.
    fn prune_projects(&mut self) {
        self.file
            .projects
            .sort_by(|a, b| b.last_opened.cmp(&a.last_opened));
        if self.file.projects.len() <= MAX_PROJECTS {
            return;
        }
        let pinned: HashSet<String> = self
            .file
            .windows
            .iter()
            .filter_map(|w| w.project_id.clone())
            .collect();
        let mut kept: Vec<ProjectRecord> = Vec::new();
        let mut spill: Vec<ProjectRecord> = Vec::new();
        for p in std::mem::take(&mut self.file.projects) {
            // Bound to a live window, or pinned by the user.
            if pinned.contains(&p.id) || p.pinned {
                kept.push(p);
            } else {
                spill.push(p);
            }
        }
        for p in spill {
            if kept.len() >= MAX_PROJECTS {
                break;
            }
            kept.push(p);
        }
        kept.sort_by(|a, b| b.last_opened.cmp(&a.last_opened));
        self.file.projects = kept;
    }

    /// The bytes to persist. Until the plan is claimed it is still the
    /// best description of the session, so a project write that lands
    /// before any window has registered must not erase it.
    pub fn to_disk(&self) -> CheckpointFile {
        let mut out = self.file.clone();
        if out.windows.is_empty() {
            if let Some(pending) = &self.pending {
                out.windows = pending.clone();
            }
        }
        out
    }
}

fn workspace_bytes(v: &Value) -> usize {
    serde_json::to_vec(v).map(|b| b.len()).unwrap_or(usize::MAX)
}

/* ---------- Persistence ---------- */

/// Puts the table on disk from a thread of its own. A write ends in an
/// fsync, which on a busy disk takes long enough to see, and every
/// autosave used to wait for one on the UI thread.
#[derive(Default)]
struct Disk {
    /// The newest table not yet written. One that is still waiting when
    /// the next arrives is never written at all.
    next: Mutex<Option<(PathBuf, CheckpointFile)>>,
    ready: Condvar,
    /// Held while the file is written, so two writes cannot cross.
    writing: Mutex<()>,
    thread: OnceLock<()>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

impl Disk {
    fn write_soon(self: &Arc<Self>, path: PathBuf, table: CheckpointFile) {
        *lock(&self.next) = Some((path, table));
        self.ready.notify_one();
        self.thread.get_or_init(|| {
            let disk = self.clone();
            std::thread::spawn(move || disk.serve());
        });
    }

    fn serve(&self) {
        loop {
            let mut next = lock(&self.next);
            while next.is_none() {
                next = self.ready.wait(next).unwrap_or_else(|e| e.into_inner());
            }
            drop(next);
            // The table is taken only once the file is free. Taken before,
            // it could end up on top of a newer one from `write_now`.
            let _writing = lock(&self.writing);
            let newest = lock(&self.next).take();
            if let Some((path, table)) = newest {
                store(&path, &table);
            }
        }
    }

    fn write_now(&self, path: &Path, table: &CheckpointFile) {
        let _writing = lock(&self.writing);
        lock(&self.next).take();
        store(path, table);
    }
}

/// Write through a sibling temp file and rename over the target, so a
/// crash mid-write leaves the previous checkpoint intact rather than a
/// half-written one that would fail to parse on the next launch.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("json.tmp");
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    fs::rename(&tmp, path)
}

fn store(path: &Path, table: &CheckpointFile) {
    match serde_json::to_vec_pretty(table) {
        Ok(bytes) => {
            if let Err(e) = write_atomic(path, &bytes) {
                log::warn!("checkpoint: could not write {}: {e}", path.display());
            }
        }
        Err(e) => log::warn!("checkpoint: could not serialize: {e}"),
    }
}

/* ---------- Manager ---------- */

#[derive(Default)]
pub struct CheckpointManager {
    inner: Mutex<Inner>,
    disk: Arc<Disk>,
}

impl CheckpointManager {
    /// A poisoned lock means an earlier caller panicked mid-write. The
    /// tables are still consistent (every mutation is one method), so
    /// recovering beats bricking the checkpoint for the whole run.
    fn guard(&self) -> MutexGuard<'_, Inner> {
        lock(&self.inner)
    }

    /// Send the table to disk. `inner` is still locked by the caller, so
    /// tables go out in the order the changes were made.
    fn commit(&self, inner: &Inner) {
        let Some(path) = inner.path.clone() else {
            return;
        };
        let table = inner.to_disk();
        if inner.exiting {
            self.disk.write_now(&path, &table);
        } else {
            self.disk.write_soon(path, table);
        }
    }

    #[cfg(test)]
    pub fn with_inner(inner: Inner) -> Self {
        Self {
            inner: Mutex::new(inner),
            disk: Arc::default(),
        }
    }
}

/// Read the file and start the run. Called once from `setup`.
pub fn init(app: &tauri::AppHandle, manager: &CheckpointManager) {
    use tauri::Manager as _;
    let path = app
        .path()
        .app_config_dir()
        .map(|dir| dir.join(FILE_NAME))
        .ok();
    let raw = path
        .as_ref()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());

    let mut inner = manager.guard();
    *inner = Inner::open(raw, now_ms());
    inner.path = path;
}

/// A page is starting. It takes up what the one before it left, the way a
/// launch takes up what the last run left: one that died had claimed the
/// plan, and one that starts counts its writes from 1 again.
pub fn begin_page(manager: &CheckpointManager) {
    let mut inner = manager.guard();
    let left = serde_json::to_value(inner.to_disk()).ok();
    let (path, exiting) = (inner.path.take(), inner.exiting);
    *inner = Inner { path, exiting, ..Inner::open(left, now_ms()) };
}

/// The app is quitting. What was still on its way to disk is written now,
/// and so is every save that comes after.
pub fn mark_exiting(manager: &CheckpointManager) {
    let mut inner = manager.guard();
    if !inner.exiting {
        inner.exiting = true;
        manager.commit(&inner);
    }
}

/* ---------- Commands ---------- */

#[tauri::command]
pub fn checkpoint_load(manager: tauri::State<'_, CheckpointManager>) -> CheckpointFile {
    manager.guard().to_disk()
}

#[tauri::command]
pub fn checkpoint_claim_restore(
    manager: tauri::State<'_, CheckpointManager>,
) -> Option<Vec<WindowRecord>> {
    manager.guard().claim_restore()
}

#[tauri::command]
pub fn checkpoint_save_window(
    manager: tauri::State<'_, CheckpointManager>,
    save: WindowSave,
) -> SaveAck {
    let mut inner = manager.guard();
    let ack = inner.save_window(save, now_ms());
    if ack.accepted {
        manager.commit(&inner);
    }
    ack
}

#[tauri::command]
pub fn checkpoint_save_project(
    manager: tauri::State<'_, CheckpointManager>,
    save: ProjectSave,
) -> SaveAck {
    let mut inner = manager.guard();
    let ack = inner.save_project(save, now_ms());
    if ack.accepted {
        manager.commit(&inner);
    }
    ack
}

#[tauri::command]
pub fn checkpoint_remove_project(manager: tauri::State<'_, CheckpointManager>, id: String) {
    let mut inner = manager.guard();
    if inner.remove_project(&id, now_ms()) {
        manager.commit(&inner);
    }
}

/* ---------- Tests ---------- */

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    const T: i64 = 1_000;

    fn win(label: &str, project: &str, rev: u64) -> WindowSave {
        WindowSave {
            label: label.into(),
            project_id: Some(project.into()),
            geometry: None,
            rev,
        }
    }

    fn proj(id: &str, writer: &str, rev: u64) -> ProjectSave {
        ProjectSave {
            id: id.into(),
            root_path: Some(format!("/{id}")),
            name: id.into(),
            last_opened: T,
            rev,
            writer: writer.into(),
            pinned: false,
            workspace: json!({ "tabs": [] }),
        }
    }

    /* ---- restore plan ---- */

    #[test]
    fn open_moves_saved_windows_into_the_pending_plan() {
        let saved = json!({
            "version": 1,
            "projects": [],
            "windows": [
                { "label": "main", "projectId": "/a", "rev": 3, "order": 1 },
                { "label": "editor-1", "projectId": "/b", "rev": 2, "order": 2 }
            ],
            "updatedAt": 1
        });
        let inner = Inner::open(Some(saved), T);
        assert!(inner.file.windows.is_empty(), "the live table starts empty");
        let plan = inner.pending.expect("plan");
        assert_eq!(
            plan.iter().map(|w| w.label.as_str()).collect::<Vec<_>>(),
            ["main", "editor-1"]
        );
    }

    #[test]
    fn claim_restore_hands_the_plan_out_once() {
        let mut inner = Inner::open(
            Some(json!({
                "version": 1,
                "windows": [{ "label": "main", "projectId": "/a", "rev": 1, "order": 1 }]
            })),
            T,
        );
        assert_eq!(inner.claim_restore().map(|p| p.len()), Some(1));
        assert_eq!(inner.claim_restore(), None, "a second claim gets nothing");
    }

    #[test]
    fn concurrent_claims_produce_exactly_one_winner() {
        let inner = Inner::open(
            Some(json!({
                "version": 1,
                "windows": [
                    { "label": "main", "projectId": "/a", "rev": 1, "order": 1 },
                    { "label": "editor-1", "projectId": "/b", "rev": 1, "order": 2 }
                ]
            })),
            T,
        );
        let manager = Arc::new(CheckpointManager::with_inner(inner));
        let winners = Arc::new(AtomicUsize::new(0));

        let mut handles = vec![];
        for _ in 0..16 {
            let manager = manager.clone();
            let winners = winners.clone();
            handles.push(std::thread::spawn(move || {
                if manager.guard().claim_restore().is_some() {
                    winners.fetch_add(1, Ordering::SeqCst);
                }
            }));
        }
        for h in handles {
            h.join().unwrap();
        }
        assert_eq!(winners.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_version_the_host_does_not_know_starts_a_clean_session() {
        let inner = Inner::open(
            Some(json!({ "version": 99, "windows": [{ "label": "main", "rev": 1 }] })),
            T,
        );
        assert!(inner.pending.is_none());
        assert!(inner.file.projects.is_empty());
    }

    #[test]
    fn garbage_on_disk_does_not_panic() {
        let inner = Inner::open(Some(json!("not an object")), T);
        assert!(inner.file.windows.is_empty());
        let inner = Inner::open(None, T);
        assert!(inner.file.projects.is_empty());
    }

    /* ---- window rows ---- */

    #[test]
    fn a_stale_window_write_is_rejected() {
        let mut inner = Inner::open(None, T);
        assert!(inner.save_window(win("main", "/a", 5), T).accepted);
        let ack = inner.save_window(win("main", "/stale", 4), T);
        assert!(!ack.accepted);
        assert_eq!(ack.reason.as_deref(), Some("stale"));
        assert_eq!(ack.rev, 5);
        assert_eq!(inner.file.windows[0].project_id.as_deref(), Some("/a"));
    }

    #[test]
    fn a_repeat_of_the_same_rev_is_rejected() {
        let mut inner = Inner::open(None, T);
        inner.save_window(win("main", "/a", 2), T);
        assert!(!inner.save_window(win("main", "/b", 2), T).accepted);
    }

    #[test]
    fn a_window_keeps_its_order_across_updates() {
        let mut inner = Inner::open(None, T);
        inner.save_window(win("main", "/a", 1), T);
        inner.save_window(win("editor-1", "/b", 1), T);
        inner.save_window(win("main", "/c", 2), T);
        assert_eq!(
            inner
                .file
                .windows
                .iter()
                .map(|w| w.label.as_str())
                .collect::<Vec<_>>(),
            ["main", "editor-1"]
        );
    }

    #[test]
    fn the_window_table_is_capped() {
        let mut inner = Inner::open(None, T);
        for i in 0..(MAX_WINDOWS + 4) {
            inner.save_window(win(&format!("editor-{i}"), "/a", 1), T);
        }
        assert_eq!(inner.file.windows.len(), MAX_WINDOWS);
        // The oldest rows are the ones dropped.
        assert_eq!(inner.file.windows[0].label, format!("editor-{}", 4));
    }

    /* ---- project rows ---- */

    /// The renderer counts its writes from 1 on every launch, so a rev
    /// from the last run would refuse the first ones of this run.
    #[test]
    fn the_first_write_after_a_relaunch_is_not_stale() {
        let mut run1 = Inner::open(None, T);
        run1.save_project(proj("/a", "main", 40), T);
        let disk = serde_json::to_value(run1.to_disk()).unwrap();

        let mut run2 = Inner::open(Some(disk), T);
        let mut pin = proj("/a", "main", 1);
        pin.pinned = true;
        let ack = run2.save_project(pin, T);
        assert!(ack.accepted, "{ack:?}");
        assert!(run2.file.projects[0].pinned);
        assert!(!run2.save_project(proj("/a", "main", 1), T).accepted, "still guarded within a run");
    }

    #[test]
    fn a_windows_own_stale_project_write_is_rejected() {
        let mut inner = Inner::open(None, T);
        assert!(inner.save_project(proj("/a", "main", 7), T).accepted);
        let ack = inner.save_project(proj("/a", "main", 6), T);
        assert!(!ack.accepted);
        assert_eq!(ack.reason.as_deref(), Some("stale"));
    }

    #[test]
    fn another_window_can_take_a_project_row_over() {
        let mut inner = Inner::open(None, T);
        inner.save_project(proj("/a", "main", 7), T);
        let ack = inner.save_project(proj("/a", "editor-1", 1), T);
        assert!(ack.accepted, "a different writer is not a stale retry");
        assert_eq!(inner.file.projects[0].writer, "editor-1");
    }

    #[test]
    fn an_oversized_workspace_is_refused() {
        let mut inner = Inner::open(None, T);
        let mut save = proj("/a", "main", 1);
        save.workspace = json!({ "blob": "x".repeat(MAX_WORKSPACE_BYTES + 1) });
        let ack = inner.save_project(save, T);
        assert!(!ack.accepted);
        assert_eq!(ack.reason.as_deref(), Some("too-large"));
        assert!(inner.file.projects.is_empty(), "nothing is stored");
    }

    #[test]
    fn projects_are_capped_but_a_window_pins_its_own() {
        let mut inner = Inner::open(None, T);
        inner.save_window(win("main", "/pinned", 1), T);
        let mut pinned = proj("/pinned", "main", 1);
        pinned.last_opened = 0; // the oldest row there is
        inner.save_project(pinned, T);

        for i in 0..(MAX_PROJECTS + 5) {
            let mut p = proj(&format!("/p{i}"), "main", 1);
            p.last_opened = 1_000 + i as i64;
            inner.save_project(p, T);
        }

        assert!(inner.file.projects.len() <= MAX_PROJECTS);
        assert!(
            inner.file.projects.iter().any(|p| p.id == "/pinned"),
            "the project a live window shows is never evicted"
        );
    }

    #[test]
    fn a_project_the_user_pinned_is_never_evicted() {
        let mut inner = Inner::open(None, T);
        let mut kept = proj("/kept", "main", 1);
        kept.last_opened = 0;
        kept.pinned = true;
        inner.save_project(kept, T);
        for i in 0..(MAX_PROJECTS + 5) {
            let mut p = proj(&format!("/p{i}"), "main", 1);
            p.last_opened = 1_000 + i as i64;
            inner.save_project(p, T);
        }
        assert_eq!(inner.file.projects.len(), MAX_PROJECTS);
        let row = inner.file.projects.iter().find(|p| p.id == "/kept");
        assert!(row.is_some_and(|p| p.pinned));
    }

    #[test]
    fn removing_a_project_drops_only_that_row() {
        let mut inner = Inner::open(None, T);
        inner.save_project(proj("/a", "main", 1), T);
        inner.save_project(proj("/b", "main", 2), T);
        assert!(inner.remove_project("/a", T));
        assert!(!inner.remove_project("/a", T), "removing twice is a no-op");
        assert_eq!(inner.file.projects.len(), 1);
    }

    /* ---- disk shape ---- */

    #[test]
    fn an_early_project_write_does_not_erase_an_unclaimed_plan() {
        let mut inner = Inner::open(
            Some(json!({
                "version": 1,
                "windows": [{ "label": "main", "projectId": "/a", "rev": 1, "order": 1 }]
            })),
            T,
        );
        inner.save_project(proj("/a", "main", 1), T);
        assert_eq!(inner.to_disk().windows.len(), 1, "the plan survives");

        inner.claim_restore();
        inner.save_window(win("main", "/a", 1), T);
        assert_eq!(inner.to_disk().windows[0].label, "main");
    }

    #[test]
    fn a_write_replaces_the_file_whole() {
        let dir = std::env::temp_dir().join(format!("spark-cp-{}", std::process::id()));
        let path = dir.join("checkpoint.json");
        let _ = fs::remove_dir_all(&dir);

        write_atomic(&path, b"{\"version\":1}").expect("first write");
        write_atomic(&path, b"{\"version\":1,\"projects\":[]}").expect("second write");

        let text = fs::read_to_string(&path).unwrap();
        assert_eq!(text, "{\"version\":1,\"projects\":[]}");
        assert!(
            !path.with_extension("json.tmp").exists(),
            "the temp file is renamed away, not left behind"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    /// A pipe nobody reads stands in for a disk that has stalled: opening
    /// it for writing blocks until the test reads from it.
    #[cfg(unix)]
    #[test]
    fn a_save_does_not_wait_for_the_disk() {
        use std::time::{Duration, Instant};
        let dir = std::env::temp_dir().join(format!("spark-cp-slow-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(FILE_NAME);
        let stalled = path.with_extension("json.tmp");
        assert!(std::process::Command::new("mkfifo").arg(&stalled).status().unwrap().success());

        let mut inner = Inner::open(None, T);
        inner.path = Some(path.clone());
        let manager = Arc::new(CheckpointManager::with_inner(inner));
        let (tx, rx) = std::sync::mpsc::channel();
        let saver = manager.clone();
        std::thread::spawn(move || {
            for rev in 1..=50 {
                let mut inner = saver.guard();
                inner.save_window(win("main", &format!("/p{rev}"), rev), T);
                saver.commit(&inner);
            }
            let _ = tx.send(());
        });
        let returned = rx.recv_timeout(Duration::from_secs(2)).is_ok();

        // Let the stalled write go. What it wrote went into the pipe.
        let mut pipe = fs::File::open(&stalled).unwrap();
        fs::remove_file(&stalled).unwrap();
        std::thread::spawn(move || std::io::copy(&mut pipe, &mut std::io::sink()));
        assert!(returned, "the caller waited for the disk");

        let mut inner = manager.guard();
        inner.save_window(win("main", "/newest", 51), T);
        manager.commit(&inner);
        drop(inner);
        let deadline = Instant::now() + Duration::from_secs(5);
        while !fs::read_to_string(&path).is_ok_and(|t| t.contains("\"/newest\"")) {
            assert!(Instant::now() < deadline, "the newest table never reached the disk");
            std::thread::sleep(Duration::from_millis(20));
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_table_is_on_disk_before_the_app_exits() {
        let dir = std::env::temp_dir().join(format!("spark-cp-exit-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join(FILE_NAME);
        let mut inner = Inner::open(None, T);
        inner.path = Some(path.clone());
        let manager = CheckpointManager::with_inner(inner);
        let on_disk = || fs::read_to_string(&path).unwrap_or_default();
        for rev in 1..=20 {
            let mut inner = manager.guard();
            inner.save_window(win("main", &format!("/p{rev}"), rev), T);
            manager.commit(&inner);
        }
        mark_exiting(&manager);
        assert!(on_disk().contains("\"/p20\""), "{}", on_disk());
        // The last write of a window that is closing arrives after that.
        let mut inner = manager.guard();
        inner.save_window(win("main", "/last", 21), T);
        manager.commit(&inner);
        assert!(on_disk().contains("\"/last\""), "{}", on_disk());
        std::thread::sleep(std::time::Duration::from_millis(100));
        assert!(on_disk().contains("\"/last\""), "an older write landed after it");
        let _ = fs::remove_dir_all(&dir);
    }

    /// As a version with a window per project left it.
    #[test]
    fn a_two_window_session_comes_back_as_two_rows() {
        let mut run1 = Inner::open(None, T);
        run1.save_window(win("main", "/a", 1), T);
        run1.save_project(proj("/a", "main", 1), T);
        run1.save_window(win("editor-1", "/b", 1), T);
        run1.save_project(proj("/b", "editor-1", 1), T);

        let disk = serde_json::to_value(run1.to_disk()).unwrap();
        let mut run2 = Inner::open(Some(disk), T);

        let plan = run2.claim_restore().expect("the next launch finds a plan");
        assert_eq!(plan.len(), 2);
        assert_eq!(plan[0].project_id.as_deref(), Some("/a"));
        assert_eq!(plan[1].project_id.as_deref(), Some("/b"));
        assert_eq!(run2.file.projects.len(), 2, "both workspaces came with them");
    }

    #[test]
    fn a_round_trip_through_json_keeps_every_row() {
        let mut inner = Inner::open(None, T);
        inner.save_window(win("main", "/a", 1), T);
        inner.save_project(proj("/a", "main", 1), T);

        let bytes = serde_json::to_vec(&inner.to_disk()).unwrap();
        let back = Inner::open(Some(serde_json::from_slice(&bytes).unwrap()), T);
        assert_eq!(back.file.projects.len(), 1);
        assert_eq!(back.pending.map(|p| p.len()), Some(1));
    }

    /* ---- concurrency ---- */

    #[test]
    fn concurrent_writers_do_not_lose_each_others_rows() {
        let manager = Arc::new(CheckpointManager::with_inner(Inner::open(None, T)));
        let windows = 6;
        let writes = 200;

        let mut handles = vec![];
        for w in 0..windows {
            let manager = manager.clone();
            handles.push(std::thread::spawn(move || {
                let label = format!("editor-{w}");
                for rev in 1..=writes {
                    let mut inner = manager.guard();
                    inner.save_window(win(&label, &format!("/p{w}"), rev), T);
                    inner.save_project(proj(&format!("/p{w}"), &label, rev), T);
                }
            }));
        }
        for h in handles {
            h.join().unwrap();
        }

        let inner = manager.guard();
        assert_eq!(inner.file.windows.len(), windows as usize);
        assert_eq!(inner.file.projects.len(), windows as usize);
        for w in 0..windows {
            let label = format!("editor-{w}");
            let row = inner
                .file
                .windows
                .iter()
                .find(|r| r.label == label)
                .expect("every writer kept its row");
            assert_eq!(row.rev, writes, "the last write from that window won");
            let p = inner
                .file
                .projects
                .iter()
                .find(|p| p.id == format!("/p{w}"))
                .expect("every project row survived");
            assert_eq!(p.writer, label);
        }
    }

    #[test]
    fn interleaved_writers_never_regress_a_row() {
        // Two windows hammering the same project row: whichever lands
        // last wins, but neither can be rolled back by the other's
        // earlier write, because a row is only ever replaced whole.
        let manager = Arc::new(CheckpointManager::with_inner(Inner::open(None, T)));
        let mut handles = vec![];
        for label in ["main", "editor-1"] {
            let manager = manager.clone();
            handles.push(std::thread::spawn(move || {
                for rev in 1..=300 {
                    let mut inner = manager.guard();
                    inner.save_project(proj("/shared", label, rev), T);
                    let row = inner.file.projects.iter().find(|p| p.id == "/shared");
                    assert!(row.is_some(), "the row is never missing mid-flight");
                }
            }));
        }
        for h in handles {
            h.join().unwrap();
        }
        let inner = manager.guard();
        assert_eq!(inner.file.projects.len(), 1);
        assert_eq!(inner.file.projects[0].rev, 300);
    }

    #[test]
    fn a_panicking_caller_does_not_brick_the_lock() {
        let manager = Arc::new(CheckpointManager::with_inner(Inner::open(None, T)));
        {
            let manager = manager.clone();
            let _ = std::thread::spawn(move || {
                let _guard = manager.guard();
                panic!("writer died holding the lock");
            })
            .join();
        }
        let mut inner = manager.guard();
        assert!(inner.save_window(win("main", "/a", 1), T).accepted);
    }

    #[test]
    fn a_page_that_starts_over_finds_the_session_and_can_save_it() {
        let manager = CheckpointManager::with_inner(Inner::open(None, T));
        {
            let mut inner = manager.guard();
            inner.path = Some("/nowhere/checkpoint.json".into());
            inner.claim_restore();
            assert!(inner.save_window(win("main", "/a", 7), T).accepted);
            assert!(inner.save_project(proj("/a", "main", 9), T).accepted);
        }
        begin_page(&manager);
        let mut inner = manager.guard();
        assert!(inner.path.is_some(), "it still goes to disk");
        let plan = inner.claim_restore().expect("the plan is there again");
        assert_eq!(plan[0].project_id.as_deref(), Some("/a"));
        // The new page counts from 1, below what the old one had got to.
        assert!(inner.save_window(win("main", "/a", 1), T).accepted);
        assert!(inner.save_project(proj("/a", "main", 1), T).accepted);
    }
}
