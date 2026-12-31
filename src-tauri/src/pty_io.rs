//! The host's end of a pty: reads and writes that can be called off.
//!
//! portable-pty hands out a reader that blocks until every process has
//! closed the terminal, and a writer that types a newline and Ctrl-D when
//! it is dropped. The first kept a tab open for as long as a root shell,
//! which no signal of ours reaches, cared to run, and the second ran
//! whatever was half-typed in it. So on unix the master is read and
//! written through descriptors of our own. Closing all of them is what
//! makes the kernel hang the terminal up, and that needs no permission.

use std::io;
use std::time::Duration;

use portable_pty::MasterPty;

/// What a read came back with.
pub enum Got {
    Output(usize),
    /// Nothing within the time given.
    Quiet,
    /// There is no more to come, or the session was called off.
    Over,
}

#[cfg(unix)]
mod imp {
    use super::*;
    use filedescriptor::{poll, pollfd, AsRawSocketDescriptor, FileDescriptor, Pipe, POLLIN, POLLOUT};
    use std::io::Read as _;
    use std::sync::{Arc, Mutex};

    /// Calls off a session's reads and writes for good. A closed pipe is
    /// readable for everyone waiting on it, and stays that way.
    pub struct Wake {
        end: FileDescriptor,
        held: Mutex<Option<FileDescriptor>>,
    }

    impl Wake {
        pub fn new() -> io::Result<Self> {
            let pipe = Pipe::new().map_err(io::Error::other)?;
            Ok(Self {
                end: pipe.read,
                held: Mutex::new(Some(pipe.write)),
            })
        }

        pub fn fire(&self) {
            if let Ok(mut held) = self.held.lock() {
                held.take();
            }
        }

        pub fn fired(&self) -> bool {
            self.held.lock().map_or(true, |held| held.is_none())
        }
    }

    struct Port {
        fd: FileDescriptor,
        wake: Arc<Wake>,
    }

    impl Port {
        fn open(master: &dyn MasterPty, wake: Arc<Wake>) -> io::Result<Self> {
            let raw = master
                .as_raw_fd()
                .ok_or_else(|| io::Error::other("the pty has no descriptor"))?;
            let mut fd = FileDescriptor::dup(&raw).map_err(io::Error::other)?;
            fd.set_non_blocking(true).map_err(io::Error::other)?;
            Ok(Self { fd, wake })
        }

        /// Whether the pty was ready for `events` before `limit` passed.
        /// An error once the session was called off.
        fn wait(&self, events: i16, limit: Option<Duration>) -> io::Result<bool> {
            let mut fds = [
                pollfd {
                    fd: self.fd.as_socket_descriptor(),
                    events,
                    revents: 0,
                },
                pollfd {
                    fd: self.wake.end.as_socket_descriptor(),
                    events: POLLIN,
                    revents: 0,
                },
            ];
            match poll(&mut fds, limit) {
                Ok(_) if fds[1].revents != 0 => Err(io::ErrorKind::ConnectionAborted.into()),
                Ok(_) => Ok(fds[0].revents != 0),
                Err(filedescriptor::Error::Poll(e)) if e.kind() == io::ErrorKind::Interrupted => {
                    Ok(false)
                }
                Err(e) => Err(io::Error::other(e)),
            }
        }
    }

    pub struct Reader(Port);

    impl Reader {
        pub fn open(master: &dyn MasterPty, wake: Arc<Wake>) -> io::Result<Self> {
            Port::open(master, wake).map(Self)
        }

