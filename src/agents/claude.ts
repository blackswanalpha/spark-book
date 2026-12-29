/* ============================================================
   sparkBook · src/agents/claude.ts
   Claude Code without its terminal: `claude -p` with JSON lines both ways.
   It asks for permission over the same lines (`control_request`), and the
   answer goes back the same way.
   ============================================================ */
import {
  type Access, type Adapter, type Ask, type Draft, type FileChange, type Json, type Line, type Question,
  type Reply, type Start, type Step, type StepKind,
  count, list, obj, parse, readEnd, str, wholeFile,
} from "./thread";

const MODES: Record<Access, string> = {
  ask: "default", edits: "acceptEdits", plan: "plan", full: "bypassPermissions",
};

let asked = 0;
const control = (request: Json): string =>
  JSON.stringify({ type: "control_request", request_id: `spark-${++asked}`, request });

const wantsSignIn = (text: string) => /\/login|invalid api key|authentication|not logged in|oauth token/i.test(text);

/* ---------- Steps ---------- */

const KINDS: Record<string, StepKind> = {
  Bash: "command", BashOutput: "command", KillShell: "command",
  Read: "read", Edit: "edit", MultiEdit: "edit", Write: "edit", NotebookEdit: "edit",
  Grep: "search", Glob: "search", LS: "search", WebFetch: "web", WebSearch: "web", Task: "agent", Agent: "agent",
};

function describe(tool: string, input: Json): Pick<Step, "step" | "title" | "detail"> {
  const step = KINDS[tool] ?? "tool";
  const path = str(input.file_path) || str(input.notebook_path) || str(input.path);
  switch (tool) {
    case "Bash": return { step, title: str(input.description) || str(input.command), detail: str(input.command) };
    case "Read": return { step, title: `Read ${path}` };
    case "Write": return { step, title: `Write ${path}` };
    case "Edit": case "MultiEdit": case "NotebookEdit": return { step, title: `Edit ${path}` };
    case "Grep": case "Glob": return { step, title: `Search for ${str(input.pattern)}`, detail: path || undefined };
    case "WebFetch": return { step, title: `Read ${str(input.url)}` };
    case "WebSearch": return { step, title: `Search the web for ${str(input.query)}` };
    case "Task": case "Agent": return { step, title: str(input.description) || "Helper agent", detail: str(input.prompt) || undefined };
    case "TodoWrite": return { step, title: "Update the to-do list" };
    case "Skill": return { step, title: `Use the ${str(input.skill) || str(input.command)} skill` };
    default: {
      const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
      return { step, title: mcp ? `${mcp[1]}: ${mcp[2]}` : tool, detail: Object.keys(input).length ? JSON.stringify(input, null, 2) : undefined };
    }
  }
}

/** The text of a tool's result, which is a string or a list of parts. */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  return list(content).map((p) => (p.type === "text" ? str(p.text) : p.type === "image" ? "(image)" : "")).filter(Boolean).join("\n");
}

function filesIn(result: Json): FileChange[] {
  const path = str(result.filePath);
  // It keeps a plan in a file of its own, which is no change to the project.
  if (!path || /[\\/]\.claude[\\/]plans[\\/]/.test(path)) return [];
  const hunks = list(result.structuredPatch);
  if (hunks.length) {
    const diff = hunks.map((h) => {
      const lines = Array.isArray(h.lines) ? h.lines.map(String) : [];
      return `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@\n${lines.join("\n")}`;
    }).join("\n");
    return [{ path, kind: "edit", diff, ...count(diff) }];
  }
  if (result.type !== "create") return [];
  const diff = wholeFile(str(result.content), "+");
  return [{ path, kind: "add", diff, ...count(diff) }];
}

/* ---------- Reading ---------- */

const LIVE = "live";

function readAsk(d: Draft, id: string, request: Json, t: number) {
  const tool = str(request.tool_name);
  const input = obj(request.input);
  if (tool === "AskUserQuestion") {
    const questions = list(input.questions).map((q): Question => ({
      id: str(q.question),
      header: str(q.header),
      text: str(q.question),
      many: q.multiSelect === true,
      options: list(q.options).map((o) => ({ label: str(o.label), about: str(o.description) })),
    }));
    d.ask({ kind: "question", id, t, questions, raw: request });
  } else if (tool === "ExitPlanMode") {
    d.ask({ kind: "plan", id, t, detail: str(input.plan), raw: request });
  } else {
    const { step, title, detail } = describe(tool, input);
    const path = str(input.file_path) || str(input.notebook_path);
    d.ask({
      kind: "approve", id, t, step, raw: request,
      title: step === "edit" ? path : tool === "Bash" ? str(input.description) : title,
      detail: step === "edit" ? proposed(tool, input) : detail ?? title,
      why: str(request.decision_reason) || undefined,
      always: list(request.permission_suggestions).length > 0,
    });
  }
}

