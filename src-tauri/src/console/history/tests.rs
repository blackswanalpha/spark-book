//! Over transcripts made up here, in the shape the agents write them.

use std::fs::{self, OpenOptions};
use std::io::Write;

use chrono::{DateTime, FixedOffset};
use serde_json::{json, Value};

use super::*;

/// A folder with a store of each agent in it, gone when the test ends.
struct Store {
    dir: PathBuf,
    history: History,
}

impl Store {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("spark-history-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        // The temporary folder of macOS is behind a link.
        #[cfg(unix)]
        let dir = dir.canonicalize().unwrap();
        // Another name than `.claude`, as with CLAUDE_CONFIG_DIR.
        let history = History::new(Some(dir.join("my claude")), Some(dir.join("my codex")));
        Store { dir, history }
    }

    /// A project that need not be there.
    fn project(&self, name: &str) -> String {
        self.dir
            .join("code")
            .join(name)
            .to_string_lossy()
            .into_owned()
    }

    fn write(&self, path: &str, lines: &[String]) -> PathBuf {
        let path = self.dir.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .unwrap();
        file.write_all(lines.concat().as_bytes()).unwrap();
        path
    }

    /// The transcript of a session started in `cwd`.
    fn claude(&self, cwd: &str, id: &str, lines: &[String]) -> PathBuf {
        let slug: String = cwd
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
            .collect();
        self.write(&format!("my claude/projects/{slug}/{id}.jsonl"), lines)
    }

    fn codex(&self, id: &str, lines: &[String]) -> PathBuf {
        let name = format!("my codex/sessions/2026/12/29/rollout-2026-12-29T10-11-12-{id}.jsonl");
        self.write(&name, lines)
    }

    fn ids(&self, root: &str) -> Vec<String> {
        self.history
            .sessions(root)
            .into_iter()
            .map(|c| c.id)
            .collect()
    }
}

