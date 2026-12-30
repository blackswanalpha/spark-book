//! Places where shells and coding agents run: this computer, and machines
//! reached over SSH (Settings, Environments).
//!
//! The check signs in once with the user's own `ssh`, asks which system and
//! which agents are there, and leaves. It never asks a question, and it
//! accepts a new host key only if the user's own ssh config does. Both are for
//! the terminal, where the user sees them.

use std::io::{self, Read};
use std::path::Path;
use std::process::{Command, ExitStatus, Stdio};
use std::sync::mpsc::{channel, Receiver};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::Manager as _;

use crate::agent::{end_group, find_in, quiet, search_path, tail, KNOWN};
use crate::{blocking, read_bounded, HostError};

/// For the connection, in seconds, and for the whole check.
const CONNECT_WAIT: u32 = 10;
const CHECK_WAIT: Duration = Duration::from_secs(20);
/// What was said is read this long after ssh has gone: something it started
/// may hold the pipes open for good.
const DRAIN_WAIT: Duration = Duration::from_millis(500);
const MAX_CONFIG: u64 = 1 << 20;
const MAX_SAID: usize = 200;

/* ---------- This computer ---------- */

#[derive(Serialize)]
pub struct Local {
    name: String,
    os: String,
}

fn pretty_name(os_release: &str) -> Option<String> {
    let name = os_release
        .lines()
        .find_map(|l| l.strip_prefix("PRETTY_NAME="))?;
    let name = name.trim().trim_matches(['"', '\'']);
    (!name.is_empty()).then(|| name.to_string())
}

fn os_name() -> String {
    let file = std::fs::read_to_string("/etc/os-release").unwrap_or_default();
    pretty_name(&file).unwrap_or_else(|| {
        let name = match tauri_plugin_os::platform() {
            "macos" => "macOS",
            "windows" => "Windows",
            other => other,
        };
        format!("{name} {}", tauri_plugin_os::version())
    })
}

#[tauri::command]
pub async fn env_local() -> Result<Local, HostError> {
    blocking(|| {
        Ok(Local {
            name: tauri_plugin_os::hostname(),
            os: os_name(),
        })
    })
    .await
}

/* ---------- What may reach ssh ---------- */

/// Letters, digits and `also`. Nothing that ssh takes for an option. The same
/// rule is in src/shell/ssh.ts, where the user is told about it.
fn plain(text: &str, also: &str) -> bool {
    let known = |c: char| c.is_ascii_alphanumeric() || also.contains(c);
    (1..=255).contains(&text.len()) && !text.starts_with('-') && text.chars().all(known)
}

fn valid_host(host: &str) -> bool {
    plain(host, ".-_:")
}

fn valid_user(user: &str) -> bool {
    plain(user, ".-_")
}

/* ---------- Hosts to suggest ---------- */

/// The names in the `Host` lines of an ssh config. Patterns (`*`, `?`, `!`)
/// fail the test for a host, like anything else that is not a name.
fn aliases(config: &str) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    for line in config.lines() {
        let split = |c: char| c.is_whitespace() || c == '=';
        let Some((key, names)) = line.trim().split_once(split) else {
            continue;
        };
        if !key.eq_ignore_ascii_case("host") {
            continue;
        }
        let names = names.trim_start_matches(split).split_whitespace();
        for name in names.take_while(|n| !n.starts_with('#')) {
            let name = name.trim_matches('"');
            if valid_host(name) && !found.iter().any(|f| f == name) {
                found.push(name.to_string());
            }
        }
    }
    found
}

fn hosts_in(config: &Path) -> Result<Vec<String>, HostError> {
    match read_bounded(&config.to_string_lossy(), MAX_CONFIG) {
        Ok(bytes) => Ok(aliases(&String::from_utf8_lossy(&bytes))),
        Err(HostError::NotFound { .. }) => Ok(Vec::new()),
        Err(e) => Err(e),
    }
}

/// The hosts named in the user's ssh config.
#[tauri::command]
pub async fn env_hosts(app: tauri::AppHandle) -> Result<Vec<String>, HostError> {
    let home = app.path().home_dir().map_err(|e| HostError::Internal {
        message: e.to_string(),
    })?;
    blocking(move || hosts_in(&home.join(".ssh").join("config"))).await
}

