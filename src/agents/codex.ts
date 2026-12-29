/* ============================================================
   sparkBook · src/agents/codex.ts
   Codex without its terminal: `codex app-server`, which speaks JSON-RPC
   with one message per line. It has to be greeted, and given a thread,
   before it takes a message.
   ============================================================ */
import {
  type Access, type Adapter, type Ask, type Draft, type FileChange, type Json, type Line, type Question,
  type Reply, type Start, type StepStatus, type Thread,
  count, list, obj, parse, readEnd, str, wholeFile,
} from "./thread";

const POLICY: Record<Access, { approvalPolicy: string; sandbox: string }> = {
  ask: { approvalPolicy: "untrusted", sandbox: "workspace-write" },
  edits: { approvalPolicy: "on-request", sandbox: "workspace-write" },
  plan: { approvalPolicy: "on-request", sandbox: "read-only" },
  full: { approvalPolicy: "never", sandbox: "danger-full-access" },
};
/* The same sandboxes, as a turn takes them. */
const READS = { type: "fullAccess" };
const PROJECT: Json = {
  type: "workspaceWrite", writableRoots: [], readOnlyAccess: READS,
  networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false,
};
const SANDBOX: Record<Access, Json> = {
  ask: PROJECT,
  edits: PROJECT,
  plan: { type: "readOnly", access: READS, networkAccess: false },
  full: { type: "dangerFullAccess" },
};

const call = (id: string, method: string, params: unknown) => JSON.stringify({ id, method, params });
let turns = 0;

const wantsSignIn = (text: string) => /sign in|log ?in|unauthorized|access token|401/i.test(text);

/* ---------- Items ---------- */

const STATUS: Record<string, StepStatus> = {
  inProgress: "running", completed: "done", failed: "failed", declined: "declined",
};

function filesIn(changes: unknown): FileChange[] {
  return list(changes).map((c) => {
    const kind = str(obj(c.kind).type);
    const sent = str(c.diff);
    // A file that is new or gone comes as its contents.
    const diff = kind === "update" || sent.includes("@@ ") ? sent : wholeFile(sent, kind === "delete" ? "-" : "+");
    return { path: str(c.path), kind: kind === "add" ? "add" : kind === "delete" ? "delete" : "edit", diff, ...count(diff) };
  });
}