        pub fn read(&mut self, buf: &mut [u8], limit: Duration) -> Got {
            match self.0.wait(POLLIN, Some(limit)) {
                Ok(true) => {}
                Ok(false) => return Got::Quiet,
                Err(_) => return Got::Over,
            }
            match self.0.fd.read(buf) {
                Ok(0) => Got::Over,
                Ok(n) => Got::Output(n),
                Err(e)
                    if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted) =>
                {
                    Got::Quiet
                }
                // EIO: no process has the terminal open any more.
                Err(_) => Got::Over,
            }
        }
    }

    pub struct Writer(Port);

    impl Writer {
        pub fn open(master: &dyn MasterPty, wake: Arc<Wake>) -> io::Result<Self> {
            Port::open(master, wake).map(Self)
        }
    }

    impl io::Write for Writer {
        /// Waits for room for as long as the session lasts.
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            loop {
                if self.0.wait(POLLOUT, None)? {
                    match self.0.fd.write(bytes) {
                        // Ready and yet full, so do not ask again at once.
                        Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(5));
                        }
                        done => return done,
                    }
                }
            }
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
}

/// ConPTY has no descriptor to wait on, and its writer closes quietly.
#[cfg(not(unix))]
mod imp {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    pub struct Wake(AtomicBool);

    impl Wake {
        pub fn new() -> io::Result<Self> {
            Ok(Self(AtomicBool::new(false)))
        }

        pub fn fire(&self) {
            self.0.store(true, Ordering::SeqCst);
        }

        pub fn fired(&self) -> bool {
            self.0.load(Ordering::SeqCst)
        }
    }

    pub struct Reader(Box<dyn io::Read + Send>);

    impl Reader {
        pub fn open(master: &dyn MasterPty, _wake: Arc<Wake>) -> io::Result<Self> {
            master.try_clone_reader().map(Self).map_err(io::Error::other)
        }

        pub fn read(&mut self, buf: &mut [u8], _limit: Duration) -> Got {
            match self.0.read(buf) {
                Ok(0) => Got::Over,
                Ok(n) => Got::Output(n),
                Err(e) if e.kind() == io::ErrorKind::Interrupted => Got::Quiet,
                Err(_) => Got::Over,
            }
        }
    }

    pub struct Writer(Box<dyn io::Write + Send>);

    impl Writer {
        pub fn open(master: &dyn MasterPty, _wake: Arc<Wake>) -> io::Result<Self> {
            master.take_writer().map(Self).map_err(io::Error::other)
        }
    }

    impl io::Write for Writer {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            self.0.write(bytes)
        }

        fn flush(&mut self) -> io::Result<()> {
            self.0.flush()
        }
    }
}

pub use imp::{Reader, Wake, Writer};

/* ---------- What runs in a terminal ---------- */

/// The processes of a terminal, as they were when it was closed.
///
/// Everything started in a terminal belongs to the session its shell leads
/// and stays in it, whoever its parent is, until it asks for a session of
/// its own. The hangup ends most of it. What it does not end is for the
/// host to find here, except what a person detached on purpose:
///
/// * `setsid` makes a session of its own, so it is not in this one.
/// * `nohup` leaves a program that ignores the hangup and has nothing to do
///   with the terminal any more.
/// * `disown` tells the shell to forget the job. Nobody else is told, but
///   a shell that passes the hangup on to its jobs leaves this one out. A
///   program with a hangup handler looks the same either way. There the
///   word on the screen decides.
pub use jobs::{Jobs, Table};

/// What has the keyboard in a terminal.
pub enum Front {
    /// The shell, and nothing runs beside it.
    Shell,
    /// Something else, by its name where the system tells it.
    Program(Option<String>),
}

/// What a startup file may `exec` that is still a shell.
const SHELLS: [&str; 7] = ["bash", "zsh", "fish", "sh", "dash", "ksh", "nu"];

#[cfg(target_os = "linux")]
mod jobs {
    use std::cell::OnceCell;
    use std::ffi::OsStr;
    use std::fs;
    use std::os::unix::ffi::OsStrExt;
    use std::path::Path;

    use super::{Front, SHELLS};

    /// Shells that send the hangup on to every job they know of.
    const PASS_IT_ON: [&str; 3] = ["bash", "zsh", "fish"];

