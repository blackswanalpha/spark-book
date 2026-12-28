/* The rich surface as a view on the document in the store. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { useDocs } from "@store/documents";
import { docOf, mount, openDoc, resetDocs } from "@editor/shared/text/testing";

vi.mock("@shell/openDocument", () => ({ openPath: vi.fn(async () => ({ id: "x", mode: "markdown" })) }));
// The bubble menu's positioner, tippy.js, does not load under vitest.
vi.mock("@tiptap/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tiptap/react")>()),
  BubbleMenu: () => null,
}));
import { openPath } from "@shell/openDocument";
import { RichEditor } from "./index";

beforeEach(resetDocs);

const surface = () => document.querySelector<HTMLElement & { editor: Editor }>(".ProseMirror")!;
const editor = () => surface().editor;
const type = (text: string) => act(() => { editor().chain().insertContentAt(editor().state.doc.content.size - 1, text).run(); });
const show = (name: string, raw: string) => {
  const id = openDoc({ name, path: `/proj/${name}`, raw, mode: "rich" });
  mount(<RichEditor docId={id} />);
  return id;
};
const PAGE = `<!doctype html>\n<html><head><title>T</title><style>p{color:red}</style></head>\n<body><p class="lead">Hello</p></body></html>\n`;

describe("an HTML file", () => {
  it("rich text would strip is shown read-only", () => {
    const id = show("page.html", PAGE);
    expect(surface().textContent).toContain("Hello");
    expect(surface().getAttribute("contenteditable")).toBe("false");
    type("!");
    expect(docOf(id)).toMatchObject({ raw: PAGE, dirty: false });
    fireEvent.click(screen.getByRole("button", { name: /switch to html/i }));
    expect(docOf(id).mode).toBe("html");
  });

  it("that starts with text is shown, not blanked", () => {
    const id = show("note.html", "Hello <b>there</b>");
    expect(surface().textContent).toBe("Hello there");
    type("!");
    expect(docOf(id).raw).toBe("<p>Hello <strong>there!</strong></p>");
  });
});

it("an edit leaves the links around it as their author wrote them", () => {
  const links = '<a href="x.html">x</a> <a rel="nofollow" target="_self" href="y.html">y</a>';
  const id = show("note.html", `<p>${links} z</p>`);
  type("!");
  const after = new DOMParser().parseFromString(docOf(id).raw, "text/html");
  const attributes = [...after.querySelectorAll("a")].map((a) => Object.fromEntries([...a.attributes].map((t) => [t.name, t.value])));
  expect(attributes).toEqual([{ href: "x.html" }, { href: "y.html", rel: "nofollow", target: "_self" }]);
});

describe("changes made in the store", () => {
  it("reach the screen, and the next keystroke keeps them", () => {
    const id = show("a.md", "one\n");
    type(" two");
    expect(docOf(id).raw).toBe("one two\n");
    act(() => useDocs.getState().undo(id));
    expect(surface().textContent).toBe("one");
    type("!");
    expect(docOf(id).raw).toBe("one!\n");
  });

  it("do not count as edits, and are judged afresh", () => {
    const id = show("a.md", "one\n");
    act(() => {
      useDocs.getState().setRaw(id, "See https://e.x and\n\n![alt](a.png)\n");
      useDocs.getState().markClean(id);
    });
    expect(docOf(id)).toMatchObject({ raw: "See https://e.x and\n\n![alt](a.png)\n", dirty: false });
    expect(surface().getAttribute("contenteditable")).toBe("false");
    act(() => useDocs.getState().setRaw(id, "back\n"));
    expect(surface().getAttribute("contenteditable")).toBe("true");
    type("!");
    expect(docOf(id).raw).toBe("back!\n");
  });

  it("leave the caret where it was", () => {
    const id = show("a.md", "one two three\n");
    act(() => { editor().commands.setTextSelection(4); });
    act(() => useDocs.getState().setRaw(id, "one two\n"));
    expect(editor().state.selection.from).toBe(4);
  });
});

it("an edit keeps the file's line endings", () => {
  const id = show("a.md", "one\r\n\r\ntwo\r\n");
  type("!");
  expect(docOf(id).raw).toBe("one\r\n\r\ntwo!\r\n");
});

describe("undo after the surface has been away", () => {
  it("still undoes, including a step the file's text does not show", () => {
    const id = show("a.md", "one\n");
    type("!");
    act(() => { editor().chain().focus("end").splitBlock().run(); });
    expect(surface().querySelectorAll("p")).toHaveLength(2);
    cleanup();
    mount(<RichEditor docId={id} />);
    act(() => { editor().commands.undo(); });
    expect(surface().querySelectorAll("p")).toHaveLength(1);
    act(() => { editor().commands.undo(); });
    expect(docOf(id).raw).toBe("one\n");
  });

  it("starts afresh when another surface changed the text", () => {
    const id = show("a.md", "one\n");
    type("!");
    cleanup();
    useDocs.getState().setRaw(id, "two\n");
    mount(<RichEditor docId={id} />);
    expect(surface().textContent).toBe("two");
    expect(editor().can().undo()).toBe(false);
  });

  it("lets go of the editor once the document is closed", () => {
    const id = show("a.md", "one\n");
    const first = editor();
    act(() => useDocs.getState().close(id));
    expect(first.isDestroyed).toBe(false); // still on screen, leaving
    cleanup();
    expect(first.isDestroyed).toBe(true);

    const other = show("b.md", "one\n");
    const second = editor();
    cleanup();
    expect(second.isDestroyed).toBe(false);
    useDocs.getState().close(other);
    expect(second.isDestroyed).toBe(true);
  });
});

it("Remove link removes the link", () => {
  const id = show("a.md", "[text](https://e.x)\n");
  act(() => { editor().chain().setTextSelection(2).run(); });
  act(() => { window.dispatchEvent(new CustomEvent("spark:rich:format:link")); });
  expect(screen.getByPlaceholderText<HTMLInputElement>("https://…").value).toBe("https://e.x");
  fireEvent.click(screen.getByTitle("Remove link"));
  expect(docOf(id).raw).toBe("text\n");
});

it("a link in a read-only view opens its file instead of navigating the app", () => {
  show("page.html", `<div><p><a href="other.md">x</a></p></div>`);
  expect(fireEvent.click(surface().querySelector("a")!)).toBe(false);
  expect(openPath).toHaveBeenCalledWith("/proj/other.md");
});
