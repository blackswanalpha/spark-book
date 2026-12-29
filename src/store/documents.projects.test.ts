/* Tabs per project: one store, one buffer per file, a tab group for
   each open project. */
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@bridge/commands", () => ({
  readFile: vi.fn(async () => { throw { kind: "NotFound" }; }),
  writeFile: vi.fn(async (path: string) => ({ path })),
  writeFileBase64: vi.fn(async (path: string) => ({ path })),
  saveFileDialog: vi.fn(async () => null),
  recentsAdd: vi.fn(async () => []),
  copyPath: vi.fn(async () => undefined),
}));

import { useDocs, docsOnlyIn, groupOf } from "./documents";

const A = "/a";
const B = "/b";
const s = () => useDocs.getState();
const paths = (project: string) => groupOf(s(), project).order.map((id) => s().docs[id].path);

beforeEach(() => {
  useDocs.setState({ docs: {}, order: [], active: null, history: {}, project: A, parked: {} });
});

describe("switching projects", () => {
  it("brings back the tabs, the unsaved text and the undo history", () => {
    const id = s().open({ name: "x.md", path: "/a/x.md", raw: "one" });
    s().setRaw(id, "two");
    s().enterProject(B);
    expect(s().order).toEqual([]);
    expect(s().active).toBeNull();
    s().open({ name: "y.md", path: "/b/y.md", raw: "y" });

    s().enterProject(A);
    expect(paths(A)).toEqual(["/a/x.md"]);
    expect(s().active).toBe(id);
    expect(s().docs[id]).toMatchObject({ raw: "two", dirty: true });
    s().undo(id);
    expect(s().docs[id].raw).toBe("one");
    expect(paths(B)).toEqual(["/b/y.md"]);
  });

  it("entering the project already in front changes nothing", () => {
    s().open({ name: "x.md", path: "/a/x.md" });
    const before = s();
    s().enterProject(A);
    expect(s()).toBe(before);
  });

  it("opens into a project that is not in front without disturbing the one that is", () => {
    const front = s().open({ name: "x.md", path: "/a/x.md" });
    const other = s().open({ name: "y.md", path: "/b/y.md" }, B);
    expect(s().active).toBe(front);
    expect(paths(A)).toEqual(["/a/x.md"]);
    expect(groupOf(s(), B)).toEqual({ order: [other], active: other });
  });
});

describe("one buffer per file", () => {
  it("opening a path that is already open returns that document", () => {
    const first = s().open({ name: "x.md", path: "/a/x.md", raw: "one" });
    s().setRaw(first, "edited");
    const again = s().open({ name: "x.md", path: "/a/x.md", raw: "one" });
    expect(again).toBe(first);
    expect(s().order).toEqual([first]);
    expect(s().docs[first].raw).toBe("edited");
  });

  it("two projects showing one file share its buffer, each with its own tab", () => {
    const id = s().open({ name: "x.md", path: "/a/x.md", raw: "one" });
    s().enterProject(B);
    expect(s().open({ name: "x.md", path: "/a/x.md", raw: "one" })).toBe(id);
    s().setRaw(id, "from b");
    s().close(id);
    expect(paths(B)).toEqual([]);
    s().enterProject(A);
    expect(s().active).toBe(id);
    expect(s().docs[id].raw).toBe("from b");
    s().close(id);
    expect(s().docs[id]).toBeUndefined();
    expect(s().history[id]).toBeUndefined();
  });

  it("untitled buffers are never merged", () => {
    const one = s().open({ name: "Untitled" });
    expect(s().open({ name: "Untitled" })).not.toBe(one);
  });
});

describe("closing a project", () => {
  it("drops its documents and keeps the ones another project still shows", () => {
    const own = s().open({ name: "own.md", path: "/a/own.md" });
    const shared = s().open({ name: "shared.md", path: "/a/shared.md" });
    s().enterProject(B);
    s().setActive(shared);
    expect(docsOnlyIn(s(), A).map((d) => d.id)).toEqual([own]);
    s().dropProject(A);
    expect(Object.keys(s().docs)).toEqual([shared]);
    expect(Object.keys(s().history)).toEqual([shared]);
    expect(paths(B)).toEqual(["/a/shared.md"]);
    expect(s().parked[A]).toBeUndefined();
  });
});

describe("saveAllDirty", () => {
  it("covers every project by default and only the named documents when asked", async () => {
    const a = s().open({ name: "x.md", path: "/a/x.md", raw: "" });
    s().setRaw(a, "a");
    s().enterProject(B);
    const b = s().open({ name: "y.md", path: "/b/y.md", raw: "" });
    s().setRaw(b, "b");
    expect((await s().saveAllDirty([b])).saved).toEqual(["/b/y.md"]);
    expect(s().docs[a].dirty).toBe(true);
    expect((await s().saveAllDirty()).saved).toEqual(["/a/x.md"]);
  });
});

describe("the project's own page", () => {
  it("shows over the tabs, which stay, and is left by the next file", () => {
    const { open, showHome } = useDocs.getState();
    const a = open({ name: "a.md" });
    const b = open({ name: "b.md" });
    showHome();
    expect(useDocs.getState()).toMatchObject({ active: null, order: [a, b] });
    useDocs.getState().close(b);
    expect(useDocs.getState()).toMatchObject({ active: null, order: [a] });
    useDocs.getState().setActive(a);
    expect(useDocs.getState().active).toBe(a);
  });
});
