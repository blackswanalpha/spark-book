/* sparkBook · src/console/views/History.test.tsx
   The history as somebody at the keyboard uses it. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Hit, LiveAgent, SessionCard } from "@bridge/console";

const host = vi.hoisted(() => ({
  cards: [] as unknown[],
  live: [] as unknown[],
  /** Holds the first answer back. */
  slow: null as Promise<void> | null,
  search: (_query: string): Promise<{ hits: unknown[]; truncated: boolean }> => Promise.resolve({ hits: [], truncated: false }),
}));
vi.mock("@bridge/console", async (original) => ({
  ...(await original<typeof import("@bridge/console")>()),
  consoleSessions: vi.fn(async () => { await host.slow; return host.cards; }),
  consoleLive: vi.fn(async () => host.live),
  consoleSession: vi.fn(async () => ({ prompts: [], recaps: [], files: [], links: [], pulls: [], models: [], commands: 0, worked: 0, cost: null, tokens: null, truncated: false })),
  consoleSearch: vi.fn((_root: string, query: string) => host.search(query)),
}));
vi.mock("../launch", () => ({
  goOn: vi.fn(async () => {}), goOnAll: vi.fn(async () => {}), ask: vi.fn(), handTo: vi.fn(), commandFor: vi.fn(() => "claude --resume a"),
}));

import { consoleSearch } from "@bridge/console";
import { goOn, goOnAll } from "../launch";
import { FOCUS_EVENT, useConsole } from "../layout";
import { History } from "./History";
import { Session } from "./Session";

const NOW = new Date(2026, 5, 17, 12).getTime();
const HOUR = 3_600_000;

const card = (id: string, to: Partial<SessionCard> = {}): SessionCard => ({
  agent: "claude", id, cwd: "/p", title: `Session ${id}`, lastPrompt: null, recap: null, branch: "main",
  started: NOW - HOUR, updated: NOW - HOUR, prompts: 1, pulls: [], cost: null, bytes: 1, ...to,
});
const running = (session: string, terminal: string | null): LiveAgent =>
  ({ agent: "claude", session, pid: 1, cwd: "/p", name: null, status: "idle", since: 0, terminal, attended: true });

// What a project was asked and where the user was in it are kept, so each test has its own.
let root = "";
let nth = 0;

/** What the console does: the session instead of the list, until the user goes back. */
function View() {
  const session = useConsole((s) => s.session);
  return session ? <Session root={root} opened={session} /> : <History root={root} />;
}
const show = async (cards: SessionCard[], live: LiveAgent[] = []) => {
  host.cards = cards;
  host.live = live;
  render(<View />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
};
const field = () => screen.getByRole("combobox") as HTMLInputElement;
const grid = () => screen.getByRole("grid");
const titles = () => [...document.querySelectorAll(".hrow__title")].map((t) => t.textContent);
const chosen = () => document.getElementById(field().getAttribute("aria-activedescendant") ?? "")?.querySelector(".hrow__title")?.textContent ?? null;
const row = (title: string) => [...document.querySelectorAll<HTMLElement>("[role=row]")].find((r) => r.querySelector(".hrow__title")?.textContent === title)!;
const press = (on: HTMLElement, key: string, more = {}) => fireEvent.keyDown(on, { key, ...more });
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const marked = () => [...document.querySelectorAll("[role=row][aria-selected=true] .hrow__title")].map((t) => t.textContent);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  root = `/p${++nth}`;
  host.search = async () => ({ hits: [], truncated: false });
  host.slow = null;
  Element.prototype.scrollIntoView = vi.fn();
  useConsole.setState({ view: "history", session: null });
});
// The last timers let go of what was pressed, or the next test could not press it.
afterEach(() => { cleanup(); vi.runOnlyPendingTimers(); vi.useRealTimers(); vi.clearAllMocks(); });

