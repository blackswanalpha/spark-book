//! What the list shows of a session, from the first and the last part of its
//! transcript. The middle of a long one is never read for it.

use std::fs::{self, File};
use std::io::{self, ErrorKind, Read, Seek, SeekFrom};
use std::ops::ControlFlow;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use super::lines::{cut, each_line, on_one_line};
use super::record::{Agent, Reader, Record, Want};
use super::{PullLink, SessionCard, Transcript};

const KB: u64 = 1024;
/// The folder stands in the first 6 KB with Claude Code, and after the
/// instructions with Codex.
const HEADS: [u64; 4] = [16 * KB, 128 * KB, 1024 * KB, 8192 * KB];
/// Claude Code writes title, last prompt and cost again every 32 KB or so, and
/// when it ends. Only a session without a title is read further back.
const TAILS: [u64; 3] = [64 * KB, 256 * KB, 1024 * KB];
const TITLE: usize = 160;
/// The user did say something, but not in a part that was read.
const UNTITLED: &str = "Untitled session";
const LAST_PROMPT: usize = 400;
const RECAP: usize = 1200;

/// What a part of a transcript says about the session.
#[derive(Clone, Default)]
struct Facts {
    cwd: Option<String>,
    started: Option<u64>,
    updated: Option<u64>,
    branch: Option<String>,
    subagent: bool,
    name: Option<String>,
    title: Option<String>,
    first: Option<String>,
    last: Option<String>,
    recap: Option<String>,
    pulls: Vec<PullLink>,
    cost: Option<f64>,
    prompts: Vec<u64>,
}

impl Facts {
    fn add(&mut self, record: Record) {
        match record {
            Record::Place {
                cwd,
                branch,
                at,
                spoken,
            } => {
                self.cwd = self.cwd.take().or(cwd);
                self.branch = branch.or(self.branch.take());
                let at = Some(at).filter(|at| *at > 0);
                self.started = self.started.or(at);
                self.updated = at.filter(|_| spoken).or(self.updated);
            }
            Record::Subagent => self.subagent = true,
            Record::Prompt { at, text } => {
                let text = on_one_line(&text);
                self.first.get_or_insert_with(|| cut(&text, TITLE));
                self.last = Some(cut(&text, LAST_PROMPT));
                self.prompts.push(at);
            }
            Record::Recap { text, .. } => self.recap = Some(cut(&text, RECAP)),
            Record::Name(name) => self.name = Some(cut(&on_one_line(&name), TITLE)),
            Record::Title(title) => self.title = Some(cut(&on_one_line(&title), TITLE)),
            Record::LastPrompt(text) => self.last = Some(cut(&on_one_line(&text), LAST_PROMPT)),
            Record::Pull(pull) => add_pull(&mut self.pulls, pull),
            Record::Spent { cost, .. } => self.cost = cost.or(self.cost),
            _ => {}
        }
    }

    /// These facts and then those of a later part.
    fn then(mut self, later: Facts) -> Facts {
        for pull in later.pulls {
            add_pull(&mut self.pulls, pull);
        }
        self.prompts.extend(later.prompts);
        Facts {
            cwd: self.cwd.or(later.cwd),
            started: self.started.or(later.started),
            updated: later.updated.or(self.updated),
            branch: later.branch.or(self.branch),
            subagent: self.subagent || later.subagent,
            name: later.name.or(self.name),
            title: later.title.or(self.title),
            first: self.first.or(later.first),
            last: later.last.or(self.last),
            recap: later.recap.or(self.recap),
            pulls: self.pulls,
            cost: later.cost.or(self.cost),
            prompts: self.prompts,
        }
    }

    fn add_place(&mut self, record: Record) {
        if matches!(record, Record::Place { .. }) {
            self.add(record);
        }
    }

    fn is_titled(&self) -> bool {
        self.name.is_some() || self.title.is_some()
    }
}

/// The latest is the last of the list.
pub fn add_pull(pulls: &mut Vec<PullLink>, pull: PullLink) {
    pulls.retain(|p| p.url != pull.url);
    pulls.push(pull);
}

