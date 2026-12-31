//! What the console beside the editor shows of a project: what coding agents
//! did in it (`history`), which of them run now (`live`) and how its
//! repositories stand (`repos`).
//!
//! All of it is read, never written, and nothing is sent anywhere. The one
//! exception is `repos::console_pulls`, which runs the user's own `gh` when
//! the user asks how the pull requests stand.

pub mod history;
pub mod live;
pub mod repos;

use std::path::{Path, PathBuf};

/// Whether `path` is `root` or somewhere below it.
pub(crate) fn is_within(path: &Path, root: &Path) -> bool {
    path.starts_with(root)
}

/// The user's home folder.
fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

/// Where Claude Code keeps what it writes down.
pub(crate) fn claude_dir() -> Option<PathBuf> {
    let set = std::env::var_os("CLAUDE_CONFIG_DIR").filter(|d| !d.is_empty());
    set.map(PathBuf::from)
        .or_else(|| Some(home()?.join(".claude")))
}

/// Where Codex keeps what it writes down.
pub(crate) fn codex_dir() -> Option<PathBuf> {
    let set = std::env::var_os("CODEX_HOME").filter(|d| !d.is_empty());
    set.map(PathBuf::from)
        .or_else(|| Some(home()?.join(".codex")))
}
