//! Coding agents that work without a terminal.
//!
//! An agent is a command line program that reads and writes one JSON message
//! per line. This module starts it, carries the lines both ways and writes
//! them down. What they mean is up to the page (src/agents), so a new kind of
//! agent needs nothing here but its name.
//!
//! Each thread has a book: a file with every line of it. The page fills a
//! thread from its book, after a restart as well as when the page was loaded
//! again under an agent that is still working. A book can hold anything the
//! agent read, so only its owner may read it.

use std::collections::HashMap;
use std::ffi::OsString;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{Emitter as _, Manager as _};

use crate::{blocking, HostError};

/// The programs that may be started.
const AGENTS: [&str; 2] = ["claude", "codex"];
/// The programs that may be looked for: those of src/shell/agents.ts.
pub(crate) const KNOWN: [&str; 4] = ["claude", "codex", "gemini", "opencode"];
const LINES_EVENT: &str = "agent://lines";
/// Text arrives a word at a time. Sent on at this pace it still looks live,
/// and the page draws far less often.
const FLUSH_EVERY: Duration = Duration::from_millis(30);
/// Longer lines (a picture that was read) are passed on but not written down.
const MAX_KEPT_LINE: usize = 1 << 20;
const STDERR_KEPT: usize = 4 << 10;
const STOP_WAIT: Duration = Duration::from_secs(2);
const EXIT_WAIT: Duration = Duration::from_millis(400);

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Way {
    /// To the agent.
    In,
    /// From the agent.
    Out,
    /// The program ended. The text is a JSON `Ending`.
    End,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Line {
    /// Epoch ms.
    t: u64,
    way: Way,
    text: String,
}

#[derive(Serialize)]
struct Ending {
    code: Option<i32>,
    /// It was ended from here, so the code says nothing.
    stopped: bool,
    stderr: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Frame {
    id: String,
    /// Number of the first line, counted since the app started.
    first: u64,
    lines: Vec<Line>,
}

#[derive(Debug, Serialize)]
pub struct Opened {
    lines: Vec<Line>,
    /// Number of the next line. A frame can hold lines that are here too.
    next: u64,
    running: bool,
}

struct Run {
    number: u64,
    pid: u32,
    /// Gone once the agent was told that nothing more comes.
    stdin: Option<Sender<String>>,
    stopped: bool,
}

#[derive(Default)]
struct State {
    run: Option<Run>,
    runs: u64,
    pending: Vec<Line>,
    next: u64,
}

struct Book {
    id: String,
    path: PathBuf,
    state: Mutex<State>,
    changed: Condvar,
}

#[derive(Default)]
pub struct AgentManager {
    books: Mutex<HashMap<String, Arc<Book>>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn internal(message: impl Into<String>) -> HostError {
    HostError::Internal {
        message: message.into(),
    }
}

fn now() -> u64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH);
    since.map(|d| d.as_millis() as u64).unwrap_or_default()
}

/* ---------- The book ---------- */

impl Book {
    fn write_down(&self, line: &Line) -> io::Result<()> {
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir)?;
            #[cfg(unix)]
            fs::set_permissions(dir, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
        }
        let mut options = fs::OpenOptions::new();
        options.append(true).create(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut text = serde_json::to_string(line)?;
        text.push('\n');
        // In one write, so that a crash cannot leave the next line glued on.
        options.open(&self.path)?.write_all(text.as_bytes())
    }

    /// Take down a line of run `number`. One from a run that is over (a
    /// program the agent left behind still had its output) is dropped.
    fn add(&self, number: u64, way: Way, text: String, keep: bool) {
        let mut state = lock(&self.state);
        if state.run.as_ref().map(|r| r.number) != Some(number) {
            return;
        }
        let line = Line {
            t: now(),
            way,
            text,
        };
        if keep && line.text.len() <= MAX_KEPT_LINE {
            if let Err(e) = self.write_down(&line) {
                log::warn!("thread {} could not be written down: {e}", self.id);
            }
        }
        state.pending.push(line);
        state.next += 1;
        if way == Way::End {
            state.run = None;
        }
        drop(state);
        self.changed.notify_all();
    }

    fn open(&self) -> Result<Opened, HostError> {
        // Under the lock: every line is in the file or has a later number.
        let state = lock(&self.state);
        let lines = match File::open(&self.path) {
            Ok(f) => read_lines(f),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(HostError::at(&self.path, e)),
        };
        Ok(Opened {
            lines,
            next: state.next,
            running: state.run.is_some(),
        })
    }

    /// Pass lines on until the run is over and all of them are out.
    fn pass_on(&self, number: u64, emit: impl Fn(Frame)) {
        loop {
            let mut state = lock(&self.state);
            while state.pending.is_empty() {
                if state.run.as_ref().map(|r| r.number) != Some(number) {
                    return;
                }
                state = self.changed.wait(state).unwrap_or_else(|e| e.into_inner());
            }
            drop(state);
            std::thread::sleep(FLUSH_EVERY);
            let mut state = lock(&self.state);
            let lines = std::mem::take(&mut state.pending);
            let first = state.next - lines.len() as u64;
            drop(state);
            if !lines.is_empty() {
                emit(Frame {
                    id: self.id.clone(),
                    first,
                    lines,
                });
            }
        }
    }

    fn send(&self, text: String) -> Result<(), HostError> {
        let (number, stdin) = {
            let state = lock(&self.state);
            let run = state.run.as_ref();
            let to = run.and_then(|r| Some((r.number, r.stdin.clone()?)));
            to.ok_or_else(|| internal("the agent is not running"))?
        };
        self.add(number, Way::In, text.clone(), true);
        stdin
            .send(text)
            .map_err(|_| internal("the agent no longer reads"))
    }

    /// Nothing more comes, so the agent ends when it is done.
    fn close(&self) {
        if let Some(run) = lock(&self.state).run.as_mut() {
            run.stdin = None;
        }
    }

    fn signal(&self, number: u64, force: bool) {
        let mut state = lock(&self.state);
        if let Some(run) = state.run.as_mut().filter(|r| r.number == number) {
            run.stopped = true;
            run.stdin = None;
            end_group(run.pid, force);
        }
    }

    fn running(&self) -> Option<u64> {
        lock(&self.state).run.as_ref().map(|r| r.number)
    }

    fn stop(self: &Arc<Self>) {
        let Some(number) = self.running() else { return };
        self.signal(number, false);
        let book = self.clone();
        std::thread::spawn(move || {
            std::thread::sleep(STOP_WAIT);
            book.signal(number, true);
        });
    }
}

/// The lines of a book. One that was cut off by a crash is left out.
fn read_lines(from: impl Read) -> Vec<Line> {
    BufReader::new(from)
        .split(b'\n')
        .map_while(Result::ok)
        .filter_map(|l| serde_json::from_slice(&l).ok())
        .collect()
}

/* ---------- The program ---------- */

/// End the agent and what it started.
#[cfg(unix)]
pub(crate) fn end_group(pid: u32, force: bool) {
    let signal = if force { libc::SIGKILL } else { libc::SIGTERM };
    // SAFETY: the agent leads its own session, so this group is its alone.
    unsafe { libc::killpg(pid as i32, signal) };
}

#[cfg(not(unix))]
pub(crate) fn end_group(pid: u32, _force: bool) {
    let mut cmd = Command::new("taskkill");
    cmd.args(["/T", "/F", "/PID", &pid.to_string()]);
    quiet(&mut cmd);
    let _ = cmd.stdout(Stdio::null()).stderr(Stdio::null()).status();
}

/// No window of its own on Windows, no terminal to ask questions on elsewhere.
pub(crate) fn quiet(cmd: &mut Command) {
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(cmd, 0x0800_0000);
    #[cfg(unix)]
    // SAFETY: setsid is async-signal-safe and touches no memory.
    unsafe {
        std::os::unix::process::CommandExt::pre_exec(cmd, || {
            libc::setsid();
            Ok(())
        })
    };
}

struct Job {
    program: PathBuf,
    args: Vec<String>,
    cwd: String,
    path: OsString,
    /// How lines begin that are passed on but not worth writing down.
    skip: Vec<String>,
}

fn start(
    book: &Arc<Book>,
    job: Job,
    emit: impl Fn(Frame) + Send + 'static,
) -> Result<(), HostError> {
    let mut state = lock(&book.state);
    if state.run.is_some() {
        return Err(internal("the agent is already running"));
    }
    let mut cmd = Command::new(&job.program);
    cmd.args(&job.args)
        .current_dir(&job.cwd)
        .env("PATH", &job.path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for name in crate::pty::INHERITED {
        cmd.env_remove(name);
    }
    quiet(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| HostError::at(&job.program, e))?;
    let (Some(mut stdin), Some(stdout), Some(stderr)) =
        (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        return Err(internal("the agent has no input or output"));
    };

    let (tx, rx) = channel::<String>();
    // An agent that is busy does not read, so the write waits over here.
    std::thread::spawn(move || {
        for mut text in rx {
            text.push('\n');
            let sent = stdin.write_all(text.as_bytes());
            if sent.and_then(|_| stdin.flush()).is_err() {
                break;
            }
        }
    });
    state.runs += 1;
    let number = state.runs;
    state.run = Some(Run {
        number,
        pid: child.id(),
        stdin: Some(tx),
        stopped: false,
    });
    drop(state);

    let (read_tx, read_rx) = channel::<()>();
    let reader = book.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).split(b'\n').map_while(Result::ok) {
            let text = String::from_utf8_lossy(&line);
            let text = text.trim();
            if !text.is_empty() {
                let keep = !job.skip.iter().any(|s| text.starts_with(s.as_str()));
                reader.add(number, Way::Out, text.to_string(), keep);
            }
        }
        let _ = read_tx.send(());
    });
    let (err_tx, err_rx) = channel::<String>();
    std::thread::spawn(move || {
        let _ = err_tx.send(tail(stderr));
    });
    let waiter = book.clone();
    std::thread::spawn(move || {
        let code = child.wait().ok().and_then(|s| s.code());
        // Something the agent started may hold the pipes open for good.
        let _ = read_rx.recv_timeout(Duration::from_millis(500));
        let stderr = err_rx.recv_timeout(Duration::from_millis(200));
        let ending = Ending {
            code,
            stopped: lock(&waiter.state).run.as_ref().is_some_and(|r| r.stopped),
            stderr: stderr.unwrap_or_default(),
        };
        let text = serde_json::to_string(&ending).unwrap_or_default();
        waiter.add(number, Way::End, text, true);
    });
    let sender = book.clone();
    std::thread::spawn(move || sender.pass_on(number, emit));
    Ok(())
}