/// Bytes of a file, whole lines only.
#[derive(Clone, Default)]
struct Part {
    from: u64,
    to: u64,
    facts: Facts,
}

/// What was read of a transcript for its card.
#[derive(Clone)]
pub struct Scan {
    len: u64,
    modified: Option<SystemTime>,
    head: Part,
    /// Not there when the session belongs to another project.
    tail: Option<Part>,
}

impl Scan {
    /// Reads `path` as far as it has to, given what an earlier scan saw.
    pub fn read(
        transcript: &Transcript,
        before: Option<&Scan>,
        ours: impl Fn(&Path) -> bool,
    ) -> io::Result<Scan> {
        let meta = fs::metadata(&transcript.path)?;
        // Opening a pipe would wait for someone to write into it.
        if !meta.is_file() {
            return Err(ErrorKind::InvalidInput.into());
        }
        let (len, modified) = (meta.len(), meta.modified().ok());
        let same = before.filter(|b| b.len == len && b.modified == modified);
        if let Some(same) = same.filter(|s| s.tail.is_some() || !s.is_ours(&ours)) {
            return Ok(same.clone());
        }
        let mut source = Source {
            file: File::open(&transcript.path)?,
            agent: transcript.agent,
        };
        // One that was written anew is as good as unknown.
        let grown = before.filter(|b| same.is_some() || b.len < len);
        let head = match grown.filter(|b| b.head.facts.cwd.is_some()) {
            Some(before) => before.head.clone(),
            None => source.head(0, len, |f| f.cwd.is_some())?,
        };
        let mut scan = Scan {
            len,
            modified,
            head,
            tail: None,
        };
        if !scan.is_ours(&ours) {
            return Ok(scan);
        }
        let mut tail = source.tail(grown.and_then(|b| b.tail.as_ref()), scan.head.to, len)?;
        let known = scan.head.facts.clone().then(tail.facts.clone());
        if known.first.is_none() && !known.is_titled() {
            // The first thing the user said is its title, wherever that is.
            let more = source.head(scan.head.to, tail.from, |f| f.first.is_some())?;
            scan.head.to = more.to;
            scan.head.facts = scan.head.facts.then(more.facts);
        }
        // The last word may be in the part that was left out. The file was
        // written soon after it.
        let whole = tail.from <= scan.head.to;
        let in_head = scan.head.facts.updated.filter(|_| whole);
        tail.facts.updated = tail.facts.updated.or(in_head).or(ms(modified));
        scan.tail = Some(tail);
        Ok(scan)
    }

    pub fn is_ours(&self, ours: impl Fn(&Path) -> bool) -> bool {
        !self.head.facts.subagent
            && self
                .head
                .facts
                .cwd
                .as_ref()
                .is_some_and(|c| ours(c.as_ref()))
    }

    /// The card, and when the prompts were sent that the scan came by. `asked`
    /// is how many the agent noted itself, and `name` one it keeps elsewhere.
    /// None for a session in which the user never said anything.
    pub fn card(
        &self,
        transcript: &Transcript,
        asked: Option<u64>,
        name: Option<&String>,
    ) -> Option<(SessionCard, Vec<u64>)> {
        let tail = self.tail.as_ref()?;
        let whole = tail.from <= self.head.to;
        let facts = self.head.facts.clone().then(tail.facts.clone());
        // A mistyped command is in the agent's own list too, so that proves
        // nothing where all of the transcript was seen.
        if facts.last.is_none() && (whole || asked.is_none()) {
            return None;
        }
        let updated = facts.updated.unwrap_or_default();
        let title = name.cloned().or(facts.name).or(facts.title).or(facts.first);
        let title = title.or(facts.last.as_ref().map(|t| cut(t, TITLE)));
        let card = SessionCard {
            agent: transcript.agent.name(),
            id: transcript.id.clone(),
            cwd: facts.cwd?,
            title: title.unwrap_or_else(|| UNTITLED.into()),
            last_prompt: facts.last,
            recap: facts.recap,
            branch: facts.branch,
            started: facts.started.unwrap_or(updated),
            updated,
            prompts: asked.or(whole.then_some(facts.prompts.len() as u64)),
            pulls: facts.pulls,
            cost: facts.cost,
            bytes: self.len,
        };
        Some((card, facts.prompts))
    }
}

