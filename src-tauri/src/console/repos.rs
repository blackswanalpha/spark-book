//! How the repositories of a project stand, as git tells it.

use serde::Serialize;

use crate::{blocking, HostError};

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ChangedFile {
    pub path: String,
    /// "added", "changed", "deleted", "renamed", "untracked" or "conflict".
    pub kind: &'static str,
    pub staged: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Worktree {
    pub path: String,
    pub branch: Option<String>,
    pub changed: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Repo {
    pub root: String,
    pub name: String,
    pub branch: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u64,
    pub behind: u64,
    pub changed: Vec<ChangedFile>,
    pub total: u64,
    pub worktrees: Vec<Worktree>,
    pub web: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Commit {
    pub repo: String,
    pub hash: String,
    pub subject: String,
    pub author: String,
    pub at: u64,
    pub refs: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Pull {
    pub number: u64,
    pub title: String,
    pub url: String,
    /// "open", "draft", "merged" or "closed".
    pub state: &'static str,
    pub branch: String,
    pub updated: u64,
    /// "passing", "failing", "running" or "none".
    pub checks: &'static str,
}

#[tauri::command]
pub async fn console_repos(root: String) -> Result<Vec<Repo>, HostError> {
    blocking(move || {
        let _ = root;
        Ok(Vec::new())
    })
    .await
}

#[tauri::command]
pub async fn console_commits(repos: Vec<String>, limit: usize) -> Result<Vec<Commit>, HostError> {
    blocking(move || {
        let _ = (repos, limit);
        Ok(Vec::new())
    })
    .await
}

#[tauri::command]
pub async fn console_pulls(repo: String) -> Result<Vec<Pull>, HostError> {
    blocking(move || {
        let _ = repo;
        Ok(Vec::new())
    })
    .await
}
