/* How the repositories stand, what a row does, and when GitHub is asked. */
import { act, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangedFile, Commit, Pull, Repo, SessionCard } from "@bridge/console";

const host = vi.hoisted(() => ({
  repos: vi.fn<() => Promise<Repo[]>>(), commits: vi.fn<() => Promise<Commit[]>>(async () => []), sessions: vi.fn<() => Promise<SessionCard[]>>(async () => []), pulls: vi.fn<(repo: string) => Promise<Pull[]>>(), session: vi.fn(),
  openUrl: vi.fn(async (_url: string) => {}), reveal: vi.fn(async (_path: string) => {}), stat: vi.fn(async (_path: string) => ({ isDir: false })), openPath: vi.fn(async (_path: string) => ({})), copy: vi.fn(async (_text: string) => true),
  run: vi.fn(async (_errand: object) => "new"), goOn: vi.fn(async (_card: object) => {}), project: vi.fn(async (_path: string) => true),
}));
vi.mock("@bridge/console", () => ({ consoleRepos: host.repos, consoleCommits: host.commits, consoleSessions: host.sessions, consolePulls: host.pulls, consoleSession: host.session, consoleLive: async () => [] }));
vi.mock("@bridge/commands", async (real) => ({ ...(await real<object>()), openUrl: host.openUrl, revealInOS: host.reveal, stat: host.stat }));
vi.mock("@bridge/clipboard", () => ({ writeClipboardText: host.copy }));
vi.mock("@shell/openDocument", () => ({ openPath: host.openPath }));
vi.mock("@shell/projectSession", () => ({ activateProject: host.project }));
vi.mock("../launch", () => ({ run: host.run, goOn: host.goOn }));

import { useTerminal } from "@store/terminal";
import { FOCUS_EVENT, useConsole } from "../layout";
import { Changes } from "./Changes";

configure({ asyncUtilTimeout: 15_000 });

const HOUR = 3_600_000;
const T = Date.now() - 1000;
const WEB = "https://github.com/a/app";
let n = 0;
let root = "";
const repo = (more: Partial<Repo> = {}): Repo => ({ root, name: "app", branch: "main", upstream: "origin/main", ahead: 2, behind: 0, changed: [], total: 0, worktrees: [], web: WEB, ...more });
const files = (count: number): ChangedFile[] => Array.from({ length: count }, (_, i) => ({ path: `${root}/src/f${i}.ts`, kind: "changed", staged: false }));
const card = (id: string, ago: number, more: Partial<SessionCard> = {}): SessionCard => ({
  agent: "claude", id, cwd: root, title: `Session ${id}`, lastPrompt: null, recap: null, branch: null,
  started: T - ago * HOUR - HOUR / 2, updated: T - ago * HOUR, prompts: 1, pulls: [], cost: null, bytes: 1, ...more,
});
const commit = (hash: string, at: number, more: Partial<Commit> = {}): Commit => ({ repo: root, hash: hash.padEnd(40, "0"), subject: `Do ${hash}`, author: "Wanjiru", at, refs: [], ...more });
const pull = (number: number, more: Partial<Pull> = {}): Pull => ({ number, title: `Pull ${number}`, url: `${WEB}/pull/${number}`, state: "open", branch: "b", updated: T, checks: "passing", ...more });
const row = (name: string) => screen.getByText(name).closest("li")!;

beforeEach(() => {
  root = `/repo${++n}`;
  vi.clearAllMocks();
  host.repos.mockResolvedValue([repo()]);
  host.commits.mockResolvedValue([]);
  host.sessions.mockResolvedValue([]);
  useConsole.setState({ session: null });
});

