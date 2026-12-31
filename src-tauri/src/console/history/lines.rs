//! Reading files of one JSON object a line, some of them hundreds of
//! megabytes, without taking apart the lines that do not matter.

use std::fs::{self, File};
use std::io::{self, BufRead, ErrorKind, Read, Seek, SeekFrom};
use std::ops::ControlFlow;
use std::panic::resume_unwind;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;
use std::time::SystemTime;

/// Lines longer than this are passed over and not held in memory. The longest
/// seen is 4.5 MB.
const LONGEST: usize = 32 * 1024 * 1024;
/// Files read at the same time, for a disk that others use too.
const READERS: usize = 3;

/// Gives every whole line of `input` to `take`, until that breaks off. Answers
/// how many bytes those lines were. What follows the last line break is still
/// being written and is left for the next time.
pub fn each_line(
    input: &mut impl BufRead,
    mut take: impl FnMut(&[u8]) -> ControlFlow<()>,
) -> io::Result<u64> {
    let mut held: Vec<u8> = Vec::new();
    let mut too_long = false;
    let (mut done, mut begun) = (0u64, 0u64);
    loop {
        let chunk = match input.fill_buf() {
            Ok(chunk) => chunk,
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        };
        if chunk.is_empty() {
            return Ok(done);
        }
        let size = chunk.len();
        let mut rest = chunk;
        while !rest.is_empty() {
            let mut after = rest;
            // Of all that std has to find a byte, this is the fast one.
            let n = after.skip_until(b'\n')?;
            let part = &rest[..n];
            rest = after;
            begun += n as u64;
            let Some(end) = part.strip_suffix(b"\n") else {
                too_long |= held.len() + n > LONGEST;
                if too_long {
                    held = Vec::new();
                } else {
                    held.extend_from_slice(part);
                }
                break;
            };
            let flow = if too_long {
                ControlFlow::Continue(())
            } else if held.is_empty() {
                take(end)
            } else {
                held.extend_from_slice(end);
                take(&held)
            };
            held.clear();
            too_long = false;
            done += begun;
            begun = 0;
            if flow.is_break() {
                return Ok(done);
            }
        }
        input.consume(size);
    }
}

/// Text to look for in raw bytes, where big and small ASCII letters are the
/// same. It only decides which lines are worth taking apart.
pub struct Needle<'a> {
    text: &'a [u8],
    skip: [u8; 256],
}

impl<'a> Needle<'a> {
    /// `text` has 1 to 255 bytes.
    pub const fn new(text: &'a [u8]) -> Self {
        let last = text.len() - 1;
        let mut skip = [text.len() as u8; 256];
        let mut i = 0;
        while i < last {
            skip[text[i].to_ascii_lowercase() as usize] = (last - i) as u8;
            skip[text[i].to_ascii_uppercase() as usize] = (last - i) as u8;
            i += 1;
        }
        Needle { text, skip }
    }

    pub fn is_in(&self, bytes: &[u8]) -> bool {
        let last = self.text.len() - 1;
        let mut at = last;
        while let Some(&b) = bytes.get(at) {
            if b.eq_ignore_ascii_case(&self.text[last])
                && bytes[at - last..at].eq_ignore_ascii_case(&self.text[..last])
            {
                return true;
            }
            at += self.skip[b as usize] as usize;
        }
        false
    }
}

/// How far a file that only grows was read.
#[derive(Clone, Default)]
pub struct Cursor {
    len: u64,
    modified: Option<SystemTime>,
    pub at: u64,
}

/// What to do with what was known of a file.
pub enum Since {
    Same,
    /// It goes on where the reading stopped.
    Grown(File),
    /// It is new, or it was written anew.
    New(File),
}

impl Cursor {
    pub fn open(&mut self, path: &Path) -> io::Result<Since> {
        let meta = fs::metadata(path)?;
        // Opening a pipe would wait for someone to write into it.
        if !meta.is_file() {
            return Err(ErrorKind::InvalidInput.into());
        }
        let modified = meta.modified().ok();
        if self.at > 0 && meta.len() == self.len && modified == self.modified {
            return Ok(Since::Same);
        }
        let mut file = File::open(path)?;
        let goes_on = self.at > 0 && meta.len() > self.len && {
            let mut before = [0];
            file.seek(SeekFrom::Start(self.at - 1))?;
            file.read_exact(&mut before).is_ok() && before == *b"\n"
        };
        self.len = meta.len();
        self.modified = modified;
        if goes_on {
            return Ok(Since::Grown(file));
        }
        self.at = 0;
        file.seek(SeekFrom::Start(0))?;
        Ok(Since::New(file))
    }
}

/// `text` in at most `most` characters.
pub fn cut(text: &str, most: usize) -> String {
    match text.char_indices().nth(most) {
        Some((end, _)) => format!("{}…", text[..end].trim_end()),
        None => text.to_owned(),
    }
}

/// `text` on one line, with single spaces.
pub fn on_one_line(text: &str) -> String {
    let mut line = String::with_capacity(text.len());
    for word in text.split_whitespace() {
        if !line.is_empty() {
            line.push(' ');
        }
        line.push_str(word);
    }
    line
}

/// Does `work` on all of `items`, a few at a time and the first ones first.
/// The answers are in the order of `items`.
pub fn side_by_side<T: Sync, R: Send>(items: &[T], work: impl Fn(&T) -> R + Sync) -> Vec<R> {
    let next = AtomicUsize::new(0);
    let run = || {
        let mut done = Vec::new();
        while let Some((i, item)) = {
            let i = next.fetch_add(1, Ordering::Relaxed);
            items.get(i).map(|item| (i, item))
        } {
            done.push((i, work(item)));
        }
        done
    };
    let mut all = thread::scope(|s| {
        // This thread works too, so a thread the system does not grant costs
        // time and nothing else.
        let more: Vec<_> = (1..READERS.min(items.len()))
            .filter_map(|_| thread::Builder::new().spawn_scoped(s, run).ok())
            .collect();
        let mut all = run();
        for thread in more {
            all.extend(thread.join().unwrap_or_else(|e| resume_unwind(e)));
        }
        all
    });
    all.sort_unstable_by_key(|(i, _)| *i);
    all.into_iter().map(|(_, answer)| answer).collect()
}
