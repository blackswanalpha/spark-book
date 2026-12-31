/* What comes back when a page is loaded in place of one that died. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { SurfaceBoundary } from "./SurfaceBoundary";
import { activateProject, bootProjects, closeProject, __resetProjectSession } from "./projectSession";
import { __resetWorkspaceGuards, captureWorkspace, markHydrated, startWorkspaceAutosave } from "./workspace";
import { __resetCheckpointManager } from "./checkpointManager";
import { tabsOfLive } from "./Terminal/sessions";
import { __resetCheckpointHost } from "@bridge/checkpoint";
import { useDocs } from "@store/documents";
import { useExplorer } from "@store/explorer";
import { useTerminal } from "@store/terminal";
import { useProjects, coerce, EMPTY_WORKSPACE, LOOSE_ID, SCHEMA_VERSION, type Workspace } from "@store/projects";

const host = vi.hoisted(() => ({
  recovery: null as null | { cause: string; withoutFile: boolean },
  live: [] as { id: string; cwd: string; privilege: "user" }[],
  killed: [] as string[],
  errors: [] as string[],
  drafts: [] as string[],
}));
vi.mock("@bridge/commands", async (original) => ({ ...(await original<object>()), isTauri: true }));
vi.mock("@bridge/page", () => ({
  pageRecovery: async () => host.recovery,
  reportError: (where: string, e: Error) => host.errors.push(`${where}: ${e.message}`),
}));
vi.mock("@bridge/drafts", () => ({ draftSave: async () => {}, draftRemove: async () => {}, draftsLoad: async () => host.drafts }));
vi.mock("@bridge/pty", () => ({
  ptyList: async () => host.live,
  ptyKill: async (id: string) => { host.killed.push(id); },
}));

const docs = () => useDocs.getState();
const term = () => useTerminal.getState();
const projects = () => useProjects.getState();
const shell = (session: string) => ({ cwd: "/docs", privilege: "user" as const, label: session, session });
const running = (id: string) => ({ id, cwd: "/docs", privilege: "user" as const });
const saved = (sessions: string[], isOpen = true): Workspace => ({
  ...EMPTY_WORKSPACE,
  tabs: [{ path: "/docs/README.md", mode: "markdown", cursor: { line: 1, col: 1 }, scrollTop: 0 }],
  activeIndex: 0,
  terminal: { ...EMPTY_WORKSPACE.terminal, tabs: sessions.map(shell), activeIndex: 0, isOpen },
});

/** The projects as the last page left them, the last one in front. */
function left(byRoot: Record<string, Workspace>) {
  for (const root of Object.keys(byRoot)) projects().openProject(root);
  projects().saveWorkspaces(byRoot);
}

let toasts: string[] = [];
window.addEventListener("spark:toast:info", (e) => toasts.push((e as CustomEvent<{ title: string }>).detail.title));

beforeEach(async () => {
  vi.useRealTimers();
  Object.assign(host, { recovery: null, live: [], killed: [], errors: [], drafts: [] });
  __resetCheckpointManager();
  __resetCheckpointHost();
  __resetWorkspaceGuards();
  __resetProjectSession();
  localStorage.clear();
  useDocs.setState({ docs: {}, order: [], active: null, history: {}, project: LOOSE_ID, parked: {} });
  useTerminal.setState({ isOpen: false, sessions: [], activeId: null, nextOrdinal: 1, spawned: false, statuses: {}, project: LOOSE_ID, parked: {} });
  await useExplorer.getState().setRoot(null);
  useExplorer.setState({ project: LOOSE_ID, parked: {} });
  useProjects.setState({ version: SCHEMA_VERSION, activeId: null, openIds: [], projects: [] });
  toasts = [];
});