/** `bash -lc 'npm test'` is how it runs `npm test`. */
const plainCommand = (c: string) => /^\S*sh -l?c (['"])([\s\S]*)\1$/.exec(c)?.[2] ?? c;

const VERBS = { add: "Wrote", edit: "Edited", delete: "Deleted" };

function readItem(d: Draft, item: Json, t: number, over: boolean) {
  const id = str(item.id);
  const was = d.step(id);
  const step = { kind: "step" as const, id, t: was?.t ?? t };
  const status = STATUS[str(item.status)] ?? (over ? "done" : "running");
  switch (item.type) {
    case "agentMessage":
      if (str(item.text).trim()) d.put({ kind: "text", id, t, text: str(item.text), live: !over });
      break;
    case "plan":
      if (str(item.text).trim()) d.put({ kind: "text", id, t, text: str(item.text), live: !over });
      break;
    case "commandExecution": {
      const command = plainCommand(str(item.command));
      d.put({ ...step, step: "command", title: command, detail: command, status, output: str(item.aggregatedOutput) || was?.output });
      break;
    }
    case "fileChange": {
      const files = filesIn(item.changes);
      const title = files.length === 1 ? `${VERBS[files[0].kind]} ${files[0].path}` : `Edited ${files.length} files`;
      d.put({ ...step, step: "edit", title, status, files });
      break;
    }
    case "mcpToolCall":
      d.put({
        ...step, step: "tool", title: `${str(item.server)}: ${str(item.tool)}`, status,
        detail: item.arguments ? JSON.stringify(item.arguments, null, 2) : undefined,
        output: str(obj(item.error).message) || list(obj(item.result).content).map((c) => str(c.text)).filter(Boolean).join("\n") || undefined,
      });
      break;
    case "dynamicToolCall": d.put({ ...step, step: "tool", title: str(item.tool), status }); break;
    case "collabAgentToolCall": d.put({ ...step, step: "agent", title: "Helper agent", detail: str(item.prompt) || undefined, status }); break;
    case "webSearch": d.put({ ...step, step: "web", title: `Searched the web for ${str(item.query)}`, status }); break;
    case "imageView": d.put({ ...step, step: "read", title: `Looked at ${str(item.path)}`, status }); break;
    case "contextCompaction":
      if (over) d.put({ kind: "note", id, t, tone: "info", text: "Earlier messages were summed up to make room." });
      break;
  }
}

/* ---------- Reading ---------- */

function readRequest(d: Draft, m: Json, t: number) {
  const p = obj(m.params);
  // Numbers and strings are different ids to it, so the id goes back as is.
  const base = { id: JSON.stringify(m.id), t, raw: m };
  const step = d.step(str(p.itemId));
  switch (m.method) {
    case "item/commandExecution/requestApproval":
      d.ask({
        ...base, kind: "approve", step: "command", title: "", always: true,
        detail: plainCommand(str(p.command)) || step?.detail || "", why: str(p.reason) || undefined,
      });
      break;
    case "item/fileChange/requestApproval": {
      const files = step?.files ?? [];
      d.ask({
        ...base, kind: "approve", step: "edit", always: true, why: str(p.reason) || undefined,
        title: files.map((f) => f.path).join(", "), detail: files.map((f) => f.diff).join("\n"),
      });
      break;
    }
    case "item/tool/requestUserInput":
      d.ask({
        ...base, kind: "question",
        questions: list(p.questions).map((q): Question => ({
          id: str(q.id), header: str(q.header), text: str(q.question), many: false,
          options: list(q.options).map((o) => ({ label: str(o.label), about: str(o.description) })),
        })),
      });
      break;
  }
}

function readSent(d: Draft, m: Json, t: number) {
  if (m.method === "turn/start") d.begin(list(obj(m.params).input).map((i) => str(i.text)).join("\n"), t);
  if (m.method === "turn/interrupt") d.thread.stopping = true;
  if (!m.method && "result" in m) {
    const id = JSON.stringify(m.id);
    const ask = d.thread.asks.find((a) => a.id === id);
    if (ask && obj(m.result).decision === "decline") d.change(str(obj(obj(ask.raw).params).itemId), { status: "declined" });
    d.answered(id);
  }
}

function fail(d: Draft, message: string, info: unknown, t: number) {
  const items = d.thread.turns[d.thread.turns.length - 1]?.items ?? [];
  const last = items[items.length - 1];
  if (last?.kind === "note" && last.text === message) return;
  d.put({ kind: "note", id: `error-${t}`, t, tone: "error", text: message, signIn: info === "unauthorized" || wantsSignIn(message) });
}

function read(d: Draft, line: Line, start: Start): string[] {
  const { t } = line;
  if (line.way === "end") { readEnd(d, line, wantsSignIn); return []; }
  const m = parse(line.text);
  if (!m) return [];
  if (line.way === "in") { readSent(d, m, t); return []; }
  if (m.method && "id" in m) { readRequest(d, m, t); return []; }
  if ("id" in m) return readAnswer(d, m, t, start);

  const p = obj(m.params);
  switch (m.method) {
    case "turn/started": d.thread.turnKey = str(obj(p.turn).id) || null; break;
    case "item/started": readItem(d, obj(p.item), t, false); break;
    case "item/completed": readItem(d, obj(p.item), t, true); break;
    case "item/agentMessage/delta": d.write(str(p.itemId), str(p.delta), t); break;
    case "error":
      if (p.willRetry !== true) fail(d, str(obj(p.error).message), obj(p.error).codexErrorInfo, t);
      break;
    case "turn/completed": {
      const turn = obj(p.turn);
      const error = obj(turn.error);
      if (turn.status === "failed") fail(d, str(error.message) || "The agent could not finish.", error.codexErrorInfo, t);
      d.finish(turn.status === "failed" ? "failed" : turn.status === "interrupted" ? "stopped" : "done", t);
      break;
    }
  }
  return [];
}

/** An answer to something it was sent. */
function readAnswer(d: Draft, m: Json, t: number, start: Start): string[] {
  const error = obj(m.error);
  const result = obj(m.result);
  switch (m.id) {
    case "hello": {
      const base = { cwd: start.root, model: start.model, ...POLICY[start.access], persistExtendedHistory: false };
      return [
        JSON.stringify({ method: "initialized" }),
        call("models", "model/list", {}),
        start.session
          ? call("thread", "thread/resume", { threadId: start.session, ...base })
          : call("thread", "thread/start", { ...base, experimentalRawEvents: false }),
      ];
    }
    case "models":
      d.thread.models = list(result.data).map((x) => ({ id: str(x.id), name: str(x.displayName) || str(x.id), about: str(x.description) }));
      return [];
    case "thread": {
      const id = str(obj(result.thread).id);
      if (id) {
        d.thread.session = id;
        d.thread.model = str(result.model) || d.thread.model;
        d.thread.ready = true;
      }
      break;
    }
  }
  if (str(error.message)) {
    fail(d, str(error.message), null, t);
    d.finish("failed", t);
  }
  return [];
}

/* ---------- Writing ---------- */

function answer(ask: Ask, reply: Reply): string[] {
  const id: unknown = JSON.parse(ask.id);
  let result: Json;
  if ("answers" in reply) {
    result = { answers: Object.fromEntries(Object.entries(reply.answers).map(([q, answers]) => [q, { answers }])) };
  } else {
    result = { decision: !reply.allow ? "decline" : reply.always ? "acceptForSession" : "accept" };
  }
  return [JSON.stringify({ id, result })];
}

export const codex: Adapter = {
  id: "codex",
  name: "Codex",
  access: [
    { id: "ask", name: "Ask first", about: "Asks before it runs anything it does not know to be safe" },
    { id: "edits", name: "Edit freely", about: "Works inside the project, asks to go beyond it" },
    { id: "plan", name: "Read only", about: "Reads and proposes, changes nothing" },
    { id: "full", name: "Full access", about: "Never asks" },
  ],
  args: () => ["app-server"],
  skip: ['{"method":"item/agentMessage/delta"', '{"method":"item/reasoning/', '{"method":"item/commandExecution/outputDelta"', '{"method":"account/', '{"id":"models"'],
  hello: () => [call("hello", "initialize", {
    clientInfo: { name: "sparkbook", title: "sparkBook", version: "1" }, capabilities: null,
  })],
  read,
  say: (thread: Thread, text, s) => [call(`turn-${++turns}`, "turn/start", {
    threadId: thread.session, input: [{ type: "text", text, text_elements: [] }],
    model: s.model, approvalPolicy: POLICY[s.access].approvalPolicy, sandboxPolicy: SANDBOX[s.access],
  })],
  answer,
  interrupt: (thread) => (thread.session && thread.turnKey
    ? [call(`stop-${turns}`, "turn/interrupt", { threadId: thread.session, turnId: thread.turnKey })] : []),
  // Every turn says what it works with.
  adjust: () => [],
  terminal: (session) => `codex resume ${session}`,
  signIn: "codex login",
};
