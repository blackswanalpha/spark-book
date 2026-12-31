//! What was said to coding agents in a project, from the transcripts that the
//! agents keep themselves.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use chrono::{DateTime, Local, TimeZone};
use serde::Serialize;

use super::{claude_dir, codex_dir, is_within};
use crate::{blocking, HostError};

mod asked;
mod card;
mod claude;
mod codex;
mod detail;
mod lines;
mod record;
mod search;
#[cfg(test)]
mod tests;

use asked::Asked;
use card::Scan;
use detail::Reading;
use record::Agent;
use search::Query;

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

/// Hits of one search.
const MOST_HITS: usize = 60;
const SEARCH_TIME: Duration = Duration::from_secs(2);
/// Conversations kept in memory after they were read.
const KEPT: usize = 8;

/// A file with one conversation in it.
struct Transcript {
    agent: Agent,
    id: String,
    path: PathBuf,
}

/// A session as the list shows it, with its file and the times of those
/// prompts that were seen on the way.
struct Listed {
    card: SessionCard,
    from: Transcript,
    seen: Vec<u64>,
}

/// What is known of the files that say something of all sessions.
#[derive(Default)]
struct Known {
    scans: HashMap<PathBuf, Scan>,
    claude: Asked,
    codex: Asked,
    names: codex::Names,
}

/// What both agents wrote down, and what of that was read before.
struct History {
    claude: Option<PathBuf>,
    codex: Option<PathBuf>,
    known: Mutex<Known>,
    /// The one used last is the last.
    readings: Mutex<Vec<(PathBuf, Arc<Mutex<Reading>>)>>,
    searches: AtomicU64,
}

static HISTORY: LazyLock<History> = LazyLock::new(|| History::new(claude_dir(), codex_dir()));

impl History {
    fn new(claude: Option<PathBuf>, codex: Option<PathBuf>) -> Self {
        History {
            claude,
            codex,
            known: Mutex::default(),
            readings: Mutex::default(),
            searches: AtomicU64::new(0),
        }
    }

    fn sessions(&self, root: &str) -> Vec<SessionCard> {
        self.listed(&roots(root))
            .into_iter()
            .map(|l| l.card)
            .collect()
    }

    /// The sessions started in one of `roots` or below, the latest first.
    fn listed(&self, roots: &[PathBuf]) -> Vec<Listed> {
        if roots.is_empty() {
            return Vec::new();
        }
        let ours = |cwd: &Path| roots.iter().any(|root| is_within(cwd, root));
        let mut files = Vec::new();
        // Held to the end: who asks for the same meanwhile waits, instead of
        // reading it all a second time.
        let mut known = held(&self.known);
        let known = &mut *known;
        if let Some(store) = &self.claude {
            files.extend(claude::files(store, roots));
            known.claude.read_on(&store.join("history.jsonl"));
        }
        if let Some(store) = &self.codex {
            files.extend(codex::files(store));
            known.codex.read_on(&store.join("history.jsonl"));
            known.names.read_on(store);
        }
        let scans = &known.scans;
        let read = lines::side_by_side(&files, |f| Scan::read(f, scans.get(&f.path), ours).ok());
        let mut listed = Vec::new();
        for (from, scan) in files.into_iter().zip(read) {
            // Gone, or closed to us.
            let Some(scan) = scan else { continue };
            let (asked, name) = match from.agent {
                Agent::Claude => (known.claude.in_session(&from.id), None),
                Agent::Codex => (known.codex.in_session(&from.id), known.names.of(&from.id)),
            };
            let asked = asked.map(|times| times.len() as u64);
            // One known from another project is still that of the other.
            let card = scan
                .is_ours(ours)
                .then(|| scan.card(&from, asked, name))
                .flatten();
            known.scans.insert(from.path.clone(), scan);
            listed.extend(card.map(|(card, seen)| Listed { card, from, seen }));
        }
        listed.sort_by_key(|l| std::cmp::Reverse(l.card.updated));
        // The same file can be reached through a link too.
        let mut ids = HashSet::new();
        listed.retain(|l| ids.insert((l.card.agent, l.card.id.clone())));
        listed
    }