/// The last of what the program complained about.
pub(crate) fn tail(mut from: impl Read) -> String {
    let mut kept: Vec<u8> = Vec::new();
    let mut buf = [0; 4096];
    while let Ok(n @ 1..) = from.read(&mut buf) {
        kept.extend_from_slice(&buf[..n]);
        let extra = kept.len().saturating_sub(STDERR_KEPT);
        kept.drain(..extra);
    }
    String::from_utf8_lossy(&kept).trim().to_string()
}

/* ---------- Finding it ---------- */

const MARK: &str = "__spark_path__";

/// What the user's own shell has in PATH. An app started from the desktop
/// gets a short one, without the folders that npm and the installers add in
/// the shell's startup files.
#[cfg(unix)]
fn shell_path() -> Option<OsString> {
    let mut cmd = Command::new(crate::pty::default_shell());
    cmd.args(["-l", "-i", "-c"])
        .arg(format!("printf '{MARK}%s{MARK}' \"$PATH\""))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    quiet(&mut cmd);
    let mut child = cmd.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let (tx, rx) = channel();
    std::thread::spawn(move || {
        let mut text = String::new();
        let _ = stdout.read_to_string(&mut text);
        let _ = tx.send(text);
    });
    let text = rx.recv_timeout(Duration::from_secs(5));
    end_group(child.id(), true);
    let _ = child.wait();
    let text = text.ok()?;
    let path = text.split(MARK).nth(1)?.trim();
    (!path.is_empty()).then(|| path.into())
}

