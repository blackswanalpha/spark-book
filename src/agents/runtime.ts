/* ============================================================
   sparkBook · src/agents/runtime.ts

   Threads at work. An agent is started by the first message and ended
   when nothing was said for a while, so a list of fifty threads costs
   nothing. Its conversation goes on by name the next time.

   Everything the user sees of a thread comes from its book, what they
   said themselves included. There is no second copy to keep in step.
   ============================================================ */
import { create } from "zustand";
import {
  agentClose, agentForget, agentOpen, agentSend, agentStart, agentStop, onAgentLines, type AgentFrame,
} from "@bridge/agents";
import { hostErrorMessage } from "@bridge/checkpoint";
import { MAX_TITLE, flushThreads, loadThreads, useThreads, type NewThread, type Stand, type ThreadInfo } from "@store/threads";
import { ADAPTERS, readLines } from "./index";
import { EMPTY_THREAD, isWorking, lastTurn, list, obj, parse, str, type Ask, type Line, type Model, type Reply, type Start, type Thread } from "./thread";

export interface Talk {
  thread: Thread;
  /** The program is up. */
  running: boolean;
  /** Said by the user, not yet handed over. */
  queue: string[];
  /** What kept it from starting. */
  error: string | null;
}

export const NO_TALK: Talk = { thread: EMPTY_THREAD, running: false, queue: [], error: null };
const MODELS_KEY = "spark.agentModels";
/** The models each agent offered last, to choose from before it is started. */
function knownModels(): Record<string, Model[]> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(MODELS_KEY) ?? "{}");
    return Object.fromEntries(Object.entries(obj(kept)).map(([agent, models]) => [
      agent, list(models).filter((m) => str(m.id)).map((m) => ({ id: str(m.id), name: str(m.name) || str(m.id), about: str(m.about) })),
    ]));
  } catch {
    return {};
  }
}
export const useTalks = create<{ talks: Record<string, Talk>; models: Record<string, Model[]> }>(() => ({ talks: {}, models: knownModels() }));
const talk = (id: string): Talk => useTalks.getState().talks[id] ?? NO_TALK;
const put = (id: string, to: Partial<Talk>) =>
  useTalks.setState((s) => ({ talks: { ...s.talks, [id]: { ...(s.talks[id] ?? NO_TALK), ...to } } }));

/** An agent with nothing to do is let go after this. */
const IDLE = 5 * 60_000;
/** One that does not stop when asked is ended after this. */
const STOP_WAIT = 6_000;

const startOf = (t: ThreadInfo): Start => ({ root: t.root, model: t.model, access: t.access, session: t.session });

/** What is not shown: number of the next line, and frames that came first. */
interface Behind {
  next: number;
  early: AgentFrame[] | null;
  opening: Promise<void> | null;
  idle?: ReturnType<typeof setTimeout>;
  /** What the running program was started with, as changed since. */
  has?: Start;
  /** It has to start again before the next message. */
  again: boolean;
  starting: boolean;
  /** The first message in the queue is on its way. */
  sent: boolean;
  /** The user stopped it while it was. It ends as soon as it can be told to. */
  stop: boolean;
  /** It was told that nothing more comes, so its end is no surprise. */
  letGo: boolean;
}
const behind = new Map<string, Behind>();
function behindOf(id: string): Behind {
  let b = behind.get(id);
  if (!b) behind.set(id, (b = { next: 0, early: null, opening: null, again: false, starting: false, sent: false, stop: false, letGo: false }));
  return b;
}

/* ---------- Reading ---------- */

const standOf = (t: Thread): Stand => {
  if (t.asks.length) return "waiting";
  return isWorking(t) ? "working" : lastTurn(t)?.how ?? "stopped";
};

