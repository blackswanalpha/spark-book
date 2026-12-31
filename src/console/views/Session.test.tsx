/* sparkBook · src/console/views/Session.test.tsx */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SessionCard, SessionDetail } from "@bridge/console";

const host = vi.hoisted(() => ({ cards: [] as unknown[], read: (): Promise<unknown> => new Promise(() => {}) }));
vi.mock("@bridge/console", async (original) => ({
  ...(await original<typeof import("@bridge/console")>()),
  consoleSessions: vi.fn(async () => host.cards),
  consoleLive: vi.fn(async () => []),
  consoleSession: vi.fn(() => host.read()),
}));
vi.mock("@bridge/commands", async (original) => ({
  ...(await original<typeof import("@bridge/commands")>()),
  openUrl: vi.fn(async () => {}),
  stat: vi.fn(async (path: string) => {
    if (path.endsWith("old.ts")) throw { kind: "NotFound", data: { path } };
    if (path.endsWith("locked.ts")) throw { kind: "PermissionDenied", data: { path } };
    return { path, isFile: true, isDir: false, size: 1, mtime: "" };
  }),
}));
vi.mock("@bridge/clipboard", () => ({ writeClipboardText: vi.fn(async () => true) }));
vi.mock("@shell/openDocument", () => ({ openPath: vi.fn(async () => {}) }));
vi.mock("../launch", () => ({
  goOn: vi.fn(async () => {}), goOnAll: vi.fn(), ask: vi.fn(async () => {}), handTo: vi.fn(async () => {}), commandFor: vi.fn(() => "claude --resume a"),
}));

import { openUrl } from "@bridge/commands";
import { writeClipboardText } from "@bridge/clipboard";
import { openPath } from "@shell/openDocument";
import { ask, goOn, handTo } from "../launch";
import { useConsole } from "../layout";
import { Session } from "./Session";

const NOW = new Date(2026, 5, 17, 12).getTime();
// Answers are kept by project and by when a session last went on, so each test has its own.
let root = "";
let nth = 0;

