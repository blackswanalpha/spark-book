/* Ordinary actions that overlap: a save, a rename, a close, a project
   still being read. The disk here can be made slow or held. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

const h = vi.hoisted(() => ({
  disk: new Map<string, string>(), notText: new Set<string>(),
  read: 0, write: 0, gate: null as Promise<void> | null, saveTo: null as Promise<string> | null,
}));
vi.mock("@bridge/commands", async (original) => {
  const sleep = (ms: number) => (ms ? new Promise((r) => setTimeout(r, ms)) : undefined);
  const read = async (path: string) => {
    await h.gate;
    await sleep(h.read);
    if (h.notText.has(path)) throw { kind: "NotUtf8", data: { path } };
    const text = h.disk.get(path);
    if (text === undefined) throw { kind: "NotFound", data: { path } };
    return text;
  };
  return {
    ...(await original<typeof import("@bridge/commands")>()),
    readFile: read,
    writeFile: async (path: string, text: string) => { await sleep(h.write); h.disk.set(path, text); },
    renamePath: async (from: string, to: string) => { h.disk.set(to, h.disk.get(from) as string); h.disk.delete(from); },
    saveFileDialog: () => h.saveTo,
    stat: async (path: string) => ({ path, isDir: true, isFile: false, size: 0, mtime: "" }),
    readDir: async () => [],
    recentsAdd: async (path: string) => [path],
  };
});

import { useDocs } from "@store/documents";
import { useExplorer } from "@store/explorer";
import { useProjects, EMPTY_WORKSPACE, LOOSE_ID, SCHEMA_VERSION } from "@store/projects";
import { activateProject, bootProjects, closeProject, __resetProjectSession } from "./projectSession";
import { captureWorkspace, markHydrated, __resetWorkspaceGuards } from "./workspace";
import { openPath, reopenClosedTab } from "./openDocument";
import { useUnsavedGuard } from "./useUnsavedGuard";

const docs = () => useDocs.getState();
const open = async (path: string) => (await openPath(path)).id;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const paths = () => docs().order.map((id) => docs().docs[id].path);
/** A project as an earlier run left it. */
const saved = (id: string, ...files: string[]) => useProjects.setState((s) => ({
  openIds: [...s.openIds, id],
  projects: [...s.projects, {
    id, rootPath: id === LOOSE_ID ? null : id, name: id, lastOpened: 1,
    workspace: {
      ...EMPTY_WORKSPACE, activeIndex: 0,
      tabs: files.map((path) => ({ path, mode: "markdown" as const, cursor: { line: 1, col: 1 }, scrollTop: 0 })),
    },
  }],
}));
/** Holds every read until the returned function is called. */
const hold = () => {
  let go!: () => void;
  h.gate = new Promise((r) => { go = r; });
  return () => { go(); h.gate = null; };
};

beforeEach(() => {
  Object.assign(h, { read: 0, write: 0, gate: null, saveTo: null });
  h.disk.clear();
  h.notText.clear();
  localStorage.clear();
  __resetWorkspaceGuards();
  __resetProjectSession();
  useDocs.setState({ docs: {}, order: [], active: null, history: {}, project: LOOSE_ID, parked: {}, closed: [] });
  useProjects.setState({ version: SCHEMA_VERSION, activeId: null, openIds: [], projects: [] });
  markHydrated();
});

describe("saving", () => {
  it("does not replace a file that is no longer text", async () => {
    h.disk.set("/a.csv", "a,b");
    const id = await open("/a.csv");
    docs().setRaw(id, "a,b,c");
    h.disk.set("/a.csv", "UTF-16 with their rows");
    h.notText.add("/a.csv");
    expect(await docs().saveDocument(id)).toEqual({ ok: false, reason: "conflict" });
    expect(h.disk.get("/a.csv")).toBe("UTF-16 with their rows");
    useDocs.setState((s) => ({ docs: { ...s.docs, [id]: { ...s.docs[id], conflict: false } } }));
    await docs().checkDisk([id]);
    expect(docs().docs[id].conflict).toBe(true);
  });

  it("twice in a row saves what was typed in between", async () => {
    h.disk.set("/a.md", "v0");
    const id = await open("/a.md");
    Object.assign(h, { read: 5, write: 20 });
    docs().setRaw(id, "v1");
    const first = docs().saveDocument(id);
    await wait(22);
    docs().setRaw(id, "v2");
    expect((await docs().saveDocument(id)).ok).toBe(true);
    expect((await first).ok).toBe(true);
    expect(h.disk.get("/a.md")).toBe("v2");
    expect(docs().docs[id]).toMatchObject({ dirty: false, conflict: false });
  });

  it("and renaming at the same time leave one file with the new text", async () => {
    h.disk.set("/p/a.md", "v0");
    const id = await open("/p/a.md");
    Object.assign(h, { read: 5, write: 20 });
    docs().setRaw(id, "v1");
    const first = docs().saveDocument(id);
    const renamed = useExplorer.getState().renamePath("/p/a.md", "b.md");
    docs().setRaw(id, "v2");
    const second = docs().saveDocument(id);
    expect((await renamed).ok).toBe(true);
    await Promise.all([first, second]);
    expect([...h.disk]).toEqual([["/p/b.md", "v2"]]);
    expect(docs().docs[id]).toMatchObject({ path: "/p/b.md", name: "b.md", dirty: false });
  });

  it("under a new name leaves the file another project shows", async () => {
    h.disk.set("/s/x.md", "v0");
    await activateProject("/a");
    await open("/s/x.md");
    await activateProject("/b");
    const id = await open("/s/x.md");
    docs().setRaw(id, "for b");
    h.saveTo = Promise.resolve("/b/copy.md");
    await docs().saveDocumentAs(id);
    expect(paths()).toEqual(["/b/copy.md"]);
    expect(docs().active).toBe(id);
    expect(captureWorkspace("/a").tabs.map((t) => t.path)).toEqual(["/s/x.md"]);
    await activateProject("/a");
    expect(docs().docs[docs().active as string]).toMatchObject({ path: "/s/x.md", raw: "v0", dirty: false });
    expect([...h.disk]).toEqual([["/s/x.md", "v0"], ["/b/copy.md", "for b"]]);
  });
});