/** What an edit would do, before it is allowed. */
function proposed(tool: string, input: Json): string {
  const lines = (v: unknown) => (str(v) ? str(v).split("\n") : []);
  const signed = (ls: string[], sign: string) => ls.map((l) => sign + l);
  if (tool === "Write") return signed(lines(input.content), "+").join("\n");
  const edits = tool === "MultiEdit" ? list(input.edits) : [input];
  return edits.flatMap((e) => {
    const was = lines(e.old_string), is = lines(e.new_string ?? e.new_source);
    // An edit quotes the lines around it to say where it goes. Those stay.
    const most = Math.min(was.length, is.length);
    let head = 0, tail = 0;
    while (head < most && was[head] === is[head]) head++;
    while (tail < most - head && was[was.length - 1 - tail] === is[is.length - 1 - tail]) tail++;
    return [
      ...signed(was.slice(0, head), " "), ...signed(was.slice(head, was.length - tail), "-"),
      ...signed(is.slice(head, is.length - tail), "+"), ...signed(was.slice(was.length - tail), " "),
    ];
  }).join("\n");
}

function readAssistant(d: Draft, m: Json, t: number) {
  const parent = str(m.parent_tool_use_id) || undefined;
  const failed = str(m.error);
  list(obj(m.message).content).forEach((part, i) => {
    const id = `${str(m.uuid) || t}:${i}`;
    if (part.type === "text" && str(part.text).trim() && !parent) {
      d.drop(LIVE);
      if (failed) d.put({ kind: "note", id, t, tone: "error", text: str(part.text), signIn: failed === "authentication_failed" || wantsSignIn(str(part.text)) });
      else d.put({ kind: "text", id, t, text: str(part.text) });
    } else if (part.type === "tool_use") {
      const tool = str(part.name);
      // These are questions to the user, who sees them as such.
      if (tool === "AskUserQuestion" || tool === "ExitPlanMode") return;
      d.put({ kind: "step", id: str(part.id), t, status: "running", parent, ...describe(tool, obj(part.input)) });
    }
  });
}

function readResults(d: Draft, m: Json) {
  for (const part of list(obj(m.message).content)) {
    if (part.type !== "tool_result") continue;
    const id = str(part.tool_use_id);
    const was = d.step(id);
    if (!was) continue;
    const files = filesIn(obj(m.tool_use_result));
    d.change(id, {
      status: part.is_error !== true ? "done" : was.status === "declined" ? "declined" : "failed",
      output: resultText(part.content) || undefined,
      ...(files.length ? { files } : {}),
    });
  }
}

function readResult(d: Draft, m: Json, t: number) {
  if (d.thread.stopping) { d.finish("stopped", t); return; }
  const ok = m.subtype === "success" && m.is_error !== true;
  if (!ok) {
    const errors = Array.isArray(m.errors) ? m.errors.map(String).join("\n") : "";
    const text = str(m.result) || errors || (m.subtype === "error_max_turns" ? "It reached its limit of turns." : "The agent could not finish.");
    const items = d.thread.turns[d.thread.turns.length - 1]?.items ?? [];
    // The same words often came as its last message.
    if (!items.some((i) => i.kind === "note" && i.text === text)) {
      d.put({ kind: "note", id: `result-${t}`, t, tone: "error", text, signIn: wantsSignIn(text) });
    }
  }
  d.finish(ok ? "done" : "failed", t);
}

