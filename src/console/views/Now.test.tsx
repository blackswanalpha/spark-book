import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DayCount, LiveAgent, Repo, SessionCard, ShellUse } from "@bridge/console";

const host = vi.hoisted(() => ({
  cards: [] as unknown[], live: [] as unknown[], repos: [] as unknown[], days: [] as unknown[], shells: [] as unknown[],
  ptyUse: vi.fn(), ask: vi.fn(async (..._: unknown[]) => {}), goOn: vi.fn(async (..._: unknown[]) => {}),
  goToTerminal: vi.fn((..._: unknown[]) => true), showThread: vi.fn(),
}));
vi.mock("@bridge/console", () => ({
  consoleSessions: async () => host.cards, consoleLive: async () => host.live, consoleRepos: async () => host.repos,
  consoleActivity: async () => host.days, ptyUse: host.ptyUse,
}));
vi.mock("../launch", () => ({ ask: host.ask, goOn: host.goOn, goToTerminal: host.goToTerminal }));
vi.mock("@studio/mode", () => ({ showThread: host.showThread, useStudioMode: () => false }));

import { useTerminal } from "@store/terminal";
import { useThreads, type ThreadInfo } from "@store/threads";
import { FOCUS_EVENT, useConsole } from "../layout";
import { Now } from "./Now";

const MIN = 60_000;
/** The last answers are kept by project, so every test has one of its own. */
let count = 0;
let root = "";

const card = (id: string, over: Partial<SessionCard> = {}): SessionCard => ({
  agent: "claude", id, cwd: root, title: `About ${id}`, lastPrompt: null, recap: null, branch: "main",
  started: 0, updated: Date.now() - 60 * MIN, prompts: 1, pulls: [], cost: null, bytes: 1, ...over,
});
const agent = (session: string, status: LiveAgent["status"], ago: number, over: Partial<LiveAgent> = {}): LiveAgent =>
  ({ agent: "claude", session, pid: 1, cwd: root, name: null, status, since: Date.now() - ago, terminal: null, attended: true, ...over });
const thread = (id: string, ago: number, over: Partial<ThreadInfo> = {}): ThreadInfo => ({
  id, project: root, root, agent: "claude", title: `Thread ${id}`, model: null, access: "ask", session: null,
  created: 0, updated: Date.now() - ago, stand: "waiting", seen: true, settled: false, draft: "", ...over,
});
const repo = (at: string): Repo => ({ root: at, name: "guide", branch: "main", upstream: null, ahead: 0, behind: 0, changed: [], total: 0, worktrees: [], web: null });
/** Terminals named `names`, each with a shell that runs. */
function terminals(...names: string[]) {
  for (const name of names) useTerminal.getState().addSession(root, { name });
  for (const s of useTerminal.getState().sessions) useTerminal.getState().setStatus(s.id, { phase: "running", id: `host-${s.name}`, shell: "bash", privilege: "user" });
}
const shell = (name: string, over: Partial<ShellUse> = {}): ShellUse => ({ id: `host-${name}`, used: false, busy: false, program: null, ...over });
const names = () => useTerminal.getState().sessions.map((s) => s.name);

async function show() {
  const view = render(<Now root={root} />);
  await act(async () => {});
  return view;
}
/** What a poll does when its time has come. */
const poll = () => act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
const field = () => screen.getByRole("textbox", { name: "What should an agent do?" }) as HTMLTextAreaElement;
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
const enter = (over = {}) => act(async () => { fireEvent.keyDown(field(), { key: "Enter", ...over }); });

beforeEach(() => {
  root = `/home/me/guide${++count}`;
  vi.clearAllMocks();
  Object.assign(host, { cards: [], live: [], repos: [], days: [], shells: [] });
  host.ask.mockImplementation(async () => {});
  host.goToTerminal.mockImplementation(() => true);
  host.ptyUse.mockImplementation(async () => host.shells);
  localStorage.clear();
  useThreads.setState({ threads: [] });
  useTerminal.getState().reset();
  useConsole.setState({ session: null, view: "now" });
});
afterEach(cleanup);

