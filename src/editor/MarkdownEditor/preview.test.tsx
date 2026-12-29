/* The preview beside the Markdown source: it follows the text, touches
   only what changed, and shows the pictures that lie next to the file. */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";

const host = vi.hoisted(() => ({ isTauri: false, read: vi.fn(async (_path: string) => "aGk="), render: vi.fn() }));
vi.mock("@bridge/commands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bridge/commands")>()),
  get isTauri() { return host.isTauri; },
  mediaAllow: vi.fn(async () => {}),
  readFileBase64: host.read,
}));
vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (path: string) => `asset://${path}` }));
vi.mock("./renderMd", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./renderMd")>();
  return { ...actual, render: (...args: Parameters<typeof actual.render>) => { host.render(); return actual.render(...args); } };
});

import { cmView, mount, openDoc, resetDocs } from "@editor/shared/text/testing";
import { MarkdownEditor } from "./index";
import { render, renderBlocks } from "./renderMd";

URL.createObjectURL = vi.fn(() => "blob:picture");
URL.revokeObjectURL = vi.fn();

beforeEach(() => { resetDocs(); vi.clearAllMocks(); host.isTauri = false; });
afterEach(() => { vi.useRealTimers(); });

const show = (raw: string, path: string | null = "/proj/docs/a.md") =>
  mount(<MarkdownEditor docId={openDoc({ name: "a.md", path, raw })} />);
const pane = () => document.querySelector(".md-rendered")!;
const edit = (at: number, insert: string, to = at) => act(() => cmView().dispatch({ changes: { from: at, to, insert } }));

describe("an edit", () => {
  it("replaces the blocks it changed and no others", () => {
    show("# one\n\ntwo\n\nthree\n\nfour\n");
    const [one, , three, four] = pane().children;
    edit(7, "more\n\n");
    expect([...pane().children].map((el) => el.outerHTML)).toEqual(
      ["<h1>one</h1>", "<p>more</p>", "<p>two</p>", "<p>three</p>", "<p>four</p>"]);
    expect([pane().children[0], pane().children[3], pane().children[4]]).toEqual([one, three, four]);
    edit(0, "", cmView().state.doc.length);
    expect(pane().children).toHaveLength(0);
  });

  it("in a large file is shown once the typing pauses", () => {
    vi.useFakeTimers();
    show(`${"A line of text. ".repeat(100)}\n\n`.repeat(40));
    expect(host.render).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(host.render).toHaveBeenCalledTimes(1);
    const last = pane().lastElementChild;
    for (const key of ["x", "y", "z"]) {
      edit(0, key);
      act(() => { vi.advanceTimersByTime(30); });
    }
    expect(host.render).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(host.render).toHaveBeenCalledTimes(2);
    expect(pane().firstElementChild!.textContent).toMatch(/^zyxA line/);
    expect(pane().lastElementChild).toBe(last);
  });
});

const parts = ["**a", "[x](y)", "b**", "`", "~~", "*", "- i", "- [x] t", "  - n", "1. n", "> q", "# h", "```", "\n", "\n\n", "  \n", "<p>", "</p>", "![i](j.png)", "---", "|", "| a | b |", "\n|-|-|\n", "<!--", "-->", "_", "__", "<br>", "https://e.x", "\\", "    ", "[x]: y", "==="];
const dice = (seed: number) => () => (seed = (seed * 48271) % 2147483647);

it("is one element for each block, whatever the text", () => {
  const next = dice(7);
  for (let i = 0; i < 2_000; i++) {
    const md = Array.from({ length: 1 + (next() % 12) }, () => parts[next() % parts.length]).join(next() % 2 ? " " : "");
    const blocks = renderBlocks(md);
    const box = document.createElement("div");
    box.innerHTML = blocks.map((b) => b.html).join("");
    expect(box.children.length, JSON.stringify(md)).toBe(blocks.length);
  }
});

it("after an edit is what the whole text gives", () => {
  const next = dice(11);
  const piece = (n: number) => Array.from({ length: next() % n }, () => parts[next() % parts.length] + ["", " ", "\n", "\n\n"][next() % 4]).join("");
  for (let i = 0; i < 400; i++) {
    let md = (i % 5 ? "" : "---\na: b\n---\n") + piece(40);
    let page = render(md);
    for (let edits = 0; edits < 8; edits++) {
      const at = next() % (md.length + 1);
      const edited = md.slice(0, at) + piece(4) + md.slice(at + (next() % 3 ? 0 : next() % 12));
      page = render(edited, page);
      expect(page.blocks, JSON.stringify([md, edited])).toEqual(renderBlocks(edited));
      md = edited;
    }
  }
});

describe("pictures", () => {
  const img = () => pane().querySelector("img")!;

  it("come from beside the document", async () => {
    show("![shot](images/my%20shot.png)");
    await waitFor(() => expect(img().getAttribute("src")).toBe("blob:picture"));
    expect(host.read).toHaveBeenCalledWith("/proj/docs/images/my shot.png");
  });

  it("that are missing show their description, not a page of the app", async () => {
    host.read.mockRejectedValueOnce({ kind: "NotFound" });
    show("![shot](gone.png)");
    await act(async () => {});
    expect(img().hasAttribute("src")).toBe(false);
    expect(img().alt).toBe("shot");
  });

  it("on the web keep their address, and files that are no picture are not read", () => {
    show("![a](https://e.x/a.png)\n\n![b](/etc/passwd)");
    expect(img().getAttribute("src")).toBe("https://e.x/a.png");
    expect(host.read).not.toHaveBeenCalled();
  });

  it("are streamed by the host, or read whole when the engine refuses that", async () => {
    host.isTauri = true;
    show("![shot](a.png)");
    await waitFor(() => expect(img().getAttribute("src")).toMatch(/^asset:\/\/\/proj\/docs\/a\.png\?t=\d+$/));
    expect(host.read).not.toHaveBeenCalled();
    fireEvent.error(img());
    await waitFor(() => expect(img().getAttribute("src")).toBe("blob:picture"));
    fireEvent.error(img());
    await act(async () => {});
    expect(host.read).toHaveBeenCalledTimes(1);
  });

  it("are looked up again when the document is, since they may have changed", async () => {
    host.isTauri = true;
    const now = vi.spyOn(Date, "now").mockReturnValue(1);
    const id = openDoc({ name: "a.md", path: "/proj/docs/a.md", raw: "![shot](a.png)" });
    mount(<MarkdownEditor docId={id} />);
    await waitFor(() => expect(img().getAttribute("src")).toContain("?t=1"));
    cleanup();
    now.mockReturnValue(2);
    mount(<MarkdownEditor docId={id} />);
    await waitFor(() => expect(img().getAttribute("src")).toContain("?t=2"));
    now.mockRestore();
  });
});