    #[derive(Clone)]
    pub struct Process {
        pid: i32,
        parent: i32,
        group: i32,
        session: i32,
        /// In clock ticks since boot. With the pid it names one process for
        /// good, which the pid alone does not.
        started: u64,
        name: String,
        /// Over, and only kept until its parent asks how it went.
        dead: bool,
    }

    impl Process {
        fn read(pid: i32) -> Option<Self> {
            let stat = fs::read(format!("/proc/{pid}/stat")).ok()?;
            let stat = String::from_utf8_lossy(&stat);
            // The name is in brackets and may hold brackets and spaces.
            let (head, rest) = stat.rsplit_once(')')?;
            let fields: Vec<&str> = rest.split_ascii_whitespace().collect();
            let number = |i: usize| fields.get(i)?.parse().ok();
            Some(Self {
                pid,
                parent: number(1)?,
                group: number(2)?,
                session: number(3)?,
                started: fields.get(19)?.parse().ok()?,
                name: head.split_once('(')?.1.to_string(),
                dead: matches!(fields[0], "Z" | "X"),
            })
        }

        /// What a person calls it. A script that node runs goes by the name
        /// of node, or of its main thread.
        fn title(&self) -> String {
            let script = || {
                let line = fs::read(format!("/proc/{}/cmdline", self.pid)).ok()?;
                let first = line
                    .split(|b| *b == 0)
                    .nth(1)
                    .filter(|a| !a.starts_with(b"-"))?;
                let name = Path::new(OsStr::from_bytes(first)).file_stem()?;
                Some(name.to_string_lossy().into_owned())
            };
            let node = matches!(self.name.as_str(), "node" | "MainThread");
            node.then(script)
                .flatten()
                .unwrap_or_else(|| self.name.clone())
        }
    }

    /// Every process there is.
    pub struct Table(Vec<Process>);

    impl Table {
        pub fn now() -> Self {
            let entries = fs::read_dir("/proc").into_iter().flatten().flatten();
            Self(
                entries
                    .filter_map(|e| Process::read(e.file_name().to_str()?.parse().ok()?))
                    .collect(),
            )
        }

        fn get(&self, pid: u32) -> Option<&Process> {
            self.0.iter().find(|p| p.pid == pid as i32 && !p.dead)
        }

        /// What has the terminal that the shell `name` leads, where
        /// `foreground` is the group with the keyboard.
        pub fn front(&self, shell: u32, name: &str, foreground: i32) -> Front {
            // bash runs its startup files, and what they start, in its own
            // group, so having the keyboard does not mean it is alone.
            let others = || {
                let group = self.0.iter().filter(|p| p.group == foreground && !p.dead);
                group.filter(|p| p.pid != shell as i32)
            };
            if let Some(p) = others()
                .find(|p| p.pid == foreground)
                .or_else(|| others().next())
            {
                return Front::Program(Some(p.title()));
            }
            match self.get(shell) {
                Some(p) if p.group != foreground => Front::Program(None),
                Some(p) if p.name == name || SHELLS.contains(&p.name.as_str()) => Front::Shell,
                // Another program took its place with `exec`.
                Some(p) => Front::Program(Some(p.title())),
                None => Front::Program(None),
            }
        }

        /// Whether `pid` runs and is the process that started at `started`,
        /// field 22 of its stat file. Another one may have its number by now.
        pub fn runs(&self, pid: u32, started: &str) -> bool {
            self.get(pid)
                .is_some_and(|p| started.parse() == Ok(p.started))
        }

        /// Whether `pid` was started by `shell`, or by something that was.
        pub fn is_under(&self, pid: u32, shell: u32) -> bool {
            let mut at = self.get(pid);
            // A process can be missing or given out again between two reads,
            // so the way up is not trusted to end.
            for _ in 0..64 {
                match at {
                    Some(p) if p.pid == shell as i32 => return true,
                    Some(p) => at = self.get(p.parent as u32),
                    None => return false,
                }
            }
            false
        }

