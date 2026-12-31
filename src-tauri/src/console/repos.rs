//! How the repositories of a project stand, as git tells it.
//!
//! git itself is asked, so what it says here is what it says in a terminal.
//! It is asked every few seconds, while agents commit in the same folders,
//! so it takes no locks, has a time limit and only so many run at a time.

use std::collections::HashSet;
use std::io::{self, Read as _};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};
use std::sync::mpsc::channel;
use std::sync::{Condvar, Mutex, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::agent::{end_group, find_in, quiet, search_path, tail};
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

/* ---------- Running git and gh ---------- */

const GIT_WAIT: Duration = Duration::from_secs(10);
/// For the changes in all other worktrees together. They are extra.
const WORKTREES_WAIT: Duration = Duration::from_secs(3);
const GH_WAIT: Duration = Duration::from_secs(20);
const GIT_AT_ONCE: usize = 4;
const MAX_REPOS: usize = 12;
const MAX_CHANGED: usize = 300;
const MAX_COMMITS: usize = 500;
/// More than this is no list that anybody looks at.
const MAX_SAID: u64 = 64 << 20;

/// Set when sparkBook was started from a git hook or alias, and then they
/// point at another repository.
const GIT_PLACE: [&str; 5] = [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
];

/// Lets `GIT_AT_ONCE` through at a time, whoever asks.
struct Gate {
    inside: Mutex<usize>,
    left: Condvar,
}

static GATE: Gate = Gate {
    inside: Mutex::new(0),
    left: Condvar::new(),
};

struct Inside;

impl Gate {
    fn enter(&'static self) -> Inside {
        let inside = self.inside.lock().unwrap_or_else(PoisonError::into_inner);
        let full = |n: &mut usize| *n >= GIT_AT_ONCE;
        let mut inside = self
            .left
            .wait_while(inside, full)
            .unwrap_or_else(PoisonError::into_inner);
        *inside += 1;
        Inside
    }
}

impl Drop for Inside {
    fn drop(&mut self) {
        *GATE.inside.lock().unwrap_or_else(PoisonError::into_inner) -= 1;
        GATE.left.notify_one();
    }
}

struct Ran {
    status: ExitStatus,
    out: Vec<u8>,
    err: String,
}

/// Run `cmd` to its end, or nothing when that is not before `until`.
fn run(mut cmd: Command, until: Instant) -> io::Result<Option<Ran>> {
    let left = || until.saturating_duration_since(Instant::now());
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    quiet(&mut cmd);
    let mut child = cmd.spawn()?;
    let (out_tx, out_rx) = channel();
    let (err_tx, err_rx) = channel();
    if let (Some(out), Some(err)) = (child.stdout.take(), child.stderr.take()) {
        std::thread::spawn(move || {
            let mut all = Vec::new();
            let _ = out_tx.send(out.take(MAX_SAID).read_to_end(&mut all).map(|_| all));
        });
        std::thread::spawn(move || err_tx.send(tail(err)));
    }
    // It ends its output when it ends, so there is nothing to poll for.
    let out = out_rx.recv_timeout(left());
    if matches!(&out, Ok(Ok(all)) if all.len() as u64 == MAX_SAID) {
        end_group(child.id(), true);
        child.wait()?;
        return Err(io::Error::other("there is too much to list"));
    }
    let err = err_rx.recv_timeout(left());
    let mut status = child.try_wait()?;
    while status.is_none() && !left().is_zero() {
        std::thread::sleep(Duration::from_millis(2));
        status = child.try_wait()?;
    }
    let (Some(status), Ok(out), Ok(err)) = (status, out, err) else {
        end_group(child.id(), true);
        child.wait()?;
        return Ok(None);
    };
    Ok(Some(Ran {
        status,
        out: out?,
        err,
    }))
}

/// Why there is no answer from git.
#[derive(Debug, PartialEq)]
enum Miss {
    NoGit,
    NoFolder,
    TooSlow,
    /// What it said about it.
    Failed(String),
}

impl Miss {
    fn at(self, dir: &Path) -> HostError {
        let path = lossy(dir);
        match self {
            Miss::NoFolder => HostError::NotFound { path },
            Miss::NoGit => internal("Git is not installed or not on PATH"),
            Miss::TooSlow => internal(format!("git took too long in {path}")),
            Miss::Failed(said) => internal(said),
        }
    }
}

#[derive(Clone, Copy)]
enum Patience {
    /// From when it is its turn.
    For(Duration),
    Until(Instant),
}

/// What git prints in `dir`. The folder is never one of the arguments, so
/// it is never taken for an option.
fn git(dir: &Path, args: &[&str], patience: Patience) -> Result<Vec<u8>, Miss> {
    git_with(dir, args, &[], patience)
}

/// `config` counts more than what is in any file.
fn git_with(
    dir: &Path,
    args: &[&str],
    config: &[(String, &str)],
    patience: Patience,
) -> Result<Vec<u8>, Miss> {
    let program = find_in(search_path(), "git").ok_or(Miss::NoGit)?;
    let mut cmd = Command::new(program);
    // A repository can name a program here that git then runs, and one that
    // was only downloaded is not to be trusted with that.
    cmd.args(["--no-pager", "-c", "core.fsmonitor=false"])
        .args(args)
        .current_dir(dir)
        .env("PATH", search_path())
        // Asked all the time, so it must not hold a lock that a commit needs.
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        // A partial clone would get what it lacks over the network.
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("LC_ALL", "C");
    for name in GIT_PLACE {
        cmd.env_remove(name);
    }
    if !config.is_empty() {
        // Not with `-c`, which takes a name with a `=` in it for another one.
        let set = std::env::var("GIT_CONFIG_COUNT");
        let set: usize = set.ok().and_then(|n| n.parse().ok()).unwrap_or(0);
        for (i, (key, value)) in config.iter().enumerate() {
            cmd.env(format!("GIT_CONFIG_KEY_{}", set + i), key)
                .env(format!("GIT_CONFIG_VALUE_{}", set + i), value);
        }
        cmd.env("GIT_CONFIG_COUNT", (set + config.len()).to_string());
    }
    let _inside = GATE.enter();
    let until = match patience {
        Patience::For(wait) => Instant::now() + wait,
        Patience::Until(end) if end <= Instant::now() => return Err(Miss::TooSlow),
        Patience::Until(end) => end,
    };
    // The program is there, so what is not found is the folder.
    let ran = run(cmd, until).map_err(|e| match e.kind() {
        io::ErrorKind::NotFound => Miss::NoFolder,
        _ => Miss::Failed(e.to_string()),
    })?;
    match ran {
        None => Err(Miss::TooSlow),
        Some(ran) if ran.status.success() => Ok(ran.out),
        Some(ran) => {
            let fatal = ran.err.lines().find_map(|l| l.strip_prefix("fatal: "));
            Err(Miss::Failed(fatal.unwrap_or("git failed").to_string()))
        }
    }
}

/// What `git status` says in `dir`, with `--branch` or without.
///
/// To tell whether a file changed, git runs it through the filters it is
/// given, and those are programs. The user's own stay, as that of git-lfs. Those
/// that only the repository names do not run, and submodules, which have a
/// config of their own, are not looked into.
fn status(dir: &Path, branch: bool, patience: Patience) -> Result<Vec<u8>, Miss> {
    // The second one is in every repository, so no answer is never an answer.
    const KEYS: &str = r"^(filter\..*|core\.repositoryformatversion)$";
    let list = [
        "config",
        "--show-scope",
        "-z",
        "--name-only",
        "--get-regexp",
        KEYS,
    ];
    let said = git(dir, &list, patience)?;
    let said = String::from_utf8_lossy(&said);
    let said: Vec<&str> = said.split('\0').collect();
    let named = said.chunks_exact(2).filter_map(|c| {
        let of_repository = matches!(c[0], "local" | "worktree");
        let filter = c[1].strip_prefix("filter.").filter(|_| of_repository)?;
        Some(filter.rsplit_once('.')?.0)
    });
    let named: HashSet<&str> = named.collect();
    let off = |name: &str| {
        let key = |what: &str| format!("filter.{name}.{what}");
        [
            (key("clean"), ""),
            (key("process"), ""),
            (key("required"), "false"),
        ]
    };
    let off: Vec<_> = named.into_iter().flat_map(off).collect();
    let mut args = vec![
        "status",
        "--porcelain=v2",
        "-z",
        "--ignore-submodules=dirty",
    ];
    args.extend(branch.then_some("--branch"));
    git_with(dir, &args, &off, patience)
}

fn internal(message: impl Into<String>) -> HostError {
    HostError::Internal {
        message: message.into(),
    }
}

fn lossy(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// The way this system writes it: git has a `/` in every path on Windows,
/// and one at the end of a folder.
fn native(path: &Path) -> PathBuf {
    path.components().collect()
}

fn same(a: &Path, b: &Path) -> bool {
    a == b || matches!((a.canonicalize(), b.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

/* ---------- The repositories of a project ---------- */

const NO_REPO: &str = "not a git repository";

/// The working tree that `dir` is in, spelled the way `dir` is where links
/// lead to it.
fn top_of(dir: &Path) -> Result<Option<PathBuf>, HostError> {
    let said = match git(
        dir,
        &["rev-parse", "--show-toplevel"],
        Patience::For(GIT_WAIT),
    ) {
        Ok(said) => String::from_utf8_lossy(&said).into_owned(),
        // In the second case it is in a repository without files.
        Err(Miss::Failed(why)) if why.starts_with(NO_REPO) || why.contains("in a work tree") => {
            return Ok(None)
        }
        Err(miss) => return Err(miss.at(dir)),
    };
    let top = native(Path::new(said.strip_suffix('\n').unwrap_or(&said)));
    let spelled = dir
        .ancestors()
        .find(|a| same(a, &top))
        .map(Path::to_path_buf);
    Ok(Some(spelled.unwrap_or(top)))
}

/// The folders in `dir` that may be a project of the user's.
fn folders(dir: &Path) -> Vec<PathBuf> {
    let plain = |name: &str| !name.starts_with('.') && !matches!(name, "node_modules" | "target");
    let entries = std::fs::read_dir(dir).into_iter().flatten().flatten();
    entries
        // The type of a link is that of the link itself.
        .filter(|e| {
            e.file_type().is_ok_and(|t| t.is_dir()) && plain(&e.file_name().to_string_lossy())
        })
        .map(|e| e.path())
        .collect()
}

fn name_of(path: &Path) -> String {
    path.file_name()
        .map_or_else(|| lossy(path), |n| n.to_string_lossy().into_owned())
}

/// Folders with a repository, two levels below `root` at most.
fn below(root: &Path) -> Vec<PathBuf> {
    let (mut found, rest): (Vec<_>, Vec<_>) = folders(root)
        .into_iter()
        .partition(|d| d.join(".git").exists());
    let deeper = rest.iter().flat_map(|d| folders(d));
    found.extend(deeper.filter(|d| d.join(".git").exists()));
    found.sort_by_key(|d| (name_of(d).to_lowercase(), d.clone()));
    found.truncate(MAX_REPOS);
    found
}

fn repos_of(root: &Path) -> Result<Vec<Repo>, HostError> {
    if !root.is_dir() {
        return Err(HostError::NotFound { path: lossy(root) });
    }
    let root = native(root);
    if let Some(top) = top_of(&root)? {
        return Ok(vec![read_repo(&top).map_err(|m| m.at(&top))?.1]);
    }
    let dirs = below(&root);
    let read: Vec<_> = std::thread::scope(|s| {
        let all: Vec<_> = dirs
            .iter()
            .map(|d| s.spawn(move || (d, read_repo(d))))
            .collect();
        all.into_iter().filter_map(|one| one.join().ok()).collect()
    });
    let mut found = Vec::new();
    let mut wrong = None;
    for (dir, one) in read {
        match one {
            Ok(repo) => found.push(repo),
            // Its `.git` is something else.
            Err(Miss::Failed(why)) if why.starts_with(NO_REPO) => {}
            Err(miss) => wrong = Some(miss.at(dir)),
        }
    }
    // Beside others it is left out, but alone it would look as if there
    // were none.
    if let Some(e) = wrong.filter(|_| found.is_empty()) {
        return Err(e);
    }
    // Folders side by side can be worktrees of one repository. One of them
    // stands for it, the main one if it is there, and names the others.
    found.sort_by_key(|(main, repo)| {
        !main
            .as_ref()
            .is_some_and(|m| same(m, Path::new(&repo.root)))
    });
    let mut seen = HashSet::new();
    found.retain(|(main, _)| main.as_ref().is_none_or(|m| seen.insert(m.clone())));
    let mut repos: Vec<Repo> = found.into_iter().map(|(_, repo)| repo).collect();
    repos.sort_by_key(|r| r.name.to_lowercase());
    Ok(repos)
}

/// The repository at `top`, after the folder of its main worktree.
fn read_repo(top: &Path) -> Result<(Option<PathBuf>, Repo), Miss> {
    std::thread::scope(|s| {
        let others = s.spawn(|| worktrees(top));
        let web = s.spawn(|| page(top));
        let said = status(top, true, Patience::For(GIT_WAIT))?;
        let Status {
            branch,
            upstream,
            ahead,
            behind,
            changed,
            total,
        } = parse_status(&said, top);
        let (main, worktrees) = others.join().unwrap_or_default();
        let web = web.join().unwrap_or_default();
        let (root, name) = (lossy(top), name_of(top));
        Ok((
            main,
            Repo {
                root,
                name,
                branch,
                upstream,
                ahead,
                behind,
                changed,
                total,
                worktrees,
                web,
            },
        ))
    })
}

#[derive(Debug, Default, PartialEq)]
struct Status {
    branch: Option<String>,
    upstream: Option<String>,
    ahead: u64,
    behind: u64,
    changed: Vec<ChangedFile>,
    total: u64,
}

/// `git status --porcelain=v2 -z`, with or without `--branch`.
fn parse_status(said: &[u8], top: &Path) -> Status {
    let mut status = Status::default();
    let mut entries = said.split(|b| *b == 0);
    while let Some(entry) = entries.next() {
        let entry = String::from_utf8_lossy(entry);
        let Some((mark, rest)) = entry.split_once(' ') else {
            continue;
        };
        // The path comes last and may have spaces, so what is before it is
        // counted: 7 fields, one more for a rename and two for a conflict.
        let (path, kind, staged) = match mark {
            "#" => {
                read_header(&mut status, rest);
                continue;
            }
            "1" => (
                rest.splitn(8, ' ').nth(7),
                kind_of(rest),
                !rest.starts_with('.'),
            ),
            "2" => {
                // Where it was before.
                entries.next();
                // What a copy was made of is still there.
                let copied = rest.split(' ').nth(7).is_some_and(|s| s.starts_with('C'));
                let kind = if copied { "added" } else { "renamed" };
                (rest.splitn(9, ' ').nth(8), kind, !rest.starts_with('.'))
            }
            "u" => (rest.splitn(10, ' ').nth(9), "conflict", false),
            "?" => (Some(rest), "untracked", false),
            _ => continue,
        };
        let Some(path) = path else { continue };
        status.total += 1;
        if status.changed.len() < MAX_CHANGED {
            let path = lossy(&native(&top.join(path)));
            status.changed.push(ChangedFile { path, kind, staged });
        }
    }
    status
}

/// `XY` says what happened between the last commit and the index, and
/// between the index and the file.
fn kind_of(xy: &str) -> &'static str {
    let xy = xy.get(..2).unwrap_or_default();
    if xy.contains('D') {
        "deleted"
    } else if xy.contains('A') {
        "added"
    } else {
        "changed"
    }
}

fn read_header(status: &mut Status, header: &str) {
    match header.split_once(' ') {
        Some(("branch.head", name)) if name != "(detached)" => status.branch = Some(name.into()),
        Some(("branch.upstream", name)) => status.upstream = Some(name.into()),
        // Left out when the upstream is gone.
        Some(("branch.ab", counts)) => {
            let mut counts = counts.split(['+', '-', ' ']).filter_map(|n| n.parse().ok());
            status.ahead = counts.next().unwrap_or(0);
            status.behind = counts.next().unwrap_or(0);
        }
        _ => {}
    }
}

/// The folder of the main worktree, and all worktrees but the one at `top`.
fn worktrees(top: &Path) -> (Option<PathBuf>, Vec<Worktree>) {
    let list = ["worktree", "list", "--porcelain", "-z"];
    // Before git 2.36 there is no `-z`, and paths come as they are as well.
    let listed = match git(top, &list, Patience::For(GIT_WAIT)) {
        Err(Miss::Failed(_)) => {
            git(top, &list[..3], Patience::For(GIT_WAIT)).map(|said| parse_worktrees(&said, b'\n'))
        }
        said => said.map(|said| parse_worktrees(&said, 0)),
    };
    let Ok(listed) = listed else {
        return Default::default();
    };
    let main = listed.first().map(|w| w.path.clone());
    // For a submodule git lists the folder with its history in place of the
    // main worktree.
    let there = |w: &Listed| w.usable && w.path.join(".git").exists() && !same(&w.path, top);
    let others: Vec<Listed> = listed.into_iter().filter(there).collect();
    let until = Instant::now() + WORKTREES_WAIT;
    let count = |path: &Path| {
        let said = status(path, false, Patience::Until(until)).ok()?;
        Some(parse_status(&said, path).total)
    };
    let count = &count;
    let counted = std::thread::scope(|s| {
        let all: Vec<_> = others
            .iter()
            .map(|w| s.spawn(move || count(&w.path)))
            .collect();
        all.into_iter()
            .map(|one| one.join().unwrap_or_default())
            .collect::<Vec<_>>()
    });
    let whole = others
        .into_iter()
        .zip(counted)
        .map(|(w, changed)| Worktree {
            path: lossy(&w.path),
            branch: w.branch,
            changed,
        });
    (main, whole.collect())
}

#[derive(Debug, PartialEq)]
struct Listed {
    path: PathBuf,
    branch: Option<String>,
    /// It has files, and its folder is still there.
    usable: bool,
}

fn parse_worktrees(said: &[u8], end: u8) -> Vec<Listed> {
    let mut all: Vec<Listed> = Vec::new();
    for line in said.split(|b| *b == end) {
        let line = String::from_utf8_lossy(line);
        let (word, rest) = line.split_once(' ').unwrap_or((line.as_ref(), ""));
        match (word, all.last_mut()) {
            ("worktree", _) => {
                let path = native(Path::new(rest));
                all.push(Listed {
                    path,
                    branch: None,
                    usable: true,
                });
            }
            ("branch", Some(w)) => {
                w.branch = Some(rest.strip_prefix("refs/heads/").unwrap_or(rest).into())
            }
            ("bare" | "prunable", Some(w)) => w.usable = false,
            _ => {}
        }
    }
    all
}

/// The page of the repository, from its remote `origin` or the first one.
fn page(top: &Path) -> Option<String> {
    let said = git(top, &["remote", "-v"], Patience::For(GIT_WAIT)).ok()?;
    let said = String::from_utf8_lossy(&said);
    let remotes: Vec<(&str, &str)> = said
        .lines()
        .filter_map(|l| l.split_once('\t'))
        .filter_map(|(name, rest)| Some((name, rest.split_once(" (fetch)")?.0)))
        .collect();
    let origin = remotes
        .iter()
        .find(|(name, _)| *name == "origin")
        .or(remotes.first())?;
    web(origin.1)
}

/// The page for the address of a remote. An address may hold a name, a
/// token or a password. So nothing of it is passed on but a host and a path
/// that look like nothing else, and anything odd has no page.
fn web(address: &str) -> Option<String> {
    let (scheme, rest) = match address.split_once("://") {
        Some((scheme, rest)) => (scheme.to_ascii_lowercase(), rest),
        // `git@host:owner/name`, as ssh takes it.
        None => ("ssh".into(), address),
    };
    let over_web = matches!(scheme.as_str(), "https" | "http");
    if !over_web && !matches!(scheme.as_str(), "ssh" | "git" | "git+ssh" | "ssh+git") {
        return None;
    }
    let (place, path) = if address.contains("://") {
        rest.split_once('/')?
    } else {
        // With a `/` in front it is a folder on that computer.
        rest.split_once(':')
            .filter(|(_, path)| !path.starts_with('/'))?
    };
    let place = place.rsplit('@').next()?;
    let (host, port) = place.split_once(':').unwrap_or((place, ""));
    let host = match host.to_ascii_lowercase().as_str() {
        // Where ssh goes through a firewall.
        "ssh.github.com" => "github.com".to_string(),
        "altssh.gitlab.com" => "gitlab.com".to_string(),
        "altssh.bitbucket.org" => "bitbucket.org".to_string(),
        // Their pages are not where the ssh address says.
        "ssh.dev.azure.com" | "vs-ssh.visualstudio.com" => return None,
        other => other.to_string(),
    };
    let named = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '-');
    if !host.contains('.') || !host.chars().all(named) || !port.chars().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    let path = path.split(['?', '#']).next()?.trim_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let plain = |c: char| c.is_alphanumeric() || matches!(c, '.' | '-' | '_' | '~' | '/' | '+');
    if !path.contains('/') || path.contains("//") || path.contains("..") || !path.chars().all(plain)
    {
        return None;
    }
    // The port is that of the web server only when the address is its own.
    let port = if over_web && !port.is_empty() {
        format!(":{port}")
    } else {
        String::new()
    };
    let scheme = if scheme == "http" { "http" } else { "https" };
    Some(format!("{scheme}://{host}{port}/{path}"))
}

/* ---------- Commits ---------- */

/// A zero is the one character that neither a subject, a name nor a branch
/// can have.
const COMMIT: &str = "--format=%H%x00%ct%x00%an%x00%D%x00%s";

fn commits_of(repos: &[String], limit: usize) -> Result<Vec<Commit>, HostError> {
    let count = format!("--max-count={}", limit.min(MAX_COMMITS));
    let args = [
        "log",
        "--branches",
        "--remotes",
        "-z",
        "--no-show-signature",
        "--decorate=full",
        "--encoding=UTF-8",
        COMMIT,
        count.as_str(),
    ];
    let mut seen = HashSet::new();
    let known = |r: &&String| Path::new(r).is_absolute() && Path::new(r).is_dir();
    let dirs: Vec<&String> = repos
        .iter()
        .filter(known)
        .filter(|r| seen.insert(*r))
        .take(MAX_REPOS)
        .collect();
    let one = |repo: &String| -> Result<Vec<Commit>, HostError> {
        let dir = Path::new(repo);
        let said = git(dir, &args, Patience::For(GIT_WAIT)).map_err(|m| m.at(dir))?;
        Ok(parse_log(&said, repo))
    };
    let one = &one;
    let read = std::thread::scope(|s| {
        let all: Vec<_> = dirs.iter().map(|r| s.spawn(move || one(r))).collect();
        all.into_iter()
            .filter_map(|t| t.join().ok())
            .collect::<Vec<_>>()
    });
    let mut commits = Vec::new();
    let mut wrong = None;
    for one in read {
        match one {
            Ok(some) => commits.extend(some),
            Err(e) => wrong = Some(e),
        }
    }
    // One that cannot be read does not hide the others.
    if let Some(e) = wrong.filter(|_| commits.is_empty()) {
        return Err(e);
    }
    commits.sort_by_key(|c| std::cmp::Reverse(c.at));
    commits.truncate(limit.min(MAX_COMMITS));
    Ok(commits)
}

fn parse_log(said: &[u8], repo: &str) -> Vec<Commit> {
    let fields: Vec<&[u8]> = said.split(|b| *b == 0).collect();
    let text = |field: &[u8]| String::from_utf8_lossy(field).into_owned();
    // The last one is what comes after the last zero.
    let whole = fields.chunks_exact(5);
    whole
        .map(|c| Commit {
            repo: repo.into(),
            hash: text(c[0]),
            at: text(c[1]).parse::<u64>().unwrap_or(0) * 1000,
            author: text(c[2]),
            refs: refs(&text(c[3])),
            subject: text(c[4]),
        })
        .collect()
}

/// The branches, then the tags, among the names git has for a commit. A
/// branch that is where its own copy on a remote is counts once.
fn refs(names: &str) -> Vec<String> {
    let names = names
        .split(", ")
        .map(|n| n.trim_start_matches("HEAD -> ").trim_start_matches("tag: "));
    let names: Vec<&str> = names.collect();
    let under = |folder: &'static str| names.iter().filter_map(move |n| n.strip_prefix(folder));
    let local: Vec<&str> = under("refs/heads/").collect();
    let elsewhere = under("refs/remotes/").filter(|name| {
        let branch = name.split_once('/').map_or(*name, |(_, branch)| branch);
        branch != "HEAD" && !local.contains(&branch)
    });
    local
        .iter()
        .copied()
        .chain(elsewhere)
        .chain(under("refs/tags/"))
        .map(String::from)
        .collect()
}

/* ---------- Pull requests ---------- */

const PULL_FIELDS: &str = "number,title,url,state,isDraft,headRefName,updatedAt,statusCheckRollup";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Told {
    number: u64,
    title: String,
    url: String,
    state: String,
    is_draft: bool,
    head_ref_name: String,
    updated_at: chrono::DateTime<chrono::Utc>,
    status_check_rollup: Option<Vec<Check>>,
}

/// Either a check, with a conclusion once it is done, or only a state.
#[derive(Default, Deserialize)]
#[serde(default)]
struct Check {
    conclusion: Option<String>,
    state: String,
}

fn pulls_of(repo: &Path) -> Result<Vec<Pull>, HostError> {
    if !repo.is_absolute() || !repo.is_dir() {
        return Err(HostError::NotFound { path: lossy(repo) });
    }
    let gh =
        find_in(search_path(), "gh").ok_or_else(|| internal("GitHub's gh is not installed."))?;
    let mut cmd = Command::new(gh);
    cmd.args([
        "pr",
        "list",
        "--state",
        "all",
        "--limit",
        "30",
        "--json",
        PULL_FIELDS,
    ])
    .current_dir(repo)
    .env("PATH", search_path())
    .env("GIT_OPTIONAL_LOCKS", "0")
    .env("GIT_TERMINAL_PROMPT", "0")
    .env("GH_PROMPT_DISABLED", "1")
    .env("GH_NO_UPDATE_NOTIFIER", "1")
    .env("GH_PAGER", "cat")
    .env("NO_COLOR", "1")
    .env_remove("GH_FORCE_TTY");
    for name in GIT_PLACE {
        cmd.env_remove(name);
    }
    match run(cmd, Instant::now() + GH_WAIT) {
        Ok(Some(ran)) if ran.status.success() => parse_pulls(&ran.out),
        Ok(Some(ran)) => Err(internal(why_not(&ran.err))),
        Ok(None) => Err(internal("GitHub took too long to answer.")),
        Err(e) => Err(HostError::at(repo, e)),
    }
}

/// What to tell the user for what gh said. Never its own words: they can
/// have the address of the remote in them. In this order, since gh names its
/// sign-in for more than one of them.
fn why_not(said: &str) -> &'static str {
    const REASONS: [(&str, &str); 14] = [
        ("no git remotes", NO_REMOTE),
        ("known GitHub host", NO_REMOTE),
        ("not a git repository", NO_REMOTE),
        (
            "repo set-default",
            "Say which repository to ask with gh repo set-default first.",
        ),
        (
            "rate limit",
            "GitHub takes no more questions for now. Try again in a while.",
        ),
        (
            "Could not resolve to a Repository",
            "GitHub has no such repository, or your account may not see it.",
        ),
        (
            "SAML",
            "This organization wants you to sign in again with gh auth refresh.",
        ),
        ("gh auth login", SIGN_IN),
        ("HTTP 401", SIGN_IN),
        ("error connecting", NO_NETWORK),
        ("dial tcp", NO_NETWORK),
        ("no such host", NO_NETWORK),
        ("timeout", NO_NETWORK),
        ("connection re", NO_NETWORK),
    ];
    const NO_REMOTE: &str = "This repository has no remote on GitHub.";
    const SIGN_IN: &str = "Sign in with gh auth login first.";
    const NO_NETWORK: &str = "GitHub could not be reached. Check the network.";
    let known = REASONS.iter().find(|(says, _)| said.contains(says));
    known.map_or(
        "gh could not list the pull requests. Try gh pr list in a terminal.",
        |(_, why)| why,
    )
}

fn parse_pulls(said: &[u8]) -> Result<Vec<Pull>, HostError> {
    let told: Vec<Told> = serde_json::from_slice(said)
        .map_err(|e| internal(format!("gh answered with something else: {e}")))?;
    let pull = |t: Told| Pull {
        number: t.number,
        title: t.title,
        url: t.url,
        state: match t.state.as_str() {
            "MERGED" => "merged",
            "CLOSED" => "closed",
            _ if t.is_draft => "draft",
            _ => "open",
        },
        branch: t.head_ref_name,
        updated: t.updated_at.timestamp_millis().try_into().unwrap_or(0),
        checks: checks(&t.status_check_rollup.unwrap_or_default()),
    };
    Ok(told.into_iter().map(pull).collect())
}

/// One word for all of them, by the rules of `gh pr checks`.
fn checks(all: &[Check]) -> &'static str {
    let one = |c: &Check| match c
        .conclusion
        .as_deref()
        .filter(|w| !w.is_empty())
        .unwrap_or(&c.state)
    {
        "SUCCESS" | "NEUTRAL" | "SKIPPED" => "passing",
        "FAILURE" | "ERROR" | "CANCELLED" | "TIMED_OUT" | "ACTION_REQUIRED" | "STARTUP_FAILURE" => {
            "failing"
        }
        _ => "running",
    };
    let has = |word: &&str| all.iter().any(|c| one(c) == *word);
    ["failing", "running", "passing"]
        .into_iter()
        .find(has)
        .unwrap_or("none")
}

/* ---------- Commands ---------- */

#[tauri::command]
pub async fn console_repos(root: String) -> Result<Vec<Repo>, HostError> {
    blocking(move || repos_of(Path::new(&root))).await
}

#[tauri::command]
pub async fn console_commits(repos: Vec<String>, limit: usize) -> Result<Vec<Commit>, HostError> {
    blocking(move || commits_of(&repos, limit)).await
}

#[tauri::command]
pub async fn console_pulls(repo: String) -> Result<Vec<Pull>, HostError> {
    blocking(move || pulls_of(Path::new(&repo))).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const TOP: &str = if cfg!(windows) { r"C:\p" } else { "/p" };

    fn status_of(lines: &[&str]) -> Status {
        parse_status(format!("{}\0", lines.join("\0")).as_bytes(), Path::new(TOP))
    }

    fn at(rel: &str) -> String {
        lossy(&native(&Path::new(TOP).join(rel)))
    }

    #[test]
    fn a_status_is_read_whatever_the_files_are_called() {
        let h = "1111111111111111111111111111111111111111";
        let s = status_of(&[
            "# branch.oid 1111",
            "# branch.head feature/x y",
            "# branch.upstream origin/feature/x",
            "# branch.ab +12 -3",
            &format!("1 .M N... 100644 100644 100644 {h} {h} a file with spaces.md"),
            &format!("1 M. N... 100644 100644 100644 {h} {h} staged.md"),
            &format!("1 MM N... 100644 100644 100644 {h} {h} both.md"),
            &format!("1 A. N... 000000 100644 100644 {h} {h} Übersicht/日本.md"),
            &format!("1 .D N... 100644 100644 000000 {h} {h} gone"),
            &format!("2 R. N... 100644 100644 100644 {h} {h} R100 new name.md"),
            "old name.md",
            &format!("2 C. N... 100644 100644 100644 {h} {h} C75 copy.md"),
            "1 .M looks like an entry",
            &format!("u UU N... 100644 100644 100644 100644 {h} {h} {h} torn apart.md"),
            "? new folder/",
            "! ignored",
        ]);
        assert_eq!(
            (s.branch.as_deref(), s.upstream.as_deref()),
            (Some("feature/x y"), Some("origin/feature/x"))
        );
        assert_eq!((s.ahead, s.behind, s.total), (12, 3, 9));
        let got: Vec<_> = s
            .changed
            .iter()
            .map(|c| (c.path.clone(), c.kind, c.staged))
            .collect();
        let want = [
            ("a file with spaces.md", "changed", false),
            ("staged.md", "changed", true),
            ("both.md", "changed", true),
            ("Übersicht/日本.md", "added", true),
            ("gone", "deleted", false),
            ("new name.md", "renamed", true),
            ("copy.md", "added", true),
            ("torn apart.md", "conflict", false),
            ("new folder", "untracked", false),
        ];
        assert_eq!(got, want.map(|(p, k, s)| (at(p), k, s)));
    }

    #[test]
    fn a_branch_can_have_no_name_and_no_upstream() {
        let s = status_of(&["# branch.oid 1111", "# branch.head (detached)"]);
        assert_eq!(s, Status::default());
        let gone = status_of(&["# branch.head main", "# branch.upstream origin/main"]);
        assert_eq!(
            (gone.upstream.as_deref(), gone.ahead, gone.behind),
            (Some("origin/main"), 0, 0)
        );
        let unknown = status_of(&["# branch.upstream origin/main", "# branch.ab +? -?"]);
        assert_eq!((unknown.ahead, unknown.behind), (0, 0));
        assert_eq!(parse_status(b"", Path::new(TOP)), Status::default());
    }

    #[test]
    fn a_long_list_is_cut_and_counted_whole() {
        let lines: Vec<String> = (0..MAX_CHANGED + 50).map(|i| format!("? {i}")).collect();
        let lines: Vec<&str> = lines.iter().map(String::as_str).collect();
        let s = status_of(&lines);
        assert_eq!(
            (s.changed.len(), s.total),
            (MAX_CHANGED, MAX_CHANGED as u64 + 50)
        );
    }

    #[test]
    fn an_address_gives_a_page_and_nothing_secret() {
        for (address, page) in [
            (
                "git@github.com:owner/name.git",
                "https://github.com/owner/name",
            ),
            ("github.com:owner/name", "https://github.com/owner/name"),
            (
                "ssh://git@github.com/owner/name.git",
                "https://github.com/owner/name",
            ),
            (
                "ssh://git@ssh.github.com:443/owner/name.git",
                "https://github.com/owner/name",
            ),
            (
                "https://github.com/owner/name.git",
                "https://github.com/owner/name",
            ),
            (
                "https://github.com/owner/name/",
                "https://github.com/owner/name",
            ),
            (
                "https://jane@bitbucket.org/owner/na.me.git",
                "https://bitbucket.org/owner/na.me",
            ),
            (
                "https://jane:s3cret@gitlab.com/group/sub/name.git",
                "https://gitlab.com/group/sub/name",
            ),
            (
                "https://x-access-token:s3cret@github.com/owner/name.git",
                "https://github.com/owner/name",
            ),
            (
                "https://s3cret@codeberg.org/owner/name",
                "https://codeberg.org/owner/name",
            ),
            (
                "https://jane:s3@cret@codeberg.org/owner/name",
                "https://codeberg.org/owner/name",
            ),
            (
                "https://github.com/owner/name.git?token=s3cret#s3cret",
                "https://github.com/owner/name",
            ),
            (
                "http://git.example.org:8080/owner/name",
                "http://git.example.org:8080/owner/name",
            ),
            (
                "ssh://git@git.example.org:2222/owner/name",
                "https://git.example.org/owner/name",
            ),
            ("git@git.sr.ht:~owner/name", "https://git.sr.ht/~owner/name"),
        ] {
            assert_eq!(web(address).as_deref(), Some(page), "{address}");
        }
        for address in [
            "/srv/git/name.git",
            "../name",
            "file:///srv/git/name.git",
            r"C:\git\name",
            "C:/git/name",
            "",
            "git@work:owner/name.git",
            "me@example.org:/srv/git/name.git",
            "https://github.com",
            "https://github.com/",
            "https://jane.doe:s3/cret@github.com/owner/name",
            "https://jane.doe:12/cret@github.com/owner/name",
            "jane.doe:s3cret@github.com:owner/name",
            "git@ssh.dev.azure.com:v3/org/project/name",
            "https://github.com/owner/na me",
            "https://github.com/../name",
            "ext::sh -c evil",
            "javascript://github.com/a/b",
        ] {
            assert_eq!(web(address), None, "{address}");
        }
    }

    #[test]
    fn a_commit_can_be_called_anything() {
        let odd = "tab\there, \u{1f} | %x00 HEAD -> \"quoted\" ✓ 日本";
        let said = format!(
            "aa\x001700000000\x00Zoë O'Hara\x00HEAD -> refs/heads/main, tag: refs/tags/v1, tag: refs/tags/a,b, \
             refs/remotes/origin/main, refs/remotes/origin/HEAD, refs/remotes/origin/fix/x, refs/stash, grafted\x00{odd}\x00\
             bb\x001600000000\x00\x00\x00\x00\
             cc\x001500000000\x00A\x00HEAD, refs/remotes/origin/main\x00three\x00"
        );
        let commits = parse_log(said.as_bytes(), "/r");
        assert_eq!(commits.len(), 3);
        assert_eq!(
            (commits[0].subject.as_str(), commits[0].author.as_str()),
            (odd, "Zoë O'Hara")
        );
        assert_eq!(commits[0].at, 1_700_000_000_000);
        assert_eq!(commits[0].refs, ["main", "origin/fix/x", "v1", "a,b"]);
        assert_eq!(
            (commits[1].hash.as_str(), commits[1].subject.as_str()),
            ("bb", "")
        );
        assert!(commits[1].refs.is_empty());
        assert_eq!(commits[2].refs, ["origin/main"]);
    }

    /// An empty folder of its own, by the path that git gives it.
    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("spark-repos-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir.canonicalize().unwrap()
    }

    /// What the test itself does with git, as nobody in particular.
    fn sh(dir: &Path, args: &[&str]) -> bool {
        let mut cmd = Command::new("git");
        cmd.args([
            "-c",
            "user.name=Zoë",
            "-c",
            "user.email=z@example.org",
            "-c",
            "commit.gpgsign=false",
        ])
        .args(args)
        .current_dir(dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
        for name in GIT_PLACE {
            cmd.env_remove(name);
        }
        cmd.status().unwrap().success()
    }

    fn start(dir: &Path) {
        fs::create_dir_all(dir).unwrap();
        assert!(sh(dir, &["init", "--quiet"]));
        assert!(sh(dir, &["checkout", "--quiet", "-b", "main"]));
        fs::write(dir.join("a.md"), "one\ntwo\nthree\n").unwrap();
        fs::write(dir.join("b.md"), "alpha\nbeta\ngamma\n").unwrap();
        assert!(sh(dir, &["add", "."]) && sh(dir, &["commit", "--quiet", "-m", "first"]));
    }

    fn brief(repo: &Repo) -> Vec<(String, &'static str, bool)> {
        let root = Path::new(&repo.root);
        let rel = |c: &ChangedFile| lossy(Path::new(&c.path).strip_prefix(root).unwrap());
        repo.changed
            .iter()
            .map(|c| (rel(c), c.kind, c.staged))
            .collect()
    }

    #[test]
    fn a_real_repository_and_its_worktree() {
        let dir = scratch("real");
        let repo = dir.join("my repo");
        start(&repo);
        assert!(sh(
            &repo,
            &["remote", "add", "zebra", "https://github.com/other/one.git"]
        ));
        assert!(sh(
            &repo,
            &[
                "remote",
                "add",
                "origin",
                "https://jane:s3cret@github.com/owner/name.git"
            ]
        ));
        assert!(sh(
            &repo,
            &[
                "worktree",
                "add",
                "--quiet",
                "-b",
                "side/way",
                "../side way"
            ]
        ));
        let side = dir.join("side way");
        fs::write(repo.join("a.md"), "changed").unwrap();
        assert!(sh(&repo, &["mv", "b.md", "ü ber.md"]));
        fs::create_dir(repo.join("sub")).unwrap();
        fs::write(repo.join("sub/new.md"), "new").unwrap();
        fs::write(side.join("extra"), "new").unwrap();

        let found = repos_of(&repo.join("sub")).unwrap();
        assert_eq!(found.len(), 1);
        let one = &found[0];
        assert_eq!(
            (one.root.as_str(), one.name.as_str()),
            (lossy(&repo).as_str(), "my repo")
        );
        assert_eq!(
            (one.branch.as_deref(), one.upstream.as_deref()),
            (Some("main"), None)
        );
        let want = [
            ("a.md", "changed", false),
            ("ü ber.md", "renamed", true),
            ("sub", "untracked", false),
        ];
        assert_eq!(brief(one), want.map(|(p, k, s)| (p.to_string(), k, s)));
        assert_eq!(one.total, 3);
        assert_eq!(one.web.as_deref(), Some("https://github.com/owner/name"));
        assert_eq!(one.worktrees.len(), 1);
        assert_eq!(
            (
                one.worktrees[0].path.as_str(),
                one.worktrees[0].branch.as_deref()
            ),
            (lossy(&side).as_str(), Some("side/way"))
        );
        // Nothing when the computer was too busy to count them in time.
        assert!(matches!(one.worktrees[0].changed, Some(1) | None));

        let other = &repos_of(&side).unwrap()[0];
        assert_eq!(
            (other.root.as_str(), other.total),
            (lossy(&side).as_str(), 1)
        );
        assert_eq!(other.worktrees[0].path, lossy(&repo));

        // Both are in the folder above, and are one repository.
        let above = repos_of(&dir).unwrap();
        assert_eq!(above.len(), 1);
        assert_eq!(
            (above[0].root.as_str(), above[0].worktrees.len()),
            (lossy(&repo).as_str(), 1)
        );

        // A worktree whose folder is gone is not one any more.
        fs::remove_dir_all(&side).unwrap();
        assert!(repos_of(&repo).unwrap()[0].worktrees.is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    /// git keeps the history of a submodule in the repository around it, and
    /// calls that folder a worktree.
    #[test]
    fn a_submodule_has_no_worktree_but_its_own() {
        let dir = scratch("inside");
        start(&dir.join("lib"));
        start(&dir.join("app"));
        let add = ["submodule", "--quiet", "add", "../lib", "lib"];
        let add = [&["-c", "protocol.file.allow=always"][..], &add].concat();
        assert!(sh(&dir.join("app"), &add));
        let inside = dir.join("app/lib");
        assert!(sh(
            &inside,
            &["worktree", "add", "--quiet", "-b", "side", "../../side"]
        ));
        let repo = &repos_of(&inside).unwrap()[0];
        assert_eq!(repo.root, lossy(&inside));
        let paths: Vec<&str> = repo.worktrees.iter().map(|w| w.path.as_str()).collect();
        assert_eq!(paths, [lossy(&dir.join("side"))]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_conflict_and_a_detached_head() {
        let dir = scratch("torn");
        start(&dir);
        assert!(sh(&dir, &["checkout", "--quiet", "-b", "other"]));
        fs::write(dir.join("a.md"), "theirs").unwrap();
        assert!(sh(&dir, &["commit", "--quiet", "-am", "theirs"]));
        assert!(sh(&dir, &["checkout", "--quiet", "main"]));
        fs::write(dir.join("a.md"), "ours").unwrap();
        assert!(sh(&dir, &["commit", "--quiet", "-am", "ours"]));
        assert!(!sh(&dir, &["merge", "other"]));
        assert_eq!(
            brief(&repos_of(&dir).unwrap()[0]),
            [("a.md".to_string(), "conflict", false)]
        );

        assert!(sh(&dir, &["merge", "--abort"]) && sh(&dir, &["checkout", "--quiet", "--detach"]));
        let repo = &repos_of(&dir).unwrap()[0];
        assert_eq!((repo.branch.as_deref(), repo.total), (None, 0));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn repositories_are_looked_for_two_levels_down() {
        let dir = scratch("below");
        for at in [
            "Zeta",
            "alpha",
            "group/inner",
            "group/more/too deep",
            ".hidden",
            "node_modules/dep",
            "group/target",
        ] {
            let at = dir.join(at);
            fs::create_dir_all(&at).unwrap();
            assert!(sh(&at, &["init", "--quiet"]));
        }
        // It says it is one, and is not.
        fs::create_dir_all(dir.join("broken/.git")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.join("alpha"), dir.join("link")).unwrap();
        let names: Vec<String> = repos_of(&dir)
            .unwrap()
            .into_iter()
            .map(|r| r.name)
            .collect();
        assert_eq!(names, ["alpha", "inner", "Zeta"]);
        // One that cannot be read says why, unless there are others.
        fs::write(dir.join("group/inner/.git/config"), "[broken").unwrap();
        assert_eq!(repos_of(&dir).unwrap().len(), 2);
        fs::remove_dir_all(dir.join("group/more")).unwrap();
        assert!(matches!(
            repos_of(&dir.join("group")),
            Err(HostError::Internal { .. })
        ));
        assert!(repos_of(&dir.join("broken")).unwrap().is_empty());
        assert!(matches!(
            repos_of(&dir.join("not there")),
            Err(HostError::NotFound { .. })
        ));
        let _ = fs::remove_dir_all(dir);
    }

    /// A folder that was downloaded can bring a config of its own.
    #[cfg(unix)]
    #[test]
    fn asking_runs_no_program_that_the_repository_names() {
        let dir = scratch("trap");
        start(&dir);
        let ran = dir.with_extension("ran");
        let trap = format!("touch '{}'; false", ran.display());
        for key in ["core.fsmonitor", "core.pager", "gpg.program"] {
            assert!(sh(&dir, &["config", key, &trap]));
        }
        assert!(sh(&dir, &["config", "log.showSignature", "true"]));
        // One of them has a name that is hard to turn off.
        for (i, name) in ["plain", "a=b.c", "long"].iter().enumerate() {
            let how = if *name == "long" { "process" } else { "clean" };
            assert!(sh(
                &dir,
                &["config", &format!("filter.{name}.{how}"), &trap]
            ));
            assert!(sh(
                &dir,
                &["config", &format!("filter.{name}.required"), "true"]
            ));
            fs::write(dir.join(format!("{i}.txt")), "one\n").unwrap();
        }
        assert!(sh(&dir, &["add", "."]) && sh(&dir, &["commit", "-m", "Filtered"]));
        let attributes = "0.txt filter=plain\n1.txt filter=a=b.c\n2.txt filter=long\n";
        fs::write(dir.join(".git/info/attributes"), attributes).unwrap();
        // The same words again, so only a look inside tells that nothing changed.
        let later = std::time::SystemTime::now() + Duration::from_secs(60);
        for i in 0..3 {
            let file = fs::File::options()
                .append(true)
                .open(dir.join(format!("{i}.txt")));
            file.unwrap().set_modified(later).unwrap();
        }
        // Getting here ran some of them already.
        let _ = fs::remove_file(&ran);
        assert_eq!(repos_of(&dir).unwrap()[0].total, 0);
        assert_eq!(commits_of(&[lossy(&dir)], 5).unwrap().len(), 2);
        let caught = ran.exists();
        // The filters are a trap: git by itself walks into it.
        sh(&dir, &["-c", "core.fsmonitor=false", "status"]);
        let trapped = ran.exists();
        let _ = (fs::remove_file(ran), fs::remove_dir_all(dir));
        assert_eq!((caught, trapped), (false, true));
    }

    #[test]
    fn commits_of_all_repositories_come_by_time() {
        let dir = scratch("log");
        let (one, two, empty) = (dir.join("one"), dir.join("two"), dir.join("empty"));
        let commit = |at: &Path, when: u64, subject: &str| {
            let mut cmd = Command::new("git");
            cmd.args([
                "-c",
                "user.name=Zoë",
                "-c",
                "user.email=z@example.org",
                "-c",
                "commit.gpgsign=false",
            ])
            .args([
                "commit",
                "--quiet",
                "--allow-empty",
                "--allow-empty-message",
                "-m",
                subject,
            ])
            .current_dir(at)
            .env("GIT_COMMITTER_DATE", format!("{when} +0300"));
            assert!(cmd.status().unwrap().success());
        };
        for at in [&one, &two, &empty] {
            fs::create_dir_all(at).unwrap();
            assert!(sh(at, &["init", "--quiet"]) && sh(at, &["checkout", "--quiet", "-b", "main"]));
        }
        commit(&one, 1_700_000_000, "--one \u{1f}, HEAD -> x\n\nand a body");
        commit(&two, 1_700_000_100, "");
        commit(&one, 1_700_000_200, "drei „Anführung“");
        assert!(sh(&one, &["tag", "v1"]) && sh(&one, &["checkout", "--quiet", "--detach"]));

        let marker = dir.join("written");
        let trap = format!("--output={}", marker.display());
        let asked = [
            lossy(&one),
            trap,
            "-h".into(),
            "one".into(),
            lossy(&empty),
            lossy(&two),
            lossy(&one),
            lossy(&dir.join("gone")),
        ];
        let commits = commits_of(&asked, 200).unwrap();
        let told: Vec<_> = commits
            .iter()
            .map(|c| (c.repo.clone(), c.subject.as_str(), c.at))
            .collect();
        assert_eq!(
            told,
            [
                (lossy(&one), "drei „Anführung“", 1_700_000_200_000),
                (lossy(&two), "", 1_700_000_100_000),
                (lossy(&one), "--one \u{1f}, HEAD -> x", 1_700_000_000_000),
            ]
        );
        assert_eq!(
            (commits[0].author.as_str(), commits[0].hash.len()),
            ("Zoë", 40)
        );
        assert_eq!(commits[0].refs, ["main", "v1"]);
        assert_eq!(commits_of(&asked, 1).unwrap().len(), 1);
        assert!(commits_of(&asked, 0).unwrap().is_empty());
        assert!(!marker.exists());
        // Alone it says why, and beside others it is left out.
        assert!(matches!(
            commits_of(&[lossy(&dir)], 5),
            Err(HostError::Internal { .. })
        ));
        assert_eq!(commits_of(&[lossy(&dir), lossy(&two)], 5).unwrap().len(), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(unix)]
    #[test]
    fn what_says_too_much_is_ended() {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "yes & wait"]);
        assert!(run(cmd, Instant::now() + Duration::from_secs(60)).is_err());
    }

    #[test]
    fn what_takes_too_long_is_ended() {
        let started = Instant::now();
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "echo some; sleep 1000 & wait"]);
        assert!(run(cmd, started + Duration::from_millis(300))
            .unwrap()
            .is_none());
        assert!(started.elapsed() < Duration::from_secs(60));
    }

    #[test]
    fn pull_requests_are_put_in_one_word_each() {
        let said = br#"[
            {"number":3,"title":"Drei \u201edrei\u201c","url":"https://github.com/o/n/pull/3","state":"OPEN","isDraft":true,
             "headRefName":"fix/x","updatedAt":"2026-01-02T03:04:05Z","statusCheckRollup":[
               {"__typename":"CheckRun","status":"COMPLETED","conclusion":"SUCCESS"},
               {"__typename":"CheckRun","status":"IN_PROGRESS","conclusion":""}]},
            {"number":2,"title":"","url":"","state":"MERGED","isDraft":true,"headRefName":"","updatedAt":"2026-01-02T03:04:05Z",
             "statusCheckRollup":[{"__typename":"StatusContext","state":"PENDING"},{"__typename":"StatusContext","state":"ERROR"}]},
            {"number":1,"title":"","url":"","state":"CLOSED","isDraft":false,"headRefName":"","updatedAt":"2026-01-02T03:04:05Z",
             "statusCheckRollup":[{"__typename":"CheckRun","status":"COMPLETED","conclusion":"SKIPPED"}]},
            {"number":0,"title":"","url":"","state":"OPEN","isDraft":false,"headRefName":"","updatedAt":"2026-01-02T03:04:05Z",
             "statusCheckRollup":null}]"#;
        let pulls = parse_pulls(said).unwrap();
        let brief: Vec<_> = pulls.iter().map(|p| (p.state, p.checks)).collect();
        assert_eq!(
            brief,
            [
                ("draft", "running"),
                ("merged", "failing"),
                ("closed", "passing"),
                ("open", "none")
            ]
        );
        assert_eq!(
            (pulls[0].title.as_str(), pulls[0].branch.as_str()),
            ("Drei „drei“", "fix/x")
        );
        assert_eq!(pulls[0].updated, 1_767_323_045_000);
        assert!(parse_pulls(b"oops").is_err());
    }

    /// As gh 2.86 says it.
    #[test]
    fn what_gh_says_is_put_in_plain_words() {
        for (said, words) in [
            ("no git remotes found", "no remote on GitHub"),
            (
                "none of the git remotes configured for this repository point to a known GitHub host. To tell gh about \
                 a new GitHub host, please use `gh auth login`",
                "no remote on GitHub",
            ),
            ("failed to run git: fatal: not a git repository (or any of the parent directories): .git", "no remote on GitHub"),
            ("To get started with GitHub CLI, please run:  gh auth login", "Sign in with gh auth login first."),
            (
                "Post \"https://api.github.com/graphql\": dial tcp: lookup api.github.com: no such host",
                "could not be reached",
            ),
            ("cannot use https://jane:s3cret@github.com/o/n.git", "Try gh pr list in a terminal"),
        ] {
            let told = why_not(said);
            assert!(told.contains(words) && !told.contains("s3cret"), "{said}: {told}");
        }
    }
}