describe("a page loaded in place of one that died", () => {
  it("takes over the shells that still run, and starts the others", async () => {
    left({ "/docs": saved(["pty-9-1", "pty-9-2"]) });
    Object.assign(host, { recovery: { cause: "crashed", withoutFile: false }, live: [running("pty-9-1")] });
    await bootProjects();
    expect(term().sessions.map((s) => s.adopt)).toEqual(["pty-9-1", undefined]);
    expect(docs().active).not.toBeNull();
    expect(toasts).toContain("sparkBook crashed and came back");
    expect(host.killed).toEqual([]);
  });

  it("keeps a shell's id with its tab, before its view has it and after", async () => {
    left({ "/docs": saved(["pty-9-1"]) });
    host.live = [running("pty-9-1")];
    await bootProjects();
    const session = () => captureWorkspace("/docs").terminal.tabs[0].session;
    expect(session()).toBe("pty-9-1");
    term().setStatus(term().sessions[0].id, { phase: "exited", code: 0 });
    expect(session()).toBeUndefined();
    term().setStatus(term().sessions[0].id, { phase: "running", id: "pty-9-7", shell: "sh", privilege: "user" });
    expect(session()).toBe("pty-9-7");
    // And it lives through the file it is saved in.
    const cache = coerce(JSON.parse(JSON.stringify({ version: SCHEMA_VERSION, projects: [{ ...projects().projects[0], workspace: captureWorkspace("/docs") }] })));
    expect(cache.projects[0].workspace.terminal.tabs[0].session).toBe("pty-9-7");
  });

  it("names a tab after another machine only while its shell there runs", async () => {
    const forge = (session: string) => ({ ...shell(session), name: "Forge", remote: true });
    const ws = saved([]);
    left({ "/docs": { ...ws, terminal: { ...ws.terminal, tabs: [forge("pty-9-1"), forge("pty-9-2")] } } });
    host.live = [running("pty-9-1")];
    await bootProjects();
    expect(term().sessions.map((s) => s.name)).toEqual(["Forge", null]);
    expect(captureWorkspace("/docs").terminal.tabs.map((t) => t.remote)).toEqual([true, undefined]);
    term().restartSession(term().sessions[0].id);
    expect(term().sessions[0].name).toBeNull();
  });

  it("shows the views of shells that run behind a closed panel", async () => {
    left({ "/docs": saved(["pty-9-1"], false) });
    host.live = [running("pty-9-1")];
    await bootProjects();
    expect(term()).toMatchObject({ isOpen: false, spawned: true });
  });

  it("brings the tabs back with none in front after it died twice", async () => {
    left({ "/docs": saved([]) });
    host.recovery = { cause: "crashed", withoutFile: true };
    // Unsaved text comes back too, and does not bring its file to the front.
    host.drafts = [JSON.stringify({
      id: "d1", projects: ["/docs"], path: "/docs/README.md", name: "README.md", mode: "markdown", language: "markdown",
      binary: false, raw: "typed", savedRaw: "", cursor: { line: 1, col: 1 }, scrollTop: 0, index: 0, active: true,
    })];
    await bootProjects();
    expect(docs().order).toHaveLength(1);
    expect(docs().active).toBeNull();
    expect(docs().docs[docs().order[0]]).toMatchObject({ raw: "typed", dirty: true });
  });

  it("gives a shell that no tab was saved for a tab of its own", async () => {
    left({ "/demo": saved(["pty-9-2"]), "/docs": saved(["pty-9-1"]) });
    host.live = [running("pty-9-1"), running("pty-9-2"), running("pty-9-3")];
    await bootProjects();
    expect(term().sessions.map((s) => s.adopt)).toEqual(["pty-9-1", "pty-9-3"]);
    // The one of the project that has not been visited waits for it.
    await activateProject("/demo");
    expect(term().sessions.map((s) => s.adopt)).toEqual(["pty-9-2"]);
  });

  it("ends the shells of a project that is closed without a visit", async () => {
    left({ "/demo": saved(["pty-9-2"]), "/docs": saved(["pty-9-1"]) });
    host.live = [running("pty-9-1"), running("pty-9-2")];
    await bootProjects();
    await closeProject("/demo");
    expect(host.killed).toEqual(["pty-9-2"]);
  });

  it("does not mistake a shell of an earlier run for a live one", async () => {
    left({ "/docs": saved(["pty-8-1"]) });
    await bootProjects();
    expect(term().sessions.map((s) => s.adopt)).toEqual([undefined]);
  });
});

it("a program that animates its title does not hold up the saving", async () => {
  await activateProject("/docs");
  markHydrated();
  vi.useFakeTimers();
  const stop = startWorkspaceAutosave();
  term().addSession("/docs");
  const { id } = term().sessions[0];
  for (let i = 0; i < 20; i++) {
    term().setSessionTitle(id, `working ${i}`);
    vi.advanceTimersByTime(100);
  }
  expect(projects().get("/docs")?.workspace.terminal.tabs).toHaveLength(1);
  stop();
});

it("the pop-out finds the shells it opened with and those started since", () => {
  const opened = [{ cwd: "/a", privilege: "user" as const, label: "Build", adopt: "p-1" }, { cwd: "/b", privilege: "user" as const, label: "Gone", adopt: "p-2" }];
  const tabs = tabsOfLive([{ id: "p-1", cwd: "/a", privilege: "user" }, { id: "p-5", cwd: "/c", privilege: "user" }], opened);
  expect(tabs.map((t) => [t.label, t.adopt])).toEqual([["Build", "p-1"], ["Terminal 3", "p-5"]]);
});

describe("an editor that throws", () => {
  const Throws = ({ now }: { now: () => boolean }) => { if (now()) throw new Error("bad node"); return <p>the text</p>; };

  it("goes alone, says so, and can be tried again or left for the source", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const id = docs().open({ name: "a.md", path: "/docs/a.md", raw: "# hi", mode: "rich" });
    let broken = true;
    const Terminals = () => <p>terminals</p>;
    const View = () => {
      const doc = useDocs((s) => s.docs[id]);
      return <><SurfaceBoundary key={doc.mode} doc={doc}><Throws now={() => broken && doc.mode === "rich"} /></SurfaceBoundary><Terminals /></>;
    };
    render(<View />);
    expect(screen.getByRole("alert").textContent).toMatch(/a\.md could not be shown.*bad node/);
    screen.getByText("terminals");
    expect(host.errors).toEqual(["rich editor: bad node"]);

    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    screen.getByText("the text");

    broken = true;
    act(() => docs().setMode(id, "markdown"));
    act(() => docs().setMode(id, "rich"));
    fireEvent.click(screen.getByRole("button", { name: "Open the source" }));
    expect(docs().docs[id].mode).toBe("code");
    screen.getByText("the text");
  });
});