impl Drop for Store {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

/// 2026-12-30 at 10:00 and `s` seconds, UTC.
fn at(s: u64) -> u64 {
    1_798_624_800_000 + s * 1000
}

fn stamp(s: u64) -> String {
    DateTime::from_timestamp_millis(at(s) as i64)
        .unwrap()
        .to_rfc3339()
}

/// A line that starts with its type, as notes do.
fn note(kind: &str, rest: Value) -> String {
    format!("{{\"type\":\"{kind}\",{}\n", &rest.to_string()[1..])
}

/// A line of the conversation, with `more` in it.
fn talk(kind: &str, cwd: &str, s: u64, more: Value) -> String {
    let place = json!({ "cwd": cwd, "gitBranch": "main", "timestamp": stamp(s) }).to_string();
    let more = more.to_string();
    let more = more[1..more.len() - 1].to_owned();
    format!(
        "{{\"parentUuid\":null,\"type\":\"{kind}\",{more},{}\n",
        &place[1..]
    )
}

fn you(cwd: &str, s: u64, text: &str) -> String {
    talk(
        "user",
        cwd,
        s,
        json!({ "message": { "role": "user", "content": text } }),
    )
}

fn says(cwd: &str, s: u64, content: Value) -> String {
    let message = json!({ "model": "claude-test-1", "role": "assistant", "content": [content] });
    talk("assistant", cwd, s, json!({ "message": message }))
}

fn reply(cwd: &str, s: u64, text: &str) -> String {
    says(cwd, s, json!({ "type": "text", "text": text }))
}

fn calls(cwd: &str, s: u64, id: &str, name: &str, input: Value) -> String {
    says(
        cwd,
        s,
        json!({ "type": "tool_use", "id": id, "name": name, "input": input }),
    )
}

fn result(cwd: &str, s: u64, id: &str, failed: bool, content: &str) -> String {
    let block =
        json!({ "type": "tool_result", "tool_use_id": id, "is_error": failed, "content": content });
    talk(
        "user",
        cwd,
        s,
        json!({ "message": { "role": "user", "content": [block] } }),
    )
}

fn codex(kind: &str, s: u64, payload: Value) -> String {
    let payload = payload.to_string();
    format!(
        "{{\"timestamp\":\"{}\",\"type\":\"{kind}\",\"payload\":{payload}}}\n",
        stamp(s)
    )
}

/// The payload of a Codex line, which starts with its type.
fn codex_event(kind: &str, s: u64, event: &str, more: Value) -> String {
    let more = more.to_string();
    let start = format!("{{\"timestamp\":\"{}\",\"type\":\"{kind}\"", stamp(s));
    format!(
        "{start},\"payload\":{{\"type\":\"{event}\",{}}}\n",
        &more[1..]
    )
}

#[test]
fn lists_what_was_started_in_the_folder_or_below() {
    let store = Store::new();
    let (root, sibling) = (store.project("spark"), store.project("spark-landing"));
    let below = store.project("spark/.worktrees/fast");
    store.claude(&root, "in-root", &[you(&root, 1, "tidy the shelves")]);
    store.claude(&below, "in-worktree", &[you(&below, 5, "sort the seeds")]);
    store.claude(
        &sibling,
        "in-sibling",
        &[you(&sibling, 9, "water the ferns")],
    );
    // The same slug as a folder below the root has, but another folder.
    let twin = store.project("spark-x");
    store.claude(&twin, "in-twin", &[you(&twin, 9, "count the pots")]);
    let meta = |cwd: &str| codex("session_meta", 0, json!({ "id": "x", "cwd": cwd }));
    let asks = |s| {
        codex_event(
            "event_msg",
            s,
            "user_message",
            json!({ "message": "mix soil" }),
        )
    };
    store.codex("cc-1", &[meta(&below), asks(3)]);
    store.codex("cc-2", &[meta(&sibling), asks(4)]);

    assert_eq!(store.ids(&root), ["in-worktree", "cc-1", "in-root"]);
    assert_eq!(
        store.ids(&format!("{root}/")),
        ["in-worktree", "cc-1", "in-root"]
    );
    assert_eq!(store.ids(&below), ["in-worktree", "cc-1"]);
    assert_eq!(store.ids(&sibling), ["in-sibling", "cc-2"]);
    assert!(store.ids("").is_empty());
    assert!(store.ids("code").is_empty());
}

#[test]
fn a_session_belongs_to_the_folder_it_was_started_in() {
    let store = Store::new();
    let (root, deep) = (store.project("app"), store.project("app/deep"));
    store.claude(
        &root,
        "a",
        &[you(&root, 1, "look around"), you(&deep, 2, "and in here")],
    );
    let cards = store.history.sessions(&root);
    assert_eq!(cards[0].cwd, root);
    assert!(store.ids(&deep).is_empty());
}

#[test]
fn a_card_says_how_the_session_stands() {
    let store = Store::new();
    let root = store.project("app");
    let pull = |n: u64| {
        let url = format!("https://github.com/me/app/pull/{n}");
        note(
            "pr-link",
            json!({ "prNumber": n, "prUrl": url, "prRepository": "me/app" }),
        )
    };
    let recap = json!({ "subtype": "away_summary", "content": "Two beds left. (off in /config)" });
    let path = store.claude(
        &root,
        "a",
        &[
            you(&root, 1, "plan the beds"),
            note("ai-title", json!({ "aiTitle": "Old title" })),
            pull(1),
            pull(2),
            reply(&root, 3, "Done."),
            note("ai-title", json!({ "aiTitle": "Garden beds" })),
            note("last-prompt", json!({ "lastPrompt": "now the paths" })),
            talk("system", &root, 4, recap),
            pull(1),
            note(
                "cost-state",
                json!({ "totalCostUSD": 1.25, "modelUsage": {} }),
            ),
        ],
    );
    let card = store.history.sessions(&root).remove(0);
    assert_eq!((card.agent, card.title.as_str()), ("claude", "Garden beds"));
    assert_eq!(card.last_prompt.as_deref(), Some("now the paths"));
    assert_eq!(card.recap.as_deref(), Some("Two beds left."));
    assert_eq!(card.branch.as_deref(), Some("main"));
    assert_eq!((card.started, card.updated), (at(1), at(3)));
    assert_eq!(
        card.pulls.iter().map(|p| p.number).collect::<Vec<_>>(),
        [2, 1]
    );
    assert_eq!((card.cost, card.prompts), (Some(1.25), Some(1)));
    assert_eq!(card.bytes, path.metadata().unwrap().len());

    // The user's own name for it stays, whatever the agent calls it later.
    store.claude(
        &root,
        "a",
        &[
            note("custom-title", json!({ "customTitle": "Beds" })),
            note("ai-title", json!({ "aiTitle": "Garden paths" })),
        ],
    );
    assert_eq!(store.history.sessions(&root)[0].title, "Beds");
}

#[test]
fn finds_a_title_far_from_the_end_and_past_very_long_lines() {
    let store = Store::new();
    let root = store.project("app");
    let long = "x".repeat(300_000);
    let titled = [
        you(&root, 1, &"far too long to be the title ".repeat(1000)),
        note("ai-title", json!({ "aiTitle": "Far back" })),
        result(&root, 2, "t", false, &long),
        reply(&root, 3, "ok"),
    ];
    store.claude(&root, "far", &titled);
    // Without a title it is called by the first thing said, here after 1.5 MB.
    let untitled = [
        talk(
            "attachment",
            &root,
            1,
            json!({ "attachment": { "content": long.repeat(5) } }),
        ),
        you(&root, 4, "  prune\n the   roses "),
        result(&root, 5, "t", false, &long.repeat(5)),
    ];
    store.claude(&root, "untitled", &untitled);
    let cards = store.history.sessions(&root);
    let titles: Vec<_> = cards
        .iter()
        .map(|c| (c.title.as_str(), c.updated))
        .collect();
    assert_eq!(titles, [("prune the roses", at(5)), ("Far back", at(3))]);
    assert_eq!(
        store
            .history
            .session("claude", "untitled")
            .unwrap()
            .prompts
            .len(),
        1
    );
}

#[test]
fn a_session_always_has_a_title() {
    let store = Store::new();
    let root = store.project("app");
    // More than is read from its beginning and its end together.
    let long = "x".repeat(1 << 20);
    let mut lines = vec![reply(&root, 1, "ok")];
    lines.extend((2..12).map(|s| result(&root, s, "t", false, &long)));
    store.claude(&root, "quiet", &lines);
    let asked = json!({ "display": "go on", "timestamp": at(1), "project": root, "sessionId": "quiet" });
    store.write("my claude/history.jsonl", &[format!("{asked}\n")]);
    let cards = store.history.sessions(&root);
    assert_eq!(cards.len(), 1);
    assert_eq!(cards[0].title, "Untitled session");
}

#[test]
fn the_time_of_the_last_word_is_never_that_of_the_first() {
    let store = Store::new();
    let root = store.project("app");
    let blob = |size: usize| note("api-request-blob", json!({ "hash": "x".repeat(size) }));
    let title = || note("ai-title", json!({ "aiTitle": "Ferns" }));
    let path = store.claude(
        &root,
        "a",
        &[you(&root, 1, "water"), blob(200_000), title()],
    );
    let written = |path: &Path| {
        let time = path.metadata().unwrap().modified().unwrap();
        time.duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64
    };
    let updated = || store.history.sessions(&root)[0].updated;
    assert_eq!(updated(), written(&path));
    store.claude(&root, "a", &[reply(&root, 9, "done"), title()]);
    assert_eq!(updated(), at(9));
    store.claude(&root, "a", &[title()]);
    assert_eq!(updated(), at(9));
    store.claude(&root, "a", &[blob(200_000), title()]);
    assert_eq!(updated(), written(&path));
}

#[test]
fn passes_over_what_is_broken_or_no_conversation() {
    let store = Store::new();
    let root = store.project("app");
    store.claude(
        &root,
        "cut",
        &[
            "not json\n".into(),
            you(&root, 1, "stack the pots"),
            note("ai-title", json!({ "aiTitle": "Pots" })),
            "{\"type\":\"ai-title\",\"aiTitle\":\"Po".into(),
        ],
    );
    store.claude(&root, "empty", &[]);
    let meta = talk(
        "user",
        &root,
        1,
        json!({ "isMeta": true, "message": { "content": "hook" } }),
    );
    store.claude(&root, "nobody-spoke", &[meta]);
    let mistyped = json!({ "display": "/exti", "timestamp": at(1), "project": root,
        "sessionId": "nobody-spoke" });
    store.write("my claude/history.jsonl", &[format!("{mistyped}\n")]);
    let side = json!({ "isSidechain": true, "message": { "content": "go and look" } });
    store.claude(&root, "side", &[talk("user", &root, 1, side)]);
    store.claude(&root, "agent-1", &[you(&root, 1, "go and look")]);
    let source = json!({ "subagent": "review" });
    let meta = codex(
        "session_meta",
        0,
        json!({ "id": "x", "cwd": root, "source": source }),
    );
    let asked = codex_event(
        "event_msg",
        1,
        "user_message",
        json!({ "message": "review it" }),
    );
    store.codex("by-an-agent", &[meta, asked]);
    fs::create_dir_all(store.dir.join("my claude/projects/x/folder.jsonl")).unwrap();

    let cards = store.history.sessions(&root);
    assert_eq!(
        cards.iter().map(|c| c.title.as_str()).collect::<Vec<_>>(),
        ["Pots"]
    );

    // The rest of the line comes, and the line counts.
    store.claude(&root, "cut", &["ts and pans\"}\n".into()]);
    assert_eq!(store.history.sessions(&root)[0].title, "Pots and pans");
}

#[cfg(unix)]
#[test]
fn links_in_a_circle_and_closed_folders_do_no_harm() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let store = Store::new();
    let root = store.project("app");
    let path = store.claude(&root, "a", &[you(&root, 1, "hang the lamps")]);
    let dir = path.parent().unwrap();
    symlink(dir, format!("{}-again", dir.display())).unwrap();
    let meta = codex("session_meta", 0, json!({ "id": "x", "cwd": root }));
    let asked = codex_event(
        "event_msg",
        2,
        "user_message",
        json!({ "message": "mix soil" }),
    );
    store.codex("cc", &[meta, asked]);
    let sessions = store.dir.join("my codex/sessions");
    symlink(&sessions, sessions.join("2026/round")).unwrap();
    symlink(store.dir.join("gone"), dir.join("gone.jsonl")).unwrap();
    let closed = PathBuf::from(format!("{}-closed", dir.display()));
    fs::create_dir(&closed).unwrap();
    fs::set_permissions(&closed, fs::Permissions::from_mode(0o000)).unwrap();

