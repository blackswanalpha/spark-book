/* Task lists in the rich surface: shown as boxes, ticked by a click, and
   edited with the keys any list has. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, fireEvent } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { useDocs } from "@store/documents";
import { docOf, mount, openDoc, resetDocs } from "@editor/shared/text/testing";

// The bubble menu's positioner, tippy.js, does not load under vitest.
vi.mock("@tiptap/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tiptap/react")>()),
  BubbleMenu: () => null,
}));
import { RichEditor } from "./index";

beforeEach(resetDocs);

const page = () => document.querySelector<HTMLElement & { editor: Editor }>(".ProseMirror")!;
const editor = () => page().editor;
const boxes = () => [...page().querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
const states = () => boxes().map((box) => (box.checked ? "x" : " ")).join("");
const show = (raw: string, name = "a.md") => {
  const id = openDoc({ name, path: `/proj/${name}`, raw, mode: "rich" });
  mount(<RichEditor docId={id} />);
  return id;
};
/** Puts the caret `offset` characters into the paragraph that says `text`. */
const caret = (text: string, offset: number) => act(() => {
  let at = -1;
  editor().state.doc.descendants((node, pos) => { if (node.isTextblock && node.textContent === text && at < 0) at = pos + 1 + offset; });
  editor().commands.setTextSelection(at);
});
const press = (key: string) => fireEvent.keyDown(page(), { key, keyCode: { Enter: 13, Backspace: 8, Tab: 9 }[key] });
const type = (text: string) => act(() => { editor().view.dispatch(editor().state.tr.insertText(text)); });

const LIST = "- [ ] one\n- [x] two\n- three\n";

it("a task list can be edited, and opening it changes nothing", () => {
  const id = show(LIST);
  expect(page().getAttribute("contenteditable")).toBe("true");
  expect(states()).toBe(" x");
  expect(boxes().map((box) => box.getAttribute("aria-label"))).toEqual(["one", "two"]);
  // Or the left arrow puts the caret beside the box, where typing is lost.
  for (const box of boxes()) expect(box.parentElement!.getAttribute("contenteditable")).toBe("false");
  expect(document.querySelector(".rich-notice")).toBeNull();
  expect(docOf(id)).toMatchObject({ raw: LIST, dirty: false });
});

describe("a click on a box", () => {
  it("ticks it, as one step to undo", () => {
    const id = show(LIST);
    caret("one", 3);
    type("!");
    fireEvent.click(boxes()[0]);
    expect(docOf(id).raw).toBe("- [x] one!\n- [x] two\n- three\n");
    expect(states()).toBe("xx");
    fireEvent.click(boxes()[1]);
    expect(docOf(id).raw).toBe("- [x] one!\n- [ ] two\n- three\n");
    const back = () => { act(() => useDocs.getState().undo(id)); return `${states()} ${docOf(id).raw}`; };
    expect(back()).toBe("xx - [x] one!\n- [x] two\n- three\n");
    expect(back()).toBe(" x - [ ] one!\n- [x] two\n- three\n");
    expect(back()).toBe(` x ${LIST}`);
  });

  it("with the mouse gives the page the focus, so that the undo key has somewhere to go", () => {
    show(LIST);
    expect(document.activeElement).toBe(document.body);
    fireEvent.mouseDown(boxes()[0]);
    expect(document.activeElement).toBe(page());
  });

  it("can be undone from the box, when that has the focus", () => {
    const id = show(LIST);
    const box = boxes()[0];
    const press = (keys: object) => { fireEvent.keyDown(box, { ctrlKey: true, ...keys }); return docOf(id).raw; };
    box.focus();
    fireEvent.click(box);
    expect(docOf(id).raw).toBe("- [x] one\n- [x] two\n- three\n");
    expect(press({ key: "z", keyCode: 90 })).toBe(LIST);
    expect(press({ key: "y", keyCode: 89 })).toBe("- [x] one\n- [x] two\n- three\n");
    expect(boxes()[0]).toBe(box);
    expect(document.activeElement).toBe(box);
  });

  it("does nothing in a file that is read-only here", () => {
    const raw = "![p](a.png)\n\n- [ ] one\n- [x] two\n";
    const id = show(raw);
    expect(page().getAttribute("contenteditable")).toBe("false");
    expect(states()).toBe(" x");
    fireEvent.click(boxes()[0]);
    fireEvent.click(boxes()[1]);
    expect(states()).toBe(" x");
    expect(docOf(id)).toMatchObject({ raw, dirty: false });
  });
});