const card = (to: Partial<SessionCard> = {}): SessionCard => ({
  agent: "claude", id: "a", cwd: root, title: "Fix the map", lastPrompt: "go on", recap: "As the list knows it.", branch: "fix/map",
  started: NOW - 7_200_000, updated: NOW - 3_600_000 - nth, prompts: 7, pulls: [], cost: null, bytes: 1, ...to,
});
const detail = (to: Partial<SessionDetail> = {}): SessionDetail => ({
  prompts: [{ at: NOW - 7_200_000, text: "Fix the map" }], recaps: [], files: [], links: [], pulls: [], models: [],
  commands: 0, worked: 0, cost: null, tokens: null, truncated: false, ...to,
});
const show = async (cards: SessionCard[], read?: SessionDetail) => {
  host.cards = cards;
  host.read = () => (read ? Promise.resolve(read) : new Promise(() => {}));
  render(<Session root={root} opened={{ agent: "claude", id: "a" }} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
};
const section = (name: string) => within(screen.getByRole("region", { name }));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  root = `/p${++nth}`;
  useConsole.setState({ view: "history", session: { agent: "claude", id: "a" } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

it("shows what the list knows while the conversation is read", async () => {
  await show([card()]);
  expect(screen.getByRole("heading", { name: "Fix the map" })).toBeTruthy();
  expect(screen.getByText("As the list knows it.")).toBeTruthy();
  expect(screen.getByRole("list", { name: "In numbers" }).textContent).toBe("7 prompts");
  expect(screen.getByRole("status").textContent).toBe("Reading the conversation…");
  // It cannot be told what the session was about yet.
  expect((screen.getByRole("button", { name: "Hand to Codex" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  expect(goOn).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), "resume");
});

it("keeps what was read while a session that goes on is read again", async () => {
  await show([card()], detail({ prompts: [{ at: 1, text: "The first question" }] }));
  host.read = () => new Promise(() => {});
  host.cards = [card({ updated: NOW })];
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(screen.getByText("The first question")).toBeTruthy();
  expect(screen.queryByText("Reading the conversation…")).toBeNull();
});

it("leads with the latest recap and leaves out what is not known", async () => {
  await show([card()], detail({
    recaps: [{ at: NOW - 60_000, text: "The latest." }, { at: NOW - 90_000, text: "An older one." }],
    worked: 1_260_000, commands: 38, models: ["claude-opus-5-6"],
  }));
  expect(section("Where it stands").getByText("The latest.")).toBeTruthy();
  expect(screen.queryByText("An older one.")).toBeNull();
  const facts = within(screen.getByRole("list", { name: "In numbers" })).getAllByRole("listitem").map((li) => li.textContent);
  expect(facts).toEqual(["Worked 21m", "1 prompt", "38 commands", "claude-opus-5-6"]);
});

it("folds many prompts, oldest first, and can copy and ask each again", async () => {
  await show([card()], detail({ prompts: Array.from({ length: 60 }, (_, i) => ({ at: NOW - i, text: `Prompt ${i}` })) }));
  const asked = screen.getByRole("region", { name: "What was asked" });
  const texts = () => [...asked.querySelectorAll("p")].map((p) => p.textContent);
  const buttons = (label: string) => asked.querySelectorAll(`[aria-label="${label}"]`);
  expect(texts()).toEqual([0, 1, 52, 53, 54, 55, 56, 57, 58, 59].map((i) => `Prompt ${i}`));
  fireEvent.click(screen.getByText("Show the 50 in between"));
  expect(texts()).toEqual(Array.from({ length: 60 }, (_, i) => `Prompt ${i}`));

  fireEvent.click(buttons("Ask again")[1]);
  expect(ask).toHaveBeenCalledWith("claude", "Prompt 1", { cwd: root });
  await act(async () => { fireEvent.click(buttons("Copy")[2]); });
  expect(writeClipboardText).toHaveBeenCalledWith("Prompt 2");
});

it("cuts a long prompt and reads on", async () => {
  const long = "word ".repeat(400).trim();
  await show([card()], detail({ prompts: [{ at: 1, text: long }] }));
  expect(screen.queryByText(long)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Read on" }));
  expect(screen.getByText(long)).toBeTruthy();
});

it("opens files and pages, and says which files are gone", async () => {
  await show([card({ pulls: [{ number: 41, url: "https://github.com/o/r/pull/41", repo: "o/r" }] })], detail({
    files: [{ path: `${root}/src/map.ts`, edits: 6 }, { path: `${root}/old.ts`, edits: 1 }, { path: `${root}/locked.ts`, edits: 1 }],
    links: [{ url: "https://claude.ai/artifact/7", title: "Two layouts" }],
  }));
  const files = section("Files changed").getAllByRole("listitem");
  expect(files.map((f) => f.textContent)).toEqual(["map.tssrc6 edits", "old.tsGone", "locked.ts1 edit"]);
  fireEvent.click(within(files[0]).getByRole("button"));
  expect(openPath).toHaveBeenCalledWith(`${root}/src/map.ts`);
  fireEvent.click(section("Pages it published").getByRole("button"));
  fireEvent.click(section("Pull requests").getByRole("button"));
  expect(vi.mocked(openUrl).mock.calls.map((c) => c[0])).toEqual(["https://claude.ai/artifact/7", "https://github.com/o/r/pull/41"]);
});

it("copies a command that works from anywhere, and hands over what it read", async () => {
  const read = detail({ truncated: true });
  await show([card({ cwd: "/home/me/a b" })], read);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copy command" })); });
  expect(writeClipboardText).toHaveBeenCalledWith("cd '/home/me/a b' && claude --resume a");
  fireEvent.click(screen.getByRole("button", { name: "Hand to Codex" }));
  expect(handTo).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), read, "codex");
  expect(screen.getByText(/longer than what was read/)).toBeTruthy();
});

it("says so when the session is not there, and goes back", async () => {
  await show([]);
  expect(screen.getByText(/not in the history of this project/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(useConsole.getState().session).toBeNull();
});
