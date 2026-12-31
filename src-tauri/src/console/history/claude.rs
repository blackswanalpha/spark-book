//! The transcripts of Claude Code: `projects/<slug>/<sessionId>.jsonl`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde_json::Value;

use super::lines::Needle;
use super::record::{text_of, time_of, Agent, Call, Reader, Record, Want};
use super::{folder, MadeLink, PullLink, Tokens, Transcript};

/// Claude Code cuts a slug here and adds a hash.
const SLUG: usize = 200;

/// The name of the folder for sessions started in `cwd`. Every other sign
/// becomes a dash, so one name can stand for several folders.
fn slug(cwd: &Path) -> String {
    let units = cwd.to_string_lossy().encode_utf16().collect::<Vec<_>>();
    let sign = |u: &u16| char::from_u32(u32::from(*u)).filter(char::is_ascii_alphanumeric);
    units
        .iter()
        .take(SLUG)
        .map(|u| sign(u).unwrap_or('-'))
        .collect()
}

/// The transcripts that may belong to sessions started in one of `roots` or
/// below. The slug narrows the search and the `cwd` in the file decides.
pub fn files(store: &Path, roots: &[PathBuf]) -> Vec<Transcript> {
    let slugs: Vec<String> = roots.iter().map(|r| slug(r)).collect();
    let may_hold = |dir: &Path| {
        let name = dir.file_name().unwrap_or_default().to_string_lossy();
        slugs.iter().any(|s| {
            name.get(..s.len())
                .is_some_and(|n| n.eq_ignore_ascii_case(s))
        })
    };
    let dirs = folder(&store.join("projects"));
    dirs.iter()
        .filter(|d| may_hold(d))
        .flat_map(|d| folder(d))
        .filter_map(transcript)
        .collect()
}

fn transcript(path: PathBuf) -> Option<Transcript> {
    let id = path.file_name()?.to_str()?.strip_suffix(".jsonl")?;
    // Older versions kept the transcripts of subagents beside the others.
    if id.starts_with("agent-") {
        return None;
    }
    Some(Transcript {
        agent: Agent::Claude,
        id: id.to_owned(),
        path,
    })
}

/// The transcript of session `id`, wherever it was started.
pub fn find(store: &Path, id: &str) -> Option<PathBuf> {
    let name = format!("{id}.jsonl");
    let found = folder(&store.join("projects"))
        .into_iter()
        .map(|dir| dir.join(&name));
    found
        .filter(|f| f.is_file())
        .max_by_key(|f| f.metadata().and_then(|m| m.modified()).ok())
}

/// Whether what was typed asks the agent something. A shell command after an
/// exclamation mark does not, and neither does a command alone: nearly all of
/// those are for the screen, as `/clear` is, and often cut short, as `/cle`.
pub fn asks(typed: &str) -> bool {
    let typed = typed.trim();
    let is_command = typed.starts_with('/') && !typed.contains(char::is_whitespace);
    !typed.is_empty() && !typed.starts_with('!') && !is_command
}

/// Records of these types start with their type. All others that do are of no
/// use, and a sixth of a transcript.
const NOTES: &[&[u8]] = &[
    b"ai-title",
    b"custom-title",
    b"agent-name",
    b"last-prompt",
    b"pr-link",
    b"cost-state",
    b"frame-link",
];
const TALK: &[&[u8]] = &[b"user", b"assistant", b"system", b"attachment"];

/// Where an attachment tells its type.
const HEAD: usize = 400;

