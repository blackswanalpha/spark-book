/* Pictures and files brought into Markdown: pasted, dragged from the
   explorer, or dropped from the desktop. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, cleanup, waitFor } from "@testing-library/react";

type Drop = { payload: { type: string; paths: string[]; position: { x: number; y: number } } };
const host = vi.hoisted(() => ({
  drop: null as ((e: Drop) => void) | null,
  files: new Set<string>(),
  written: {} as Record<string, string>,
}));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async (f: (e: Drop) => void) => { host.drop = f; return () => { host.drop = null; }; } }),
}));
vi.mock("@bridge/commands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bridge/commands")>()),
  isTauri: true,
  mkdir: vi.fn(async () => {}),
  createFile: vi.fn(async (path: string) => {
    if (host.files.has(path)) throw { kind: "AlreadyExists", data: { path } };
    host.files.add(path);
  }),
  deletePath: vi.fn(async (path: string) => { host.files.delete(path); }),
  writeFileBase64: vi.fn(async (path: string, base64: string) => { host.written[path] = base64; }),
  readFileBase64: vi.fn(async () => "b3V0c2lkZQ=="),
  mediaAllow: vi.fn(async () => {}),
}));
vi.mock("@editor/Storyboard/frames", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@editor/Storyboard/frames")>()),
  clipboardPicture: vi.fn(async () => null),
}));
vi.mock("@shell/openDocument", () => ({ openPath: vi.fn(async () => ({ id: "x", mode: "markdown" })) }));

import { writeFileBase64 } from "@bridge/commands";
import { openPath } from "@shell/openDocument";
import { clipboardPicture } from "@editor/Storyboard/frames";
import { useExplorer } from "@store/explorer";
import { cmView, docOf, mount, openDoc, resetDocs } from "@editor/shared/text/testing";
import { MarkdownEditor } from "./index";

const toasts = vi.fn();
for (const kind of ["info", "error"]) window.addEventListener(`spark:toast:${kind}`, (e) => toasts((e as CustomEvent).detail.title));

beforeEach(() => {
  resetDocs();
  vi.clearAllMocks();
  host.files.clear();
  host.written = {};
  useExplorer.setState({ root: "/proj" });
});

const show = async (path: string | null = "/proj/docs/a.md", raw = "one two") => {
  const id = openDoc({ name: "a.md", path, raw });
  mount(<MarkdownEditor docId={id} />);
  await waitFor(() => expect(host.drop).not.toBeNull());
  return id;
};
const png = (name = "image.png") => new File(["hi"], name, { type: "image/png" });
const bring = (kind: "paste" | "drop", files: File[], text = "") => {
  const event = new Event(kind, { bubbles: true, cancelable: true });
  const data = { getData: (type: string) => (type === "text/plain" ? text : ""), files, types: [] };
  Object.assign(event, kind === "paste" ? { clipboardData: data } : { dataTransfer: data, clientX: 0, clientY: 0 });
  act(() => { cmView().contentDOM.dispatchEvent(event); });
};
const becomes = (id: string, raw: string) => waitFor(() => expect(docOf(id).raw).toBe(raw));

describe("a pasted picture", () => {
  it("is saved beside the document and shown where the caret was", async () => {
    const id = await show();
    act(() => cmView().dispatch({ selection: { anchor: 4, head: 7 } }));
    bring("paste", [png()]);
    await becomes(id, "one ![image](images/image.png)");
    expect(host.written).toEqual({ "/proj/docs/images/image.png": "aGk=" });
    act(() => cmView().dispatch({ selection: { anchor: 0 } }));
    bring("paste", [png()]);
    await becomes(id, "![image-2](images/image-2.png)one ![image](images/image.png)");
  });

  it("goes where the caret was even if the text grew while it was saved", async () => {
    const id = await show();
    act(() => cmView().dispatch({ selection: { anchor: 7 } }));
    bring("paste", [png()]);
    act(() => cmView().dispatch({ changes: { from: 0, insert: "zero " } }));
    await becomes(id, "zero one two![image](images/image.png)");
  });

  it("is asked for when the paste event has nothing in it", async () => {
    const id = await show();
    act(() => cmView().dispatch({ selection: { anchor: 0, head: 7 } }));
    bring("paste", []);
    await act(async () => {});
    expect(docOf(id).raw).toBe("one two");
    vi.mocked(clipboardPicture).mockResolvedValueOnce(png());
    bring("paste", []);
    await becomes(id, "![image](images/image.png)");
  });

  it("needs a folder to go to", async () => {
    const id = await show(null);
    bring("paste", [png()]);
    expect(toasts).toHaveBeenCalledWith("Save this document first");
    expect(docOf(id).raw).toBe("one two");
  });

  it("gives way to the text it was made from", async () => {
    const id = await show();
    bring("paste", [png()], "words");
    await becomes(id, "wordsone two");
    expect(writeFileBase64).not.toHaveBeenCalled();
  });

  it("is not lost without a word when its document leaves the screen first", async () => {
    let finish = () => {};
    vi.mocked(writeFileBase64).mockImplementationOnce(() => new Promise((done) => { finish = () => done({} as never); }));
    const id = await show();
    bring("paste", [png()]);
    await waitFor(() => expect(writeFileBase64).toHaveBeenCalled());
    cleanup();
    finish();
    await waitFor(() => expect(toasts).toHaveBeenCalledWith("The picture was saved but not added"));
    expect(docOf(id).raw).toBe("one two");
  });

  it("leaves an address without text to the editor", async () => {
    const id = await show();
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.assign(event, { clipboardData: { getData: (type: string) => (type === "text/uri-list" ? "https://e.x" : ""), files: [], types: [] } });
    act(() => { cmView().contentDOM.dispatchEvent(event); });
    expect(docOf(id).raw).toBe("https://e.xone two");
  });

  it("that cannot be saved is reported and leaves no empty file", async () => {
    vi.mocked(writeFileBase64).mockRejectedValueOnce({ kind: "Io", data: { message: "disk full" } });
    const id = await show();
    bring("paste", [png()]);
    await waitFor(() => expect(toasts).toHaveBeenCalledWith("Could not add the picture"));
    expect(docOf(id).raw).toBe("one two");
    expect(host.files.size).toBe(0);
  });
});

describe("a file dropped from the desktop", () => {
  const drop = (paths: string[], x = 0) => act(() => { host.drop!({ payload: { type: "drop", paths, position: { x, y: 0 } } }); });

  it.each([
    ["/proj/art/my shot (1).png", "![my shot (1)](../art/my%20shot%20%281%29.png)one two", {}],
    ["/home/me/shot.png", "![shot](images/shot.png)one two", { "/proj/docs/images/shot.png": "b3V0c2lkZQ==" }],
  ])("as the picture %s is linked", async (path, raw, written) => {
    const id = await show();
    drop([path]);
    await becomes(id, raw);
    expect(host.written).toEqual(written);
  });

  it("of any other kind is opened", async () => {
    const id = await show();
    drop(["/home/me/notes.txt"]);
    expect(openPath).toHaveBeenCalledWith("/home/me/notes.txt");
    expect(docOf(id).raw).toBe("one two");
  });

  it("elsewhere in the window is none of its business", async () => {
    await show();
    drop(["/home/me/notes.txt"], 5_000);
    expect(openPath).not.toHaveBeenCalled();
  });
});

it("a file dragged in from the explorer becomes a link to it", async () => {
  const id = await show();
  bring("drop", [], "/proj/other notes.md");
  await becomes(id, "[other notes.md](../other%20notes.md)one two");
});
