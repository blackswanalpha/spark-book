//! What was said to coding agents in a project, from the transcripts that the
//! agents keep themselves.

use serde::Serialize;

use crate::{blocking, HostError};

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct PullLink {
    pub number: u64,
    pub url: String,
    pub repo: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionCard {
    pub agent: &'static str,
    pub id: String,
    pub cwd: String,
    pub title: String,
    pub last_prompt: Option<String>,
    pub recap: Option<String>,
    pub branch: Option<String>,
    pub started: u64,
    pub updated: u64,
    pub prompts: Option<u64>,
    pub pulls: Vec<PullLink>,
    pub cost: Option<f64>,
    pub bytes: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Prompt {
    pub at: u64,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct TouchedFile {
    pub path: String,
    pub edits: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct MadeLink {
    pub url: String,
    pub title: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Tokens {
    pub input: u64,
    pub output: u64,
    pub cached: u64,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct SessionDetail {
    pub prompts: Vec<Prompt>,
    pub recaps: Vec<Prompt>,
    pub files: Vec<TouchedFile>,
    pub links: Vec<MadeLink>,
    pub pulls: Vec<PullLink>,
    pub models: Vec<String>,
    pub commands: u64,
    pub worked: u64,
    pub cost: Option<f64>,
    pub tokens: Option<Tokens>,
    pub truncated: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct Hit {
    pub agent: &'static str,
    pub id: String,
    pub at: u64,
    /// "you" or "agent".
    pub who: &'static str,
    pub text: String,
}

#[derive(Debug, Default, Serialize)]
pub struct Found {
    pub hits: Vec<Hit>,
    pub truncated: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct DayCount {
    pub day: String,
    pub prompts: u64,
}

#[tauri::command]
pub async fn console_sessions(root: String) -> Result<Vec<SessionCard>, HostError> {
    blocking(move || {
        let _ = root;
        Ok(Vec::new())
    })
    .await
}

#[tauri::command]
pub async fn console_session(agent: String, id: String) -> Result<SessionDetail, HostError> {
    blocking(move || {
        let _ = (agent, id);
        Ok(SessionDetail::default())
    })
    .await
}

#[tauri::command]
pub async fn console_search(root: String, query: String) -> Result<Found, HostError> {
    blocking(move || {
        let _ = (root, query);
        Ok(Found::default())
    })
    .await
}

#[tauri::command]
pub async fn console_activity(root: String) -> Result<Vec<DayCount>, HostError> {
    blocking(move || {
        let _ = root;
        Ok(Vec::new())
    })
    .await
}