#[cfg(not(unix))]
fn shell_path() -> Option<OsString> {
    None
}

/// PATH as an agent gets it: the shell's, then ours, then the places the
/// installers use. Asked for once, since it takes a shell's whole startup.
pub(crate) fn search_path() -> &'static OsString {
    static PATH: OnceLock<OsString> = OnceLock::new();
    PATH.get_or_init(|| {
        let mut dirs: Vec<PathBuf> = Vec::new();
        for path in [shell_path(), std::env::var_os("PATH")].iter().flatten() {
            dirs.extend(std::env::split_paths(path));
        }
        let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
        if let Some(home) = home.map(PathBuf::from) {
            for d in [".local/bin", ".claude/local", ".npm-global/bin", ".bun/bin"] {
                dirs.push(home.join(d));
            }
        }
        #[cfg(unix)]
        dirs.extend(["/usr/local/bin", "/opt/homebrew/bin"].map(PathBuf::from));
        let mut seen = std::collections::HashSet::new();
        dirs.retain(|d| d.is_absolute() && seen.insert(d.clone()));
        std::env::join_paths(dirs).unwrap_or_default()
    })
}

pub(crate) fn find_in(path: &OsString, name: &str) -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) {
        &[".exe", ".cmd"]
    } else {
        &[""]
    };
    std::env::split_paths(path)
        .flat_map(|dir| names.iter().map(move |x| dir.join(format!("{name}{x}"))))
        .find(|p| p.is_file())
}

