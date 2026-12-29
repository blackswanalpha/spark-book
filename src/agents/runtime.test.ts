import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentFrame } from "@bridge/agents";
import type { Line } from "./thread";

/* A host with one agent to a thread, that says what the test has it say. */
const host = vi.hoisted(() => ({
  books: new Map<string, { lines: Line[]; next: number; running: boolean; open: boolean }>(),
  emit: (_: AgentFrame) => {},
  started: [] as string[][],
  refuse: null as null | string,
  diesAtOnce: false,
  /** Lines given to the agent that it has not been heard to take. */
  held: null as null | (() => void)[],
}));
const bookOf = (id: string) => {
  if (!host.books.has(id)) host.books.set(id, { lines: [], next: 0, running: false, open: false });
  return host.books.get(id)!;
};
function add(id: string, way: Line["way"], m: unknown) {
  const b = bookOf(id);
  const line = { t: 1000 + b.next, way, text: JSON.stringify(m) };
  b.lines.push(line);
  if (way === "end") b.running = b.open = false;
  host.emit({ id, first: b.next++, lines: [line] });
}
vi.mock("@bridge/agents", () => ({
  onAgentLines: async (fn: (f: AgentFrame) => void) => { host.emit = fn; return () => {}; },
  agentOpen: async (id: string) => { const b = bookOf(id); return { lines: [...b.lines], next: b.next, running: b.running }; },
  agentStart: async (id: string, _a: string, args: string[]) => {
    if (host.refuse) throw new Error(host.refuse);
    host.started.push(args);
    Object.assign(bookOf(id), { running: true, open: true });
    if (host.diesAtOnce) add(id, "end", { code: 1, stopped: false, stderr: "bad flag" });
  },
  agentSend: async (id: string, text: string) => {
    if (!bookOf(id).open) throw new Error("the agent is not running");
    if (host.held) host.held.push(() => add(id, "in", JSON.parse(text)));
    else add(id, "in", JSON.parse(text));
  },
  agentClose: async (id: string) => { if (bookOf(id).running) add(id, "end", { code: 0, stopped: false, stderr: "" }); },
  agentStop: async (id: string) => { if (bookOf(id).running) add(id, "end", { code: null, stopped: true, stderr: "" }); },
  agentForget: async (id: string) => { host.books.delete(id); },
}));
const settle = () => vi.advanceTimersByTimeAsync(0);

const NEW = { project: "/harbor", root: "/harbor", agent: "claude" as const, model: null, access: "ask" as const };
const DONE = { type: "result", subtype: "success", is_error: false, result: "" };
const SAID = { type: "assistant", uuid: "a", message: { content: [{ type: "text", text: "Yes." }] } };

let rt: typeof import("./runtime");
let store: typeof import("@store/threads");
const info = (id: string) => store.useThreads.getState().get(id)!;
const talk = (id: string) => rt.useTalks.getState().talks[id];
const asked = (id: string) => talk(id).thread.turns.map((t) => t.asked);

/** The page is loaded again: nothing in memory, the host as it was. */
async function load() {
  vi.resetModules();
  store = await import("@store/threads");
  rt = await import("./runtime");
  await rt.bootThreads();
}
beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  Object.assign(host, { books: new Map(), started: [], refuse: null, diesAtOnce: false, held: null });
  await load();
});
afterEach(() => vi.useRealTimers());