describe("Enter", () => {
  it.each([
    ["gives the next task, not ticked", "two", 3, "- [ ] one\n- [x] two\n- [ ] new\n- three\n"],
    ["splits a task, and what moves down is still to do", "two", 1, "- [ ] one\n- [x] t\n- [ ] newwo\n- three\n"],
    ["at the start makes room above, and leaves the tick with its text", "two", 0, "- [ ] one\n- [ ]\n- [x] newtwo\n- three\n"],
    ["after a plain item gives a plain one", "three", 5, "- [ ] one\n- [x] two\n- three\n- new\n"],
  ])("%s", (_what, text, offset, after) => {
    const id = show(LIST);
    caret(text, offset);
    press("Enter");
    type("new");
    expect(docOf(id).raw).toBe(after);
  });

  it("on an empty task leaves the list", () => {
    const id = show("- [ ] one\n- [ ]\n");
    caret("", 0);
    press("Enter");
    type("text");
    expect(docOf(id).raw).toBe("- [ ] one\n\ntext\n");
  });

  it("on an empty task inside a task gives the outer list its next one", () => {
    const id = show("- [x] one\n  - [ ] two\n  - [ ]\n");
    caret("", 0);
    press("Enter");
    type("three");
    expect(docOf(id).raw).toBe("- [x] one\n  - [ ] two\n- [ ] three\n");
  });
});

it("Backspace at the start makes a plain item of it, and then does what it does in any list", () => {
  const id = show(LIST);
  caret("two", 0);
  press("Backspace");
  expect(docOf(id).raw).toBe("- [ ] one\n- two\n- three\n");
  expect(states()).toBe(" ");
  act(() => useDocs.getState().undo(id));
  expect(docOf(id).raw).toBe(LIST);
});

it("Backspace further on deletes nothing but text", () => {
  show(LIST);
  caret("two", 2);
  expect(press("Backspace")).toBe(true); // left to the browser
  expect(states()).toBe(" x");
});

it("Tab puts a task under the one above", () => {
  const id = show(LIST);
  caret("two", 0);
  press("Tab");
  expect(docOf(id).raw).toBe("- [ ] one\n  - [x] two\n- three\n");
});

describe("what is copied", () => {
  const copied = () => {
    act(() => { editor().commands.selectAll(); });
    return editor().view.serializeForClipboard(editor().state.selection.content()).dom.innerHTML;
  };
  const paste = (html: string) => act(() => { editor().view.pasteHTML(html, new Event("paste") as ClipboardEvent); });

  it("comes back with its boxes", () => {
    show(LIST);
    const html = copied();
    resetDocs();
    const id = show("");
    paste(html);
    expect(docOf(id).raw.trim()).toBe(LIST.trim());
  });

  it("from a web page brings its boxes too", () => {
    const id = show("");
    paste('<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" disabled checked> a</li><li><p><input type="checkbox"> b</p></li><li>c <input type="checkbox"></li></ul>');
    expect(docOf(id).raw.trim()).toBe("- [x] a\n- [ ] b\n- c");
  });

  it("puts no boxes into an HTML file, which would be read-only from then on", () => {
    show(LIST);
    const html = copied();
    resetDocs();
    const id = show("<p>x</p>", "a.html");
    paste(html);
    expect(docOf(id).raw).toContain("two");
    expect(docOf(id).raw).not.toMatch(/input|div|checked/);
  });
});
