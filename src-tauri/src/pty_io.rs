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