/** Read `lines` into thread `id`. `live` lines are news. */
function take(id: string, lines: Line[], live: boolean) {
  const info = useThreads.getState().get(id);
  if (!info || !lines.length) return;
  const adapter = ADAPTERS[info.agent];
  const was = talk(id).thread;
  const { thread, send } = readLines(was, lines, adapter, startOf(info));
  const ended = lines.some((l) => l.way === "end");
  const b = behindOf(id);
  const began = b.sent && thread.turns.length > was.turns.length;
  // The message is part of the thread now, and leaves the queue as it does.
  put(id, {
    thread,
    ...(live && ended ? { running: false } : {}),
    ...(began ? { queue: talk(id).queue.slice(1) } : {}),
  });
  if (thread.models !== was.models && thread.models.length) {
    useTalks.setState((s) => ({ models: { ...s.models, [info.agent]: thread.models } }));
    try { localStorage.setItem(MODELS_KEY, JSON.stringify(useTalks.getState().models)); } catch { /* asked for again next time */ }
  }
  if (!live) return;
  if (began || ended) b.sent = false;
  for (const line of send) hand(id, line);
  clearTimeout(b.idle);
  if (ended) b.has = undefined;
  const { queue } = talk(id);
  // A message that waits is not sent into what just went wrong: an agent
  // that cannot start would be started for ever.
  const wrong = ended ? !b.letGo : !isWorking(thread) && isWorking(was) && lastTurn(thread)?.how !== "done";
  if (queue.length && wrong) {
    if (!isWorking(was)) put(id, { error: endedWith(lines) });
    giveBack(id);
  }
  note(id, thread, lines[lines.length - 1].t);
  if (isWorking(thread)) {
    if (b.stop && adapter.interrupt(thread).length) { b.stop = false; stopThread(id); }
    return;
  }
  if (!b.sent) b.stop = false;
  if (talk(id).running) b.idle = setTimeout(() => letGo(id), IDLE);
  void deliver(id);
}

function endedWith(lines: Line[]): string {
  const end = parse(lines[lines.length - 1].text);
  return str(end?.stderr) || "The agent ended before it took the message.";
}

/** Messages that wait go back to where they were typed, but for the first
    `keep`, which the agent has. */
function giveBack(id: string, keep = 0) {
  const { queue } = talk(id);
  const info = useThreads.getState().get(id);
  if (queue.length <= keep || !info) return;
  put(id, { queue: queue.slice(0, keep) });
  useThreads.getState().change(id, { draft: [...queue.slice(keep), info.draft].filter(Boolean).join("\n\n") });
}

function letGo(id: string) {
  behindOf(id).letGo = true;
  void agentClose(id).catch(() => {});
}

/** Keep the list in step with what the thread says. */
function note(id: string, thread: Thread, t: number) {
  const { change, activeId, get } = useThreads.getState();
  const info = get(id);
  if (!info) return;
  const stand = talk(id).queue.length && !thread.asks.length ? "working" : lastTurn(thread) ? standOf(thread) : "failed";
  if (thread.session && thread.session !== info.session) change(id, { session: thread.session });
  if (stand === info.stand) return;
  const looking = activeId === id && lookingAt() && document.hasFocus();
  change(id, { stand, updated: t, seen: stand === "working" || looking });
}

/** Whether threads are on screen, which the shell knows. */
let lookingAt = () => true;
export function setLooking(fn: () => boolean) { lookingAt = fn; }

function onFrame(frame: AgentFrame) {
  const b = behindOf(frame.id);
  if (b.early) { b.early.push(frame); return; }
  const lines = frame.lines.slice(Math.max(0, b.next - frame.first));
  b.next = Math.max(b.next, frame.first + frame.lines.length);
  take(frame.id, lines, true);
}

