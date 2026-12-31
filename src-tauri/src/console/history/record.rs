//! What a line of a transcript says, whichever agent wrote it.

use std::collections::HashMap;

use chrono::DateTime;
use serde_json::Value;

use super::{claude, codex, MadeLink, PullLink, Tokens};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Agent {
    Claude,
    Codex,
}

impl Agent {
    pub fn name(self) -> &'static str {
        match self {
            Agent::Claude => "claude",
            Agent::Codex => "codex",
        }
    }

    /// Whether the line was written when one side said or did something.
    pub fn is_spoken(self, line: &[u8]) -> bool {
        match self {
            Agent::Claude => claude::is_spoken(line),
            Agent::Codex => true,
        }
    }
}

/// What a reader looks for. Lines without it are not taken apart.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Want {
    /// What the list of sessions shows.
    Card,
    /// What a session did.
    Deeds,
    /// What was said, by either side.
    Words,
}

pub enum Record {
    /// Where the session stood when the line was written. `spoken` when one
    /// side said or did something then.
    Place {
        cwd: Option<String>,
        branch: Option<String>,
        at: u64,
        spoken: bool,
    },
    /// Started by another agent and not by the user.
    Subagent,
    /// Typed by the user.
    Prompt {
        at: u64,
        text: String,
    },
    Reply {
        at: u64,
        text: String,
    },
    Recap {
        at: u64,
        text: String,
    },
    /// A name the user gave the session.
    Name(String),
    /// A name the agent made up for it.
    Title(String),
    /// The agent's own note of what was asked last.
    LastPrompt(String),
    Pull(PullLink),
    Spent {
        cost: Option<f64>,
        tokens: Option<Tokens>,
    },
    /// Milliseconds.
    Worked(u64),
    Model(String),
    Command,
    Edit(String),
    /// An edit already told of that came to nothing.
    NoEdit(String),
    Link(MadeLink),
}

/// A tool call whose result matters.
pub enum Call {
    Edit(String),
    /// With the title the page was given.
    Publish(Option<String>),
}

/// Reads the lines of one transcript, in their order.
pub struct Reader {
    pub agent: Agent,
    pub calls: HashMap<String, Call>,
    /// Where paths that are not absolute start.
    pub cwd: Option<String>,
    /// When the turn began that has not ended.
    pub turn: Option<u64>,
}

impl Reader {
    pub fn new(agent: Agent) -> Self {
        Reader {
            agent,
            calls: HashMap::new(),
            cwd: None,
            turn: None,
        }
    }

    pub fn matters(&self, line: &[u8], want: Want) -> bool {
        match self.agent {
            Agent::Claude => claude::matters(line, want, &self.calls),
            Agent::Codex => codex::matters(line, want),
        }
    }

    pub fn read(&mut self, line: &[u8], want: Want, out: &mut Vec<Record>) {
        if self.matters(line, want) {
            self.take_apart(line, out);
        }
    }

    pub fn take_apart(&mut self, line: &[u8], out: &mut Vec<Record>) {
        // A line cut in half or broken says nothing.
        let Ok(line) = serde_json::from_slice::<Value>(line) else {
            return;
        };
        match self.agent {
            Agent::Claude => claude::read(self, &line, out),
            Agent::Codex => codex::read(self, &line, out),
        }
    }
}

/// Text that is there and not empty.
pub fn text_of(value: &Value) -> Option<String> {
    value
        .as_str()
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(str::to_owned)
}

/// The epoch ms of "2026-12-31T19:10:00.123Z", or 0.
pub fn time_of(value: &Value) -> u64 {
    let time = value
        .as_str()
        .and_then(|t| DateTime::parse_from_rfc3339(t).ok());
    time.map_or(0, |t| t.timestamp_millis().max(0) as u64)
}
