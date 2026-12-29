import { describe, expect, it } from "vitest";
import { ADAPTERS, readLines } from "./index";
import { EMPTY_THREAD, filesOf, isWorking, type AgentId, type Line, type Start, type Step, type Thread } from "./thread";

const START: Start = { root: "/home/me/harbor", model: null, access: "ask", session: null };

/** Lines a second apart. A string is sent as it is, anything else as JSON. */
function lines(...messages: [Line["way"], unknown][]): Line[] {
  return messages.map(([way, m], i) => ({ t: 1000 * (i + 1), way, text: typeof m === "string" ? m : JSON.stringify(m) }));
}
const reading = (id: AgentId, from: Thread, ls: Line[]) => readLines(from, ls, ADAPTERS[id], START);
const say = (id: AgentId, text: string, t: Thread = EMPTY_THREAD) => ADAPTERS[id].say(t, text, START)[0];
const only = (t: Thread) => t.turns[t.turns.length - 1];

/* ---------- Claude ---------- */

const init = { type: "system", subtype: "init", session_id: "s-1", model: "claude-opus-5-6" };
const spoken = (uuid: string, ...content: unknown[]) => ({ type: "assistant", uuid, parent_tool_use_id: null, message: { role: "assistant", content } });
const delta = (text: string, parent: string | null = null) => ({
  type: "stream_event", parent_tool_use_id: parent, event: { type: "content_block_delta", delta: { type: "text_delta", text } },
});
const toolResult = (id: string, content: unknown, more: object = {}, failed = false) => ({
  type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, is_error: failed }] }, ...more,
});
const done = { type: "result", subtype: "success", is_error: false, result: "Done." };
const mayRun = {
  type: "control_request", request_id: "r-1",
  request: {
    subtype: "can_use_tool", tool_name: "Bash", input: { command: "npm test", description: "Run the tests" }, tool_use_id: "t-1",
    permission_suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm test" }], behavior: "allow", destination: "localSettings" }],
  },
};