fn find(agent: &str, among: &[&str]) -> Result<PathBuf, HostError> {
    if !among.contains(&agent) {
        return Err(internal(format!("{agent} is not an agent")));
    }
    find_in(search_path(), agent).ok_or_else(|| HostError::NotFound { path: agent.into() })
}

/* ---------- Commands ---------- */

fn book(app: &tauri::AppHandle, id: &str) -> Result<Arc<Book>, HostError> {
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '-';
    if id.is_empty() || !id.chars().all(plain) {
        return Err(HostError::InvalidPath {
            path: id.into(),
            reason: "not a thread id".into(),
        });
    }
    let data = app.path().app_local_data_dir();
    let dir = data.map_err(|e| internal(e.to_string()))?.join("threads");
    let manager = app.state::<AgentManager>();
    let mut books = lock(&manager.books);
    let made = books.entry(id.to_string()).or_insert_with(|| {
        Arc::new(Book {
            id: id.to_string(),
            path: dir.join(format!("{id}.jsonl")),
            state: Mutex::default(),
            changed: Condvar::new(),
        })
    });
    Ok(made.clone())
}

/// Where `agent` is installed, or nothing.
#[tauri::command]
pub async fn agent_find(agent: String) -> Result<Option<String>, HostError> {
    blocking(move || {
        Ok(find(&agent, &KNOWN)
            .ok()
            .map(|p| p.to_string_lossy().into_owned()))
    })
    .await
}

/// Everything thread `id` has said so far.
#[tauri::command]
pub async fn agent_open(app: tauri::AppHandle, id: String) -> Result<Opened, HostError> {
    let book = book(&app, &id)?;
    blocking(move || book.open()).await
}

#[tauri::command]
pub async fn agent_start(
    window: tauri::Window,
    id: String,
    agent: String,
    args: Vec<String>,
    cwd: String,
    skip: Vec<String>,
) -> Result<(), HostError> {
    let app = window.app_handle().clone();
    let book = book(&app, &id)?;
    let label = window.label().to_string();
    blocking(move || {
        let job = Job {
            program: find(&agent, &AGENTS)?,
            args,
            cwd,
            path: search_path().clone(),
            skip,
        };
        if !Path::new(&job.cwd).is_dir() {
            return Err(HostError::NotFound { path: job.cwd });
        }
        start(&book, job, move |frame| {
            let _ = app.emit_to(label.as_str(), LINES_EVENT, frame);
        })
    })
    .await
}

#[tauri::command]
pub async fn agent_send(app: tauri::AppHandle, id: String, text: String) -> Result<(), HostError> {
    let book = book(&app, &id)?;
    blocking(move || book.send(text)).await
}

