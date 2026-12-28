/* Documents against a disk that other programs write to. */
import { describe, it, expect, beforeEach, vi } from "vitest";

const disk = vi.hoisted(() => new Map<string, string>());
vi.mock("@bridge/commands", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@bridge/commands")>();
  const read = async (p: string) => {
    const v = disk.get(p);
    if (v === undefined) throw { kind: "NotFound" };
    return v;
  };
  const write = async (path: string, contents: string) => {
    disk.set(path, contents);
    return { path, bytes: contents.length, mtime: "", device: 0, inode: 0 };
  };
  return {
    ...actual,
    readFile: vi.fn(read), readFileBase64: vi.fn(read), writeFile: vi.fn(write), writeFileBase64: vi.fn(write),
    recentsAdd: vi.fn(async (p: string) => [p]),
    saveFileDialog: vi.fn(async () => null),
  };
});

import { readFile, saveFileDialog, writeFile } from "@bridge/commands";
import { useDocs } from "./documents";
import { LOOSE_ID } from "./projectKey";

const s = () => useDocs.getState();
const open = (path: string, raw: string) => {
  disk.set(path, raw);
  return s().open({ name: path.slice(1), path, raw });
};

beforeEach(() => {
  disk.clear();
  useDocs.setState({ docs: {}, order: [], active: null, history: {}, project: LOOSE_ID, parked: {}, closed: [] });
  vi.clearAllMocks();
});

describe("dirty", () => {
  it("means different from what is saved, so undoing back to it is clean", async () => {
    const id = open("/a.md", "one");
    s().setRaw(id, "two");
    expect(s().docs[id].dirty).toBe(true);
    s().undo(id);
    expect(s().docs[id].dirty).toBe(false);
    s().redo(id);
    await s().saveDocument(id);
    s().undo(id);
    expect(s().docs[id]).toMatchObject({ raw: "one", dirty: true });
  });
});

describe("a file another program changed", () => {
  it("is taken in when nothing is unsaved, and can be undone", async () => {
    const id = open("/a.md", "one");
    disk.set("/a.md", "by an agent");
    await s().checkDisk([id]);
    expect(s().docs[id]).toMatchObject({ raw: "by an agent", dirty: false, conflict: false });
    s().undo(id);
    expect(s().docs[id]).toMatchObject({ raw: "one", dirty: true });
  });

  it("is flagged when there is unsaved text, which stays", async () => {
    const id = open("/a.md", "one");
    s().setRaw(id, "mine");
    disk.set("/a.md", "theirs");
    await s().checkDisk([id]);
    expect(s().docs[id]).toMatchObject({ raw: "mine", dirty: true, conflict: true });
  });

  it("stops being a conflict when it says the same as the editor again", async () => {
    const id = open("/a.md", "one");
    s().setRaw(id, "mine");
    disk.set("/a.md", "theirs");
    await s().checkDisk([id]);
    disk.set("/a.md", "mine");
    await s().checkDisk([id]);
    expect(s().docs[id]).toMatchObject({ dirty: false, conflict: false });
  });

  it("is not overwritten by a save until the user says so", async () => {
    const id = open("/a.md", "one");
    s().setRaw(id, "mine");
    disk.set("/a.md", "theirs");
    expect(await s().saveDocument(id)).toEqual({ ok: false, reason: "conflict" });
    expect(disk.get("/a.md")).toBe("theirs");
    expect(s().docs[id]).toMatchObject({ dirty: true, conflict: true });

    expect(await s().saveDocument(id, { overwrite: true })).toEqual({ ok: true, path: "/a.md" });
    expect(disk.get("/a.md")).toBe("mine");
    expect(s().docs[id]).toMatchObject({ dirty: false, conflict: false });
  });

  it("reload takes the version on disk", async () => {
    const id = open("/a.md", "one");
    s().setRaw(id, "mine");
    disk.set("/a.md", "theirs");
    expect(await s().revert(id)).toBeUndefined();
    expect(s().docs[id]).toMatchObject({ raw: "theirs", dirty: false, conflict: false });
  });

  it("saving puts back a file that was deleted", async () => {
    const id = open("/a.md", "one");
    s().setRaw(id, "two");
    disk.delete("/a.md");
    await s().checkDisk([id]);
    expect(s().docs[id].raw).toBe("two");
    expect(await s().saveDocument(id)).toEqual({ ok: true, path: "/a.md" });
    expect(disk.get("/a.md")).toBe("two");
  });

  it("a check that began before a save finished does not bring the old text back", async () => {
    const id = open("/a.md", "one");
    let answer!: (v: string) => void;
    vi.mocked(readFile).mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    const check = s().checkDisk([id]);
    s().setRaw(id, "two");
    await s().saveDocument(id);
    answer("one");
    await check;
    expect(s().docs[id]).toMatchObject({ raw: "two", dirty: false });
  });

  it("our own write is not a conflict with what was typed after it", async () => {
    const id = open("/a.md", "one");
    s().setRaw(id, "two");
    await s().saveDocument(id);
    s().setRaw(id, "two and a half");
    await s().checkDisk([id]);
    expect(s().docs[id]).toMatchObject({ raw: "two and a half", dirty: true, conflict: false });
  });
});

describe("Save As", () => {
  it("suggests the project's folder for a file that has never been saved", async () => {
    s().enterProject("/work");
    const id = s().open({ name: "Untitled.md", raw: "x" });
    await s().saveDocumentAs(id);
    expect(saveFileDialog).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: "/work/Untitled.md" }));
  });

  it("refuses a path that is open in another tab", async () => {
    open("/b.md", "b");
    const id = s().open({ name: "Untitled.md", raw: "x" });
    vi.mocked(saveFileDialog).mockResolvedValueOnce("/b.md");
    const r = await s().saveDocumentAs(id);
    expect(r).toMatchObject({ ok: false, reason: "error" });
    expect(writeFile).not.toHaveBeenCalled();
  });
});

describe("closed tabs", () => {
  it("are remembered per project, newest first, without untitled ones", () => {
    s().enterProject("/a");
    const one = s().open({ name: "1.md", path: "/a/1.md", raw: "" });
    const two = s().open({ name: "2.md", path: "/a/2.md", raw: "" });
    const none = s().open({ name: "Untitled.md", raw: "" });
    s().setCursor(two, { line: 4, col: 1 });
    for (const id of [one, two, none]) s().close(id);
    s().enterProject("/b");
    expect(s().takeClosed()).toBeUndefined();
    s().enterProject("/a");
    expect(s().takeClosed()).toMatchObject({ path: "/a/2.md", cursor: { line: 4, col: 1 } });
    expect(s().takeClosed()).toMatchObject({ path: "/a/1.md" });
    expect(s().takeClosed()).toBeUndefined();
  });
});

describe("tab order", () => {
  it("moves a tab to another place", () => {
    const ids = ["1", "2", "3"].map((n) => s().open({ name: n, path: `/${n}`, raw: "" }));
    s().moveTab(ids[2], 0);
    expect(s().order).toEqual([ids[2], ids[0], ids[1]]);
    expect(s().active).toBe(ids[2]);
  });
});
