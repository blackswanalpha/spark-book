/* Switching, opening and closing projects in one window. No bridge mock:
   outside Tauri the bridge serves its in-memory files. */
import { describe, it, expect, beforeEach } from "vitest";
import { activateProject, closeProject, removeProject, bootProjects, __resetProjectSession } from "./projectSession";
import { __resetWorkspaceGuards, markHydrated, useRestoring } from "./workspace";
import { __resetCheckpointManager } from "./checkpointManager";
import { __resetCheckpointHost } from "@bridge/checkpoint";
import { useDocs } from "@store/documents";
import { useExplorer } from "@store/explorer";
import { useTerminal } from "@store/terminal";
import { useProjects, EMPTY_WORKSPACE, LOOSE_ID, SCHEMA_VERSION } from "@store/projects";

const docs = () => useDocs.getState();
const term = () => useTerminal.getState();
const projects = () => useProjects.getState();
const fronts = () => [docs().project, useExplorer.getState().project, term().project];
const tab = (path: string) => ({ path, mode: "markdown" as const, cursor: { line: 3, col: 2 }, scrollTop: 0 });

let toasts: string[] = [];
const onToast = (e: Event) => toasts.push((e as CustomEvent<{ title: string }>).detail.title);
window.addEventListener("spark:toast:error", onToast);
window.addEventListener("spark:toast:info", onToast);

beforeEach(async () => {
  __resetCheckpointManager();
  __resetCheckpointHost();
  __resetWorkspaceGuards();
  __resetProjectSession();
  localStorage.clear();
  projects().closeProject(projects().activeId ?? "");
  useDocs.setState({ docs: {}, order: [], active: null, history: {}, project: LOOSE_ID, parked: {} });
  useTerminal.setState({ isOpen: false, sessions: [], activeId: null, nextOrdinal: 1, spawned: false, project: LOOSE_ID, parked: {} });
  await useExplorer.getState().setRoot(null);
  useExplorer.setState({ project: LOOSE_ID, parked: {} });
  useProjects.setState({ version: SCHEMA_VERSION, activeId: null, openIds: [], projects: [] });
  markHydrated();
  toasts = [];
});

describe("switching", () => {
  it("keeps unsaved text, undo and shells of the project it leaves", async () => {
    await activateProject("/docs");
    const id = docs().open({ name: "README.md", path: "/docs/README.md", raw: "one" });
    docs().setRaw(id, "two");
    term().open();
    term().ensureSession("/docs");
    const shell = term().sessions[0].id;

    await activateProject("/demo");
    expect(fronts()).toEqual(["/demo", "/demo", "/demo"]);
    expect(docs().order).toEqual([]);
    expect(term().sessions).toEqual([]);
    expect(useExplorer.getState().root).toBe("/demo");

    await activateProject("/docs");
    expect(docs().order).toEqual([id]);
    expect(docs().docs[id]).toMatchObject({ raw: "two", dirty: true });
    docs().undo(id);
    expect(docs().docs[id].raw).toBe("one");
    expect(term().sessions[0].id).toBe(shell);
    expect(projects().openIds).toEqual(["/docs", "/demo"]);
  });

  it("a switch back to a live project does not wait for anything", async () => {
    await activateProject("/docs");
    await activateProject("/demo");
    void activateProject("/docs");
    expect(fronts()).toEqual(["/docs", "/docs", "/docs"]);
    expect(projects().activeId).toBe("/docs");
  });

  it("the last of several quick switches wins", async () => {
    await Promise.all([activateProject("/docs"), activateProject("/demo"), activateProject("/docs/audits")]);
    expect(fronts()).toEqual(["/docs/audits", "/docs/audits", "/docs/audits"]);
    expect(projects().activeId).toBe("/docs/audits");
  });

  it("stays put when the folder is gone", async () => {
    await activateProject("/docs");
    expect(await activateProject("/nowhere")).toBe(false);
    expect(fronts()).toEqual(["/docs", "/docs", "/docs"]);
    expect(projects().openIds).toEqual(["/docs"]);
    expect(toasts).toEqual(["Folder not found"]);
  });

  it("brings a project back from its snapshot and names files that are gone", async () => {
    projects().openProject("/docs");
    projects().saveWorkspaces({ "/docs": { ...EMPTY_WORKSPACE, tabs: [tab("/docs/README.md"), tab("/docs/gone.md")], activeIndex: 0 } });
    projects().closeProject("/docs");
    await activateProject("/docs");
    expect(docs().order.map((id) => docs().docs[id].path)).toEqual(["/docs/README.md"]);
    expect(docs().docs[docs().active!].cursor).toEqual({ line: 3, col: 2 });
    expect(toasts).toEqual(["1 file in docs is no longer there"]);
  });

  it("tabs that are still being read land in their own project", async () => {
    projects().openProject("/docs");
    projects().saveWorkspaces({ "/docs": { ...EMPTY_WORKSPACE, tabs: [tab("/docs/README.md")], activeIndex: 0 } });
    projects().closeProject("/docs");
    await activateProject("/demo");
    const slow = activateProject("/docs");
    while (docs().project !== "/docs") await Promise.resolve();
    expect(useRestoring.getState()).toHaveProperty("/docs");
    await activateProject("/demo");
    await slow;
    expect(docs().project).toBe("/demo");
    expect(docs().order).toEqual([]);
    expect(docs().parked["/docs"].order).toHaveLength(1);
  });
});