function read(d: Draft, line: Line): string[] {
  const { t } = line;
  if (line.way === "end") { readEnd(d, line, wantsSignIn); return []; }
  const m = parse(line.text);
  if (!m) return [];
  if (line.way === "in") {
    if (m.type === "user") d.begin(str(obj(m.message).content), t);
    if (m.type === "control_request") {
      // It takes messages from the first, and gets to them once it is up.
      if (obj(m.request).subtype === "initialize") d.thread.ready = true;
      if (obj(m.request).subtype === "interrupt") d.thread.stopping = true;
    }
    if (m.type === "control_response") {
      const r = obj(m.response);
      const ask = d.thread.asks.find((a) => a.id === r.request_id);
      if (ask && obj(r.response).behavior === "deny") d.change(str(obj(ask.raw).tool_use_id), { status: "declined" });
      d.answered(str(r.request_id));
    }
    return [];
  }
  switch (m.type) {
    case "system":
      if (m.subtype === "init") {
        d.thread.session = str(m.session_id) || d.thread.session;
        d.thread.model = str(m.model) || d.thread.model;
      } else if (m.subtype === "compact_boundary") {
        d.put({ kind: "note", id: `compact-${t}`, t, tone: "info", text: "Earlier messages were summed up to make room." });
      }
      break;
    case "stream_event": {
      const event = obj(m.event);
      const delta = obj(event.delta);
      if (!m.parent_tool_use_id && event.type === "content_block_delta" && delta.type === "text_delta") {
        d.write(LIVE, str(delta.text), t);
      }
      break;
    }
    case "assistant": readAssistant(d, m, t); break;
    case "user": readResults(d, m); break;
    case "result": readResult(d, m, t); break;
    case "control_request":
      if (obj(m.request).subtype === "can_use_tool") readAsk(d, str(m.request_id), obj(m.request), t);
      break;
    case "control_cancel_request": d.answered(str(m.request_id)); break;
    case "control_response": {
      const models = list(obj(obj(m.response).response).models);
      if (models.length) {
        d.thread.models = models.map((x) => ({ id: str(x.value), name: str(x.displayName) || str(x.value), about: str(x.description) }));
      }
      break;
    }
  }
  return [];
}

/* ---------- Writing ---------- */

function answer(ask: Ask, reply: Reply): string[] {
  const request = obj(ask.raw);
  const input = obj(request.input);
  let response: Json;
  if ("answers" in reply) {
    const answers = Object.fromEntries(Object.entries(reply.answers).map(([q, a]) => [q, a.join(", ")]));
    response = { behavior: "allow", updatedInput: { ...input, answers } };
  } else if (reply.allow) {
    response = { behavior: "allow", updatedInput: input };
    // For this conversation only. What it suggests can also be a rule for
    // the project's own settings file, which nobody asked to change.
    if (reply.always) {
      response.updatedPermissions = list(request.permission_suggestions).map((s) => ({ ...s, destination: "session" }));
    }
  } else {
    response = { behavior: "deny", message: reply.message || "The user declined this." };
  }
  return [JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: ask.id, response } })];
}

export const claude: Adapter = {
  id: "claude",
  name: "Claude",
  access: [
    { id: "ask", name: "Ask first", about: "Asks before it edits a file or runs a command" },
    { id: "edits", name: "Edit freely", about: "Edits files, asks before it runs a command" },
    { id: "plan", name: "Plan only", about: "Reads and proposes, changes nothing" },
    { id: "full", name: "Full access", about: "Never asks" },
  ],
  args: (s: Start) => [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--include-partial-messages", "--permission-prompt-tool", "stdio", "--permission-mode", MODES[s.access],
    // Only when it was chosen, so that nothing else can turn it on later.
    ...(s.access === "full" ? ["--allow-dangerously-skip-permissions"] : []),
    ...(s.model ? ["--model", s.model] : []),
    ...(s.session ? ["--resume", s.session] : []),
  ],
  // Words as they are written, hooks, and the answer to `initialize`, which
  // holds the user's account.
  skip: [
    '{"type":"stream_event"', '{"type":"control_response"', '{"type":"rate_limit_event"',
    '{"type":"system","subtype":"hook_', '{"type":"system","subtype":"thinking_tokens"', '{"type":"system","subtype":"status"',
  ],
  hello: () => [control({ subtype: "initialize" })],
  read,
  say: (_t, text) => [JSON.stringify({ type: "user", message: { role: "user", content: text } })],
  answer,
  interrupt: () => [control({ subtype: "interrupt" })],
  adjust: (to, from) => (to.access === "full" && from.access !== "full" ? null : [
    ...(to.access !== from.access ? [control({ subtype: "set_permission_mode", mode: MODES[to.access] })] : []),
    ...(to.model !== from.model ? [control({ subtype: "set_model", model: to.model ?? "default" })] : []),
  ]),
  terminal: (session) => `claude --resume ${session}`,
  signIn: "claude /login",
};
