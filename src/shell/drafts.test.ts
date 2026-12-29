/* A crash is a start with the same storage and empty stores. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = vi.hoisted(() => new Map<string, string>());
vi.mock("@bridge/commands", async (original) => ({
  ...(await original<typeof import("@bridge/commands")>()),
  readFile: async (path: string) => {
    if (!disk.has(path)) throw { kind: "NotFound", data: { path } };
    return disk.get(path);
  },
  writeFile: async (path: string, text: string) => { disk.set(path, text); },
  stat: async (path: string) => ({ path, isDir: true, isFile: false, size: 0, mtime: "" }),
  readDir: async () => [],
  recentsAdd: async (path: string) => [path],
}));

import { useDocs } from "@store/documents";
import { getProjects, useProjects, LOOSE_ID, SCHEMA_VERSION } from "@store/projects";
import { __resetCheckpointManager } from "./checkpointManager";
import { __resetCheckpointHost } from "@bridge/checkpoint";
import { activateProject, bootProjects, closeProject, flushProjects, __resetProjectSession } from "./projectSession";
import { __resetWorkspaceGuards } from "./workspace";
import { dropDrafts, syncDrafts, __resetDrafts } from "./drafts";
import { openPath } from "./openDocument";

const docs = () => useDocs.getState();
const open = async (path: string) => (await openPath(path)).id;
const tabs = () => docs().order.map((id) => {
  const { name, raw, dirty, conflict } = docs().docs[id];
  return [name, raw, ...(dirty ? ["unsaved"] : []), ...(conflict ? ["conflict"] : [])].join(" | ");
});
const drafts = () => Object.keys(localStorage).filter((k) => k.startsWith("spark.draft."));
const settle = () => new Promise((r) => setTimeout(r, 20));

let toasts: string[] = [];
window.addEventListener("spark:toast:info", (e) => toasts.push((e as CustomEvent<{ body: string }>).detail.body));

const forget = () => {
  __resetDrafts();
  __resetCheckpointManager();
  // The reset also clears what is written down, which a crash does not.
  const written = Object.entries({ ...localStorage });
  __resetCheckpointHost();
  written.forEach(([k, v]) => localStorage.setItem(k, v));
  __resetWorkspaceGuards();
  __resetProjectSession();
  useDocs.setState({ docs: {}, order: [], active: null, history: {}, project: LOOSE_ID, parked: {}, closed: [] });
  useProjects.setState({ version: SCHEMA_VERSION, activeId: null, openIds: [], projects: [], hydrated: false });
  toasts = [];
};
/** Everything written down that is written down without being asked. */
const crash = async () => {
  syncDrafts();
  await flushProjects();
  await settle();
  const cache = getProjects();
  forget();
  useProjects.setState(cache);
  await bootProjects();
  await settle();
};

beforeEach(async () => {
  forget();
  localStorage.clear();
  disk.clear();
  disk.set("/a/one.md", "one");
  disk.set("/a/two.md", "two");
  disk.set("/b/three.md", "three");
  await bootProjects();
});

