/* What the view asks for, how little of it, and what a row does. */
import { act, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveAgent, SessionCard, SessionDetail } from "@bridge/console";
import type { Media } from "@bridge/library";

const host = vi.hoisted(() => ({
  sessions: vi.fn<() => Promise<SessionCard[]>>(), session: vi.fn<(agent: string, id: string) => Promise<Partial<SessionDetail>>>(),
  live: vi.fn<() => Promise<LiveAgent[]>>(async () => []), media: vi.fn<() => Promise<Media[]>>(async () => []),
  stat: vi.fn(async (_path: string) => ({})), openUrl: vi.fn(async (_url: string) => {}), reveal: vi.fn(async (_path: string) => {}), openPath: vi.fn(async (_path: string) => ({})),
}));
vi.mock("@bridge/console", () => ({ consoleSessions: host.sessions, consoleSession: host.session, consoleLive: host.live }));
vi.mock("@bridge/library", async (real) => ({ ...(await real<object>()), mediaList: host.media }));
vi.mock("@bridge/commands", async (real) => ({ ...(await real<object>()), stat: host.stat, openUrl: host.openUrl, revealInOS: host.reveal }));
vi.mock("@shell/openDocument", () => ({ openPath: host.openPath }));

import { useSettings } from "@store/settings";
import { FOCUS_EVENT, useConsole } from "../layout";
import { Artifacts } from "./Artifacts";

// On a busy computer a drawing takes longer than the second it gets by itself.
configure({ asyncUtilTimeout: 28_000 });

const HOUR = 3_600_000;
const T = Date.now() - 1000;
const card = (id: string, ago: number, more: Partial<SessionCard> = {}): SessionCard => ({
  agent: "claude", id, cwd: "/app", title: `Session ${id}`, lastPrompt: null, recap: null, branch: null,
  started: T - ago * HOUR - HOUR / 2, updated: T - ago * HOUR, prompts: 1, pulls: [], cost: null, bytes: 1, ...more,
});
const wrote = (...paths: string[]) => ({ files: paths.map((path) => ({ path, edits: 1 })), links: [], pulls: [] });
const rows = () => screen.queryAllByRole("listitem").map((r) => r.textContent);

// What was read is kept for the life of the window, so each test has its own project and sessions.
let n = 0;
let root = "";
beforeEach(() => {
  root = `/app${++n}`;
  vi.clearAllMocks();
  host.session.mockImplementation(async () => wrote());
  host.media.mockResolvedValue([]);
  host.live.mockResolvedValue([]);
  host.stat.mockResolvedValue({});
  useConsole.setState({ session: null });
  useSettings.getState().setMode("terminal");
});
const ids = (count: number) => Array.from({ length: count }, (_, i) => card(`${n}-${i}`, i + 1));

describe("reading transcripts", () => {
  it("reads the 8 latest sessions one after another, and the next 8 only when asked", async () => {
    host.sessions.mockResolvedValue(ids(20));
    let open = 0;
    let most = 0;
    host.session.mockImplementation(async (_agent, id) => {
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 2));
      open--;
      return wrote(`${root}/${id}.ts`);
    });
    render(<Artifacts root={root} />);
    expect(await screen.findByText("8 of 20 sessions read")).toBeTruthy();
    expect(host.session.mock.calls.map((c) => c[1])).toEqual(ids(8).map((c) => c.id));
    expect(most).toBe(1);

    fireEvent.click(screen.getByText("Read older sessions"));
    expect(await screen.findByText("16 of 20 sessions read")).toBeTruthy();
    expect(host.session).toHaveBeenCalledTimes(16);
    expect(most).toBe(1);
  }, 60_000);

  it("does not read a session twice, nor a second one because the list came anew", async () => {
    const cards = ids(2);
    host.sessions.mockResolvedValue(cards);
    let finish = () => {};
    host.session.mockImplementationOnce(() => new Promise((r) => { finish = () => r(wrote(`${root}/a.ts`)); }));
    const first = render(<Artifacts root={root} />);
    await waitFor(() => expect(host.session).toHaveBeenCalledTimes(1));
    // The first goes on while it is read, and the view is left and comes back.
    host.sessions.mockResolvedValue([{ ...cards[0], updated: T }, cards[1]]);
    first.unmount();
    render(<Artifacts root={root} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(host.session).toHaveBeenCalledTimes(1);
    finish();
    expect(await screen.findByText("All 2 sessions read")).toBeTruthy();
    expect(host.session.mock.calls.map((c) => c[1])).toEqual([cards[0].id, cards[1].id]);
    expect(rows()[0]).toContain("a.ts");
  });

  it("stops when the view goes", async () => {
    host.sessions.mockResolvedValue(ids(3));
    let finish = () => {};
    host.session.mockImplementationOnce(() => new Promise((r) => { finish = () => r(wrote()); }));
    const { unmount } = render(<Artifacts root={root} />);
    await waitFor(() => expect(host.session).toHaveBeenCalledTimes(1));
    unmount();
    finish();
    await new Promise((r) => setTimeout(r, 20));
    expect(host.session).toHaveBeenCalledTimes(1);
  });

  it("reads nothing while Studio mode hides the console", async () => {
    const mode = (to: "studio" | "terminal") => act(() => useSettings.getState().setMode(to));
    mode("studio");
    host.sessions.mockResolvedValue(ids(2));
    render(<Artifacts root={root} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect([host.sessions, host.session].map((f) => f.mock.calls.length)).toEqual([0, 0]);
    mode("terminal");
    expect(await screen.findByText("All 2 sessions read")).toBeTruthy();
  });

  it("goes on after one that cannot be read, and says so", async () => {
    host.sessions.mockResolvedValue(ids(2));
    host.session.mockRejectedValueOnce("It is gone.").mockResolvedValue(wrote(`${root}/b.ts`));
    render(<Artifacts root={root} />);
    expect(await screen.findByText("It is gone.")).toBeTruthy();
    expect(await screen.findByText("b.ts")).toBeTruthy();
    expect(host.session).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText("It is gone.")).toBeNull());
    expect(host.session).toHaveBeenCalledTimes(3);
  });
});