/** Fill a thread from its book, once. */
export function openThread(id: string): Promise<void> {
  const b = behindOf(id);
  return (b.opening ??= (async () => {
    b.early = [];
    try {
      const book = await agentOpen(id);
      take(id, book.lines, false);
      b.next = book.next;
      let { thread } = talk(id);
      if (!book.running) {
        // The app went away under it, so nobody wrote down that it ended.
        if (isWorking(thread)) {
          const last = book.lines[book.lines.length - 1];
          const end: Line = { t: last.t, way: "end", text: '{"code":null,"stopped":true,"stderr":""}' };
          take(id, [end], false);
        }
        thread = { ...talk(id).thread, ready: false };
      }
      put(id, { thread, running: book.running });
      const info = useThreads.getState().get(id);
      if (info && lastTurn(thread)) useThreads.getState().change(id, { stand: standOf(thread) });
      if (book.running && info) b.has = startOf(info);
    } catch (e) {
      put(id, { error: hostErrorMessage(e) });
      b.opening = null;
    } finally {
      const early = b.early ?? [];
      b.early = null;
      early.forEach(onFrame);
    }
  })());
}

let booted: Promise<void> | null = null;
/** Read the list, and take back agents that a reloaded page left at work. */
export function bootThreads(): Promise<void> {
  return (booted ??= (async () => {
    await onAgentLines(onFrame);
    await loadThreads();
    const { threads, activeId } = useThreads.getState();
    const busy = threads.filter((t) => t.id === activeId || t.stand === "working" || t.stand === "waiting");
    await Promise.all(busy.map((t) => openThread(t.id)));
  })());
}

/* ---------- Talking ---------- */

function hand(id: string, line: string) {
  // One that has ended says why itself.
  void agentSend(id, line).catch((e) => { if (talk(id).running) put(id, { error: hostErrorMessage(e) }); });
}

async function start(id: string): Promise<void> {
  const info = useThreads.getState().get(id);
  const b = behindOf(id);
  if (!info || b.starting) return;
  b.starting = true;
  b.letGo = false;
  b.sent = false;
  const adapter = ADAPTERS[info.agent];
  const has = startOf(info);
  // Before it is, because its end can be here before the host's answer.
  put(id, { running: true });
  try {
    await agentStart(id, info.agent, adapter.args(has), info.root, adapter.skip);
    if (!talk(id).running) return;
    b.has = has;
    b.again = false;
    for (const line of adapter.hello(has)) hand(id, line);
  } catch (e) {
    put(id, { running: false, error: hostErrorMessage(e) });
    giveBack(id);
    useThreads.getState().change(id, { stand: "failed" });
  } finally {
    b.starting = false;
  }
}

/** Hand over the next message that waits, when the agent can take one. */
async function deliver(id: string): Promise<void> {
  const { queue, running, thread } = talk(id);
  if (!queue.length || isWorking(thread)) return;
  const b = behindOf(id);
  if (!running) return start(id);
  // It is let go here, and its end brings us back to start it anew.
  if (b.again) return letGo(id);
  if (!thread.ready || b.sent || b.letGo) return;
  const info = useThreads.getState().get(id);
  if (!info) return;
  b.sent = true;
  try {
    for (const line of ADAPTERS[info.agent].say(thread, queue[0], startOf(info))) await agentSend(id, line);
  } catch {
    // It ended just now. The message is still in the queue for the next one.
    b.sent = false;
    b.letGo = true;
  }
}

export async function sendMessage(id: string, text: string): Promise<void> {
  const said = text.trim();
  if (!said) return;
  await openThread(id);
  put(id, { queue: [...talk(id).queue, said], error: null });
  const { change, get } = useThreads.getState();
  change(id, { settled: false, seen: true, updated: Date.now(), ...(get(id)?.stand === "waiting" ? {} : { stand: "working" }) });
  await deliver(id);
}

/** A message that waits is taken back, to be changed or dropped. */
export function takeBack(id: string, at: number): string {
  const { queue, thread } = talk(id);
  if (at === 0 && behindOf(id).sent) return "";
  put(id, { queue: queue.filter((_, i) => i !== at) });
  if (queue.length === 1 && !isWorking(thread)) useThreads.getState().change(id, { stand: lastTurn(thread)?.how ?? "stopped" });
  return queue[at] ?? "";
}

