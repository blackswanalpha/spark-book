//! A whole conversation, read through once and from then on only where it grew.

use std::io::{self, BufReader};
use std::ops::ControlFlow;
use std::path::Path;

use super::card::add_pull;
use super::lines::{cut, each_line, Cursor, Since};
use super::record::{Agent, Reader, Record, Want};
use super::{MadeLink, Prompt, SessionDetail, TouchedFile};

/// Transcripts are read up to here. The longest seen is 230 MB.
pub const MOST_BYTES: u64 = 1024 * 1024 * 1024;
const MOST_PROMPTS: usize = 1000;
const MOST_RECAPS: usize = 200;
const MOST_FILES: usize = 1000;
const MOST_LINKS: usize = 200;
const PROMPT: usize = 4000;

pub struct Reading {
    agent: Agent,
    cursor: Cursor,
    reader: Reader,
    detail: SessionDetail,
}

impl Reading {
    pub fn new(agent: Agent) -> Self {
        Reading {
            agent,
            cursor: Cursor::default(),
            reader: Reader::new(agent),
            detail: SessionDetail::default(),
        }
    }

    pub fn read_on(&mut self, path: &Path, most: u64) -> io::Result<SessionDetail> {
        let file = match self.cursor.open(path)? {
            Since::Same => return Ok(self.detail.clone()),
            Since::Grown(file) => file,
            Since::New(file) => {
                self.reader = Reader::new(self.agent);
                self.detail = SessionDetail::default();
                file
            }
        };
        let mut left = most.saturating_sub(self.cursor.at);
        if left == 0 {
            return Ok(self.detail.clone());
        }
        let mut records = Vec::new();
        let (reader, detail) = (&mut self.reader, &mut self.detail);
        let mut input = BufReader::with_capacity(256 * 1024, file);
        let read = each_line(&mut input, |line| {
            reader.read(line, Want::Deeds, &mut records);
            records.drain(..).for_each(|r| detail.add(r));
            left = left.saturating_sub(line.len() as u64 + 1);
            match left {
                0 => ControlFlow::Break(()),
                _ => ControlFlow::Continue(()),
            }
        });
        // A disk that fails halfway leaves what was read, and the next call
        // starts again.
        match read {
            Ok(bytes) => self.cursor.at += bytes,
            Err(e) => {
                *self = Reading::new(self.agent);
                return Err(e);
            }
        }
        detail.truncated |= left == 0;
        Ok(self.detail.clone())
    }
}

impl SessionDetail {
    fn add(&mut self, record: Record) {
        match record {
            Record::Prompt { at, text } => {
                let prompt = Prompt {
                    at,
                    text: cut(&text, PROMPT),
                };
                self.truncated |= keep_latest(&mut self.prompts, prompt, MOST_PROMPTS);
            }
            Record::Recap { at, text } => {
                let recap = Prompt {
                    at,
                    text: cut(&text, PROMPT),
                };
                self.truncated |= keep_latest(&mut self.recaps, recap, MOST_RECAPS);
            }
            Record::Edit(path) => match self.files.iter().position(|f| f.path == path) {
                Some(i) => self.files[i].edits += 1,
                None if self.files.len() < MOST_FILES => {
                    self.files.push(TouchedFile { path, edits: 1 })
                }
                None => self.truncated = true,
            },
            Record::NoEdit(path) => {
                if let Some(file) = self.files.iter_mut().find(|f| f.path == path) {
                    file.edits = file.edits.saturating_sub(1);
                }
                self.files.retain(|f| f.edits > 0);
            }
            Record::Link(MadeLink { url, title }) => {
                match self.links.iter_mut().find(|l| l.url == url) {
                    Some(link) => link.title = title.or(link.title.take()),
                    None => {
                        let link = MadeLink { url, title };
                        self.truncated |= keep_latest(&mut self.links, link, MOST_LINKS);
                    }
                }
            }
            Record::Pull(pull) => add_pull(&mut self.pulls, pull),
            Record::Model(model) if !self.models.contains(&model) => self.models.push(model),
            Record::Command => self.commands += 1,
            Record::Worked(ms) => self.worked += ms,
            Record::Spent { cost, tokens } => {
                self.cost = cost.or(self.cost);
                self.tokens = tokens.or(self.tokens.take());
            }
            _ => {}
        }
    }
}

/// Whether one had to go for it.
fn keep_latest<T>(list: &mut Vec<T>, item: T, most: usize) -> bool {
    let full = list.len() >= most;
    if full {
        list.remove(0);
    }
    list.push(item);
    full
}
