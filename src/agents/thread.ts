/* ============================================================
   sparkBook · src/agents/thread.ts

   What a thread with a coding agent looks like, whichever agent it is.
   A thread is a list of turns: what was asked, what the agent did about
   it, how that ended. claude.ts and codex.ts read their own messages
   into a Draft, and nothing outside this folder knows those messages.

   A thread is read again from its first line whenever it is opened, so
   reading has no side effects and does not look at the clock.
   ============================================================ */

export type AgentId = "claude" | "codex";

/** What the agent may do without asking. */
export type Access = "ask" | "edits" | "plan" | "full";

/** A line of a thread's book (mirrors agent.rs). */
export interface Line {
  t: number;
  way: "in" | "out" | "end";
  text: string;
}

export interface FileChange {
  path: string;
  kind: "add" | "edit" | "delete";
  added: number;
  removed: number;
  /** Unified diff, hunks only. */
  diff: string;
}

export type StepKind = "command" | "read" | "edit" | "search" | "web" | "agent" | "tool";
export type StepStatus = "running" | "done" | "failed" | "declined";

export interface Step {
  kind: "step";
  id: string;
  t: number;
  step: StepKind;
  title: string;
  /** The whole command, where the title is a summary of it. */
  detail?: string;
  output?: string;
  status: StepStatus;
  files?: FileChange[];
  /** The step whose helper agent did this one. */
  parent?: string;
}

export interface Text { kind: "text"; id: string; t: number; text: string; live?: boolean }
export interface Note {
  kind: "note";
  id: string;
  t: number;
  tone: "info" | "error";
  text: string;
  /** The agent wants its user to sign in again. */
  signIn?: boolean;
}
export type Item = Step | Text | Note;

export interface Turn {
  id: string;
  asked: string;
  start: number;
  end?: number;
  how?: "done" | "stopped" | "failed";
  items: Item[];
}

export interface Question {
  id: string;
  header: string;
  text: string;
  many: boolean;
  options: { label: string; about: string }[];
}

interface AskBase { id: string; t: number }
/** Something the agent waits for. */
export type Ask =
  | (AskBase & { kind: "approve"; step: StepKind; title: string; detail: string; why?: string; always: boolean; raw: unknown })
  | (AskBase & { kind: "plan"; detail: string; raw: unknown })
  | (AskBase & { kind: "question"; questions: Question[]; raw: unknown });

export type Reply =
  | { allow: true; always?: boolean }
  | { allow: false; message?: string }
  | { answers: Record<string, string[]> };

export interface Model { id: string; name: string; about: string }

export interface Thread {
  turns: Turn[];
  asks: Ask[];
  /** The agent's own name for the conversation, to go on with it later. */
  session: string | null;
  /** The model that answers, as the agent reports it. */
  model: string | null;
  models: Model[];
  /** It takes a message now. */
  ready: boolean;
  /** The turn as the agent calls it, where stopping one needs that. */
  turnKey: string | null;
  /** The user stopped the turn that is ending. */
  stopping: boolean;
}

export const EMPTY_THREAD: Thread = {
  turns: [], asks: [], session: null, model: null, models: [], ready: false, turnKey: null, stopping: false,
};

export const lastTurn = (t: Thread): Turn | undefined => t.turns[t.turns.length - 1];
export const isWorking = (t: Thread): boolean => { const l = lastTurn(t); return Boolean(l && !l.end); };

/** A thread being written on. What is not touched stays the same object, so
    a word that arrives draws one paragraph and not the whole thread. */
export class Draft {
  readonly thread: Thread;
  private mine: Turn | null = null;

  constructor(prev: Thread) { this.thread = { ...prev }; }

  begin(asked: string, t: number) {
    this.finish("stopped", t);
    this.mine = { id: `${t}-${this.thread.turns.length}`, asked, start: t, items: [] };
    this.thread.turns = [...this.thread.turns, this.mine];
    this.thread.stopping = false;
  }

  /** The turn in work, as a copy that may be changed. */
  private open(): Turn | null {
    const last = lastTurn(this.thread);
    if (!last || last.end) return null;
    if (last !== this.mine) {
      this.mine = { ...last, items: [...last.items] };
      this.thread.turns = [...this.thread.turns.slice(0, -1), this.mine];
    }
    return this.mine;
  }

  /** Add an item, or take the place of the one with its id. */
  put(item: Item) {
    const turn = this.open();
    if (!turn) return;
    const at = turn.items.findIndex((i) => i.id === item.id);
    if (at < 0) turn.items.push(item); else turn.items[at] = item;
  }

  drop(id: string) {
    const turn = this.open();
    if (turn) turn.items = turn.items.filter((i) => i.id !== id);
  }

  step(id: string): Step | undefined {
    return lastTurn(this.thread)?.items.find((i): i is Step => i.kind === "step" && i.id === id);
  }