export function titleOf(text: string): string {
  const line = text.trim().split("\n")[0].replace(/\s+/g, " ");
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1).trimEnd()}…` : line;
}

/** Start a thread in the project at `root` with its first message. */
export async function newThread(of: NewThread & { root: string }, text: string): Promise<string> {
  const now = Date.now();
  const id = crypto.randomUUID();
  const { add, setLast } = useThreads.getState();
  add({
    ...of, id, title: titleOf(text) || "Untitled", session: null, created: now, updated: now,
    stand: "working", seen: true, settled: false, draft: "",
  });
  setLast({ agent: of.agent, model: of.model, access: of.access });
  await sendMessage(id, text);
  return id;
}

export function reply(id: string, ask: Ask, answer: Reply) {
  const info = useThreads.getState().get(id);
  if (!info) return;
  for (const line of ADAPTERS[info.agent].answer(ask, answer)) hand(id, line);
  // Agreeing to a plan ends plan mode, or it would plan again after a restart.
  if (ask.kind === "plan" && "allow" in answer && answer.allow && info.access === "plan") fit(id, { access: "ask" });
}

/** Stop the turn in work. The conversation stays. */
export function stopThread(id: string) {
  const info = useThreads.getState().get(id);
  const { thread } = talk(id);
  if (!info) return;
  // What was still to be said goes back too, or it would start another turn.
  const b = behindOf(id);
  giveBack(id, b.sent ? 1 : 0);
  if (!isWorking(thread)) {
    if (b.sent) { b.stop = true; return; }
    useThreads.getState().change(id, { stand: lastTurn(thread)?.how ?? "stopped" });
    return;
  }
  const turn = lastTurn(thread)?.id;
  const end = () => void agentStop(id).catch(() => {});
  const lines = ADAPTERS[info.agent].interrupt(thread);
  if (!lines.length) return end();
  lines.forEach((l) => hand(id, l));
  setTimeout(() => {
    const now = talk(id).thread;
    if (isWorking(now) && lastTurn(now)?.id === turn) end();
  }, STOP_WAIT);
}

type Fit = Partial<Pick<ThreadInfo, "model" | "access">>;
/** Change the model or what it may do, from the next step on if it can. */
export function adjustThread(id: string, to: Fit) {
  useThreads.getState().setLast(to);
  fit(id, to);
}

/** The same for this thread alone: new ones start as they would have. */
function fit(id: string, to: Fit) {
  const { change, get } = useThreads.getState();
  change(id, to);
  const info = get(id);
  const b = behindOf(id);
  if (!info || !b.has || !talk(id).running) return;
  const next = { ...startOf(info), session: b.has.session };
  const lines = ADAPTERS[info.agent].adjust(next, b.has);
  if (!lines) { b.again = true; return; }
  b.has = next;
  lines.forEach((l) => hand(id, l));
}

export async function forgetThread(id: string): Promise<void> {
  clearTimeout(behindOf(id).idle);
  await agentForget(id);
  useThreads.getState().remove(id);
  behind.delete(id);
  useTalks.setState((s) => { const talks = { ...s.talks }; delete talks[id]; return { talks }; });
}

/** End the program so that a terminal can go on with the conversation. Two
    programs on one conversation would write over each other. */
export async function handOver(id: string): Promise<string | null> {
  const info = useThreads.getState().get(id);
  if (!info?.session) return null;
  if (talk(id).running) {
    const over = new Promise<void>((resolve) => {
      const off = useTalks.subscribe(() => { if (!talk(id).running) { off(); clearTimeout(late); resolve(); } });
      const late = setTimeout(() => { off(); void agentStop(id).finally(resolve); }, 5000);
    });
    behindOf(id).letGo = true;
    await (isWorking(talk(id).thread) ? agentStop(id) : agentClose(id));
    await over;
  }
  await flushThreads();
  return ADAPTERS[info.agent].terminal(info.session);
}

export const workingThreads = () => useThreads.getState().threads.filter((t) => t.stand === "working" || t.stand === "waiting");