describe("closing", () => {
  it("puts the neighbour in front, ends the shells and keeps the snapshot", async () => {
    await activateProject("/docs");
    await activateProject("/demo");
    docs().open({ name: "notes.md", path: "/notes.md", raw: "n" });
    term().open();
    term().ensureSession("/demo");

    await closeProject("/demo");
    expect(fronts()).toEqual(["/docs", "/docs", "/docs"]);
    expect(projects().openIds).toEqual(["/docs"]);
    expect(Object.keys(docs().docs)).toEqual([]);
    expect(term().parked).not.toHaveProperty("/demo");
    expect(projects().get("/demo")!.workspace.tabs.map((t) => t.path)).toEqual(["/notes.md"]);
  });

  it("a background project closes without moving the front", async () => {
    await activateProject("/docs");
    await activateProject("/demo");
    await closeProject("/docs");
    expect(docs().project).toBe("/demo");
    expect(projects().openIds).toEqual(["/demo"]);
  });

  it("the last project leaves an empty window behind", async () => {
    await activateProject("/docs");
    docs().open({ name: "README.md", path: "/docs/README.md", raw: "r" });
    await closeProject("/docs");
    expect(projects()).toMatchObject({ activeId: null, openIds: [] });
    expect(docs()).toMatchObject({ project: LOOSE_ID, order: [], docs: {}, parked: {} });
    expect(useExplorer.getState().root).toBeNull();
  });

  it("closing while its tabs are being read drops them", async () => {
    projects().openProject("/docs");
    projects().saveWorkspaces({ "/docs": { ...EMPTY_WORKSPACE, tabs: [tab("/docs/README.md")], activeIndex: 0 } });
    projects().closeProject("/docs");
    const slow = activateProject("/docs");
    while (docs().project !== "/docs") await Promise.resolve();
    await closeProject("/docs");
    await slow;
    expect(docs().docs).toEqual({});
    expect(projects().get("/docs")!.workspace.tabs).toHaveLength(1);
  });

  it("removing an open project closes it and forgets it", async () => {
    await activateProject("/docs");
    await activateProject("/demo");
    await removeProject("/demo");
    expect(projects().get("/demo")).toBeNull();
    expect(docs().project).toBe("/docs");
  });
});

describe("launch", () => {
  it("opens what was open, restores the front project, and lists files opened with no folder", async () => {
    projects().openProject("/demo");
    projects().openProject("/docs");
    projects().saveWorkspaces({ "/docs": { ...EMPTY_WORKSPACE, tabs: [tab("/docs/README.md")], activeIndex: 0 } });
    await bootProjects();
    expect(projects().openIds).toEqual(["/demo", "/docs"]);
    expect(docs().project).toBe("/docs");
    expect(docs().order).toHaveLength(1);

    await closeProject("/docs");
    await closeProject("/demo");
    docs().open({ name: "notes.md", path: "/notes.md", raw: "n" });
    expect(projects().activeId).toBe(LOOSE_ID);
    expect(projects().openIds).toEqual([LOOSE_ID]);

    // Emptied and left, it does not stay in the sidebar.
    docs().close(docs().active!);
    await activateProject("/docs");
    expect(projects().openIds).toEqual(["/docs"]);
  });
});