/// Let the agent end by itself. A no-op when it is not running.
#[tauri::command]
pub fn agent_close(app: tauri::AppHandle, id: String) -> Result<(), HostError> {
    book(&app, &id)?.close();
    Ok(())
}

/// End the agent now. A no-op when it is not running.
#[tauri::command]
pub fn agent_stop(app: tauri::AppHandle, id: String) -> Result<(), HostError> {
    book(&app, &id)?.stop();
    Ok(())
}

/// End thread `id` and throw its book away.
#[tauri::command]
pub async fn agent_forget(app: tauri::AppHandle, id: String) -> Result<(), HostError> {
    let book = book(&app, &id)?;
    blocking(move || {
        if let Some(number) = book.running() {
            book.signal(number, true);
            wait_for(std::slice::from_ref(&book), STOP_WAIT);
        }
        match fs::remove_file(&book.path) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(HostError::at(&book.path, e)),
            _ => Ok(()),
        }
    })
    .await
}

fn wait_for(books: &[Arc<Book>], at_most: Duration) {
    let end = Instant::now() + at_most;
    while Instant::now() < end && books.iter().any(|b| b.running().is_some()) {
        std::thread::sleep(Duration::from_millis(10));
    }
}

pub fn shutdown_all(manager: &AgentManager) {
    let mut books: Vec<Arc<Book>> = lock(&manager.books).values().cloned().collect();
    books.retain(|b| b.running().is_some());
    for force in [false, true] {
        for book in &books {
            if let Some(number) = book.running() {
                book.signal(number, force);
            }
        }
        wait_for(&books, EXIT_WAIT);
    }
}