    assert_eq!(store.ids(&root), ["cc", "a"]);
    // The project itself may be a link: agents write down where it leads to.
    fs::create_dir_all(&root).unwrap();
    let link = store.dir.join("link");
    symlink(&root, &link).unwrap();
    assert_eq!(store.ids(link.to_str().unwrap()), ["cc", "a"]);
    fs::set_permissions(&closed, fs::Permissions::from_mode(0o700)).unwrap();
}

#[test]
fn only_what_the_user_typed_is_a_prompt() {
    let store = Store::new();
    let root = store.project("app");
    let from = |kind: &str, text: &str| {
        let message = json!({ "content": text });
        talk(
            "user",
            &root,
            1,
            json!({ "origin": { "kind": kind }, "message": message }),
        )
    };
    let flag = |flag: &str| {
        talk(
            "user",
            &root,
            1,
            json!({ flag: true, "message": { "content": "not typed" } }),
        )
    };
    let queued = |kind: &str, text: &str| {
        let what = json!({ "commandMode": "prompt", "origin": { "kind": kind }, "prompt": text });
        let what = format!("{{\"type\":\"queued_command\",{}", &what.to_string()[1..]);
        let what = serde_json::from_str::<Value>(&what).unwrap();
        talk("attachment", &root, 2, json!({ "attachment": what }))
    };
    let parts = json!({ "message": { "content": [
        { "type": "text", "text": "<ide_opened_file>a.txt</ide_opened_file>" },
        { "type": "image", "source": {} },
        { "type": "text", "text": "look at this<system-reminder>be kind</system-reminder>" },
    ] } });
    store.claude(
        &root,
        "a",
        &[
            you(&root, 1, "one"),
            from("human", "two"),
            from("peer", "not typed"),
            from(
                "task-notification",
                "<task-notification>x</task-notification>",
            ),
            result(&root, 1, "t", false, "not typed"),
            flag("isMeta"),
            flag("isSidechain"),
            flag("isCompactSummary"),
            you(&root, 1, "[Request interrupted by user]"),
            you(&root, 1, "<local-command-stdout>ok</local-command-stdout>"),
            you(
                &root,
                1,
                "<command-name>/model</command-name><command-args>x</command-args>",
            ),
            you(
                &root,
                1,
                "<command-message>tidy</command-message>\n<command-name>/tidy</command-name>\n\
                 <command-args>the shed</command-args>",
            ),
            talk("user", &root, 1, parts),
            queued("human", "three"),
            queued("peer", "not typed"),
        ],
    );
    let detail = store.history.session("claude", "a").unwrap();
    let texts: Vec<_> = detail.prompts.iter().map(|p| p.text.as_str()).collect();
    assert_eq!(
        texts,
        ["one", "two", "/tidy the shed", "look at this", "three"]
    );
    assert_eq!(detail.prompts[4].at, at(2));
}