fn ms(time: Option<SystemTime>) -> Option<u64> {
    Some(time?.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64)
}

struct Source {
    file: File,
    agent: Agent,
}

impl Source {
    /// Reads on from `from` until `enough` is known, but not past `end`.
    fn head(&mut self, from: u64, end: u64, enough: impl Fn(&Facts) -> bool) -> io::Result<Part> {
        let mut part = Part {
            from,
            to: from,
            ..Part::default()
        };
        for size in HEADS {
            if part.to >= end || enough(&part.facts) {
                break;
            }
            let more = self.part(part.to, end.min(from + size), false)?;
            part.to = more.to;
            part.facts = part.facts.then(more.facts);
        }
        Ok(part)
    }

    /// Reads the end of the file, after `before` where that is known, and never
    /// what comes before `floor`.
    fn tail(&mut self, before: Option<&Part>, floor: u64, len: u64) -> io::Result<Part> {
        let floor = before.map_or(floor, |b| b.to);
        let agent = self.agent;
        let knows = |part: &Part| match agent {
            Agent::Claude => part.facts.is_titled(),
            Agent::Codex => part.facts.last.is_some(),
        };
        let mut read = Part::default();
        for size in TAILS {
            let from = floor.max(len.saturating_sub(size));
            read = self.part(from, len, from > floor)?;
            if from == floor || knows(&read) || before.is_some_and(knows) {
                break;
            }
        }
        let Some(before) = before else {
            return Ok(read);
        };
        let mut part = before.clone();
        if read.from > before.to {
            // Something was left out in between, perhaps the last word.
            part.from = read.from;
            part.facts.updated = None;
        }
        part.to = read.to;
        part.facts = part.facts.then(read.facts);
        Ok(part)
    }

    /// The facts in the whole lines between two places of the file.
    /// `inside` when `from` may be in the middle of a line.
    fn part(&mut self, from: u64, to: u64, inside: bool) -> io::Result<Part> {
        let mut bytes = Vec::new();
        self.file.seek(SeekFrom::Start(from))?;
        (&self.file)
            .take(to.saturating_sub(from))
            .read_to_end(&mut bytes)?;
        let skip = match inside {
            true => bytes
                .iter()
                .position(|b| *b == b'\n')
                .map_or(bytes.len(), |i| i + 1),
            false => 0,
        };
        let mut reader = Reader::new(self.agent);
        let mut records = Vec::new();
        let mut facts = Facts::default();
        let mut unread: Option<(usize, usize)> = None;
        let mut at = skip;
        let mut lines = &bytes[skip..];
        let whole = each_line(&mut lines, |line| {
            let here = (at, at + line.len());
            at = here.1 + 1;
            reader.read(line, Want::Card, &mut records);
            if records
                .iter()
                .any(|r| matches!(r, Record::Place { spoken: true, .. }))
            {
                unread = None;
            } else if self.agent.is_spoken(line) {
                unread = Some(here);
            }
            records.drain(..).for_each(|r| facts.add(r));
            if !inside && facts.cwd.is_none() {
                // The first line with the folder in it is often one of the others.
                reader.take_apart(line, &mut records);
                records.drain(..).for_each(|r| facts.add_place(r));
            }
            ControlFlow::Continue(())
        })?;
        // The last word is often one that needed no reading, but its time does.
        if let Some((start, end)) = unread {
            reader.take_apart(&bytes[start..end], &mut records);
            records.drain(..).for_each(|r| facts.add_place(r));
        }
        let from = from + skip as u64;
        Ok(Part {
            from,
            to: from + whole,
            facts,
        })
    }
}