static USER: Needle = Needle::new(br#""type":"user""#);
static ASSISTANT: Needle = Needle::new(br#""type":"assistant""#);
static SYSTEM: Needle = Needle::new(br#""type":"system""#);
static TEXT: Needle = Needle::new(br#""type":"text""#);
static TOOL_USE: Needle = Needle::new(br#""type":"tool_use""#);
static TOOL_RESULT: Needle = Needle::new(br#""type":"tool_result""#);
static FAILED: Needle = Needle::new(br#""is_error":true"#);
static ATTACHMENT: Needle = Needle::new(br#""attachment":{"#);
static QUEUED: Needle = Needle::new(br#""type":"queued_command""#);
static RECAP: Needle = Needle::new(br#""subtype":"away_summary""#);
static TURN: Needle = Needle::new(br#""subtype":"turn_duration""#);
static PAGE: Needle = Needle::new(br"https://claude.ai/");

/// The type of a line that starts with it.
fn first_type(line: &[u8]) -> Option<&[u8]> {
    line.strip_prefix(br#"{"type":""#)?
        .split(|b| *b == b'"')
        .next()
}

/// Whether the line is part of the conversation, and not a note about it.
fn is_talk(line: &[u8]) -> bool {
    first_type(line).is_none_or(|t| TALK.contains(&t))
}

pub fn is_spoken(line: &[u8]) -> bool {
    let spoken = [&USER, &ASSISTANT, &SYSTEM].iter().any(|n| n.is_in(line));
    is_talk(line) && spoken && !RECAP.is_in(line)
}

/// Quotes inside of text are escaped, so what the needles find is structure
/// and never something that was said.
pub fn matters(line: &[u8], want: Want, calls: &HashMap<String, Call>) -> bool {
    if !is_talk(line) {
        return want != Want::Words && first_type(line).is_some_and(|t| NOTES.contains(&t));
    }
    let head = &line[..line.len().min(HEAD)];
    if ATTACHMENT.is_in(head) {
        return QUEUED.is_in(head);
    }
    // Half of a transcript is what tools gave back.
    if TOOL_RESULT.is_in(line) {
        return want == Want::Deeds
            && !calls.is_empty()
            && (FAILED.is_in(line) || PAGE.is_in(line));
    }
    if ASSISTANT.is_in(line) {
        return match want {
            Want::Card => false,
            Want::Words => TEXT.is_in(line),
            Want::Deeds => TEXT.is_in(line) || TOOL_USE.is_in(line),
        };
    }
    USER.is_in(line) || want != Want::Words && (RECAP.is_in(line) || TURN.is_in(line))
}

pub fn read(reader: &mut Reader, line: &Value, out: &mut Vec<Record>) {
    let kind = line["type"].as_str().unwrap_or_default();
    match kind {
        "ai-title" => out.extend(text_of(&line["aiTitle"]).map(Record::Title)),
        "custom-title" => out.extend(text_of(&line["customTitle"]).map(Record::Name)),
        "agent-name" => out.extend(text_of(&line["agentName"]).map(Record::Name)),
        "last-prompt" => {
            let last = text_of(&line["lastPrompt"]).filter(|t| asks(t));
            out.extend(last.map(Record::LastPrompt));
        }
        "pr-link" => out.extend(pull(line).map(Record::Pull)),
        "cost-state" => out.push(Record::Spent {
            cost: line["totalCostUSD"].as_f64(),
            tokens: tokens(line),
        }),
        "frame-link" => {
            if let Some(url) = line["frameUrl"].as_str().and_then(page) {
                out.push(Record::Link(MadeLink {
                    url,
                    title: text_of(&line["title"]),
                }));
            }
        }
        "user" | "assistant" | "system" | "attachment" if line["isSidechain"] != true => {
            let at = time_of(&line["timestamp"]);
            out.push(Record::Place {
                cwd: text_of(&line["cwd"]),
                // What git calls no branch at all.
                branch: text_of(&line["gitBranch"]).filter(|b| b != "HEAD"),
                at,
                spoken: kind != "attachment" && line["subtype"] != "away_summary",
            });
            match kind {
                "user" => user(reader, line, at, out),
                "assistant" => assistant(reader, line, at, out),
                "attachment" => out.extend(queued(line).map(|text| Record::Prompt { at, text })),
                _ => system(line, at, out),
            }
        }
        _ => {}
    }
}

fn pull(line: &Value) -> Option<PullLink> {
    Some(PullLink {
        number: line["prNumber"].as_u64()?,
        url: text_of(&line["prUrl"]).filter(|u| u.starts_with("https://"))?,
        repo: text_of(&line["prRepository"])?,
    })
}

/// The sum over all models, subagents included. What was written to the cache
/// was sent, so it counts as input.
fn tokens(line: &Value) -> Option<Tokens> {
    let models = line["modelUsage"].as_object().filter(|m| !m.is_empty())?;
    let sum = |key: &str| models.values().filter_map(|m| m[key].as_u64()).sum::<u64>();
    Some(Tokens {
        input: sum("inputTokens") + sum("cacheCreationInputTokens"),
        output: sum("outputTokens"),
        cached: sum("cacheReadInputTokens"),
    })
}

fn system(line: &Value, at: u64, out: &mut Vec<Record>) {
    match line["subtype"].as_str() {
        Some("away_summary") => {
            if let Some(text) = text_of(&line["content"]) {
                // "(disable recaps in /config)" is for its own screen.
                let hint = text.rfind('(').filter(|i| text[*i..].contains("/config"));
                let text = text[..hint.unwrap_or(text.len())].trim_end().to_owned();
                out.push(Record::Recap { at, text });
            }
        }
        Some("turn_duration") => out.extend(line["durationMs"].as_u64().map(Record::Worked)),
        _ => {}
    }
}

fn assistant(reader: &mut Reader, line: &Value, at: u64, out: &mut Vec<Record>) {
    // "<synthetic>" is Claude Code itself, saying for example that it is offline.
    let Some(model) = text_of(&line["message"]["model"]).filter(|m| !m.starts_with('<')) else {
        return;
    };
    out.push(Record::Model(model));
    for block in line["message"]["content"].as_array().into_iter().flatten() {
        match block["type"].as_str() {
            Some("text") => {
                out.extend(text_of(&block["text"]).map(|text| Record::Reply { at, text }))
            }
            Some("tool_use") => tool_use(reader, block, out),
            _ => {}
        }
    }
}

fn tool_use(reader: &mut Reader, block: &Value, out: &mut Vec<Record>) {
    let (Some(id), Some(name)) = (text_of(&block["id"]), block["name"].as_str()) else {
        return;
    };
    let input = &block["input"];
    match name {
        "Bash" | "PowerShell" => out.push(Record::Command),
        "Edit" | "Write" | "MultiEdit" | "NotebookEdit" => {
            let path = text_of(&input["file_path"]).or_else(|| text_of(&input["notebook_path"]));
            if let Some(path) = path {
                out.push(Record::Edit(path.clone()));
                reader.calls.insert(id, Call::Edit(path));
            }
        }
        _ if publishes(name) => {
            reader
                .calls
                .insert(id, Call::Publish(text_of(&input["title"])));
        }
        _ => {}
    }
}

/// Claude Code's own `Artifact` tool, or one of the artifacts server, such as
/// `mcp__claude-artifacts__publish_files`.
fn publishes(tool: &str) -> bool {
    let of_server = tool
        .rsplit_once("__")
        .filter(|(server, _)| server.contains("artifacts"));
    tool == "Artifact"
        || of_server.is_some_and(|(_, tool)| {
            ["publish", "edit", "create"]
                .iter()
                .any(|verb| tool.starts_with(verb))
        })
}

fn user(reader: &mut Reader, line: &Value, at: u64, out: &mut Vec<Record>) {
    let content = &line["message"]["content"];
    let blocks = content.as_array().into_iter().flatten();
    let mut results = blocks.filter(|b| b["type"] == "tool_result").peekable();
    if results.peek().is_none() {
        out.extend(asked(line, content).map(|text| Record::Prompt { at, text }));
        return;
    }
    for result in results {
        let call = result["tool_use_id"]
            .as_str()
            .and_then(|id| reader.calls.remove(id));
        match call {
            Some(Call::Edit(path)) if result["is_error"] == true => out.push(Record::NoEdit(path)),
            Some(Call::Publish(title)) if result["is_error"] != true => {
                out.extend(published(&result["content"], title).map(Record::Link))
            }
            _ => {}
        }
    }
}

/// The page that a publishing tool tells of. It answers in JSON with `url` and
/// `title`, or in words with the address among them.
fn published(content: &Value, title: Option<String>) -> Option<MadeLink> {
    let parts = texts(content);
    let url = parts.iter().find_map(|p| page(p))?;
    let json = parts
        .iter()
        .find_map(|p| serde_json::from_str::<Value>(p).ok());
    Some(MadeLink {
        url,
        title: json.and_then(|j| text_of(&j["title"])).or(title),
    })
}

/// The first address of an artifact in `text`.
fn page(text: &str) -> Option<String> {
    text.match_indices("https://claude.ai/")
        .find_map(|(at, _)| {
            let end = |c: char| c.is_whitespace() || "\"'`<>()[]\\".contains(c);
            let url = text[at..]
                .split(end)
                .next()?
                .trim_end_matches(['.', ',', ';', ':']);
            url.contains("/artifact").then(|| url.to_owned())
        })
}

/// Text blocks of a message, or all of it when it is plain text.
fn texts(content: &Value) -> Vec<&str> {
    match content {
        Value::String(text) => vec![text],
        Value::Array(blocks) => blocks.iter().filter_map(|b| b["text"].as_str()).collect(),
        _ => Vec::new(),
    }
}

/// What the user sent while the agent worked.
fn queued(line: &Value) -> Option<String> {
    let queued = &line["attachment"];
    let typed = queued["type"] == "queued_command" && queued["commandMode"] == "prompt";
    typed.then(|| asked(queued, &queued["prompt"]))?
}

/// What the user typed, when `line` is that and not something Claude Code
/// wrote in the user's place.
fn asked(line: &Value, content: &Value) -> Option<String> {
    let set = |key: &str| line[key] == true;
    if set("isMeta") || set("isCompactSummary") || set("isVisibleInTranscriptOnly") {
        return None;
    }
    // Newer versions say who sent it. Prompts sent through `claude -p`, as the
    // conversations in sparkBook are, and those of older versions do not.
    if line["origin"]["kind"]
        .as_str()
        .is_some_and(|kind| kind != "human")
    {
        return None;
    }
    let parts = texts(content)
        .into_iter()
        .filter_map(typed)
        .collect::<Vec<_>>();
    Some(parts.join("\n")).filter(|text| !text.is_empty())
}

/// How text starts that was not typed.
const NOT_TYPED: &[&str] = &[
    "<task-notification",
    "<local-command-",
    "<command-name",
    "<bash-",
    "<ide_",
    "<user-prompt-submit-hook",
    "<teammate-message",
    "[Request interrupted",
    "Caveat: The messages below were generated by the user while running local commands",
];

fn typed(text: &str) -> Option<String> {
    let between = |from: &str, to: &str| Some(text.split_once(from)?.1.split_once(to)?.0.trim());
    // A command that asks the agent something starts with its message, one for
    // the screen with its name.
    if text.trim_start().starts_with("<command-message>") {
        let name = between("<command-name>", "</command-name>")?;
        let args = between("<command-args>", "</command-args>").unwrap_or_default();
        return Some(format!("{name} {args}").trim_end().to_owned());
    }
    let mut typed = text.to_owned();
    while let Some(start) = typed.find("<system-reminder>") {
        const END: &str = "</system-reminder>";
        let end = typed[start..]
            .find(END)
            .map_or(typed.len(), |i| start + i + END.len());
        typed.replace_range(start..end, "");
    }
    let typed = typed.trim();
    let is_typed = !typed.is_empty() && !NOT_TYPED.iter().any(|start| typed.starts_with(start));
    is_typed.then(|| typed.to_owned())
}