#[test]
fn a_conversation_tells_what_was_done() {
    let store = Store::new();
    let root = store.project("app");
    let page = "https://claude.ai/artifact/AbC-1";
    let made = json!({ "contract": "1", "title": "Seed table", "url": page }).to_string();
    let publish = "mcp__claude-artifacts__publish_files";
    let usage = json!({ "a": { "inputTokens": 10, "cacheCreationInputTokens": 5,
        "cacheReadInputTokens": 100, "outputTokens": 7 }, "b": { "inputTokens": 1 } });
    let turn = |ms: u64| json!({ "subtype": "turn_duration", "durationMs": ms });
    let path = store.claude(
        &root,
        "a",
        &[
            you(&root, 1, "draw up a table"),
            // What was sent over the network repeats all of it.
            note(
                "api-request-blob",
                json!({ "message": { "content": [
                { "type": "tool_use", "name": "Bash", "id": "b0", "input": {} }] } }),
            ),
            calls(&root, 2, "b1", "Bash", json!({ "command": "ls" })),
            calls(&root, 3, "e1", "Edit", json!({ "file_path": "/app/a.txt" })),
            result(&root, 3, "e1", false, "done"),
            calls(
                &root,
                4,
                "e2",
                "Write",
                json!({ "file_path": "/app/a.txt" }),
            ),
            calls(&root, 5, "e3", "Edit", json!({ "file_path": "/app/b.txt" })),
            result(&root, 5, "e3", true, "the user said no"),
            calls(&root, 6, "r1", "Read", json!({ "file_path": "/app/c.txt" })),
            result(
                &root,
                6,
                "r1",
                false,
                "see https://claude.ai/artifact/not-mine",
            ),
            talk("system", &root, 7, turn(4000)),
            note(
                "cost-state",
                json!({ "totalCostUSD": 0.5, "modelUsage": usage }),
            ),
            calls(
                &root,
                8,
                "p1",
                publish,
                json!({ "files": [], "title": "x" }),
            ),
        ],
    );
    let before = store.history.session("claude", "a").unwrap();
    assert!(before.links.is_empty());
    let file = |path: &str, edits| TouchedFile {
        path: path.into(),
        edits,
    };
    assert_eq!(before.files, [file("/app/a.txt", 2)]);
    assert_eq!(
        (before.commands, before.worked, before.cost),
        (1, 4000, Some(0.5))
    );
    assert_eq!(
        before.tokens,
        Some(Tokens {
            input: 16,
            output: 7,
            cached: 100
        })
    );
    assert_eq!(before.models, ["claude-test-1"]);

    // It goes on: the result of a call that was read before, and more of all.
    store.claude(
        &root,
        "a",
        &[
            result(&root, 9, "p1", false, &made),
            talk("system", &root, 9, turn(500)),
            you(&root, 10, "good, and now"),
            "{\"type\":\"user\",\"message\":{\"content\":\"half".into(),
        ],
    );
    let after = store.history.session("claude", "a").unwrap();
    assert_eq!(
        after.links,
        [MadeLink {
            url: page.into(),
            title: Some("Seed table".into())
        }]
    );
    assert_eq!(
        (after.prompts.len(), after.commands, after.worked),
        (2, 1, 4500)
    );
    assert!(!after.truncated);

    // Written anew and longer: nothing of the old one is left.
    fs::write(&path, "").unwrap();
    let lines = [
        you(&root, 1, &"a new start ".repeat(1000)),
        you(&root, 2, "and on"),
    ];
    store.claude(&root, "a", &lines);
    let anew = store.history.session("claude", "a").unwrap();
    assert_eq!(
        (anew.prompts.len(), anew.commands, anew.links.len()),
        (2, 0, 0)
    );
}