describe("after a crash", () => {
  it("unsaved text comes back in its tabs, named and unnamed, and can be undone", async () => {
    await activateProject("/a");
    const one = await open("/a/one.md");
    docs().setRaw(one, "one, two hours later");
    const idea = docs().open({ name: "Untitled.md", raw: "" });
    docs().setRaw(idea, "an idea");
    await open("/a/two.md");
    docs().setActive(idea);
    await crash();
    expect(tabs()).toEqual(["one.md | one, two hours later | unsaved", "Untitled.md | an idea | unsaved", "two.md | two"]);
    expect(docs().docs[docs().active as string].name).toBe("Untitled.md");
    expect(toasts).toEqual(["one.md, Untitled.md. Save to keep them."]);
    docs().undo(docs().order[0]);
    expect(tabs()[0]).toBe("one.md | one");
    // And once more, with nothing typed in between.
    docs().redo(docs().order[0]);
    await crash();
    expect(tabs()[0]).toBe("one.md | one, two hours later | unsaved");
  });

  it("a project that is not in front gets its text when it is visited", async () => {
    await activateProject("/b");
    docs().setRaw(await open("/b/three.md"), "three!");
    await activateProject("/a");
    await crash();
    expect(docs().project).toBe("/a");
    expect(toasts).toEqual([]);
    await crash();
    await activateProject("/b");
    expect(tabs()).toEqual(["three.md | three! | unsaved"]);
  });

  it("a file that changed since is a conflict, and one that is gone keeps its text", async () => {
    await activateProject("/a");
    docs().setRaw(await open("/a/one.md"), "mine");
    docs().setRaw(await open("/a/two.md"), "mine too");
    disk.set("/a/one.md", "theirs");
    disk.delete("/a/two.md");
    await crash();
    expect(tabs()).toEqual(["one.md | mine | unsaved | conflict", "two.md | mine too | unsaved"]);
    expect(await docs().saveDocument(docs().order[0])).toMatchObject({ reason: "conflict" });
    expect(await docs().saveDocument(docs().order[1])).toMatchObject({ ok: true });
    expect(toasts).toHaveLength(1);
  });

  it("text for a file that has other unsaved text by now gets a tab of its own", async () => {
    await activateProject("/b");
    docs().setRaw(await open("/a/one.md"), "older");
    await activateProject("/a");
    await crash();
    docs().setRaw(await open("/a/one.md"), "newer");
    await activateProject("/b");
    expect(tabs().sort()).toEqual(["one (recovered).md | older | unsaved", "one.md | newer | unsaved"]);
  });

  it("text of a project that is no longer open comes to the front", async () => {
    await activateProject("/b");
    docs().setRaw(await open("/b/three.md"), "three!");
    await activateProject("/a");
    syncDrafts();
    await settle();
    const kept = { ...localStorage };
    docs().markClean(Object.keys(docs().docs)[0]);
    await closeProject("/b");
    syncDrafts();
    await settle();
    expect(drafts()).toEqual([]);
    Object.entries(kept).forEach(([k, v]) => { if (k.startsWith("spark.draft.")) localStorage.setItem(k, v); });
    await flushProjects();
    forget();
    await bootProjects();
    expect(tabs()).toEqual(["three.md | three! | unsaved"]);
  });

  it("files without any project come back too", async () => {
    docs().setRaw(docs().open({ name: "Untitled.md", raw: "" }), "loose thought");
    await crash();
    expect(tabs()).toEqual(["Untitled.md | loose thought | unsaved"]);
    expect(useProjects.getState().openIds).toEqual([LOOSE_ID]);
  });
});

describe("a draft goes", () => {
  it("when its document is saved, undone or closed", async () => {
    await activateProject("/a");
    const one = await open("/a/one.md");
    const two = await open("/a/two.md");
    const idea = docs().open({ name: "Untitled.md", raw: "" });
    for (const id of [one, two, idea]) docs().setRaw(id, "changed");
    syncDrafts();
    await settle();
    expect(drafts()).toHaveLength(3);
    await docs().saveDocument(one);
    docs().undo(two);
    docs().close(idea);
    syncDrafts();
    await settle();
    expect(drafts()).toEqual([]);
  });

  it("when the text is let go on the way out, unless it is changed after all", async () => {
    await activateProject("/a");
    const one = await open("/a/one.md");
    docs().setRaw(one, "let go");
    await dropDrafts();
    syncDrafts();
    await settle();
    expect(drafts()).toEqual([]);
    docs().setRaw(one, "the window stayed open");
    syncDrafts();
    await settle();
    expect(drafts()).toHaveLength(1);
  });
});

it("is written by itself a moment after typing, and less often for a large file", async () => {
  await activateProject("/a");
  const one = await open("/a/one.md");
  vi.useFakeTimers();
  try {
    docs().setRaw(one, "small");
    await vi.advanceTimersByTimeAsync(900);
    expect(drafts()).toHaveLength(1);
    docs().setRaw(one, "x".repeat(1_100_000));
    await vi.advanceTimersByTimeAsync(900);
    expect((localStorage.getItem(drafts()[0]) as string).length).toBeLessThan(1000);
    await vi.advanceTimersByTimeAsync(5000);
    expect((localStorage.getItem(drafts()[0]) as string).length).toBeGreaterThan(1_100_000);
  } finally {
    vi.useRealTimers();
  }
});