/* ---------- Tests ---------- */

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn a_book(name: &str) -> Arc<Book> {
        let dir = std::env::temp_dir().join(format!("spark-agent-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        Arc::new(Book {
            id: name.into(),
            path: dir.join("threads").join("a.jsonl"),
            state: Mutex::default(),
            changed: Condvar::new(),
        })
    }

    fn clean(book: &Book) {
        fs::remove_dir_all(book.path.parent().unwrap().parent().unwrap()).unwrap();
    }

    /// Run `script` as an agent, with what is passed on collected.
    fn run(book: &Arc<Book>, script: &str, skip: &[&str]) -> Arc<Mutex<Vec<Frame>>> {
        let frames = Arc::new(Mutex::new(Vec::new()));
        let into = frames.clone();
        let job = Job {
            program: "/bin/sh".into(),
            args: vec!["-c".into(), script.into()],
            cwd: "/".into(),
            path: std::env::var_os("PATH").unwrap(),
            skip: skip.iter().map(|s| s.to_string()).collect(),
        };
        start(book, job, move |f| lock(&into).push(f)).unwrap();
        frames
    }

    fn texts(lines: &[Line]) -> Vec<(Way, &str)> {
        lines.iter().map(|l| (l.way, l.text.as_str())).collect()
    }

    fn passed(frames: &Mutex<Vec<Frame>>) -> Vec<Line> {
        lock(frames).iter().flat_map(|f| f.lines.clone()).collect()
    }

    fn until(what: &str, mut done: impl FnMut() -> bool) {
        let end = Instant::now() + Duration::from_secs(10);
        while !done() {
            assert!(Instant::now() < end, "never happened: {what}");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    fn until_ended(frames: &Mutex<Vec<Frame>>) {
        until("the end", || {
            passed(frames).last().is_some_and(|l| l.way == Way::End)
        });
    }

    #[test]
    fn lines_go_both_ways_and_are_written_down() {
        let book = a_book("both");
        let frames = run(&book, "while read l; do echo \"got $l\"; done", &[]);
        book.send("one".into()).unwrap();
        until("an answer", || passed(&frames).len() == 2);
        book.close();
        until_ended(&frames);

        let lines = passed(&frames);
        assert_eq!(
            texts(&lines)[..2],
            [(Way::In, "one"), (Way::Out, "got one")]
        );
        assert_eq!(lines[2].text, r#"{"code":0,"stopped":false,"stderr":""}"#);
        let opened = book.open().unwrap();
        assert_eq!(texts(&opened.lines), texts(&lines));
        assert_eq!((opened.next, opened.running), (3, false));
        assert!(book.send("two".into()).is_err());
        clean(&book);
    }

    #[test]
    fn a_page_that_comes_late_gets_each_line_once() {
        let book = a_book("late");
        let frames = run(&book, "i=0; while [ $i -lt 400 ]; do i=$((i+1)); echo $i; [ $((i%40)) = 0 ] && sleep 0.02; done", &[]);
        until("a first line", || !lock(&frames).is_empty());
        let opened = book.open().unwrap();
        until_ended(&frames);
        let mut all: Vec<String> = opened.lines.iter().map(|l| l.text.clone()).collect();
        for frame in lock(&frames).iter() {
            for (i, line) in frame.lines.iter().enumerate() {
                if frame.first + i as u64 >= opened.next && line.way == Way::Out {
                    all.push(line.text.clone());
                }
            }
        }
        assert_eq!(all, (1..=400).map(|i| i.to_string()).collect::<Vec<_>>());
        clean(&book);
    }

    #[test]
    fn noise_is_passed_on_but_not_written_down() {
        let book = a_book("noise");
        let frames = run(&book, "echo '{\"delta\":1}'; echo whole", &["{\"delta\""]);
        until_ended(&frames);
        assert_eq!(
            texts(&passed(&frames))[..2],
            [(Way::Out, "{\"delta\":1}"), (Way::Out, "whole")]
        );
        assert_eq!(texts(&book.open().unwrap().lines)[0], (Way::Out, "whole"));
        clean(&book);
    }

    #[test]
    fn stopping_takes_what_the_agent_started() {
        let book = a_book("stop");
        let frames = run(&book, "sleep 60 & echo $!; wait", &[]);
        until("the pid", || !passed(&frames).is_empty());
        let child: i32 = passed(&frames)[0].text.parse().unwrap();
        book.stop();
        until_ended(&frames);
        assert!(passed(&frames)
            .last()
            .unwrap()
            .text
            .contains("\"stopped\":true"));
        // SAFETY: signal 0 only asks whether the process is there.
        until("its child gone", || unsafe { libc::kill(child, 0) } != 0);
        clean(&book);
    }

    #[test]
    fn a_failure_brings_the_reason() {
        let book = a_book("fail");
        let frames = run(&book, "echo 'no such model' >&2; exit 3", &[]);
        until_ended(&frames);
        let end = passed(&frames).pop().unwrap().text;
        assert_eq!(
            end,
            r#"{"code":3,"stopped":false,"stderr":"no such model"}"#
        );
        clean(&book);
    }

    #[test]
    fn it_can_start_again_and_keeps_one_book() {
        let book = a_book("again");
        for word in ["first", "second"] {
            until_ended(&run(&book, &format!("echo {word}"), &[]));
        }
        let opened = book.open().unwrap();
        let out: Vec<_> = opened.lines.iter().filter(|l| l.way == Way::Out).collect();
        assert_eq!(
            out.iter().map(|l| l.text.as_str()).collect::<Vec<_>>(),
            ["first", "second"]
        );
        assert_eq!(opened.next, 4);
        clean(&book);
    }

    #[test]
    fn a_line_cut_off_by_a_crash_does_not_take_the_rest() {
        let whole = r#"{"t":1,"way":"out","text":"a"}"#;
        let lines = read_lines(format!("{whole}\n{{\"t\":2,\"wa\n{whole}\n").as_bytes());
        assert_eq!(lines.len(), 2);
    }

    #[test]
    fn a_book_is_for_its_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let book = a_book("private");
        until_ended(&run(&book, "echo secret", &[]));
        let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(
            (mode(book.path.parent().unwrap()), mode(&book.path)),
            (0o700, 0o600)
        );
        clean(&book);
    }

    #[test]
    fn only_known_agents_start() {
        for name in ["sh", "gemini"] {
            assert!(matches!(
                find(name, &AGENTS),
                Err(HostError::Internal { .. })
            ));
        }
    }
}