#[test]
fn stops_reading_a_conversation_at_the_cap() {
    let store = Store::new();
    let root = store.project("app");
    let lines: Vec<_> = (0..50).map(|i| you(&root, i, "again")).collect();
    let path = store.claude(&root, "a", &lines);
    let detail = Reading::new(Agent::Claude)
        .read_on(&path, 10 * lines[0].len() as u64)
        .unwrap();
    assert!(detail.truncated);
    assert!(
        (9..12).contains(&detail.prompts.len()),
        "{}",
        detail.prompts.len()
    );
}

#[test]
fn takes_ids_and_no_paths() {
    let store = Store::new();
    let root = store.project("app");
    store.claude(&root, "a", &[you(&root, 1, "hello")]);
    store.write("my claude/secret.jsonl", &[you(&root, 1, "private")]);
    for id in ["../secret", "..", "", "a/b", "a.jsonl", "a\\b", "é"] {
        let refused = store.history.session("claude", id);
        assert!(
            matches!(refused, Err(HostError::InvalidPath { .. })),
            "{id}"
        );
    }
    assert!(matches!(
        store.history.session("gemini", "a"),
        Err(HostError::InvalidPath { .. })
    ));
    assert!(matches!(
        store.history.session("claude", "b"),
        Err(HostError::NotFound { .. })
    ));
    assert!(matches!(
        store.history.session("codex", "a"),
        Err(HostError::NotFound { .. })
    ));
    assert!(store.history.session("claude", "a").is_ok());
}

