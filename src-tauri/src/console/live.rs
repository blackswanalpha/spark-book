//! The coding agents that run now, whichever terminal they were started in.
//!
//! Claude Code keeps a file for each of its processes. Codex does not, so
//! its processes are looked for, and the transcript that one has open says
//! which session it is.

use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::Manager;

use super::{claude_dir, codex_dir, is_within};
use crate::pty::PtyManager;
use crate::pty_io::Table;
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
    /// A person has it in front of them. Another one has its session open too,
    /// so nobody else may go on with that.
    pub attended: bool,
}

/// How long the transcript of Codex rests before Codex counts as idle. It
/// says so nowhere.
const CODEX_PAUSE: Duration = Duration::from_secs(10);
/// Both are a few KB. More than this is something else.
const MAX_ENTRY: u64 = 64 << 10;
const MAX_META: u64 = 1 << 20;

/// A process of Claude Code, as it describes itself.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    pid: u32,
    session_id: String,
    cwd: String,
    proc_start: String,
    name: Option<String>,
    status: Option<String>,
    status_updated_at: Option<u64>,
    updated_at: Option<u64>,
    started_at: Option<u64>,
    kind: Option<String>,
    entrypoint: Option<String>,
}

impl Entry {
    /// Whether a person has it in front of them. The others run in the
    /// background or for a program, as the threads of the Studio do.
    fn is_attended(&self) -> bool {
        self.kind.as_deref().is_none_or(|k| k == "interactive")
            && !self
                .entrypoint
                .as_deref()
                .is_some_and(|e| e.starts_with("sdk-"))
    }
}

/// Everything in `sessions/`. The key beside each file is not read.
fn entries(claude: &Path) -> Vec<Entry> {
    let files = fs::read_dir(claude.join("sessions"))
        .into_iter()
        .flatten()
        .flatten();
    let files = files
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"));
    let read = |path: PathBuf| {
        let mut text = Vec::new();
        File::open(path)
            .ok()?
            .take(MAX_ENTRY)
            .read_to_end(&mut text)
            .ok()?;
        serde_json::from_slice(&text).ok()
    };
    files.filter_map(read).collect()
}

/// The first line of a transcript of Codex.
#[derive(Deserialize)]
struct Meta {
    payload: Thread,
}

#[derive(Deserialize)]
struct Thread {
    id: String,
    cwd: String,
    /// Which program began it, which says nothing about the one that has it
    /// open. The helpers of a session have an object here.
    source: serde_json::Value,
}

/// Whether Codex runs there with its own screen. The Studio starts it as an
/// app server for its threads.
fn has_screen(pid: u32) -> bool {
    let line = fs::read(format!("/proc/{pid}/cmdline")).unwrap_or_default();
    let without: [&[u8]; 3] = [b"app-server", b"exec", b"mcp-server"];
    !line
        .split(|b| *b == 0)
        .skip(1)
        .any(|a| without.contains(&a))
}

/// The session that process `pid` of Codex has open, and when it was last
/// written to.
fn open_thread(pid: u32, sessions: &Path) -> Option<(Thread, SystemTime)> {
    let files = fs::read_dir(format!("/proc/{pid}/fd")).ok()?.flatten();
    let transcripts = files
        .filter_map(|e| fs::read_link(e.path()).ok())
        .filter(|p| p.starts_with(sessions) && p.extension().is_some_and(|x| x == "jsonl"));
    let read = |path: PathBuf| {
        let file = File::open(path).ok()?;
        let written = file.metadata().ok()?.modified().ok()?;
        let mut first = Vec::new();
        BufReader::new(file.take(MAX_META))
            .read_until(b'\n', &mut first)
            .ok()?;
        let meta: Meta = serde_json::from_slice(&first).ok()?;
        meta.payload
            .source
            .is_string()
            .then_some((meta.payload, written))
    };
    // It can have more than one open after a change of session.
    transcripts
        .filter_map(read)
        .max_by_key(|(_, written)| *written)
}

