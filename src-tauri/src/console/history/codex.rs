//! The transcripts of Codex: `sessions/<year>/<month>/<day>/rollout-*.jsonl`,
//! and those the user put away in `archived_sessions`.

use std::collections::HashMap;
use std::io::BufReader;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};

use serde_json::Value;

use super::lines::{each_line, Cursor, Needle, Since};
use super::record::{text_of, time_of, Agent, Reader, Record, Want};
use super::{folder, Tokens, Transcript};

/// Folders below `sessions`: year, month and day. A link in a circle ends here.
const DEPTH: usize = 3;

pub fn files(store: &Path) -> Vec<Transcript> {
    let mut found = Vec::new();
    for place in ["sessions", "archived_sessions"] {
        walk(&store.join(place), DEPTH, &mut found);
    }
    found
}

fn walk(dir: &Path, depth: usize, found: &mut Vec<Transcript>) {
    for path in folder(dir) {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        if let Some(id) = id_in(&name) {
            found.push(Transcript {
                agent: Agent::Codex,
                id: id.to_owned(),
                path,
            });
        } else if depth > 0 && path.is_dir() {
            walk(&path, depth - 1, found);
        }
    }
}

/// The id at the end of "rollout-2026-12-29T10-11-12-<id>.jsonl".
fn id_in(name: &str) -> Option<&str> {
    let rest = name.strip_prefix("rollout-")?.strip_suffix(".jsonl")?;
    rest.get("2026-12-29T10-11-12-".len()..)
        .filter(|id| !id.is_empty())
}

pub fn find(store: &Path, id: &str) -> Option<PathBuf> {
    files(store)
        .into_iter()
        .find(|t| t.id == id)
        .map(|t| t.path)
}

/// The names the user gave to sessions, in `session_index.jsonl`. The title
/// Codex makes up itself is in a database that is not read.
#[derive(Default)]
pub struct Names {
    cursor: Cursor,
    by_session: HashMap<String, String>,
}

impl Names {
    pub fn read_on(&mut self, store: &Path) {
        let file = match self.cursor.open(&store.join("session_index.jsonl")) {
            Ok(Since::Grown(file) | Since::New(file)) => file,
            Ok(Since::Same) | Err(_) => return,
        };
        let read = each_line(&mut BufReader::new(file), |line| {
            let line = serde_json::from_slice::<Value>(line).unwrap_or_default();
            if let (Some(id), Some(name)) = (text_of(&line["id"]), text_of(&line["thread_name"])) {
                self.by_session.insert(id, name);
            }
            ControlFlow::Continue(())
        });
        self.cursor.at += read.unwrap_or_default();
    }

    pub fn of(&self, id: &str) -> Option<&String> {
        self.by_session.get(id)
    }
}

/// Where the type of a line stands. What was said comes after it.
const HEAD: usize = 400;

