//! The coding agents that run now, whichever terminal they were started in.

use serde::Serialize;

use crate::{blocking, HostError};

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct LiveAgent {
    pub agent: &'static str,
    pub session: String,
    pub pid: u32,
    pub cwd: String,
    pub name: Option<String>,
    /// "busy", "waiting" or "idle".
    pub status: &'static str,
    pub since: u64,
    /// Our terminal that it runs in.
    pub terminal: Option<String>,
}

#[tauri::command]
pub async fn console_live(root: String) -> Result<Vec<LiveAgent>, HostError> {
    blocking(move || {
        let _ = root;
        Ok(Vec::new())
    })
    .await
}