describe("going on with a session", () => {
  it("takes three presses from the field: a word, down, Enter", async () => {
    await show([card("a"), card("b", { title: "Tide pool film" }), card("c", { branch: "fix/tide-map" })]);
    act(() => { window.dispatchEvent(new CustomEvent(FOCUS_EVENT)); });
    expect(document.activeElement).toBe(field());
    type("tide");
    expect(titles()).toEqual(["Tide pool film", "Session c"]);
    expect(chosen()).toBeNull();
    press(field(), "ArrowDown");
    expect(chosen()).toBe("Tide pool film");
    press(field(), "Enter");
    expect(goOn).toHaveBeenCalledTimes(1);
    expect(goOn).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }), "resume");
    expect(document.activeElement).toBe(field());
  });

  it("takes the first keys while the history is still read", async () => {
    let answer = () => {};
    host.slow = new Promise((r) => { answer = r; });
    await show([card("a"), card("b", { title: "Tide pool film" })]);
    act(() => { window.dispatchEvent(new CustomEvent(FOCUS_EVENT)); });
    expect(document.activeElement).toBe(field());
    type("tide");
    expect(screen.getByText("Reading the history…")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("");
    await act(async () => { answer(); });
    expect(titles()).toEqual(["Tide pool film"]);
    expect(screen.queryByText("Reading the history…")).toBeNull();
  });

  it("does not start anything when a search is sent off with Enter", async () => {
    await show([card("a")]);
    type("session");
    press(field(), "Enter");
    expect(goOn).not.toHaveBeenCalled();
    expect(chosen()).toBe("Session a");
  });

  it("forks with Ctrl+Enter", async () => {
    await show([card("a"), card("b")]);
    press(field(), "ArrowDown");
    press(field(), "ArrowDown");
    press(field(), "Enter", { ctrlKey: true });
    expect(goOn).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }), "fork");
  });

  it("says what a press does, and never opens one that runs elsewhere a second time", async () => {
    await show([card("a"), card("b"), card("c")], [running("b", "7"), running("c", null)]);
    const says = (n: number) => { for (let i = 0; i < n; i++) press(field(), "ArrowDown"); return document.querySelector(".hrow__acts b")?.textContent; };
    expect([says(1), says(1), says(1)]).toEqual(["Resume", "Show", "Fork"]);
    fireEvent.click(row("Session c"));
    expect(goOn).toHaveBeenLastCalledWith(expect.objectContaining({ id: "c" }), "fork");
    fireEvent.click(row("Session b"));
    expect(goOn).toHaveBeenLastCalledWith(expect.objectContaining({ id: "b" }), "resume");
  });

  it("starts one agent when a slow one is pressed twice", async () => {
    let done = () => {};
    vi.mocked(goOn).mockImplementationOnce(() => new Promise((r) => { done = r; }));
    await show([card("a")]);
    fireEvent.click(row("Session a"));
    fireEvent.click(row("Session a"));
    expect(goOn).toHaveBeenCalledTimes(1);
    await act(async () => { done(); });
    // The second half of a double click that was quick to start one.
    fireEvent.click(row("Session a"));
    expect(goOn).toHaveBeenCalledTimes(1);
    await pass(600);
    fireEvent.click(row("Session a"));
    expect(goOn).toHaveBeenCalledTimes(2);
  });

  it("keeps the choice on its session when the list moves", async () => {
    await show([card("a"), card("b")]);
    press(field(), "ArrowDown");
    host.cards = [card("new", { updated: NOW }), card("a"), card("b")];
    await pass(15_000);
    expect(titles()[0]).toBe("Session new");
    press(field(), "Enter");
    expect(goOn).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), "resume");
  });

  it("does not let a pointer that stands still take the choice", async () => {
    await show([card("a"), card("b"), card("c")]);
    press(field(), "ArrowDown");
    fireEvent.mouseMove(row("Session c"), { clientX: 5, clientY: 5 });
    fireEvent.mouseMove(row("Session b"), { clientX: 5, clientY: 5 });
    expect(chosen()).toBe("Session a");
    fireEvent.mouseMove(row("Session b"), { clientX: 5, clientY: 9 });
    expect(chosen()).toBe("Session b");
    // It leaves, and Enter in the field starts nothing that nobody sees.
    fireEvent.mouseLeave(grid());
    expect(chosen()).toBeNull();
  });
});