        pub fn called(&self, name: &str) -> impl Iterator<Item = u32> + '_ {
            let name = name.to_string();
            self.0
                .iter()
                .filter(move |p| p.name == name && !p.dead)
                .map(|p| p.pid as u32)
        }
    }

    pub struct Jobs {
        shell: i32,
        /// The group that had the keyboard.
        foreground: i32,
        before: Vec<Process>,
        /// The shell did not go by itself, so it may not have got round to
        /// its jobs.
        pub shell_killed: bool,
        /// The hangup was sent on to what the shell left behind.
        pub asked: bool,
        said_disown: OnceCell<bool>,
    }

    impl Jobs {
        /// `shell` has to be running still, or its pid may be anyone's.
        pub fn of(shell: u32, foreground: Option<i32>, now: &Table) -> Self {
            let shell = shell as i32;
            Self {
                shell,
                foreground: foreground.unwrap_or(shell),
                before: now.0.iter().filter(|p| p.session == shell).cloned().collect(),
                shell_killed: false,
                asked: false,
                said_disown: OnceCell::new(),
            }
        }

        /// Who is still running and should not be, the shell aside. `ours`
        /// says that the shell is not reaped yet. `shows` looks for words in
        /// the terminal's text, which decides where the processes do not
        /// tell. Asked once at most, since it goes through all of it.
        ///
        /// Looked up anew each time, and to be used at once: a pid from an
        /// earlier look may belong to somebody else by now.
        pub fn left(&self, now: &Table, ours: bool, shows: impl Fn(&[&str]) -> bool) -> Vec<Process> {
            // The session keeps its number from being given out again for as
            // long as anyone is in it. With the shell reaped, a process that
            // has it is a stranger, and so is the session it may lead.
            if !ours && now.0.iter().any(|p| p.pid == self.shell) {
                return Vec::new();
            }
            let in_it = |p: &&Process| p.session == self.shell && p.pid != self.shell && !p.dead;
            let members: Vec<&Process> = now.0.iter().filter(in_it).collect();
            // The signs are zsh's. In fish the second one is a pipe.
            let zsh = self.before.iter().any(|p| p.name == "zsh");
            let words: &[&str] = if zsh { &["disown", "&!", "&|"] } else { &["disown"] };
            let said = || *self.said_disown.get_or_init(|| shows(words));
            let detached: Vec<i32> = members
                .iter()
                .filter(|p| self.is_detached(p, said))
                .map(|p| p.pid)
                .collect();
            // What a detached program started stays with it.
            let stays = |p: &Process| {
                let mut pid = p.pid;
                for _ in 0..=members.len() {
                    if detached.contains(&pid) {
                        return true;
                    }
                    let Some(member) = members.iter().find(|m| m.pid == pid) else { break };
                    pid = self.parent(member);
                }
                false
            };
            members.iter().copied().filter(|p| !stays(p)).cloned().collect()
        }

        /// SIGKILL, or a hangup for one the shell may not have told.
        pub fn end(process: Process, kill: bool) {
            // A look at all of them takes a while when the machine is busy.
            let same = |p: Process| (p.started, p.session) == (process.started, process.session);
            if !Process::read(process.pid).is_some_and(same) {
                return;
            }
            let signals: &[i32] = if kill { &[libc::SIGKILL] } else { &[libc::SIGHUP, libc::SIGCONT] };
            for signal in signals {
                // SAFETY: no memory is involved.
                unsafe { libc::kill(process.pid, *signal) };
            }
        }

        /// Its parent when the terminal was closed. An orphan has another
        /// one by now.
        fn parent(&self, p: &Process) -> i32 {
            let before = self.before.iter().find(|b| (b.pid, b.started) == (p.pid, p.started));
            before.unwrap_or(p).parent
        }

        fn is_detached(&self, p: &Process, said_disown: impl Fn() -> bool) -> bool {
            let Some(hangup) = Hangup::of(p.pid) else {
                return true; // gone since
            };
            if hangup == Hangup::Ignored && !on_terminal(p.pid) {
                return true;
            }
            if p.group == self.foreground {
                return false;
            }
            let parent = self.parent(p);
            let Some(parent) = self.before.iter().find(|b| b.pid == parent) else {
                return false;
            };
            let passes_on = PASS_IT_ON.contains(&parent.name.as_str());
            let is_the_shell = parent.pid == self.shell;
            // Nobody survives a hangup unprepared, so this one got none. That
            // says nothing below a second shell inside the first: it gets
            // two hangups, from the first and from the kernel, and may drop
            // its jobs at the second.
            let left_out =
                is_the_shell && passes_on && !self.shell_killed && hangup == Hangup::Ends;
            left_out || (is_the_shell || passes_on) && said_disown()
        }
    }

    /// What a hangup does to a process.
    #[derive(PartialEq, Eq)]
    enum Hangup {
        Ends,
        Ignored,
        Caught,
    }

    impl Hangup {
        fn of(pid: i32) -> Option<Self> {
            let status = fs::read(format!("/proc/{pid}/status")).ok()?;
            let status = String::from_utf8_lossy(&status);
            // Masks in hex, with the first signal, the hangup, in the last bit.
            let has = |field: &str| {
                let mask = status.lines().find_map(|line| line.strip_prefix(field)).map(str::trim);
                mask.and_then(|m| u64::from_str_radix(m, 16).ok()).is_some_and(|m| m & 1 == 1)
            };
            Some(if has("SigIgn:") {
                Self::Ignored
            } else if has("SigCgt:") || has("SigBlk:") {
                Self::Caught
            } else {
                Self::Ends
            })
        }
    }

    /// Whether it still reads from or writes to a terminal.
    fn on_terminal(pid: i32) -> bool {
        (0..3).any(|fd| {
            fs::read_link(format!("/proc/{pid}/fd/{fd}")).is_ok_and(|to| to.starts_with("/dev/pts"))
        })
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn process(pid: i32, session: i32, started: u64) -> Process {
            Process {
                pid,
                parent: 1,
                group: pid,
                session,
                started,
                name: "sh".into(),
                dead: false,
            }
        }

        /// This test's own process stands in for whoever has the numbers.
        #[test]
        fn a_number_that_was_given_out_again_is_left_alone() {
            let me = std::process::id() as i32;
            let shell = 4_000_001;
            let jobs = Jobs::of(shell as u32, None, &Table(vec![process(shell, shell, 5)]));

            let left = |now: Vec<Process>, ours| -> Vec<i32> {
                jobs.left(&Table(now), ours, |_| false).iter().map(|p| p.pid).collect()
            };

            assert_eq!(left(vec![process(me, shell, 6)], false), [me], "in the session, so it ends");
            // Another process leads a session of that number now.
            let taken = vec![process(shell, shell, 7), process(me, shell, 8)];
            assert!(left(taken.clone(), false).is_empty());
            // The same picture before the shell is reaped: the number is its.
            assert_eq!(left(taken, true), [me]);
            assert!(left(vec![process(me, 77, 6)], false).is_empty());
        }

        /// The pid is right and the start time is not. The kill would end
        /// this test.
        #[test]
        fn a_process_that_took_the_place_of_another_gets_no_signal() {
            let mut me = Process::read(std::process::id() as i32).unwrap();
            me.started += 1;
            Jobs::end(me, true);
        }

        #[test]
        fn a_process_is_read_whole_whatever_it_is_called() {
            let me = Process::read(std::process::id() as i32).unwrap();
            // SAFETY: no memory is involved.
            let (group, session) = unsafe { (libc::getpgrp(), libc::getsid(0)) };
            assert_eq!((me.group, me.session), (group, session));
            assert_eq!(me.parent, std::os::unix::process::parent_id() as i32);
            assert!(me.started > 0 && !me.dead);
        }
    }
}