#[test]
fn reads_codex() {
    let store = Store::new();
    let root = store.project("app");
    let id = "0199-ab";
    let event = |s, kind, more| codex_event("event_msg", s, kind, more);
    let item = |s, kind, more| codex_event("response_item", s, kind, more);
    let patch = "*** Begin Patch\n*** Update File: src/a.txt\n@@\n*** Add File: /abs/b.txt\n+x\n\
                 *** End Patch";
    let usage = json!({ "input_tokens": 100, "cached_input_tokens": 60, "output_tokens": 9 });
    let instructions = "be kind ".repeat(5000);
    let git = json!({ "branch": "dev" });
    let shell = json!({ "command": ["bash", "-lc", format!("apply_patch <<E\n{patch}\nE")] });
    store.codex(
        id,
        &[
            codex(
                "session_meta",
                0,
                json!({ "id": id, "cwd": root, "git": git,
                "base_instructions": { "text": instructions } }),
            ),
            codex(
                "turn_context",
                0,
                json!({ "cwd": root, "model": "gpt-test" }),
            ),
            item(
                0,
                "message",
                json!({ "role": "user", "content": [
                { "type": "input_text", "text": "# AGENTS.md instructions" }] }),
            ),
            event(1, "task_started", json!({ "turn_id": "1" })),
            event(
                1,
                "user_message",
                json!({ "message":
                "# Context from my IDE setup:\n\n## My request for Codex:\nmix the soil\n" }),
            ),
            item(
                2,
                "function_call",
                json!({ "name": "shell", "arguments": "{\"command\":[\"ls\"]}" }),
            ),
            item(2, "function_call_output", json!({ "output": "a" })),
            item(
                3,
                "custom_tool_call",
                json!({ "name": "apply_patch", "input": patch }),
            ),
            item(
                3,
                "function_call",
                json!({ "name": "shell", "arguments": shell.to_string() }),
            ),
            event(
                4,
                "token_count",
                json!({ "info": { "total_token_usage": usage } }),
            ),
            item(
                5,
                "message",
                json!({ "role": "assistant", "content": [
                { "type": "output_text", "text": "The soil is mixed." }] }),
            ),
            event(6, "task_complete", json!({ "turn_id": "1" })),
        ],
    );
    let card = store.history.sessions(&root).remove(0);
    assert_eq!(
        (card.agent, card.id.as_str(), card.cwd),
        ("codex", id, root.clone())
    );
    assert_eq!(
        (card.title.as_str(), card.branch.as_deref()),
        ("mix the soil", Some("dev"))
    );
    assert_eq!(
        (card.started, card.updated, card.prompts),
        (at(0), at(6), Some(1))
    );

    let detail = store.history.session("codex", id).unwrap();
    assert_eq!(
        detail.prompts,
        [Prompt {
            at: at(1),
            text: "mix the soil".into()
        }]
    );
    let twice = |path: &str| TouchedFile {
        path: Path::new(&root).join(path).to_string_lossy().into_owned(),
        edits: 2,
    };
    assert_eq!(detail.files, [twice("src/a.txt"), twice("/abs/b.txt")]);
    assert_eq!(
        (detail.commands, detail.worked, detail.cost),
        (1, 5000, None)
    );
    assert_eq!(
        detail.tokens,
        Some(Tokens {
            input: 40,
            output: 9,
            cached: 60
        })
    );
    assert_eq!(detail.models, ["gpt-test"]);

    let found = store.history.search(&root, "SOIL IS", SEARCH_TIME);
    assert_eq!((found.hits.len(), found.hits[0].who), (1, "agent"));

    let named = json!({ "id": id, "thread_name": "Soil", "updated_at": "" }).to_string();
    store.write("my codex/session_index.jsonl", &[named, "\n".into()]);
    assert_eq!(store.history.sessions(&root)[0].title, "Soil");
}