describe("Claude", () => {
  const turn = (...rest: [Line["way"], unknown][]) => reading("claude", EMPTY_THREAD, lines(["in", say("claude", "Fix the sync")], ["out", init], ...rest)).thread;

  it("reads a turn from what was asked to how it ended", () => {
    const t = turn(
      ["out", spoken("a", { type: "tool_use", id: "t-1", name: "Edit", input: { file_path: "/home/me/harbor/sync.ts" } })],
      ["out", toolResult("t-1", "ok", { tool_use_result: {
        filePath: "/home/me/harbor/sync.ts",
        structuredPatch: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, lines: [" a", "-b", "+c", "+d"] }],
      } })],
      ["out", spoken("b", { type: "text", text: "The queue is kept now." })],
      ["out", done],
    );
    expect(t.session).toBe("s-1");
    expect(only(t)).toMatchObject({ asked: "Fix the sync", start: 1000, end: 6000, how: "done" });
    expect(only(t).items.map((i) => i.kind)).toEqual(["step", "text"]);
    expect(filesOf(only(t))).toEqual([{
      path: "/home/me/harbor/sync.ts", kind: "edit", added: 2, removed: 1, diff: "@@ -1,2 +1,3 @@\n a\n-b\n+c\n+d",
    }]);
  });

  it("shows words as they come, once", () => {
    const live = turn(["out", delta("The que")], ["out", delta("ue")]);
    expect(only(live).items).toMatchObject([{ kind: "text", text: "The queue", live: true }]);
    const whole = reading("claude", live, lines(["out", spoken("b", { type: "text", text: "The queue is kept." })])).thread;
    expect(only(whole).items).toEqual([{ kind: "text", id: "b:0", t: 1000, text: "The queue is kept." }]);
  });

  it("keeps what a helper agent says out of the answer", () => {
    const t = turn(
      ["out", spoken("a", { type: "tool_use", id: "t-1", name: "Agent", input: { description: "Look for callers" } })],
      ["out", delta("Hm", "t-1")],
      ["out", { ...spoken("c", { type: "text", text: "Hm" }, { type: "tool_use", id: "t-2", name: "Read", input: { file_path: "a.ts" } }), parent_tool_use_id: "t-1" }],
    );
    expect(only(t).items).toMatchObject([{ id: "t-1", title: "Look for callers" }, { id: "t-2", parent: "t-1" }]);
  });

  it("asks before a command, and gives the answer back", () => {
    const { ask, t } = (() => { const t = turn(["out", mayRun]); return { t, ask: t.asks[0] }; })();
    expect(ask).toMatchObject({ kind: "approve", step: "command", title: "Run the tests", detail: "npm test", always: true });
    const [yes] = ADAPTERS.claude.answer(ask, { allow: true });
    expect(JSON.parse(yes).response).toEqual({
      subtype: "success", request_id: "r-1", response: { behavior: "allow", updatedInput: mayRun.request.input },
    });
    expect(reading("claude", t, lines(["in", yes])).thread.asks).toEqual([]);
  });

  it("never writes a rule into the project when a command is allowed for the session", () => {
    const [always] = ADAPTERS.claude.answer(turn(["out", mayRun]).asks[0], { allow: true, always: true });
    expect(JSON.parse(always).response.response.updatedPermissions).toMatchObject([{ destination: "session" }]);
  });

  it("marks a declined step as declined, not as failed", () => {
    let t = turn(["out", spoken("a", { type: "tool_use", id: "t-1", name: "Bash", input: { command: "npm test" } })], ["out", mayRun]);
    t = reading("claude", t, lines(["in", ADAPTERS.claude.answer(t.asks[0], { allow: false })[0]], ["out", toolResult("t-1", "declined", {}, true)])).thread;
    expect((only(t).items[0] as Step).status).toBe("declined");
  });

  it("does not count the file Claude keeps its plan in as a change", () => {
    const wrote = (id: string, filePath: string): [Line["way"], unknown][] => [
      ["out", spoken(id, { type: "tool_use", id, name: "Write", input: { file_path: filePath } })],
      ["out", toolResult(id, "ok", { tool_use_result: { type: "create", filePath, content: "one", structuredPatch: [] } })],
    ];
    const t = turn(...wrote("a", "/home/me/.claude/plans/plan-a-queue.md"), ...wrote("b", "/home/me/harbor/queue.ts"));
    expect(filesOf(only(t)).map((f) => f.path)).toEqual(["/home/me/harbor/queue.ts"]);
  });

  it("shows what an edit would change, and not the lines it only quotes", () => {
    const would = (old_string: string, new_string: string) => {
      const ask = turn(["out", { type: "control_request", request_id: "r-3", request: {
      subtype: "can_use_tool", tool_name: "Edit", input: { file_path: "/home/me/harbor/sync.ts", old_string, new_string } } }]).asks[0];
      return ask.kind === "approve" && ask.detail;
    };
    expect(would("start\nold\n}", "start\nnew\nmore\n}")).toBe(" start\n-old\n+new\n+more\n }");
    expect(would("a\na", "a\na\na")).toBe(" a\n a\n+a");
    expect(would("gone", "")).toBe("-gone");
  });

  it("puts a question to the user with its choices", () => {
    const question = { question: "Which queue?", header: "Queue", multiSelect: false, options: [{ label: "Disk", description: "Kept" }] };
    const t = turn(["out", { type: "control_request", request_id: "r-2", request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions: [question] } } }]);
    expect(t.asks[0]).toMatchObject({ kind: "question", questions: [{ id: "Which queue?", options: [{ label: "Disk", about: "Kept" }] }] });
    const [sent] = ADAPTERS.claude.answer(t.asks[0], { answers: { "Which queue?": ["Disk"] } });
    expect(JSON.parse(sent).response.response.updatedInput).toEqual({ questions: [question], answers: { "Which queue?": "Disk" } });
  });

  it("calls a turn the user stopped stopped, not failed", () => {
    const t = turn(
      ["out", delta("I will")],
      ["in", ADAPTERS.claude.interrupt(EMPTY_THREAD)[0]],
      ["out", { type: "result", subtype: "error_during_execution", is_error: true }],
      ["end", { code: 1, stopped: false, stderr: "" }],
    );
    expect(only(t)).toMatchObject({ how: "stopped", items: [{ kind: "text", live: false }] });
  });

  it("says once that the user has to sign in", () => {
    const text = "Invalid API key · Please run /login";
    const t = turn(["out", { ...spoken("a", { type: "text", text }), error: "authentication_failed" }], ["out", { ...done, is_error: true, result: text }]);
    expect(only(t)).toMatchObject({ how: "failed", items: [{ kind: "note", tone: "error", text, signIn: true }] });
  });

  it("takes full access only when it was chosen", () => {
    const flag = "--allow-dangerously-skip-permissions";
    const { args, adjust } = ADAPTERS.claude;
    for (const access of ["ask", "edits", "plan"] as const) expect(args({ ...START, access })).not.toContain(flag);
    expect(args({ ...START, access: "full" })).toContain(flag);
    expect(adjust({ ...START, access: "full" }, START)).toBeNull();
  });
});

/* ---------- Codex ---------- */