describe("a list that changes by itself", () => {
  const move = (y: number) => fireEvent(grid(), new MouseEvent("pointermove", { bubbles: true, clientX: 5, clientY: y }));
  /** Another session was written to, so it is the first now. */
  const turn = async () => { host.cards = [card("b", { updated: NOW }), card("a")]; await act(async () => { document.dispatchEvent(new Event("visibilitychange")); }); };

  it("stays as it is under a pointer that is about to press, and only for so long", async () => {
    await show([card("a"), card("b")]);
    move(5);
    await turn();
    expect(titles()).toEqual(["Session a", "Session b"]);
    // Something moved under it, which is no movement of its own.
    await pass(1500);
    move(5);
    await pass(600);
    expect(titles()).toEqual(["Session b", "Session a"]);
  });

  it("moves on when the pointer has left", async () => {
    await show([card("a"), card("b")]);
    move(5);
    await turn();
    fireEvent(grid(), new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
    expect(titles()).toEqual(["Session b", "Session a"]);
  });
});

describe("searching inside the conversations", () => {
  const hit = (id: string, text: string, who: Hit["who"] = "agent"): Hit => ({ agent: "claude", id, at: 0, who, text });

  it("asks once the typing pauses, and drops the answer to an older query", async () => {
    const answers: Record<string, (text: string) => void> = {};
    host.search = (query) => new Promise((r) => { answers[query] = (text) => r({ hits: [hit("b", text)], truncated: false }); });
    await show([card("a"), card("b")]);
    type("her");
    await pass(100);
    type("here");
    expect(consoleSearch).not.toHaveBeenCalled();
    await pass(250);
    type("heron");
    await pass(250);
    expect(vi.mocked(consoleSearch).mock.calls.map((c) => c[1])).toEqual(["here", "heron"]);

    await act(async () => { answers.heron("the grey heron plate"); });
    expect(row("Session b").textContent).toContain("Claude: the grey heron plate");
    expect(row("Session b").querySelector("mark")?.textContent).toBe("heron");
    await act(async () => { answers.here("an answer that is too late"); });
    expect(screen.queryByText(/too late/)).toBeNull();
    // Nor is the last answer shown under another word.
    type("heron nest");
    expect(screen.queryByText(/grey/)).toBeNull();
  });

  it("asks nothing for a single letter", async () => {
    await show([card("a")]);
    type("s");
    await pass(1000);
    expect(consoleSearch).not.toHaveBeenCalled();
  });

  it("goes along the hits after the sessions, each session once, and says when there may be more", async () => {
    host.search = async () => ({ hits: [hit("a", "map here too"), hit("b", "a map", "you")], truncated: true });
    await show([card("a", { title: "The map" }), card("b"), card("c")]);
    type("map");
    await pass(300);
    expect(titles()).toEqual(["The map", "Session b"]);
    expect(row("Session b").textContent).toContain("You: a map");
    expect(screen.getByText(/there may be more/)).toBeTruthy();
    press(field(), "ArrowDown");
    press(field(), "ArrowDown");
    press(field(), "Enter");
    expect(goOn).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }), "resume");
  });

  it("marks the words together, as they were said, and not each by itself", async () => {
    host.search = async () => ({ hits: [hit("b", "the other one, on the page after the cover, is where the map belongs")], truncated: false });
    await show([card("a"), card("b")]);
    type("the  Map");
    await pass(300);
    expect([...row("Session b").querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["the map"]);
    expect(row("Session b").textContent).toContain("Claude: …");
  });

  it("says when nothing was found, and why", async () => {
    await show([card("a", { branch: "main" }), card("b", { branch: "next" })]);
    type("zebra");
    expect(screen.getByRole("status").textContent).toContain("Looking inside");
    await pass(300);
    expect(screen.getByRole("status").textContent).toBe("Nothing found for “zebra”.");
    press(field(), "Escape");
    expect(field().value).toBe("");
    expect(titles()).toHaveLength(2);
  });
});