#[test]
fn finds_words_said_by_either_side() {
    let store = Store::new();
    let root = store.project("app");
    let long = "leaf ".repeat(100);
    let said = format!("{long}say \"hi\\there\" to the CAF\u{c9}\nand\tto \u{130}stanbul {long}");
    let escaped = you(&root, 1, "x").replace("\"x\"", "\"a Caf\\u00e9 \\u65e5\\u672c\\u8a9e\"");
    store.claude(
        &root,
        "a",
        &[
            escaped,
            note(
                "api-request-blob",
                json!({ "message": { "content": "a zebra" } }),
            ),
            result(&root, 2, "t", false, "a zebra"),
            you(&root, 3, "a second caf\u{e9}"),
            reply(&root, 4, &said),
        ],
    );
    let other = store.project("app/other");
    store.claude(
        &other,
        "b",
        &[reply(&other, 5, "z"), you(&other, 9, "the caf\u{e9} of b")],
    );
    let find = |query: &str| {
        let found = store.history.search(&root, query, SEARCH_TIME);
        assert!(!found.truncated);
        found
            .hits
            .into_iter()
            .map(|h| (h.id, h.who, h.at, h.text))
            .collect::<Vec<_>>()
    };

    // The newest session first, and one hit for each side.
    let hits = find("CAF\u{e9}");
    let whose: Vec<_> = hits.iter().map(|h| (h.0.as_str(), h.1, h.2)).collect();
    assert_eq!(
        whose,
        [
            ("b", "you", at(9)),
            ("a", "you", at(1)),
            ("a", "agent", at(4))
        ]
    );
    assert_eq!(hits[1].3, "a Caf\u{e9} \u{65e5}\u{672c}\u{8a9e}");
    assert_eq!(find("\u{65e5}\u{672c}").len(), 1);

    // Escapes neither hide a match nor show in the snippet.
    let text = &find("\"HI\\There\" to  the caf\u{e9} and to")[0].3;
    assert!(
        text.contains("say \"hi\\there\" to the CAF\u{c9} and to \u{130}stanbul"),
        "{text}"
    );
    assert!(text.starts_with('\u{2026}') && text.ends_with('\u{2026}'));
    assert!(
        (150..=162).contains(&text.chars().count()),
        "{}",
        text.chars().count()
    );
    assert_eq!(find("stanbul leaf").len(), 1);

    // Not in what tools gave back or what went over the network.
    assert!(find("zebra").is_empty());
    assert!(find("a").is_empty() && find("  ").is_empty());

    let late = store.history.search(&root, "caf\u{e9}", Duration::ZERO);
    assert!(late.truncated && late.hits.is_empty());
}