/* ---------- The check ---------- */

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Why {
    NoSsh,
    ChangedKey,
    UnknownKey,
    SignIn,
    NoName,
    Refused,
    NoRoute,
    Slow,
    NoShell,
    Other,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Checked {
    Connected {
        os: String,
        /// Nothing when its shell did not get as far as answering.
        agents: Option<Vec<String>>,
    },
    Failed {
        why: Why,
        /// The last thing ssh said.
        said: String,
    },
}

const MARK: &str = "__spark_env__";

/// What runs on the machine. The sign-in shell there may be any, so this is
/// one `sh` command with neither a single quote nor a backslash in it. The
/// agents are looked for from the user's own shell with its startup files
/// read, which is how src/shell/ssh.ts starts them.
fn probe() -> String {
    let look = KNOWN.map(|a| format!("command -v {a} >/dev/null && echo {MARK}:{a}"));
    let look = look.join("; ");
    format!(
        "sh -c '\
         echo {MARK}; \
         if [ -r /etc/os-release ]; then . /etc/os-release; fi; \
         if command -v sw_vers >/dev/null; then PRETTY_NAME=\"macOS $(sw_vers -productVersion)\"; fi; \
         echo \"${{PRETTY_NAME:-$(uname -sr)}}\"; \
         \"${{SHELL:-sh}}\" -lic \"{look}\" 2>/dev/null </dev/null | grep ^{MARK}:; \
         echo {MARK}:done'"
    )
}

fn ssh_args(host: &str, user: Option<&str>, port: Option<u16>) -> Result<Vec<String>, HostError> {
    if !valid_host(host) || !user.is_none_or(valid_user) || port == Some(0) {
        return Err(HostError::Internal {
            message: "not an address for ssh".into(),
        });
    }
    let mut args: Vec<String> = ["-T", "-a", "-x"].map(String::from).into();
    for option in [
        "BatchMode=yes",
        &format!("ConnectTimeout={CONNECT_WAIT}"),
        "ConnectionAttempts=1",
        "LogLevel=ERROR",
        // From here on: what a config may ask for that a check must not do.
        "ClearAllForwardings=yes",
        "ControlMaster=no",
        "RemoteCommand=none",
    ] {
        args.extend(["-o".into(), option.into()]);
    }
    if let Some(port) = port {
        args.extend(["-p".into(), port.to_string()]);
    }
    let to = user.map_or(host.to_string(), |u| format!("{u}@{host}"));
    args.extend(["--".into(), to, probe()]);
    Ok(args)
}

struct Ran {
    /// Nothing when it took too long and was ended.
    status: Option<ExitStatus>,
    out: String,
    err: String,
}

fn listen(from: Option<impl Read + Send + 'static>) -> Receiver<String> {
    let (tx, rx) = channel();
    if let Some(from) = from {
        std::thread::spawn(move || tx.send(tail(from)));
    }
    rx
}

/// Run `cmd` to its end. After `at_most` it goes, with all it started.
fn run(mut cmd: Command, at_most: Duration) -> io::Result<Ran> {
    let end = Instant::now() + at_most;
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    quiet(&mut cmd);
    let mut child = cmd.spawn()?;
    let out = listen(child.stdout.take());
    let err = listen(child.stderr.take());
    let mut status = child.try_wait()?;
    while status.is_none() && Instant::now() < end {
        std::thread::sleep(Duration::from_millis(20));
        status = child.try_wait()?;
    }
    if status.is_none() {
        end_group(child.id(), true);
        child.wait()?;
    }
    let said = |from: Receiver<String>| from.recv_timeout(DRAIN_WAIT).unwrap_or_default();
    Ok(Ran {
        status,
        out: said(out),
        err: said(err),
    })
}

/// Without what would move the cursor or never end.
fn shown(line: &str) -> String {
    let line = line.trim().chars().filter(|c| !c.is_control());
    line.take(MAX_SAID).collect()
}

/// The answer of `probe`, if it ran.
fn answer(out: &str) -> Option<Checked> {
    let mut lines = out.lines().map(str::trim).skip_while(|l| *l != MARK);
    lines.next()?;
    let os = shown(lines.next().unwrap_or_default());
    let told: Vec<&str> = lines
        .filter_map(|l| l.strip_prefix(MARK)?.strip_prefix(':'))
        .collect();
    let there = KNOWN.iter().filter(|a| told.contains(a));
    let agents = told
        .contains(&"done")
        .then(|| there.map(|a| a.to_string()).collect());
    Some(Checked::Connected { os, agents })
}

/// Why ssh gave up. A changed key also fails the verification, so it is first.
const REASONS: [(&str, Why); 11] = [
    ("IDENTIFICATION HAS CHANGED", Why::ChangedKey),
    ("Host key verification failed", Why::UnknownKey),
    ("host key is known for", Why::UnknownKey),
    ("Could not resolve hostname", Why::NoName),
    ("Connection refused", Why::Refused),
    ("No route to host", Why::NoRoute),
    ("Network is unreachable", Why::NoRoute),
    ("Permission denied (", Why::SignIn),
    ("Too many authentication failures", Why::SignIn),
    ("timed out", Why::Slow),
    ("Timeout, server", Why::Slow),
];

fn verdict(ran: &Ran) -> Checked {
    if let Some(answer) = answer(&ran.out) {
        return answer;
    }
    let why = match ran.status.map(|s| s.code()) {
        None => Why::Slow,
        // ssh's own. Any other comes from the machine, so it was reached.
        Some(Some(255)) => {
            let known = REASONS.iter().find(|(says, _)| ran.err.contains(says));
            known.map_or(Why::Other, |(_, why)| *why)
        }
        Some(_) => Why::NoShell,
    };
    let last = ran.err.lines().rev().find(|l| !l.trim().is_empty());
    Checked::Failed {
        why,
        said: shown(last.unwrap_or_default()),
    }
}

/// Sign in to a machine once and see what is there.
#[tauri::command]
pub async fn env_check(
    host: String,
    user: Option<String>,
    port: Option<u16>,
) -> Result<Checked, HostError> {
    blocking(move || {
        let args = ssh_args(&host, user.as_deref(), port)?;
        let Some(ssh) = find_in(search_path(), "ssh") else {
            return Ok(Checked::Failed {
                why: Why::NoSsh,
                said: String::new(),
            });
        };
        let mut cmd = Command::new(&ssh);
        cmd.args(args).env("PATH", search_path());
        let ran = run(cmd, CHECK_WAIT).map_err(|e| HostError::at(&ssh, e))?;
        Ok(verdict(&ran))
    })
    .await
}

/* ---------- Tests ---------- */

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_config_gives_its_names_and_no_patterns() {
        let config = "\
# Host commented
Host build
  HostName build.example.com
  User dev
host=lab \"quoted\"   # the lab
HOST = gpu-1\tgpu-2
Host *.example.com web? !bastion bastion
Host -oProxyCommand=x a;b $(x) build
HostName not-a-host-line
Match host other
Host *
";
        assert_eq!(
            aliases(config),
            ["build", "lab", "quoted", "gpu-1", "gpu-2", "bastion"]
        );
        assert_eq!(aliases("Host a\r\nHost b\r\n"), ["a", "b"]);
        assert!(aliases("Host\n\nHost \n=\n").is_empty());
    }

    #[test]
    fn no_config_is_no_hosts() {
        let none = std::env::temp_dir().join("spark-no-such-config");
        assert!(hosts_in(&none).unwrap().is_empty());
    }

    #[test]
    fn only_an_address_reaches_ssh() {
        for bad in [
            "",
            "-oProxyCommand=x",
            "a;b",
            "$(x)",
            "`x`",
            "a b",
            "a\nb",
            "a\n",
            "'a'",
            "\"a\"",
            "a/b",
            "a@b",
            "é",
        ] {
            assert!(ssh_args(bad, None, None).is_err(), "host {bad:?}");
            assert!(ssh_args("a", Some(bad), None).is_err(), "user {bad:?}");
        }
        assert!(ssh_args(&"a".repeat(256), None, None).is_err());
        assert!(ssh_args("a", None, Some(0)).is_err());
        for good in ["build", "build.example.com", "10.0.0.7", "::1", "gpu_1-b"] {
            assert!(ssh_args(good, Some("dev.ops_1-a"), Some(65535)).is_ok());
        }
    }

    #[test]
    fn the_check_asks_nothing_and_trusts_nothing() {
        let args = ssh_args("build.example.com", Some("dev"), Some(2222)).unwrap();
        let has = |a: &str| args.iter().any(|x| x == a);
        assert!(has("BatchMode=yes") && has("ConnectTimeout=10"));
        assert!(!args.iter().any(|a| a.contains("StrictHostKeyChecking")));
        let end = args.len() - 3;
        assert_eq!(args[end..end + 2], ["--", "dev@build.example.com"]);
        assert_eq!(args[end - 2..end], ["-p", "2222"]);
        // The config decides on a port that was not given.
        assert!(!ssh_args("build", None, None)
            .unwrap()
            .contains(&"-p".into()));
    }

    #[test]
    fn a_release_file_gives_its_name() {
        let file = "NAME=\"Ubuntu\"\nPRETTY_NAME=\"Ubuntu 24.04.2 LTS\"\n";
        assert_eq!(pretty_name(file).as_deref(), Some("Ubuntu 24.04.2 LTS"));
        assert_eq!(pretty_name("PRETTY_NAME=\"\"\n"), None);
    }

    #[cfg(unix)]
    mod with_a_shell {
        use super::*;
        use std::os::unix::process::ExitStatusExt;

        fn sh(script: &str) -> Command {
            let mut cmd = Command::new("/bin/sh");
            cmd.args(["-c", script]);
            cmd
        }

        fn failed(code: i32, err: &str) -> (Why, String) {
            let ran = Ran {
                status: Some(ExitStatus::from_raw(code << 8)),
                out: "Welcome\n".into(),
                err: err.into(),
            };
            match verdict(&ran) {
                Checked::Failed { why, said } => (why, said),
                other => panic!("{other:?}"),
            }
        }

        #[test]
        fn each_way_to_fail_has_its_reason() {
            for (err, why) in [
                ("ssh: Could not resolve hostname nope: Name or service not known", Why::NoName),
                ("ssh: connect to host a port 22: Connection refused", Why::Refused),
                ("ssh: connect to host a port 22: Connection timed out", Why::Slow),
                ("ssh: connect to host a port 22: No route to host", Why::NoRoute),
                ("dev@a: Permission denied (publickey,password).", Why::SignIn),
                ("Host key verification failed.", Why::UnknownKey),
                (
                    "@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @\r\nHost key verification failed.",
                    Why::ChangedKey,
                ),
                ("kex_exchange_identification: Connection reset by peer", Why::Other),
            ] {
                assert_eq!(failed(255, err).0, why, "{err}");
            }
            assert_eq!(
                failed(1, "Invalid command\n\n"),
                (Why::NoShell, "Invalid command".into())
            );
        }

        /// The probe as a machine would run it, in a home of its own.
        fn probed(shell: &str, startup: &str) -> Checked {
            let home = std::env::temp_dir().join(format!(
                "spark-env-{}-{}",
                shell.replace('/', "_"),
                std::process::id()
            ));
            let bin = home.join("bin");
            std::fs::create_dir_all(&bin).unwrap();
            for name in ["claude", "opencode"] {
                let file = bin.join(name);
                std::fs::write(&file, "#!/bin/sh\n").unwrap();
                let mode = std::os::unix::fs::PermissionsExt::from_mode(0o755);
                std::fs::set_permissions(&file, mode).unwrap();
            }
            std::fs::write(home.join(".profile"), startup).unwrap();
            let mut cmd = Command::new(shell);
            cmd.args(["-c", &probe()])
                .env_clear()
                .env("HOME", &home)
                .env("SHELL", shell)
                .env("PATH", "/usr/bin:/bin");
            let ran = run(cmd, Duration::from_secs(10)).unwrap();
            std::fs::remove_dir_all(home).unwrap();
            verdict(&ran)
        }

        #[test]
        fn the_probe_finds_what_the_startup_files_add() {
            // Noise from a startup file is not taken for an answer.
            let startup = "echo claude codex gemini; PATH=\"$HOME/bin:$PATH\"";
            for shell in ["/bin/sh", "/bin/bash"]
                .iter()
                .filter(|s| Path::new(s).exists())
            {
                match probed(shell, startup) {
                    Checked::Connected { os, agents } => {
                        assert!(!os.is_empty());
                        assert_eq!(agents.unwrap(), ["claude", "opencode"], "{shell}");
                    }
                    other => panic!("{shell}: {other:?}"),
                }
            }
        }

        #[test]
        fn a_shell_that_never_starts_still_counts_as_connected() {
            let ran = run(
                sh(&format!("echo hi; echo {MARK}; echo Debian; sleep 60")),
                Duration::from_millis(300),
            );
            assert_eq!(
                verdict(&ran.unwrap()),
                Checked::Connected {
                    os: "Debian".into(),
                    agents: None
                }
            );
        }

        #[test]
        fn time_running_out_ends_the_whole_group() {
            let file = std::env::temp_dir().join(format!("spark-env-pid-{}", std::process::id()));
            let script = format!("sleep 60 & echo $! > '{}'; wait", file.display());
            let began = Instant::now();
            let ran = run(sh(&script), Duration::from_millis(400)).unwrap();
            assert!(began.elapsed() < Duration::from_secs(5));
            assert_eq!(
                verdict(&ran),
                Checked::Failed {
                    why: Why::Slow,
                    said: String::new()
                }
            );
            let child: i32 = std::fs::read_to_string(&file)
                .unwrap()
                .trim()
                .parse()
                .unwrap();
            std::fs::remove_file(file).unwrap();
            // SAFETY: signal 0 only asks whether the process is there.
            while unsafe { libc::kill(child, 0) } == 0 {
                assert!(
                    began.elapsed() < Duration::from_secs(10),
                    "its child is left"
                );
                std::thread::sleep(Duration::from_millis(10));
            }
        }

        #[test]
        fn a_pipe_left_open_does_not_hold_the_check() {
            let began = Instant::now();
            let ran = run(sh("sleep 3 & echo said"), Duration::from_secs(10)).unwrap();
            assert!(began.elapsed() < Duration::from_secs(3));
            assert!(ran.status.is_some());
        }
    }
}