describe("a thread", () => {
  it("starts its agent with the first message and says it once", async () => {
    const id = await rt.newThread(NEW, "Fix the sync\nand the queue");
    await settle();
    expect(info(id)).toMatchObject({ title: "Fix the sync", stand: "working" });
    expect(asked(id)).toEqual(["Fix the sync\nand the queue"]);
    expect(talk(id).queue).toEqual([]);
    add(id, "out", SAID);
    add(id, "out", DONE);
    expect(info(id).stand).toBe("done");
  });

  it("holds a second message until the first is answered", async () => {
    const id = await rt.newThread(NEW, "One");
    await settle();
    await rt.sendMessage(id, "Two");
    expect([asked(id), talk(id).queue]).toEqual([["One"], ["Two"]]);
    add(id, "out", DONE);
    await settle();
    expect([asked(id), talk(id).queue]).toEqual([["One", "Two"], []]);
    expect(info(id).stand).toBe("working");
  });

  it("goes on with the conversation after it was let go", async () => {
    const id = await rt.newThread(NEW, "One");
    await settle();
    add(id, "out", { type: "system", subtype: "init", session_id: "s-9" });
    add(id, "out", DONE);
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    expect(talk(id).running).toBe(false);
    expect(info(id).stand).toBe("done");
    await rt.sendMessage(id, "Two");
    await settle();
    expect(host.started[1]).toEqual(expect.arrayContaining(["--resume", "s-9"]));
    expect(asked(id)).toEqual(["One", "Two"]);
  });

  it("does not lose a message to an agent that ended a moment ago", async () => {
    const id = await rt.newThread(NEW, "One");
    await settle();
    add(id, "out", DONE);
    bookOf(id).open = false;
    await rt.sendMessage(id, "Two");
    await settle();
    add(id, "end", { code: 0, stopped: false, stderr: "" });
    await settle();
    expect(asked(id)).toEqual(["One", "Two"]);
  });

  it("gives the message back when the agent cannot start, and tries once", async () => {
    host.refuse = "not found: claude";
    const id = await rt.newThread(NEW, "One");
    await settle();
    expect(info(id)).toMatchObject({ stand: "failed", draft: "One" });
    expect(talk(id)).toMatchObject({ error: "not found: claude", queue: [] });
  });

  it("does not start an agent for ever that dies at once", async () => {
    host.diesAtOnce = true;
    const id = await rt.newThread({ ...NEW, agent: "codex" }, "One");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(host.started).toHaveLength(1);
    expect(info(id)).toMatchObject({ stand: "failed", draft: "One" });
    expect(talk(id).error).toBe("bad flag");
  });

  it("is stopped as it begins when the message was on its way already", async () => {
    const id = await rt.newThread(NEW, "First");
    await settle();
    add(id, "out", DONE);
    await settle();
    host.held = [];
    const sent = rt.sendMessage(id, "Second");
    await settle();
    rt.stopThread(id);
    // It was handed over, so it is not back in the box as well.
    expect(info(id).draft).toBe("");
    const held = host.held;
    host.held = null;
    held.forEach((go) => go());
    await sent;
    await settle();
    expect(asked(id)).toEqual(["First", "Second"]);
    expect(bookOf(id).lines.some((l) => l.way === "in" && l.text.includes('"interrupt"'))).toBe(true);
  });

  it("stops the turn, and gives back what was still to be said", async () => {
    const id = await rt.newThread(NEW, "One");
    await settle();
    await rt.sendMessage(id, "Two");
    rt.stopThread(id);
    await settle();
    expect(info(id).draft).toBe("Two");
    // It does not listen, so it is ended.
    await vi.advanceTimersByTimeAsync(7000);
    expect(info(id).stand).toBe("stopped");
    expect(asked(id)).toEqual(["One"]);
  });

  it("starts again for full access, which cannot be turned on in work", async () => {
    const id = await rt.newThread(NEW, "One");
    await settle();
    rt.adjustThread(id, { access: "full" });
    expect(host.started).toHaveLength(1);
    add(id, "out", DONE);
    await rt.sendMessage(id, "Two");
    await settle();
    expect(host.started[1]).toContain("bypassPermissions");
    expect(asked(id)).toEqual(["One", "Two"]);
  });

  it("leaves plan mode when the plan is agreed to, and only then", async () => {
    const id = await rt.newThread({ ...NEW, access: "plan" }, "Plan it");
    await settle();
    const plan = (request_id: string) => add(id, "out", { type: "control_request", request_id, request: { subtype: "can_use_tool", tool_name: "ExitPlanMode", input: { plan: "1. Do it" } } });
    plan("p-1");
    rt.reply(id, talk(id).thread.asks[0], { allow: false, message: "Smaller." });
    expect(info(id).access).toBe("plan");
    plan("p-2");
    rt.reply(id, talk(id).thread.asks[0], { allow: true });
    expect(info(id).access).toBe("ask");
    const told = bookOf(id).lines.filter((l) => l.way === "in").map((l) => l.text);
    expect(told[told.length - 1]).toContain('"mode":"default"');
    // The next new thread is planned first, as this one was.
    expect(store.useThreads.getState().last.access).toBe("plan");
  });

  it("ends the agent before a terminal goes on with the conversation", async () => {
    const id = await rt.newThread(NEW, "One");
    await settle();
    add(id, "out", { type: "system", subtype: "init", session_id: "s-9" });
    expect(await rt.handOver(id)).toBe("claude --resume s-9");
    expect(bookOf(id).running).toBe(false);
  });
});

describe("the page loaded again", () => {
  it("finds an agent still at work, with nothing twice", async () => {
    const id = await rt.newThread(NEW, "One");
    await settle();
    add(id, "out", SAID);
    await store.flushThreads();
    await load();
    expect(talk(id)).toMatchObject({ running: true, thread: { ready: true } });
    add(id, "out", DONE);
    expect(asked(id)).toEqual(["One"]);
    expect(talk(id).thread.turns[0].items).toHaveLength(1);
    expect(info(id).stand).toBe("done");
  });

  it("does not show a turn as going on when the app went away under it", async () => {
    const id = await rt.newThread(NEW, "One");
    await settle();
    await store.flushThreads();
    Object.assign(bookOf(id), { running: false, open: false });
    await load();
    expect(info(id).stand).toBe("stopped");
    expect(talk(id)).toMatchObject({ running: false, thread: { ready: false } });
  });

  it("keeps what was typed and not sent", async () => {
    const id = await rt.newThread(NEW, "One");
    store.useThreads.getState().change(id, { draft: "Also the" });
    await store.flushThreads();
    await load();
    expect(info(id).draft).toBe("Also the");
  });
});

describe("the list", () => {
  it("goes to the next thread that needs the user", () => {
    const base = { ...NEW, title: "", session: null, created: 0, seen: true, settled: false, draft: "" };
    const threads = [
      { ...base, id: "a", updated: 3, stand: "done" as const },
      { ...base, id: "b", updated: 2, stand: "waiting" as const },
      { ...base, id: "c", updated: 1, stand: "done" as const, seen: false },
      { ...base, id: "d", updated: 9, stand: "waiting" as const, settled: true },
    ];
    expect(store.inOrder(threads.slice(0, 3)).map((t) => t.id)).toEqual(["b", "a", "c"]);
    expect(store.nextInNeed(threads, "b")?.id).toBe("c");
    expect(store.nextInNeed(threads, "c")?.id).toBe("b");
    expect(store.nextInNeed([threads[0]], "a")).toBeUndefined();
  });

  it("reads a file that is broken or old", () => {
    expect(store.coerceThreads("?").threads).toEqual([]);
    const { threads, activeId } = store.coerceThreads({ activeId: "../x", threads: [null, { id: "../x", root: "/a" }, { id: "ok", root: "/a", access: "root" }] });
    expect([threads.length, threads[0].access, activeId]).toEqual([1, "ask", null]);
  });
});