  change(id: string, to: Partial<Step>) {
    const step = this.step(id);
    if (step) this.put({ ...step, ...to });
  }

  /** Text as it is being written. `whole` text under the same id ends it. */
  write(id: string, more: string, t: number) {
    const was = lastTurn(this.thread)?.items.find((i): i is Text => i.kind === "text" && i.id === id);
    this.put({ kind: "text", id, t: was?.t ?? t, text: (was?.text ?? "") + more, live: true });
  }

  ask(ask: Ask) { this.thread.asks = [...this.thread.asks.filter((a) => a.id !== ask.id), ask]; }
  answered(id: string) { this.thread.asks = this.thread.asks.filter((a) => a.id !== id); }

  finish(how: NonNullable<Turn["how"]>, t: number) {
    const turn = this.open();
    this.thread.asks = [];
    this.thread.turnKey = null;
    if (!turn) return;
    turn.end = t;
    turn.how = how;
    turn.items = turn.items.map((i) => {
      if (i.kind === "text" && i.live) return { ...i, live: false };
      if (i.kind === "step" && i.status === "running") return { ...i, status: how === "done" ? "done" : "failed" };
      return i;
    });
  }
}

/* ---------- For the readers ---------- */

export type Json = { [key: string]: unknown };
export const isJson = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
export const obj = (v: unknown): Json => (isJson(v) ? v : {});
export const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isJson) : []);
export const str = (v: unknown): string => (typeof v === "string" ? v : "");

export function parse(text: string): Json | null {
  try {
    const v: unknown = JSON.parse(text);
    return isJson(v) ? v : null;
  } catch {
    return null;
  }
}

/** Added and removed lines of a unified diff. */
export function count(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of diff.split("\n")) {
    if (l.startsWith("+") && !l.startsWith("+++ ")) added++;
    else if (l.startsWith("-") && !l.startsWith("--- ")) removed++;
  }
  return { added, removed };
}

/** The diff of a file that is new, or gone. */
export function wholeFile(content: string, sign: "+" | "-"): string {
  if (!content) return "";
  const lines = content.replace(/\n$/, "").split("\n");
  const range = sign === "+" ? `-0,0 +1,${lines.length}` : `-1,${lines.length} +0,0`;
  return `@@ ${range} @@\n${lines.map((l) => sign + l).join("\n")}`;
}

/** What a turn did to files, one entry for each. */
export function filesOf(turn: Turn): FileChange[] {
  const files = new Map<string, FileChange>();
  for (const i of turn.items) {
    if (i.kind !== "step" || i.status === "failed" || i.status === "declined") continue;
    for (const f of i.files ?? []) {
      const was = files.get(f.path);
      files.set(f.path, was ? {
        path: f.path,
        kind: f.kind === "delete" ? "delete" : was.kind,
        added: was.added + f.added,
        removed: was.removed + f.removed,
        diff: `${was.diff}\n${f.diff}`,
      } : f);
    }
  }
  return [...files.values()];
}

/** How the process ended. */
export function readEnd(d: Draft, line: Line, signIn: (text: string) => boolean) {
  const end = parse(line.text) ?? {};
  const code = typeof end.code === "number" ? end.code : null;
  // eslint-disable-next-line no-control-regex -- the colours of a terminal
  const stderr = str(end.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  d.thread.ready = false;
  if (!isWorking(d.thread)) return;
  const stopped = end.stopped === true || d.thread.stopping;
  if (!stopped) {
    d.put({
      kind: "note", id: `end-${line.t}`, t: line.t, tone: "error", signIn: signIn(stderr),
      text: stderr || `The agent ended before it was done${code === null ? "" : ` (code ${code})`}.`,
    });
  }
  d.finish(stopped ? "stopped" : "failed", line.t);
}

/* ---------- An agent ---------- */

export interface Start {
  root: string;
  model: string | null;
  access: Access;
  /** Go on with this conversation. */
  session: string | null;
}

export interface Adapter {
  id: AgentId;
  name: string;
  /** Access levels it has, with what they mean there. */
  access: { id: Access; name: string; about: string }[];
  args(start: Start): string[];
  /** How lines begin that are not worth keeping. */
  skip: string[];
  /** The first lines it is sent. */
  hello(start: Start): string[];
  /** Read a line. What comes back is sent, unless the line is an old one. */
  read(d: Draft, line: Line, start: Start): string[];
  say(thread: Thread, text: string, start: Start): string[];
  answer(ask: Ask, reply: Reply): string[];
  /** Stop the turn in work. Nothing when the agent cannot be asked to. */
  interrupt(thread: Thread): string[];
  /** Take on another model or access while it runs. Null when it has to
      be started again for that. */
  adjust(to: Start, from: Start): string[] | null;
  /** The command that goes on with the conversation in a terminal. */
  terminal(session: string): string;
  signIn: string;
}