describe("marking several", () => {
  const abc = ["a", "b", "c", "d"].map((id) => card(id));

  it("marks a range with Shift and resumes all of it", async () => {
    await show(abc);
    act(() => grid().focus());
    expect(chosen()).toBe("Session a");
    press(grid(), "ArrowDown");
    press(grid(), "x");
    press(grid(), "ArrowDown", { shiftKey: true });
    press(grid(), "ArrowDown", { shiftKey: true });
    expect(marked()).toEqual(["Session b", "Session c", "Session d"]);
    press(grid(), "ArrowUp", { shiftKey: true });
    expect(marked()).toEqual(["Session b", "Session c"]);
    fireEvent.click(screen.getByRole("button", { name: "Resume 2" }));
    expect(vi.mocked(goOnAll).mock.calls[0][0].map((c) => c.id)).toEqual(["b", "c"]);
    expect(screen.queryByRole("button", { name: /^Resume/ })).toBeNull();
  });

  it("marks with the box and with Shift and a click, and starts nothing by that", async () => {
    await show(abc);
    fireEvent.mouseMove(row("Session a"), { clientX: 1, clientY: 1 });
    fireEvent.mouseMove(row("Session a"), { clientX: 1, clientY: 2 });
    fireEvent.click(within(row("Session a")).getByRole("checkbox"));
    fireEvent.click(row("Session c"), { shiftKey: true });
    expect(marked()).toEqual(["Session a", "Session b", "Session c"]);
    expect(goOn).not.toHaveBeenCalled();
    // Also from the bar, which goes with them.
    screen.getByRole("button", { name: "Resume 3" }).focus();
    press(document.activeElement as HTMLElement, "Escape");
    expect(marked()).toEqual([]);
    expect(document.activeElement).toBe(grid());
  });

  it("types an x in the field", async () => {
    await show(abc);
    press(field(), "ArrowDown");
    expect(press(field(), "x")).toBe(true);
    expect(marked()).toEqual([]);
  });
});

describe("a long history", () => {
  const many = Array.from({ length: 400 }, (_, i) => card(`s${i}`, { title: i % 2 ? `Odd ${i}` : `Even ${i}`, updated: NOW - i * HOUR, branch: null }));

  it("draws some, and more when the arrows or the last key go past them", async () => {
    await show(many);
    expect(titles()).toHaveLength(60);
    // Asked for by its role once: that takes long in a page with this many rows.
    const list = grid();
    act(() => list.focus());
    for (let i = 0; i < 60; i++) press(list, "ArrowDown");
    expect(chosen()).toBe("Even 60");
    press(list, "End");
    expect(chosen()).toBe("Odd 399");
  });

  it("keeps the hits in conversations near the top", async () => {
    await show(many);
    type("odd");
    expect(titles()).toHaveLength(12);
    fireEvent.click(screen.getByRole("button", { name: "Show 188 more" }));
    expect(titles()).toHaveLength(200);
  });
});

describe("filters", () => {
  it("offers nothing where all sessions are alike", async () => {
    await show([card("a"), card("b")]);
    expect(screen.queryByRole("group", { name: "Filter" })).toBeNull();
  });

  it("shows only those with a pull request", async () => {
    await show([card("a", { pulls: [{ number: 41, url: "u", repo: "o/r" }] }), card("b")]);
    fireEvent.click(screen.getByRole("button", { name: "With a pull request" }));
    expect(titles()).toEqual(["Session a"]);
    expect(row("Session a").textContent).toContain("#41");
  });
});

describe("back from a session", () => {
  it("returns to the search, the place and the row", async () => {
    await show(Array.from({ length: 80 }, (_, i) => card(`s${i}`, { title: `Map ${i}` })));
    type("map");
    for (let i = 0; i < 3; i++) press(field(), "ArrowDown");
    const scroller = grid().parentElement!;
    scroller.scrollTop = 90;
    fireEvent.scroll(scroller);
    field().setSelectionRange(3, 3);
    press(field(), "ArrowRight");
    expect(screen.getByRole("heading", { name: "Map 2" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Map 2" }));

    press(document.activeElement as HTMLElement, "Escape");
    expect(field().value).toBe("map");
    expect(document.activeElement).toBe(grid());
    expect(grid().getAttribute("aria-activedescendant")).toBe(row("Map 2").id);
    expect(grid().parentElement!.scrollTop).toBe(90);
    press(grid(), "Enter");
    expect(goOn).toHaveBeenCalledWith(expect.objectContaining({ id: "s2" }), "resume");
  });

  it("lets the right arrow move the caret while there is text after it", async () => {
    await show([card("a")]);
    type("session");
    press(field(), "ArrowDown");
    field().setSelectionRange(2, 2);
    press(field(), "ArrowRight");
    expect(useConsole.getState().session).toBeNull();
  });

  it("does not take the keyboard from the tabs of the console", async () => {
    await show([card("a")]);
    expect(document.activeElement).toBe(document.body);
  });
});