    fn session(&self, agent: &str, id: &str) -> Result<SessionDetail, HostError> {
        let refuse = |what: &str, reason: &str| {
            Err(HostError::InvalidPath {
                path: what.to_owned(),
                reason: reason.to_owned(),
            })
        };
        let known_agents = [Agent::Claude, Agent::Codex];
        let Some(agent) = known_agents.into_iter().find(|a| a.name() == agent) else {
            return refuse(agent, "not an agent with a history");
        };
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return refuse(id, "not the id of a session");
        }
        let path = match agent {
            Agent::Claude => self
                .claude
                .as_deref()
                .and_then(|store| claude::find(store, id)),
            Agent::Codex => self
                .codex
                .as_deref()
                .and_then(|store| codex::find(store, id)),
        };
        let path = path.ok_or_else(|| HostError::NotFound {
            path: id.to_owned(),
        })?;
        let reading = self.reading(agent, &path);
        let detail = held(&reading).read_on(&path, detail::MOST_BYTES);
        detail.map_err(|e| HostError::at(&path, e))
    }

    fn reading(&self, agent: Agent, path: &Path) -> Arc<Mutex<Reading>> {
        let mut readings = held(&self.readings);
        let known = readings
            .iter()
            .position(|(p, _)| p == path)
            .map(|i| readings.remove(i));
        let latest =
            known.unwrap_or_else(|| (path.to_owned(), Arc::new(Mutex::new(Reading::new(agent)))));
        let reading = latest.1.clone();
        readings.push(latest);
        if readings.len() > KEPT {
            readings.remove(0);
        }
        reading
    }

    fn search(&self, root: &str, query: &str, time: Duration) -> Found {
        // A new search ends the one before, which nobody waits for any more.
        let turn = self.searches.fetch_add(1, Ordering::Relaxed) + 1;
        let Some(query) = Query::new(query) else {
            return Found::default();
        };
        let listed = self.listed(&roots(root));
        let until = Instant::now() + time;
        let stop = || self.searches.load(Ordering::Relaxed) != turn || Instant::now() >= until;
        let counts: Vec<AtomicUsize> = listed.iter().map(|_| AtomicUsize::new(0)).collect();
        let numbered: Vec<(usize, &Listed)> = listed.iter().enumerate().collect();
        let found = lines::side_by_side(&numbered, |(i, l)| {
            // Hits in older sessions, looked through at the same time, are no
            // reason to leave out this one.
            let newer = counts[..*i]
                .iter()
                .map(|n| n.load(Ordering::Relaxed))
                .sum::<usize>();
            if newer >= MOST_HITS {
                return (Vec::new(), false);
            }
            let (path, card) = (&l.from.path, &l.card);
            let found = search::in_transcript(path, l.from.agent, &card.id, &query, stop);
            // A file that vanished has nothing to find in it.
            let (hits, whole) = found.unwrap_or((Vec::new(), true));
            counts[*i].store(hits.len(), Ordering::Relaxed);
            (hits, whole)
        });
        let mut truncated = found.iter().any(|(_, whole)| !whole);
        let mut hits: Vec<Hit> = found.into_iter().flat_map(|(hits, _)| hits).collect();
        truncated |= hits.len() > MOST_HITS;
        hits.truncate(MOST_HITS);
        Found { hits, truncated }
    }

    fn activity<Tz: TimeZone>(&self, root: &str, now: &DateTime<Tz>) -> Vec<DayCount> {
        let roots = roots(root);
        let listed = self.listed(&roots);
        let known = held(&self.known);
        // Prompts of sessions that are gone count too.
        let in_claude = known
            .claude
            .in_projects(|p| roots.iter().any(|root| is_within(p, root)));
        // Sessions run by an editor or by sparkBook itself are not in the lists
        // of prompts.
        let others = listed.iter().flat_map(|l| {
            let id = &l.card.id;
            let in_codex = known.codex.in_session(id);
            let is_counted = known.claude.in_session(id).is_some();
            in_codex
                .unwrap_or(&l.seen)
                .iter()
                .copied()
                .filter(move |_| !is_counted)
        });
        asked::by_day(in_claude.chain(others), now)
    }
}

/// What is behind the lock, also after a thread died with it.
fn held<T>(lock: &Mutex<T>) -> MutexGuard<'_, T> {
    lock.lock().unwrap_or_else(PoisonError::into_inner)
}

/// `root`, and what it leads to when it is a link: agents write down where they
/// are in the end.
fn roots(root: &str) -> Vec<PathBuf> {
    let root = Path::new(root);
    if !root.is_absolute() {
        return Vec::new();
    }
    // Without a slash at the end or two in the middle.
    let mut roots = vec![root.components().collect::<PathBuf>()];
    roots.extend(root.canonicalize().ok().filter(|real| *real != roots[0]));
    roots
}

/// What is in `dir`. Nothing, when that cannot be told.
fn folder(dir: &Path) -> Vec<PathBuf> {
    let entries = std::fs::read_dir(dir).into_iter().flatten().flatten();
    entries.map(|entry| entry.path()).collect()
}

#[tauri::command]
pub async fn console_sessions(root: String) -> Result<Vec<SessionCard>, HostError> {
    blocking(move || Ok(HISTORY.sessions(&root))).await
}

#[tauri::command]
pub async fn console_session(agent: String, id: String) -> Result<SessionDetail, HostError> {
    blocking(move || HISTORY.session(&agent, &id)).await
}

#[tauri::command]
pub async fn console_search(root: String, query: String) -> Result<Found, HostError> {
    blocking(move || Ok(HISTORY.search(&root, &query, SEARCH_TIME))).await
}

#[tauri::command]
pub async fn console_activity(root: String) -> Result<Vec<DayCount>, HostError> {
    blocking(move || Ok(HISTORY.activity(&root, &Local::now()))).await
}