describe("Codex", () => {
  const event = (method: string, params: object) => ({ method, params });
  const ready = lines(["out", { id: "hello", result: {} }], ["out", { id: "thread", result: { thread: { id: "c-1" }, model: "gpt-5.3-codex" } }]);
  const greeted = () => reading("codex", EMPTY_THREAD, ready);
  const turn = (...rest: [Line["way"], unknown][]) => {
    const { thread } = greeted();
    return reading("codex", thread, lines(["in", say("codex", "Fix the sync", thread)], ["out", event("turn/started", { turn: { id: "u-1" } })], ...rest)).thread;
  };

  it("is greeted, then given a thread, before it takes a message", () => {
    const { thread, send } = greeted();
    expect(send.map((l) => JSON.parse(l).method)).toEqual(["initialized", "model/list", "thread/start"]);
    expect(thread).toMatchObject({ ready: true, session: "c-1", model: "gpt-5.3-codex" });
    const again = readLines(EMPTY_THREAD, ready.slice(0, 1), ADAPTERS.codex, { ...START, session: "c-1" });
    expect(JSON.parse(again.send[2])).toMatchObject({ method: "thread/resume", params: { threadId: "c-1" } });
  });

  it("reads commands, edits and the answer", () => {
    const t = turn(
      ["out", event("item/started", { item: { type: "commandExecution", id: "i-1", command: "/bin/bash -lc 'npm test'", status: "inProgress" } })],
      ["out", event("item/completed", { item: { type: "commandExecution", id: "i-1", command: "/bin/bash -lc 'npm test'", status: "completed", aggregatedOutput: "ok" } })],
      ["out", event("item/completed", { item: { type: "fileChange", id: "i-2", status: "completed", changes: [{ path: "a.ts", kind: { type: "add" }, diff: "one\ntwo\n" }] } })],
      ["out", event("item/agentMessage/delta", { itemId: "i-3", delta: "Do" })],
      ["out", event("item/completed", { item: { type: "agentMessage", id: "i-3", text: "Done." } })],
      ["out", event("turn/completed", { turn: { id: "u-1", status: "completed" } })],
    );
    expect(only(t)).toMatchObject({ asked: "Fix the sync", how: "done", items: [
      { title: "npm test", output: "ok", status: "done" }, { title: "Write a.ts" }, { kind: "text", text: "Done.", live: false },
    ] });
    expect(filesOf(only(t))).toMatchObject([{ kind: "add", added: 2, removed: 0 }]);
  });

  it("answers with the id it was asked with, number or not", () => {
    const t = turn(["out", { id: 7, method: "item/commandExecution/requestApproval", params: { itemId: "i-1", command: "rm -r dist" } }]);
    expect(t.asks[0]).toMatchObject({ kind: "approve", detail: "rm -r dist" });
    expect(ADAPTERS.codex.answer(t.asks[0], { allow: false })).toEqual(['{"id":7,"result":{"decision":"decline"}}']);
    expect(ADAPTERS.codex.answer(t.asks[0], { allow: true, always: true })).toEqual(['{"id":7,"result":{"decision":"acceptForSession"}}']);
  });

  it("says once that the user has to sign in, and stops only what runs", () => {
    const message = "Your access token could not be refreshed. Please log out and sign in again.";
    const error = { message, codexErrorInfo: "unauthorized" };
    const t = turn(["out", event("error", { error, willRetry: false })], ["out", event("turn/completed", { turn: { status: "failed", error } })]);
    expect(only(t)).toMatchObject({ how: "failed", items: [{ kind: "note", text: message, signIn: true }] });
    expect(ADAPTERS.codex.interrupt(t)).toEqual([]);
  });
});

/* ---------- Both ---------- */

describe.each(["claude", "codex"] as const)("%s", (id) => {
  const ready: Thread = { ...EMPTY_THREAD, session: "s", ready: true };

  it("survives what it does not know", () => {
    const t = reading(id, ready, lines(["out", "not json"], ["out", "[1]"], ["out", { type: "new_thing" }], ["out", { method: "new/thing" }], ["out", { id: 99, result: null }], ["in", {}]));
    expect(t).toEqual({ thread: ready, send: [] });
  });

  it("does not leave a turn open when the program dies", () => {
    const t = reading(id, ready, lines(["in", say(id, "Hi", ready)], ["end", { code: 137, stopped: false, stderr: "" }])).thread;
    expect(isWorking(t)).toBe(false);
    expect(only(t)).toMatchObject({ how: "failed", items: [{ kind: "note", text: "The agent ended before it was done (code 137)." }] });
  });

  it("leaves finished turns alone when more arrives", () => {
    const one = reading(id, ready, lines(["in", say(id, "Hi", ready)], ["end", { code: 0, stopped: true, stderr: "" }])).thread;
    const two = reading(id, one, lines(["in", say(id, "More", ready)])).thread;
    expect(two.turns).toHaveLength(2);
    expect(two.turns[0]).toBe(one.turns[0]);
  });
});
