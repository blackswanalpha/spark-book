//! Looks for words in what was said, in the raw bytes first.

use std::fs::File;
use std::io::{self, BufReader};
use std::ops::ControlFlow;
use std::path::Path;

use super::lines::{each_line, on_one_line, Needle};
use super::record::{Agent, Reader, Record, Want};
use super::Hit;

/// Characters of a snippet, and how many of them stand before the match.
const SNIPPET: usize = 160;
const BEFORE: usize = 60;
const SHORTEST: usize = 2;

pub struct Query {
    text: String,
    /// The longest part of it that stands in the file the way it was typed.
    /// Empty when there is none.
    plain: String,
}

impl Query {
    pub fn new(typed: &str) -> Option<Self> {
        let text: String = on_one_line(typed)
            .chars()
            .flat_map(char::to_lowercase)
            .collect();
        if text.chars().count() < SHORTEST {
            return None;
        }
        // Quotes and other letters may be escaped in the file, and a space may
        // be a line break there.
        let may_differ = |c: char| !c.is_ascii_graphic() || c == '"' || c == '\\';
        let plain = text
            .split(may_differ)
            .max_by_key(|p| p.len())
            .unwrap_or_default();
        let plain = plain[..plain.len().min(200)].to_owned();
        Some(Query { text, plain })
    }

    fn needle(&self) -> Option<Needle<'_>> {
        (!self.plain.is_empty()).then(|| Needle::new(self.plain.as_bytes()))
    }

    /// The words around the first match in `said`.
    fn snippet(&self, said: &str) -> Option<String> {
        let said = on_one_line(said);
        // Small letters can take more bytes than big ones, so every byte of
        // them remembers the letter it came from.
        let mut small = String::with_capacity(said.len());
        let mut origin = Vec::with_capacity(said.len());
        for (at, letter) in said.char_indices() {
            small.extend(letter.to_lowercase());
            origin.resize(small.len(), at);
        }
        let start = origin[small.find(&self.text)?];
        let before = said[..start].char_indices().rev().take(BEFORE).last();
        let from = before.map_or(start, |(at, _)| at);
        let room = SNIPPET - said[from..start].chars().count();
        let to = said[start..]
            .char_indices()
            .nth(room)
            .map_or(said.len(), |(at, _)| start + at);
        let (left, right) = (
            if from > 0 { "…" } else { "" },
            if to < said.len() { "…" } else { "" },
        );
        Some(format!("{left}{}{right}", said[from..to].trim()))
    }
}

/// The first hit of either side in one transcript, and whether it was read as
/// far as that takes. `stop` is asked before every line.
pub fn in_transcript(
    path: &Path,
    agent: Agent,
    id: &str,
    query: &Query,
    stop: impl Fn() -> bool,
) -> io::Result<(Vec<Hit>, bool)> {
    if stop() {
        return Ok((Vec::new(), false));
    }
    let needle = query.needle();
    let mut reader = Reader::new(agent);
    let mut records = Vec::new();
    let mut hits: Vec<Hit> = Vec::new();
    let mut stopped = false;
    let mut input = BufReader::with_capacity(256 * 1024, File::open(path)?);
    each_line(&mut input, |line| {
        if stop() {
            stopped = true;
            return ControlFlow::Break(());
        }
        let has_plain = |line: &[u8]| match &needle {
            Some(needle) => needle.is_in(line),
            None => !line.is_ascii() || line.contains(&b'\\'),
        };
        if reader.matters(line, Want::Words) && has_plain(line) {
            reader.take_apart(line, &mut records);
        }
        for record in records.drain(..) {
            let (at, who, text) = match record {
                Record::Prompt { at, text } => (at, "you", text),
                Record::Reply { at, text } => (at, "agent", text),
                _ => continue,
            };
            if hits.iter().any(|h| h.who == who) {
                continue;
            }
            if let Some(text) = query.snippet(&text) {
                hits.push(Hit {
                    agent: agent.name(),
                    id: id.to_owned(),
                    at,
                    who,
                    text,
                });
            }
        }
        match hits.len() {
            0 | 1 => ControlFlow::Continue(()),
            _ => ControlFlow::Break(()),
        }
    })?;
    Ok((hits, !stopped))
}