describe("the list", () => {
  const show = async () => {
    const [a, b] = ids(2);
    a.pulls = [{ number: 7, url: "https://github.com/a/b/pull/7", repo: "a/b" }];
    host.sessions.mockResolvedValue([a, b]);
    host.session.mockImplementation(async (_agent, id) => (id === a.id ? { ...wrote(`${root}/src/a.ts`, `${root}/lost.ts`), links: [{ url: "https://claude.ai/x", title: "Two layouts" }] } : wrote()));
    host.media.mockResolvedValue([
      { path: `${root}/renders/film.mp4`, size: 1, modified: b.updated - 1000 },
      { path: `${root}/renders/old.mp4`, size: 1, modified: b.started - 9 * HOUR },
    ]);
    host.stat.mockImplementation(async (path) => { if (path.endsWith("lost.ts")) throw { kind: "NotFound" }; return {}; });
    render(<Artifacts root={root} />);
    await screen.findByText("All 2 sessions read");
    await screen.findByText("Deleted or moved");
    return { a, b };
  };
  const row = (name: string) => screen.getByText(name).closest("li")!;

  it("says who made a thing, and says “during” when that is all it knows", async () => {
    const { a, b } = await show();
    expect(row("a.ts").textContent).toContain(`by ${a.title}`);
    expect(row("Two layouts").textContent).toContain(`by ${a.title}`);
    expect(row("film.mp4").textContent).toContain(`during ${b.title}`);
    expect(row("old.mp4").textContent).toBe("old.mp4renders");
  });

  it("filters by kind and by name, and offers no kind that is empty", async () => {
    await show();
    expect(within(screen.getByRole("group", { name: "Kind" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["All", "Files", "Media", "Pages", "Pull requests"]);
    // It must not look like all that agents wrote.
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    expect(screen.getByText(/shell commands is not known here/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Media" }));
    expect(rows()).toHaveLength(2);
    act(() => { window.dispatchEvent(new CustomEvent(FOCUS_EVENT)); });
    const field = screen.getByRole("textbox");
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "old" } });
    expect(rows()).toHaveLength(1);
    fireEvent.change(field, { target: { value: "nothing like it" } });
    expect(screen.getByText("Nothing here has that name.")).toBeTruthy();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(rows()).toHaveLength(2);
  });

  it("opens files in the editor and pages in the browser", async () => {
    await show();
    fireEvent.click(screen.getByText("a.ts"));
    expect(host.openPath).toHaveBeenCalledWith(`${root}/src/a.ts`);
    fireEvent.click(screen.getByText("Pull request #7"));
    fireEvent.click(screen.getByText("Two layouts"));
    expect(host.openUrl.mock.calls).toEqual([["https://github.com/a/b/pull/7"], ["https://claude.ai/x"]]);
    fireEvent.click(within(row("film.mp4")).getByRole("button", { name: "Show in the folder" }));
    expect(host.reveal).toHaveBeenCalledWith(`${root}/renders/film.mp4`);
  });

  it("goes to the session of a file that is gone, and does not try to open it", async () => {
    const { a } = await show();
    expect(within(row("lost.ts")).queryByRole("button", { name: "Show in the folder" })).toBeNull();
    fireEvent.click(screen.getByText("lost.ts"));
    await waitFor(() => expect(useConsole.getState().session).toEqual({ agent: "claude", id: a.id }));
    expect(host.openPath).not.toHaveBeenCalled();
  });

  it("goes through all days with the arrow keys, from the field down", async () => {
    await show();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "ArrowDown" });
    const names = [document.activeElement?.textContent];
    for (let i = 1; i < rows().length; i++) { fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" }); names.push(document.activeElement?.textContent); }
    expect(new Set(names).size).toBe(rows().length);
  });

  it("is as it was left after a look at a session", async () => {
    host.sessions.mockResolvedValue([]);
    host.media.mockResolvedValue([{ path: `${root}/one.png`, size: 1, modified: T }, { path: `${root}/two.png`, size: 1, modified: T }]);
    const first = render(<Artifacts root={root} />);
    await screen.findByText("one.png");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "two" } });
    first.unmount();
    render(<Artifacts root={root} />);
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("two");
    expect(rows()).toHaveLength(1);
  });

  it("says what shows here while there is nothing", async () => {
    host.sessions.mockResolvedValue([]);
    render(<Artifacts root={root} />);
    expect(await screen.findByText(/Nothing was found yet/)).toBeTruthy();
    expect(host.session).not.toHaveBeenCalled();
  });
});