fn ms(at: SystemTime) -> u64 {
    at.duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// The agents of `root`, from the folders the two of them write to, where
/// `shells` are our terminals.
fn live(claude: &Path, codex: &Path, root: &Path, shells: &[(String, u32)]) -> Vec<LiveAgent> {
    // A process tells the folder it is in without links.
    let real = root.canonicalize();
    let root = real.as_deref().unwrap_or(root);
    // Before the processes, or one that has just begun would be missing.
    let entries = entries(claude);
    let now = Table::now();
    let terminal = |pid| {
        let ours = shells.iter().find(|(_, shell)| now.is_under(pid, *shell));
        ours.map(|(id, _)| id.clone())
    };
    let mut agents = Vec::new();
    for e in entries {
        if !is_within(Path::new(&e.cwd), root) || !now.runs(e.pid, &e.proc_start) {
            continue;
        }
        agents.push(LiveAgent {
            agent: "claude",
            attended: e.is_attended(),
            terminal: terminal(e.pid),
            status: match e.status.as_deref() {
                Some("busy") => "busy",
                Some("waiting") => "waiting",
                _ => "idle",
            },
            since: e
                .status_updated_at
                .or(e.updated_at)
                .or(e.started_at)
                .unwrap_or(0),
            session: e.session_id,
            pid: e.pid,
            cwd: e.cwd,
            name: e.name,
        });
    }
    let sessions = codex.join("sessions");
    let sessions = sessions.canonicalize().unwrap_or(sessions);
    for pid in now.called("codex") {
        let Some((thread, written)) = open_thread(pid, &sessions) else {
            continue;
        };
        if !is_within(Path::new(&thread.cwd), root) {
            continue;
        }
        let quiet = written.elapsed().is_ok_and(|e| e >= CODEX_PAUSE);
        agents.push(LiveAgent {
            agent: "codex",
            attended: has_screen(pid),
            terminal: terminal(pid),
            status: if quiet { "idle" } else { "busy" },
            // When it began to work is not told.
            since: ms(written),
            session: thread.id,
            pid,
            cwd: thread.cwd,
            name: None,
        });
    }
    agents.sort_by_key(|a| a.pid);
    agents
}

#[tauri::command]
pub async fn console_live(
    app: tauri::AppHandle,
    root: String,
) -> Result<Vec<LiveAgent>, HostError> {
    blocking(move || {
        let (Some(claude), Some(codex)) = (claude_dir(), codex_dir()) else {
            return Ok(Vec::new());
        };
        let shells = app.state::<PtyManager>().shells();
        Ok(live(&claude, &codex, Path::new(&root), &shells))
    })
    .await
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use std::process::{Child, Command, Stdio};
    use std::time::Instant;

    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("spark-live-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("sessions")).unwrap();
        fs::create_dir_all(dir.join("project/sub")).unwrap();
        dir.canonicalize().unwrap()
    }

    /// Field 22 of its stat file, as Claude Code writes it down.
    fn started(pid: u32) -> String {
        let stat = fs::read_to_string(format!("/proc/{pid}/stat")).unwrap();
        stat.rsplit(')')
            .next()
            .unwrap()
            .split_whitespace()
            .nth(19)
            .unwrap()
            .to_string()
    }

    /// An entry for `pid` with `change` made to it.
    fn entry(dir: &Path, file: &str, pid: u32, change: serde_json::Value) {
        let mut entry = serde_json::json!({
            "pid": pid, "sessionId": file, "cwd": dir.join("project"), "startedAt": 1_000, "procStart": started(pid),
            "name": "a name", "status": "busy", "statusUpdatedAt": 3_000, "updatedAt": 4_000,
            "kind": "interactive", "entrypoint": "cli", "peerProtocol": 1,
        });
        for (key, value) in change.as_object().unwrap() {
            entry[key] = value.clone();
        }
        fs::write(dir.join("sessions").join(file), entry.to_string()).unwrap();
    }

    fn sleeper() -> Child {
        Command::new("sleep").arg("1000").spawn().unwrap()
    }

    fn found(dir: &Path, shells: &[(String, u32)]) -> Vec<LiveAgent> {
        live(dir, dir, &dir.join("project"), shells)
    }

    #[test]
    fn an_agent_is_live_while_its_own_process_runs() {
        let dir = scratch("claude");
        let mut agent = sleeper();
        let pid = agent.id();
        let none = serde_json::json!({});
        entry(&dir, "right.json", pid, none.clone());
        entry(&dir, "right.key", pid, none.clone());
        entry(
            &dir,
            "reused.json",
            pid,
            serde_json::json!({ "procStart": "1" }),
        );
        entry(
            &dir,
            "elsewhere.json",
            pid,
            serde_json::json!({ "cwd": dir.join("project-two") }),
        );
        entry(
            &dir,
            "thread.json",
            pid,
            serde_json::json!({ "entrypoint": "sdk-cli" }),
        );
        entry(
            &dir,
            "background.json",
            pid,
            serde_json::json!({ "kind": "bg" }),
        );
        fs::write(dir.join("sessions/cut off.json"), "{\"pid\": 1, \"sess").unwrap();
        fs::write(dir.join("sessions/empty.json"), "").unwrap();
        fs::write(dir.join("sessions/other.json"), "[1]").unwrap();

        let shells = [
            ("elsewhere".to_string(), pid + 1),
            ("pty-7".to_string(), std::process::id()),
        ];
        let want = LiveAgent {
            agent: "claude",
            session: "right.json".into(),
            pid,
            cwd: dir.join("project").to_string_lossy().into_owned(),
            name: Some("a name".into()),
            status: "busy",
            since: 3_000,
            terminal: Some("pty-7".into()),
            attended: true,
        };
        let (seen, unseen): (Vec<_>, Vec<_>) =
            found(&dir, &shells).into_iter().partition(|a| a.attended);
        assert_eq!(seen, [want]);
        let mut unseen: Vec<_> = unseen.into_iter().map(|a| a.session).collect();
        unseen.sort();
        assert_eq!(unseen, ["background.json", "thread.json"]);

        // By a link to the project it is the same one.
        std::os::unix::fs::symlink(dir.join("project"), dir.join("link")).unwrap();
        assert_eq!(live(&dir, &dir, &dir.join("link"), &[]).len(), 3);

        // Over, and then also gone for good.
        agent.kill().unwrap();
        let deadline = Instant::now() + Duration::from_secs(20);
        while !found(&dir, &[]).is_empty() {
            assert!(Instant::now() < deadline, "a dead agent is live");
            std::thread::sleep(Duration::from_millis(20));
        }
        agent.wait().unwrap();
        assert!(found(&dir, &[]).is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_status_is_one_of_three() {
        let dir = scratch("status");
        let mut agent = sleeper();
        let pid = agent.id();
        let mut told = Vec::new();
        for status in ["busy", "waiting", "idle", "something new"] {
            entry(
                &dir,
                "a.json",
                pid,
                serde_json::json!({ "status": status, "cwd": dir.join("project/sub") }),
            );
            told.extend(found(&dir, &[]).into_iter().map(|a| (a.status, a.terminal)));
        }
        // An older version, which knew none of this.
        let older = serde_json::json!({ "status": null, "statusUpdatedAt": null, "kind": null, "entrypoint": null, "name": null });
        entry(&dir, "a.json", pid, older);
        let older = found(&dir, &[]);
        agent.kill().unwrap();
        agent.wait().unwrap();
        assert_eq!(told, ["busy", "waiting", "idle", "idle"].map(|s| (s, None)));
        assert_eq!((older[0].status, older[0].since), ("idle", 4_000));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn codex_is_known_by_the_transcript_it_has_open() {
        let dir = scratch("codex");
        let day = dir.join("sessions/2026/12/31");
        fs::create_dir_all(&day).unwrap();
        // Named codex, and otherwise a shell that waits to be told to end.
        let program = dir.join("codex");
        std::os::unix::fs::symlink("/bin/sh", &program).unwrap();
        let run = |name: &str, source: &str, how: &str| {
            let transcript = day.join(name);
            let cwd = dir.join("project/sub");
            let meta = format!(
                r#"{{"type":"session_meta","payload":{{"id":"{name}","cwd":{cwd:?},"source":{source}}}}}"#
            );
            fs::write(&transcript, format!("{meta}\n{{\"type\":\"more\"}}\n")).unwrap();
            let mut cmd = Command::new(&program);
            cmd.args(["-c", "exec 3>>\"$1\"; echo open; read line", "sh"])
                .arg(&transcript)
                .arg(how);
            let mut child = cmd
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()
                .unwrap();
            let mut said = String::new();
            BufReader::new(child.stdout.take().unwrap())
                .read_line(&mut said)
                .unwrap();
            assert_eq!(said, "open\n");
            child
        };
        let mut all = [
            run("mine.jsonl", r#""cli""#, "resume"),
            // Begun by the Studio, and gone on with in a terminal.
            run("taken over.jsonl", r#""vscode""#, "resume"),
            run("thread.jsonl", r#""vscode""#, "app-server"),
            run("script.jsonl", r#""exec""#, "exec"),
            run("helper.jsonl", r#"{"subagent":"review"}"#, "resume"),
        ];
        let mut idle = Command::new(&program)
            .args(["-c", "read line"])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();

        let shells = [("pty-7".to_string(), std::process::id())];
        let busy = found(&dir, &shells);
        let long_ago = SystemTime::now() - Duration::from_secs(60);
        let transcript = File::options()
            .append(true)
            .open(day.join("mine.jsonl"))
            .unwrap();
        transcript.set_modified(long_ago).unwrap();
        let quiet = found(&dir, &shells);
        for child in all.iter_mut().chain([&mut idle]) {
            child.kill().unwrap();
            child.wait().unwrap();
        }

        let of = |agents: &[LiveAgent], session: &str| {
            agents
                .iter()
                .find(|a| a.session == session)
                .cloned()
                .unwrap()
        };
        assert_eq!((busy.len(), quiet.len()), (4, 4), "{busy:?}");
        let mut unseen: Vec<_> = busy.iter().filter(|a| !a.attended).collect();
        unseen.sort_by_key(|a| &a.session);
        assert_eq!(
            unseen.iter().map(|a| &a.session).collect::<Vec<_>>(),
            ["script.jsonl", "thread.jsonl"]
        );
        let mine = of(&busy, "mine.jsonl");
        assert_eq!((mine.agent, mine.pid), ("codex", all[0].id()));
        assert_eq!(
            (mine.status, mine.terminal.as_deref()),
            ("busy", Some("pty-7"))
        );
        assert_eq!(of(&busy, "taken over.jsonl").pid, all[1].id());
        let mine = of(&quiet, "mine.jsonl");
        assert_eq!((mine.status, mine.since), ("idle", ms(long_ago)));
        assert!(found(&dir, &shells).is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn without_any_agents_there_is_nothing() {
        let dir = std::env::temp_dir().join("spark-live-nowhere");
        assert!(found(&dir, &[]).is_empty());
    }
}