/// Without a list of processes to go by, only the program that had the
/// keyboard is known. Windows ends what is left in a console itself.
#[cfg(not(target_os = "linux"))]
mod jobs {
    use super::{Front, SHELLS};

    /// What the system calls the program, if it tells.
    #[cfg(target_os = "macos")]
    fn called(pid: u32) -> Option<String> {
        let mut name = [0u8; 256];
        // SAFETY: no more than the length of `name` is written into it.
        let len =
            unsafe { libc::proc_name(pid as i32, name.as_mut_ptr().cast(), name.len() as u32) };
        let name = name.get(..usize::try_from(len).ok()?)?;
        (!name.is_empty()).then(|| String::from_utf8_lossy(name).into_owned())
    }

    #[cfg(not(target_os = "macos"))]
    fn called(_: u32) -> Option<String> {
        None
    }

    pub struct Table;

    impl Table {
        pub fn now() -> Self {
            Self
        }

        pub fn front(&self, shell: u32, name: &str, foreground: i32) -> Front {
            if foreground != shell as i32 {
                return Front::Program(None);
            }
            match called(shell) {
                // Another program took its place with `exec`.
                Some(c) if c != name && !SHELLS.contains(&c.as_str()) => Front::Program(Some(c)),
                _ => Front::Shell,
            }
        }