describe("changed files", () => {
  it("opens a file, and offers no click on one that was deleted", async () => {
    host.repos.mockResolvedValue([repo({ total: 2, changed: [{ path: `${root}/src/a.ts`, kind: "changed", staged: true }, { path: `${root}/old.ts`, kind: "deleted", staged: false }] })]);
    render(<Changes root={root} />);
    expect(await screen.findByText("2 commits to push")).toBeTruthy();
    expect(row("a.ts").textContent).toMatch(/Changed: src\/a\.ts.*Staged/);
    act(() => { window.dispatchEvent(new CustomEvent(FOCUS_EVENT)); });
    expect(row("a.ts").contains(document.activeElement)).toBe(true);
    fireEvent.click(screen.getByText("a.ts"));
    expect(host.openPath).toHaveBeenCalledWith(`${root}/src/a.ts`);
    expect(row("old.ts").textContent).toContain("Deleted: ");
    expect(within(row("old.ts")).queryByRole("button")).toBeNull();
  });

  it("shows a new folder where it is, which git names without what is in it", async () => {
    host.repos.mockResolvedValue([repo({ total: 1, changed: [{ path: `${root}/plates`, kind: "untracked", staged: false }] })]);
    host.stat.mockResolvedValue({ isDir: true });
    render(<Changes root={root} />);
    fireEvent.click(await screen.findByText("plates"));
    await waitFor(() => expect(host.reveal).toHaveBeenCalledWith(`${root}/plates`));
    expect(host.openPath).not.toHaveBeenCalled();
  });

  it("folds a long list, and says how many the host left out", async () => {
    host.repos.mockResolvedValue([repo({ total: 30, changed: files(14) })]);
    render(<Changes root={root} />);
    const all = await screen.findByText("Show 14 of 30");
    const list = screen.getByRole("list", { name: "Changed files" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(12);
    fireEvent.click(all);
    expect(within(list).getAllByRole("listitem")).toHaveLength(14);
    expect(screen.getByText(/16 more are not listed/)).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.textContent).toContain("f12.ts"));
  });

  it("keeps the keyboard when the first of the others was deleted", async () => {
    const changed = files(15).map((f, i): ChangedFile => (i === 12 ? { ...f, kind: "deleted" } : f));
    host.repos.mockResolvedValue([repo({ total: 15, changed })]);
    render(<Changes root={root} />);
    fireEvent.click(await screen.findByText("Show all 15"));
    await waitFor(() => expect(document.activeElement?.textContent).toContain("f13.ts"));
  });
});

describe("worktrees", () => {
  it("opens a terminal, an agent and a project there, and goes on with its latest session", async () => {
    const path = `${root}/.worktrees/map`;
    host.repos.mockResolvedValue([repo({ worktrees: [{ path, branch: "fix/map", changed: 0 }] })]);
    host.sessions.mockResolvedValue([card("main", 1), card("map", 2, { cwd: path }), card("older", 3, { cwd: path })]);
    const openAt = vi.fn();
    useTerminal.setState({ openAt });
    render(<Changes root={root} />);
    const tree = within((await screen.findByText("fix/map")).closest("li")!);
    fireEvent.click(tree.getByRole("button", { name: "Open a terminal here" }));
    expect(openAt).toHaveBeenCalledWith(path);
    fireEvent.click(tree.getByRole("button", { name: "Start Claude Code here" }));
    expect(host.run).toHaveBeenCalledWith({ cwd: path, name: "fix/map", command: "claude" });
    fireEvent.click(tree.getByRole("button", { name: "Open as a project" }));
    expect(host.project).toHaveBeenCalledWith(path);
    fireEvent.click(await screen.findByRole("button", { name: "Resume Session map" }));
    expect(host.goOn.mock.calls[0][0]).toMatchObject({ id: "map" });
  });
});