describe("the field", () => {
  it("starts the agent with Enter, and is empty again", async () => {
    await show();
    type("Sort the index");
    await enter();
    expect(host.ask).toHaveBeenCalledWith("claude", "Sort the index", { cwd: root });
    expect(field().value).toBe("");
  });

  it("leaves Shift+Enter, and Enter that ends a composed letter, to the text", async () => {
    await show();
    type("Sort the index");
    await enter({ shiftKey: true });
    await enter({ isComposing: true });
    expect(host.ask).not.toHaveBeenCalled();
    expect(field().value).toBe("Sort the index");
  });

  it("starts the agent without a prompt when empty", async () => {
    await show();
    await enter();
    expect(host.ask).toHaveBeenCalledWith("claude", "", { cwd: root });
  });

  it("keeps the text when nothing was started", async () => {
    host.ask.mockRejectedValue(new Error("The prompt is too long"));
    await show();
    type("Sort the index");
    await enter();
    expect(field().value).toBe("Sort the index");
    host.ask.mockResolvedValue(undefined);
    await enter();
    expect(host.ask).toHaveBeenCalledTimes(2);
  });

  it("starts one agent however often Enter comes, and keeps what is typed meanwhile", async () => {
    let done = () => {};
    host.ask.mockImplementation(() => new Promise<void>((r) => { done = r; }));
    await show();
    type("Sort the index");
    await enter();
    await enter();
    type("Then the plates");
    await act(async () => done());
    expect(host.ask).toHaveBeenCalledTimes(1);
    expect(field().value).toBe("Then the plates");
  });

  it("still has the text after a look at another view", async () => {
    const { unmount } = await show();
    type("Sort the index");
    unmount();
    await show();
    expect(field().value).toBe("Sort the index");
  });

  it("offers a worktree only to Claude Code, and only in a repository", async () => {
    host.repos = [repo(`${root}/site`)];
    await show();
    // That one lies below the project, which itself has none.
    expect(screen.queryByRole("switch")).toBeNull();
    host.repos = [repo("/home/me")];
    cleanup();
    root = `${root}/again`;
    await show();
    fireEvent.click(screen.getByRole("switch", { name: "Own worktree" }));
    type("Sort the index");
    await enter();
    expect(host.ask).toHaveBeenCalledWith("claude", "Sort the index", { cwd: root, worktree: true });
  });

  it("remembers the agent, and asks no worktree of Codex", async () => {
    localStorage.setItem("spark.console.agent", "codex");
    host.repos = [repo(root)];
    await show();
    expect(screen.queryByRole("switch")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start Codex" }));
    expect(host.ask).toHaveBeenCalledWith("codex", "", { cwd: root });
    await act(async () => {});
  });

  it("takes the keyboard when asked to, and not by itself", async () => {
    await show();
    expect(document.activeElement).toBe(document.body);
    act(() => { window.dispatchEvent(new CustomEvent(FOCUS_EVENT)); });
    expect(document.activeElement).toBe(field());
  });
});

describe("what needs the user", () => {
  const rows = (section: string) => within(screen.getByRole("region", { name: section })).getAllByRole("listitem").map((li) => li.querySelector(".crow1__title")?.textContent);

  it("lists the longest waiting first, and goes there", async () => {
    terminals("logs");
    useTerminal.setState({ bells: new Set([useTerminal.getState().sessions[0].id]) });
    host.cards = [card("late"), card("early")];
    host.live = [agent("late", "waiting", 2 * MIN), agent("early", "waiting", 40 * MIN, { terminal: "host-9" })];
    useThreads.setState({ threads: [thread("asks", 9 * MIN), thread("ended", 20 * MIN, { stand: "done", seen: false })] });
    await show();
    expect(rows("Needs you")).toEqual(["About early", "Thread ended", "Thread asks", "About late", "logs"]);
    const go = (name: RegExp) => fireEvent.click(within(screen.getByRole("region", { name: "Needs you" })).getByRole("button", { name }));
    go(/About early/);
    expect(host.goToTerminal).toHaveBeenLastCalledWith("host-9");
    go(/Thread asks/);
    expect(host.showThread).toHaveBeenCalledWith("asks");
    go(/logs/);
    expect(host.goToTerminal).toHaveBeenLastCalledWith("host-logs");
    // It runs in no terminal of ours, so there is only the session to look at.
    go(/About late/);
    expect(useConsole.getState().session).toEqual({ agent: "claude", id: "late" });
  });

  it("keeps the keyboard on an agent that stops working and asks", async () => {
    host.cards = [card("a"), card("b")];
    host.live = [agent("a", "busy", MIN), agent("b", "busy", MIN)];
    await show();
    screen.getByRole("button", { name: /About b/ }).focus();
    host.live = [agent("a", "busy", MIN), agent("b", "waiting", 0)];
    await poll();
    expect(rows("Needs you")).toEqual(["About b"]);
    expect(document.activeElement).toBe(within(screen.getByRole("region", { name: "Needs you" })).getByRole("button", { name: /About b/ }));
  });

  it("does not take the keyboard from another part of the window", async () => {
    host.live = [agent("a", "busy", MIN)];
    await show();
    screen.getByRole("button", { name: /Untitled session/ }).focus();
    const other = document.body.appendChild(document.createElement("input"));
    other.focus();
    host.live = [];
    await poll();
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});

describe("sessions to go on with", () => {
  it("do not move under a pointer when an agent above them ends", async () => {
    host.cards = [card("asks"), card("one")];
    host.live = [agent("asks", "waiting", MIN)];
    const { container } = await show();
    fireEvent(container.querySelector(".cnow")!, new MouseEvent("pointermove", { bubbles: true, clientX: 5, clientY: 5 }));
    host.live = [];
    await poll();
    expect(screen.getByRole("region", { name: "Needs you" })).toBeTruthy();
    fireEvent(container.querySelector(".cnow")!, new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
    expect(screen.queryByRole("region", { name: "Needs you" })).toBeNull();
  });

  it("leave out one that runs without a screen, which nobody can answer", async () => {
    host.cards = [card("script"), card("one")];
    host.live = [agent("script", "busy", MIN, { attended: false })];
    await show();
    expect(screen.queryByRole("region", { name: "Working" })).toBeNull();
    expect(screen.queryByText("About script")).toBeNull();
    expect(screen.getByText("About one")).toBeTruthy();
  });

  it("are the last three that nobody has open, with where they stand", async () => {
    host.cards = [card("open"), card("one", { recap: "The test is green." }), card("two", { lastPrompt: "and the plates" }), card("three"), card("four")];
    host.live = [agent("open", "idle", MIN)];
    await show();
    const section = within(screen.getByRole("region", { name: "Pick up again" }));
    expect(section.getAllByRole("listitem")).toHaveLength(3);
    expect(section.getByText("The test is green.")).toBeTruthy();
    expect(section.getByText("“and the plates”")).toBeTruthy();
    fireEvent.click(section.getByRole("button", { name: /About one/ }));
    expect(host.goOn).toHaveBeenCalledWith(host.cards[1], "resume");
    for (let press = 0; press < 2; press++) fireEvent.click(section.getAllByRole("button", { name: "Fork" })[1]);
    expect(host.goOn).toHaveBeenCalledWith(host.cards[2], "fork");
    expect(host.goOn).toHaveBeenCalledTimes(2);
    fireEvent.click(section.getByRole("button", { name: "All sessions" }));
    expect(useConsole.getState().view).toBe("history");
  });
});

describe("terminals", () => {
  it("closes the unused ones, after it asked again whether they still are", async () => {
    terminals("dev", "one", "two", "three");
    host.shells = [shell("dev", { used: true, busy: true, program: "node" }), shell("one"), shell("two"), shell("three")];
    await show();
    expect(screen.getByRole("button", { name: /dev/ }).textContent).toContain("node");
    // Something was typed into it since the last look.
    host.shells = [shell("dev"), shell("one"), shell("two", { used: true }), shell("three")].map((s) => (s.id === "host-dev" ? { ...s, used: true } : s));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Close 3 unused" })); });
    expect(names()).toEqual(["dev", "two"]);
  });

  it("closes nothing when the host cannot say, and tells why", async () => {
    terminals("one", "two");
    host.shells = [shell("one"), shell("two")];
    await show();
    const said = vi.fn();
    window.addEventListener("spark:toast:error", said);
    host.ptyUse.mockRejectedValue(new Error("no answer"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Close 2 unused" })); });
    window.removeEventListener("spark:toast:error", said);
    expect(names()).toEqual(["one", "two"]);
    expect(said).toHaveBeenCalledTimes(1);
  });

  it("closes nothing of a project that came to the front meanwhile", async () => {
    terminals("one", "two");
    host.shells = [shell("one"), shell("two")];
    await show();
    let answer = (_: unknown) => {};
    host.ptyUse.mockImplementation(() => new Promise((r) => { answer = r; }));
    fireEvent.click(screen.getByRole("button", { name: "Close 2 unused" }));
    act(() => { useTerminal.getState().enterProject("another"); terminals("one"); });
    await act(async () => answer(host.shells));
    expect(names()).toEqual(["one"]);
    act(() => { useTerminal.getState().dropProject("another"); });
  });

  it("does not offer to close a single one", async () => {
    terminals("one", "two");
    host.shells = [shell("one"), shell("two", { used: true })];
    await show();
    expect(screen.queryByRole("button", { name: /Close/ })).toBeNull();
  });
});

describe("activity", () => {
  it("says the total of the last 12 weeks, and each day by key", async () => {
    const day = (back: number, prompts: number): DayCount => {
      const d = new Date();
      d.setDate(d.getDate() - back);
      return { day: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`, prompts };
    };
    host.days = [day(84, 100), day(83, 7), day(1, 4), day(0, 1)];
    await show();
    expect(screen.getByText("12 prompts in the last 12 weeks, on 3 days")).toBeTruthy();
    const strip = screen.getByRole("slider", { name: "Prompts on one day" });
    act(() => strip.focus());
    const says = () => strip.getAttribute("aria-valuetext");
    expect(says()).toMatch(/^1 prompt on /);
    fireEvent.keyDown(strip, { key: "ArrowLeft" });
    expect(says()).toMatch(/^4 prompts on /);
    fireEvent.keyDown(strip, { key: "Home" });
    expect(says()).toMatch(/^7 prompts on /);
  });
});

it("says what will be here when a project is new", async () => {
  await show();
  expect(screen.getByText(/will show up here/)).toBeTruthy();
  expect(screen.queryAllByRole("region")).toEqual([]);
});