static META: Needle = Needle::new(br#""type":"session_meta""#);
static USER: Needle = Needle::new(br#""type":"user_message""#);
static NAMED: Needle = Needle::new(br#""type":"thread_name_updated""#);
static TOKENS: Needle = Needle::new(br#""type":"token_count""#);
static TASK: Needle = Needle::new(br#""type":"task_"#);
static TURN: Needle = Needle::new(br#""type":"turn_"#);
static CALL: Needle = Needle::new(br#"_call","#);
static ASSISTANT: Needle = Needle::new(br#""role":"assistant""#);

pub fn matters(line: &[u8], want: Want) -> bool {
    let head = &line[..line.len().min(HEAD)];
    let has = |needles: &[&Needle]| needles.iter().any(|n| n.is_in(head));
    match want {
        Want::Card => has(&[&META, &USER, &NAMED]),
        Want::Words => has(&[&USER, &ASSISTANT]),
        Want::Deeds => has(&[&META, &USER, &TOKENS, &TASK, &TURN, &CALL]),
    }
}

pub fn read(reader: &mut Reader, line: &Value, out: &mut Vec<Record>) {
    let at = time_of(&line["timestamp"]);
    let payload = &line["payload"];
    let place = |cwd, branch| Record::Place {
        cwd,
        branch,
        at,
        spoken: true,
    };
    match line["type"].as_str() {
        Some("session_meta") => {
            // A fork goes on with the opening line of the session it came from.
            if reader.cwd.is_none() {
                reader.cwd = text_of(&payload["cwd"]);
                out.push(place(
                    reader.cwd.clone(),
                    text_of(&payload["git"]["branch"]),
                ));
                if !payload["source"]["subagent"].is_null() {
                    out.push(Record::Subagent);
                }
            }
        }
        Some("turn_context") => out.extend(text_of(&payload["model"]).map(Record::Model)),
        Some("event_msg") => {
            out.push(place(None, None));
            event(reader, payload, at, out);
        }
        Some("response_item") => {
            out.push(place(None, None));
            item(reader, payload, at, out);
        }
        _ => {}
    }
}

fn event(reader: &mut Reader, payload: &Value, at: u64, out: &mut Vec<Record>) {
    match payload["type"].as_str() {
        Some("user_message") => {
            out.extend(asked(payload).map(|text| Record::Prompt { at, text }));
        }
        Some("thread_name_updated") => {
            out.extend(text_of(&payload["thread_name"]).map(Record::Name))
        }
        Some("token_count") => {
            let total = &payload["info"]["total_token_usage"];
            if let Some(all) = total["input_tokens"].as_u64() {
                let cached = total["cached_input_tokens"].as_u64().unwrap_or(0);
                let output = total["output_tokens"].as_u64().unwrap_or(0);
                let tokens = Tokens {
                    input: all.saturating_sub(cached),
                    output,
                    cached,
                };
                out.push(Record::Spent {
                    cost: None,
                    tokens: Some(tokens),
                });
            }
        }
        Some("task_started" | "turn_started") => reader.turn = Some(at),
        Some("task_complete" | "turn_complete" | "turn_aborted") => {
            let since = reader.turn.take().map(|began| at.saturating_sub(began));
            out.extend(
                payload["duration_ms"]
                    .as_u64()
                    .or(since)
                    .map(Record::Worked),
            );
        }
        _ => {}
    }
}

/// What the user typed. Older versions send the instructions and the
/// surroundings the same way, and editors put theirs in front of the request.
fn asked(payload: &Value) -> Option<String> {
    let kind = payload["kind"].as_str().unwrap_or("plain");
    let text = text_of(&payload["message"])?;
    let typed = text
        .split_once("## My request for Codex:")
        .map_or(text.as_str(), |(_, own)| own);
    let typed = typed.trim();
    let by_codex = [
        "<environment_context",
        "<user_instructions",
        "<turn_aborted",
    ];
    let is_typed =
        kind == "plain" && !typed.is_empty() && !by_codex.iter().any(|t| typed.starts_with(t));
    is_typed.then(|| typed.to_owned())
}

fn item(reader: &Reader, payload: &Value, at: u64, out: &mut Vec<Record>) {
    match payload["type"].as_str() {
        Some("message") if payload["role"] == "assistant" => {
            for part in payload["content"].as_array().into_iter().flatten() {
                out.extend(text_of(&part["text"]).map(|text| Record::Reply { at, text }));
            }
        }
        Some("local_shell_call") => out.push(Record::Command),
        Some("function_call" | "custom_tool_call") => {
            // Arguments are JSON inside of a string, input is plain text.
            let arguments = payload["arguments"].as_str();
            let arguments = arguments.and_then(|a| serde_json::from_str(a).ok());
            let mut patched = Vec::new();
            patches(
                arguments.as_ref().unwrap_or(&payload["input"]),
                &mut patched,
            );
            let shell = ["shell", "shell_command", "exec_command", "container.exec"];
            if patched.is_empty() && shell.iter().any(|name| payload["name"] == *name) {
                out.push(Record::Command);
            }
            // Paths in a patch start at the folder of the session.
            let cwd = Path::new(reader.cwd.as_deref().unwrap_or_default());
            let whole = |path: &str| cwd.join(path).to_string_lossy().into_owned();
            out.extend(patched.iter().map(|path| Record::Edit(whole(path))));
        }
        _ => {}
    }
}

/// The files in the patches somewhere in `value`. Some models have a tool for
/// `apply_patch`, others run it in the shell.
fn patches(value: &Value, files: &mut Vec<String>) {
    match value {
        Value::String(text) if text.contains("*** Begin Patch") => {
            for line in text.lines() {
                let of = ["*** Update File: ", "*** Add File: ", "*** Delete File: "];
                let path = of.iter().find_map(|start| line.strip_prefix(start));
                files.extend(path.map(|p| p.trim().to_owned()));
            }
        }
        Value::Array(all) => all.iter().for_each(|v| patches(v, files)),
        Value::Object(all) => all.values().for_each(|v| patches(v, files)),
        _ => {}
    }
}