#[test]
fn a_search_has_no_more_than_sixty_hits() {
    let store = Store::new();
    let root = store.project("app");
    for i in 0..70 {
        store.claude(&root, &format!("s{i}"), &[you(&root, i, "the same words")]);
    }
    let found = store.history.search(&root, "same", SEARCH_TIME);
    assert_eq!((found.hits.len(), found.truncated), (60, true));
    let newest: Vec<_> = (10..70).rev().map(|i| format!("s{i}")).collect();
    let ids: Vec<_> = found.hits.into_iter().map(|h| h.id).collect();
    assert_eq!(ids, newest);
}

#[test]
fn counts_prompts_by_the_day_they_were_sent_on() {
    let store = Store::new();
    let (root, below) = (store.project("app"), store.project("app/deep"));
    let typed = |project: &str, id: &str, s: u64, text: &str| {
        let line = json!({ "display": text, "pastedContents": {}, "timestamp": at(s),
            "project": project, "sessionId": id });
        format!("{line}\n")
    };
    let now = DateTime::from_timestamp_millis(at(0) as i64).unwrap();
    let list = "my claude/history.jsonl";
    store.claude(&root, "a", &[you(&root, 1, "one"), you(&root, 2, "two")]);
    // Run by a program, so not in the list.
    store.claude(&root, "by-program", &[you(&root, 3, "three")]);
    store.write(
        list,
        &[
            typed(&root, "a", 1, "one"),
            "broken\n".into(),
            typed(&root, "a", 2, "two"),
            typed(&root, "a", 2, "/clear"),
            typed(&below, "gone", 3, "/tidy the shed"),
            typed(&store.project("app-two"), "z", 3, "elsewhere"),
        ],
    );
    let codex_line = json!({ "session_id": "cc", "ts": at(4) / 1000, "text": "mix" });
    store.write("my codex/history.jsonl", &[format!("{codex_line}\n")]);
    let meta = codex("session_meta", 0, json!({ "id": "cc", "cwd": root }));
    let asked = codex_event("event_msg", 4, "user_message", json!({ "message": "mix" }));
    store.codex("cc", &[meta, asked]);

    let days = |list: &[(&str, u64)]| -> Vec<DayCount> {
        list.iter()
            .map(|(d, n)| DayCount {
                day: (*d).into(),
                prompts: *n,
            })
            .collect()
    };
    // Two in "a", one in the session that is gone, one by a program, one with
    // Codex.
    assert_eq!(
        store.history.activity(&root, &now),
        days(&[("2026-12-30", 5)])
    );
    store.write(list, &[typed(&root, "a", 5, "and more")]);
    assert_eq!(
        store.history.activity(&root, &now),
        days(&[("2026-12-30", 6)])
    );
    let prompts = |id: &str| {
        let cards = store.history.sessions(&root);
        cards.into_iter().find(|c| c.id == id).unwrap().prompts
    };
    assert_eq!((prompts("a"), prompts("by-program")), (Some(3), Some(1)));

    // 23:30 in one place is the next day in another.
    let day = |hours: i32| {
        let here = now.with_timezone(&FixedOffset::east_opt(hours * 3600).unwrap());
        let late = at(13 * 3600 + 1800);
        let old = at(0) - 200 * 24 * 3600 * 1000;
        asked::by_day([late, late, old, at(0)].into_iter(), &here)
    };
    assert_eq!(day(0), days(&[("2026-12-30", 3)]));
    assert_eq!(day(1), days(&[("2026-12-30", 1), ("2026-12-31", 2)]));
}