        /// When it started is not told here, so its number has to do.
        #[cfg(unix)]
        pub fn runs(&self, pid: u32, _: &str) -> bool {
            // SAFETY: no memory is involved, and signal 0 is not sent.
            unsafe { libc::kill(pid as i32, 0) == 0 }
        }

        #[cfg(not(unix))]
        pub fn runs(&self, _: u32, _: &str) -> bool {
            false
        }

        /// The shell leads the session that everything started in it is in.
        #[cfg(unix)]
        pub fn is_under(&self, pid: u32, shell: u32) -> bool {
            // SAFETY: no memory is involved.
            unsafe { libc::getsid(pid as i32) == shell as i32 }
        }

        #[cfg(not(unix))]
        pub fn is_under(&self, _: u32, _: u32) -> bool {
            false
        }

        pub fn called(&self, _: &str) -> impl Iterator<Item = u32> + '_ {
            std::iter::empty()
        }
    }

    #[allow(dead_code)] // What a platform has no use for here.
    pub struct Jobs {
        shell: i32,
        foreground: i32,
        pub shell_killed: bool,
        pub asked: bool,
    }

    impl Jobs {
        pub fn of(shell: u32, foreground: Option<i32>, _: &Table) -> Self {
            let shell = shell as i32;
            Self {
                shell,
                foreground: foreground.unwrap_or(shell),
                shell_killed: false,
                asked: false,
            }
        }

        /// The foreground group's leader, while it is still in the session:
        /// if it is not, the number may be another group's.
        #[cfg(unix)]
        pub fn left(&self, _: &Table, _: bool, _: impl Fn(&[&str]) -> bool) -> Vec<i32> {
            // SAFETY: no memory is involved.
            let still = self.foreground != self.shell
                && unsafe { libc::getsid(self.foreground) } == self.shell;
            if still { vec![self.foreground] } else { Vec::new() }
        }

        #[cfg(not(unix))]
        pub fn left(&self, _: &Table, _: bool, _: impl Fn(&[&str]) -> bool) -> Vec<i32> {
            Vec::new()
        }

        #[cfg(unix)]
        pub fn end(group: i32, kill: bool) {
            // SAFETY: no memory is involved.
            unsafe { libc::killpg(group, if kill { libc::SIGKILL } else { libc::SIGHUP }) };
        }

        #[cfg(not(unix))]
        pub fn end(_: i32, _: bool) {}
    }
}
