/* ============================================================
   sparkBook · src/store/threads.ts

   The list of threads with coding agents, over all projects. What was
   said in a thread is not here but in its book, which the host keeps
   (src-tauri/src/agent.rs) and src/agents/runtime.ts reads.

   Kept like projects.ts: threads.json through the Tauri Store plugin,
   and localStorage as the mirror that a reloaded page reads at once.
   Only the main window writes it.
   ============================================================ */
import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { isTauri } from "@bridge/commands";
import type { Access, AgentId } from "../agents/thread";

/** How a thread stands. "waiting" is for an answer from the user. */
export type Stand = "working" | "waiting" | "done" | "stopped" | "failed";

export interface ThreadInfo {
  id: string;
  /** Project id (see store/projects). */
  project: string;
  root: string;
  agent: AgentId;
  title: string;
  /** Null is the agent's own default. */
  model: string | null;
  access: Access;
  /** The agent's name for the conversation. */
  session: string | null;
  created: number;
  /** When something last happened that the user would care about. */
  updated: number;
  stand: Stand;
  /** The user has looked at it since. */
  seen: boolean;
  /** Put away by the user. */
  settled: boolean;
  /** Typed and not sent. */
  draft: string;
}

export interface NewThread { project: string; agent: AgentId; model: string | null; access: Access }

interface Kept { threads: ThreadInfo[]; activeId: string | null; last: Omit<NewThread, "project">; draft: string }

const STORE_FILE = "threads.json";
const STORE_KEY = "spark.threads";
export const MAX_TITLE = 80;

const FIRST: Kept = { threads: [], activeId: null, last: { agent: "claude", model: null, access: "ask" }, draft: "" };

/* ---------- Coercion: the file may be old, or edited by hand ---------- */

const text = (v: unknown) => (typeof v === "string" ? v : "");
const textOrNull = (v: unknown) => (typeof v === "string" && v ? v : null);
const time = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const agentOf = (v: unknown): AgentId => (v === "codex" ? "codex" : "claude");
const accessOf = (v: unknown): Access => (v === "edits" || v === "plan" || v === "full" ? v : "ask");
const STANDS: Stand[] = ["working", "waiting", "done", "stopped", "failed"];

export function coerceThreads(raw: unknown): Kept {
  const r = (raw ?? {}) as Partial<Record<keyof Kept, unknown>>;
  const last = (r.last ?? {}) as Partial<Kept["last"]>;
  const threads = (Array.isArray(r.threads) ? r.threads : []).flatMap((x: Partial<ThreadInfo> | null): ThreadInfo[] => {
    if (!x || !/^[a-zA-Z0-9-]+$/.test(text(x.id)) || !text(x.root)) return [];
    return [{
      id: text(x.id), project: text(x.project), root: text(x.root), agent: agentOf(x.agent),
      title: text(x.title) || "Untitled", model: textOrNull(x.model), access: accessOf(x.access),
      session: textOrNull(x.session), created: time(x.created), updated: time(x.updated),
      stand: STANDS.includes(x.stand as Stand) ? (x.stand as Stand) : "stopped",
      seen: x.seen !== false, settled: x.settled === true, draft: text(x.draft),
    }];
  });
  const activeId = threads.some((t) => t.id === r.activeId) ? text(r.activeId) : null;
  return {
    threads, activeId, draft: text(r.draft),
    last: { agent: agentOf(last.agent), model: textOrNull(last.model), access: accessOf(last.access) },
  };
}

/* ---------- Persistence ---------- */

let store: LazyStore | null = null;
const getStore = () => (isTauri ? (store ??= new LazyStore(STORE_FILE, { autoSave: false })) : null);

let timer: ReturnType<typeof setTimeout> | undefined;

/** Write the list down now. */
export async function flushThreads(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  const { threads, activeId, last, draft } = useThreads.getState();
  const kept: Kept = { threads, activeId, last, draft };
  try { localStorage.setItem(STORE_KEY, JSON.stringify(kept)); } catch { /* full: the file still has it */ }
  const s = getStore();
  if (!s) return;
  await s.set(STORE_KEY, kept);
  await s.save();
}

function later() {
  timer ??= setTimeout(() => void flushThreads().catch((e) => console.error("threads were not saved", e)), 400);
}

export async function loadThreads(): Promise<void> {
  let raw: unknown = null;
  try { raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null"); } catch { /* read the file */ }
  const s = getStore();
  if (!raw && s) raw = await s.get(STORE_KEY).catch(() => null);
  useThreads.setState(coerceThreads(raw));
}

/* ---------- Store ---------- */

interface ThreadsStore extends Kept {
  add: (t: ThreadInfo) => void;
  change: (id: string, to: Partial<ThreadInfo>) => void;
  remove: (id: string) => void;
  /** Bring a thread to the front. Null is the form for a new one. */
  show: (id: string | null) => void;
  setLast: (last: Partial<Kept["last"]>) => void;
  setDraft: (draft: string) => void;
  get: (id: string) => ThreadInfo | undefined;
}

export const useThreads = create<ThreadsStore>((set, get) => {
  const put = (to: Partial<ThreadsStore>) => { set(to); later(); };
  return {
    ...FIRST,
    add: (t) => put({ threads: [t, ...get().threads], activeId: t.id }),
    change: (id, to) => {
      const { threads } = get();
      const was = threads.find((t) => t.id === id);
      if (!was || (Object.keys(to) as (keyof ThreadInfo)[]).every((k) => was[k] === to[k])) return;
      put({ threads: threads.map((t) => (t === was ? { ...t, ...to } : t)) });
    },
    remove: (id) => put({
      threads: get().threads.filter((t) => t.id !== id),
      activeId: get().activeId === id ? null : get().activeId,
    }),
    show: (id) => {
      if (get().activeId !== id) put({ activeId: id });
      if (id) get().change(id, { seen: true });
    },
    setLast: (last) => put({ last: { ...get().last, ...last } }),
    setDraft: (draft) => put({ draft }),
    get: (id) => get().threads.find((t) => t.id === id),
  };
});

/* ---------- Order ---------- */

/** It needs the user: a question, or an end that was not looked at. */
export const needsYou = (t: ThreadInfo) => t.stand === "waiting" || (!t.seen && t.stand !== "working");

/** What is waiting for the user first, then the latest. */
export function inOrder(threads: ThreadInfo[]): ThreadInfo[] {
  return [...threads].sort((a, b) =>
    Number(b.stand === "waiting") - Number(a.stand === "waiting") || b.updated - a.updated);
}

/** The next thread that needs the user, going round from `from`. */
export function nextInNeed(threads: ThreadInfo[], from: string | null): ThreadInfo | undefined {
  const open = inOrder(threads.filter((t) => !t.settled));
  const at = open.findIndex((t) => t.id === from);
  return [...open.slice(at + 1), ...open.slice(0, Math.max(at, 0))].find(needsYou);
}