it("a closed tab comes back after its file was renamed", async () => {
  h.disk.set("/p/a.md", "v0");
  docs().close(await open("/p/a.md"));
  await useExplorer.getState().renamePath("/p/a.md", "b.md");
  expect(await reopenClosedTab()).toBe(true);
  expect(paths()).toEqual(["/p/b.md"]);
});

describe("projects still being read", () => {
  it("get the text of a file that was closed in another project meanwhile", async () => {
    h.disk.set("/s/x.md", "ten pages");
    await activateProject("/a");
    await open("/s/x.md");
    saved("/b", "/s/x.md", "/b/y.md");
    h.disk.set("/b/y.md", "y");
    const go = hold();
    const entering = activateProject("/b");
    await wait(5);
    await closeProject("/a");
    go();
    await entering;
    expect(docs().docs[docs().order[0]]).toMatchObject({ path: "/s/x.md", raw: "ten pages", dirty: false });
  });

  it("do not hold up closing the one in front, nor what is typed after it", async () => {
    h.disk.set("/a/n.md", "n");
    await activateProject("/a");
    await open("/a/n.md");
    saved("/b", "/b/big.md");
    const go = hold();
    const closing = closeProject("/a");
    expect(useProjects.getState().openIds).toEqual(["/b"]);
    const back = activateProject("/a");
    go();
    await Promise.all([closing, back]);
    expect(docs().project).toBe("/a");
    expect(paths()).toEqual(["/a/n.md"]);
  });

  it("stay in the list when they are left early", async () => {
    h.disk.set("/l.md", "l");
    saved(LOOSE_ID, "/l.md");
    saved("/b");
    useProjects.setState({ activeId: LOOSE_ID });
    const go = hold();
    const boot = bootProjects();
    await wait(20);
    await activateProject("/b");
    go();
    await boot;
    expect(useProjects.getState().openIds).toEqual([LOOSE_ID, "/b"]);
  });

  it("keep their saved tabs when the project in front is closed first", async () => {
    h.disk.set("/l.md", "l");
    saved("/a");
    saved(LOOSE_ID, "/l.md");
    useProjects.setState({ activeId: "/a" });
    await bootProjects();
    await closeProject("/a");
    expect(docs().project).toBe(LOOSE_ID);
    expect(paths()).toEqual(["/l.md"]);
  });
});

describe("the question about unsaved work", () => {
  let guard: ReturnType<typeof useUnsavedGuard>;
  function Host() { guard = useUnsavedGuard(); return guard.modal; }
  const save = () => act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Save" })); });

  it("is not answered by the save of an earlier one", async () => {
    h.disk.set("/x.md", "x");
    h.disk.set("/y.md", "y");
    const x = await open("/x.md");
    const y = await open("/y.md");
    docs().setRaw(x, "x edited");
    docs().setRaw(y, "y edited");
    h.write = 30;
    render(<Host />);
    const answers: string[] = [];
    act(() => { void guard.mayDrop(() => [docs().docs[x]]).then((go) => answers.push(`x ${go}`)); });
    await save();
    act(() => { void guard.mayDrop(() => [docs().docs[y]]).then((go) => answers.push(`y ${go}`)); });
    await act(() => wait(80));
    expect(answers).toEqual(["x false"]);
    expect(screen.getByRole("dialog").textContent).toContain("y.md");
    await save();
    await act(() => wait(80));
    expect(answers).toEqual(["x false", "y true"]);
    expect(h.disk.get("/y.md")).toBe("y edited");
  });
});
