import { describe, expect, it } from "vitest";
import type { LiveAgent, SessionCard } from "@bridge/console";
import type { ThreadInfo } from "@store/threads";
import { firstTabs, standing, topicOf, type Tab } from "./standing";

const root = "/home/me/guide";
const card = (id: string, over: Partial<SessionCard> = {}): SessionCard => ({
  agent: "claude", id, cwd: root, title: `About ${id}`, lastPrompt: null, recap: null, branch: "main",
  started: 0, updated: 0, prompts: 1, pulls: [], cost: null, bytes: 1, ...over,
});
const agent = (session: string, status: LiveAgent["status"], since: number, over: Partial<LiveAgent> = {}): LiveAgent =>
  ({ agent: "claude", session, pid: 1, cwd: root, name: null, status, since, terminal: null, attended: true, ...over });
const thread = (id: string, over: Partial<ThreadInfo> = {}): ThreadInfo => ({
  id, project: root, root, agent: "claude", title: `Thread ${id}`, model: null, access: "ask", session: null,
  created: 0, updated: 0, stand: "done", seen: true, settled: false, draft: "", ...over,
});
const tab = (id: string, over: Partial<Tab> = {}): Tab => ({ id, name: id, host: `host-${id}`, end: null, bell: false, ...over });

const stand = (of: { cards?: SessionCard[]; live?: LiveAgent[]; threads?: ThreadInfo[]; tabs?: Tab[] }) => {
  const s = standing({ root, cards: [], live: [], threads: [], tabs: [], ...of });
  return { needs: s.needs.map((t) => t.key), working: s.working.map((t) => t.key), ready: s.ready.map((c) => c.id) };
};

it("does not say how long Codex has worked, which nobody knows", () => {
  const live = [agent("a", "busy", 100, { agent: "codex" }), agent("b", "idle", 100, { agent: "codex", terminal: "host-t" }), agent("c", "busy", 100)];
  const { needs, working } = standing({ root, cards: [], live, threads: [], tabs: [tab("t", { bell: true })] });
  expect(working.map((t) => [t.key, t.since])).toEqual([["claude-c", 100], ["codex-a", null]]);
  expect(needs.map((t) => t.since)).toEqual([100]);
});

describe("who needs the user", () => {
  it("has the longest waiting first, and a bell without a time last", () => {
    expect(stand({
      live: [agent("late", "waiting", 900), agent("early", "waiting", 100)],
      threads: [thread("asks", { stand: "waiting", updated: 500 }), thread("ended", { seen: false, updated: 300 })],
      tabs: [tab("rang", { bell: true })],
    }).needs).toEqual(["claude-early", "thread ended", "thread asks", "claude-late", "tab rang"]);
  });

  it("leaves out what is put away, and threads of other projects", () => {
    expect(stand({ threads: [
      thread("away", { stand: "waiting", settled: true }), thread("other", { stand: "waiting", root: "/home/me/guidebook" }),
      thread("below", { stand: "waiting", root: `${root}/site` }),
    ] }).needs).toEqual(["thread below"]);
  });
});

describe("one thing in one list", () => {
  it("shows a session of the Studio as its thread, not as a program too", () => {
    const s = stand({ cards: [card("a")], live: [agent("a", "busy", 1)], threads: [thread("t", { session: "a", stand: "waiting" })] });
    expect(s).toEqual({ needs: ["thread t"], working: [], ready: [] });
  });

  it("shows a session that was taken from the Studio into a terminal as the program", () => {
    const seen = stand({ cards: [card("a")], live: [agent("a", "busy", 1)], threads: [thread("t", { session: "a" })] });
    expect(seen).toEqual({ needs: [], working: ["claude-a"], ready: [] });
    // Its end in the Studio was not looked at, and that is over now.
    const unseen = stand({ cards: [card("a")], live: [agent("a", "waiting", 1, { terminal: "host-one" })], threads: [thread("t", { session: "a", seen: false })] });
    expect(unseen).toEqual({ needs: ["claude-a"], working: [], ready: [] });
  });

  it("does not list the bell of an agent that is listed", () => {
    const tabs = [tab("one", { bell: true }), tab("two", { bell: true })];
    const live = [agent("asks", "waiting", 1, { terminal: "host-one" }), agent("works", "busy", 1, { terminal: "host-two" })];
    expect(stand({ tabs, live })).toEqual({ needs: ["claude-asks"], working: ["claude-works"], ready: [] });
  });

  it("names the bell of an agent that is done after its session, with its time", () => {
    const { needs } = standing({
      root, cards: [card("a")], threads: [], tabs: [tab("one", { bell: true })], live: [agent("a", "idle", 42, { terminal: "host-one" })],
    });
    expect(needs).toMatchObject([{ kind: "bell", key: "claude-a", title: "About a", since: 42 }]);
  });
});

it("offers to go on only with what nobody has open", () => {
  const s = stand({
    cards: ["idle", "held", "free", "past"].map((id) => card(id)),
    live: [agent("idle", "idle", 1)],
    threads: [thread("t", { session: "held", stand: "working" }), thread("u", { session: "past" })],
  });
  expect(s.ready).toEqual(["free", "past"]);
});

describe("terminals", () => {
  it("shows those in use of a long list, in the order of the tabs", () => {
    const tabs = ["a", "b", "c", "d"].map((id) => tab(id));
    const unused = new Set(["a", "c"]);
    expect(firstTabs(tabs, unused, 3).map((t) => t.id)).toEqual(["a", "b", "d"]);
    expect(firstTabs(tabs, unused, 4)).toHaveLength(4);
  });

  it("says what the agent in a tab is about, unless the tab is named so", () => {
    const live = [agent("a", "idle", 1, { terminal: "host-one" })];
    expect(topicOf(tab("one"), live, [card("a")])).toBe("About a");
    expect(topicOf(tab("one", { name: "About a" }), live, [card("a")])).toBeNull();
    expect(topicOf(tab("one"), live, [])).toBeNull();
    expect(topicOf(tab("two"), live, [card("a")])).toBeNull();
  });
});