describe("pull requests", () => {
  const known = { number: 7, url: `${WEB}/pull/7`, repo: "a/app" };

  it("asks GitHub only when it is told to", async () => {
    host.sessions.mockResolvedValue([card("a", 1, { pulls: [known] })]);
    host.pulls.mockResolvedValue([pull(7, { checks: "failing" }), pull(6, { state: "merged", checks: "failing" })]);
    render(<Changes root={root} />);
    expect(await screen.findByText("Pull request #7")).toBeTruthy();
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(host.pulls).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Check pull requests" }));
    expect(await screen.findByText("Checked now")).toBeTruthy();
    expect(host.pulls.mock.calls).toEqual([[root]]);
    expect(row("Pull 7").textContent).toMatch(/Open.*Checks fail/);
    expect(row("Pull 6").textContent).toMatch(/Merged/);
    expect(row("Pull 6").textContent).not.toMatch(/Checks/);
    // The answer took its place.
    expect(screen.queryByText("Pull request #7")).toBeNull();
  });

  it("folds those of a long history", async () => {
    const pulls = Array.from({ length: 20 }, (_, i) => ({ number: i, url: `${WEB}/pull/${i}`, repo: "a/app" }));
    host.sessions.mockResolvedValue([card("a", 1, { pulls })]);
    render(<Changes root={root} />);
    const list = await screen.findByRole("list", { name: "Pull requests" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(8);
    fireEvent.click(screen.getByText("Show all 20"));
    expect(within(list).getAllByRole("listitem")).toHaveLength(20);
  });

  it("reads no transcript to find more of them", async () => {
    host.sessions.mockResolvedValue([card("a", 1, { pulls: [known] })]);
    render(<Changes root={root} />);
    await screen.findByText("Pull request #7");
    expect(host.session).not.toHaveBeenCalled();
  });

  it("keeps the old list when a check fails, and says why", async () => {
    host.pulls.mockResolvedValueOnce([pull(1)]).mockRejectedValueOnce("gh is not signed in.");
    const first = render(<Changes root={root} />);
    fireEvent.click(await screen.findByRole("button", { name: "Check pull requests" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check again" }));
    expect(await screen.findByText("gh is not signed in.")).toBeTruthy();
    expect(screen.getByText("Pull 1")).toBeTruthy();
    // It is all there after a look at something else, and nothing is asked again.
    first.unmount();
    render(<Changes root={root} />);
    expect(await screen.findByText("Pull 1")).toBeTruthy();
    expect(host.pulls).toHaveBeenCalledTimes(2);
  });

  it("asks once, however often it is pressed", async () => {
    let answer = (_pulls: Pull[]) => {};
    host.pulls.mockImplementation(() => new Promise((r) => { answer = r; }));
    render(<Changes root={root} />);
    const button = await screen.findByRole("button", { name: "Check pull requests" });
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole("button", { name: "Checking…" }));
    expect(host.pulls).toHaveBeenCalledTimes(1);
    await act(async () => answer([]));
    expect(await screen.findByText("There are none.")).toBeTruthy();
  });
});

describe("commits", () => {
  it("names the session that was at work alone, and nobody when there were two", async () => {
    host.sessions.mockResolvedValue([card("a", 1), card("b", 1.2), card("c", 5)]);
    host.commits.mockResolvedValue([commit("both", T - 1.3 * HOUR), commit("one", T - 5.2 * HOUR, { refs: ["v1.4"] })]);
    render(<Changes root={root} />);
    await waitFor(() => expect(row("Do one").textContent).toContain("during Session c"));
    expect(row("Do both").textContent).not.toContain("during");
    // One author goes without saying.
    expect(row("Do one").textContent).not.toContain("Wanjiru");
    fireEvent.click(within(row("Do one")).getByRole("button", { name: "Open the session" }));
    expect(useConsole.getState().session).toEqual({ agent: "claude", id: "c" });
    fireEvent.click(screen.getByText("Do one"));
    expect(host.openUrl).toHaveBeenCalledWith(`${WEB}/commit/${"one".padEnd(40, "0")}`);
  });

  it("copies the hash when the repository has no page", async () => {
    host.repos.mockResolvedValue([repo({ web: null, upstream: null })]);
    host.commits.mockResolvedValue([commit("abc", T), commit("def", T, { author: "Tom" })]);
    render(<Changes root={root} />);
    fireEvent.click(await screen.findByText("Do abc"));
    expect(host.copy).toHaveBeenCalledWith("abc".padEnd(40, "0"));
    expect(host.openUrl).not.toHaveBeenCalled();
    expect(row("Do def").textContent).toContain("Tom");
    // There is nobody to ask about pull requests.
    expect(screen.queryByText("Pull requests")).toBeNull();
  });
});

it("says so when the project is in no repository, and offers nothing", async () => {
  host.repos.mockResolvedValue([]);
  render(<Changes root={root} />);
  expect(await screen.findByText(/in no git repository/)).toBeTruthy();
  expect(screen.queryAllByRole("button")).toEqual([]);
  expect(host.commits).not.toHaveBeenCalled();
});

it("gives each repository a block with its name when there are more than one", async () => {
  host.repos.mockResolvedValue([repo(), repo({ root: `${root}/site`, name: "site", web: null })]);
  render(<Changes root={root} />);
  expect((await screen.findAllByRole("heading", { level: 2 })).map((h) => h.textContent)).toEqual(["app", "site"]);
});
