/* Find and replace in the rich surface, with the keys and the panel of
   the CodeMirror ones. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { docOf, mount, openDoc, resetDocs } from "@editor/shared/text/testing";

// The bubble menu's positioner, tippy.js, does not load under vitest.
vi.mock("@tiptap/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tiptap/react")>()),
  BubbleMenu: () => null,
}));
import { RichEditor } from "./index";

beforeEach(resetDocs);
// Selecting a field's text focuses it in a browser, but not in jsdom.
HTMLInputElement.prototype.select = function () { this.focus(); };
Element.prototype.scrollIntoView = () => {};

const page = () => document.querySelector<HTMLElement & { editor: Editor }>(".ProseMirror")!;
const show = (raw: string, name = "a.md") => {
  const id = openDoc({ name, path: `/proj/${name}`, raw, mode: "rich" });
  mount(<RichEditor docId={id} />);
  return id;
};
const press = (el: Element, key: string, init: KeyboardEventInit = {}) => act(() => { fireEvent.keyDown(el, { key, ...init }); });
const field = (name: "search" | "replace") => document.querySelector<HTMLInputElement>(`.find input[name=${name}]`);
const find = (text: string) => {
  press(page(), "f", { ctrlKey: true });
  act(() => { fireEvent.input(field("search")!, { target: { value: text } }); });
};
const replaceWith = (text: string) => act(() => { fireEvent.input(field("replace")!, { target: { value: text } }); });
const click = (name: string) => act(() => { fireEvent.click(screen.getByRole("button", { name })); });
const selected = () => {
  const { from, to } = page().editor.state.selection;
  return `${from}:${page().editor.state.doc.textBetween(from, to)}`;
};
const marked = () => [...document.querySelectorAll(".ProseMirror .cm-searchMatch")].map((el) => el.textContent);

describe("finding", () => {
  it("goes through the matches with Enter and Shift+Enter, around the ends", () => {
    const id = show("one two\n\ntwo\n");
    find("two");
    expect(document.activeElement).toBe(field("search"));
    expect(marked()).toEqual(["two", "two"]);
    const steps = [{}, {}, {}, { shiftKey: true }].map((init) => { press(field("search")!, "Enter", init); return selected(); });
    expect(steps).toEqual(["5:two", "10:two", "5:two", "10:two"]);
    expect(document.activeElement).toBe(field("search"));
    expect(docOf(id).dirty).toBe(false);
  });

  it.each([
    ["F3", {}], ["g", { ctrlKey: true }],
  ])("%s goes on from the page, and from the panel once it is closed", (key, init) => {
    show("two two two\n");
    find("two");
    press(page(), key, init);
    expect(selected()).toBe("1:two");
    press(field("search")!, "Escape");
    expect(field("search")).toBeNull();
    expect(document.activeElement).toBe(page());
    expect(marked()).toEqual([]);
    press(page(), key, init);
    expect(selected()).toBe("5:two");
    press(page(), key, { ...init, shiftKey: true });
    expect(selected()).toBe("1:two");
  });

  it("sees a word whose letters are styled apart, and none that two paragraphs make", () => {
    show("w**or**ld\n\nwor\n\nld\n");
    find("world");
    expect(marked().join("")).toBe("world");
  });

  it("tells capitals apart only when asked", () => {
    show("Two two\n");
    find("two");
    expect(marked()).toEqual(["Two", "two"]);
    act(() => { fireEvent.click(screen.getByRole("checkbox", { name: "Match case" })); });
    expect(marked()).toEqual(["two"]);
  });

  it("starts with the selected text", () => {
    show("one two\n\ntwo\n");
    act(() => { page().editor.commands.setTextSelection({ from: 5, to: 8 }); });
    press(page(), "f", { ctrlKey: true });
    expect(field("search")!.value).toBe("two");
    expect(marked()).toEqual(["two", "two"]);
  });

  it("answers Edit > Find and Edit > Replace, which needs something to find first", () => {
    show("one\n");
    const from = (command: string) => {
      act(() => { window.dispatchEvent(new CustomEvent(`spark:edit:${command}`)); });
      return (document.activeElement as HTMLInputElement).name;
    };
    expect([from("find"), from("replace")]).toEqual(["search", "search"]);
    press(field("search")!, "Tab");
    expect(document.activeElement).toBe(field("replace"));
    find("one");
    expect(from("replace")).toBe("replace");
    press(field("replace")!, "Escape");
    press(page(), "h", { ctrlKey: true });
    expect(document.activeElement).toBe(field("replace"));
  });

  it("follows the text as it changes", () => {
    show("two\n");
    find("two");
    act(() => { page().editor.commands.insertContentAt(4, " two"); });
    expect(marked()).toEqual(["two", "two"]);
  });
});

describe("replacing", () => {
  it("replaces the match it is on and goes to the next, keeping its style", () => {
    const id = show("one **two** [two](u)\n");
    find("two");
    press(field("search")!, "h", { ctrlKey: true });
    replaceWith("2");
    press(field("replace")!, "Enter");
    expect(docOf(id).raw).toBe("one **two** [two](u)\n");
    press(field("replace")!, "Enter");
    expect(docOf(id).raw).toBe("one **2** [two](u)\n");
    expect(selected()).toBe("7:two");
    click("Replace");
    expect(docOf(id).raw).toBe("one **2** [2](u)\n");
  });

  it("does not take its own replacement for the next match", () => {
    const id = show("a a\n");
    find("a");
    replaceWith("aa");
    for (let i = 0; i < 3; i++) click("Replace");
    expect(docOf(id).raw).toBe("aa aa\n");
  });

  it("replaces all in one step that undoes at once", () => {
    const id = show("two\n\n- two\n- x two\n\n```\ntwo\n```\n");
    find("two");
    replaceWith("");
    click("Replace all");
    expect(docOf(id).raw).not.toContain("two");
    expect(page().querySelectorAll("li")).toHaveLength(2);
    expect(page().querySelectorAll("pre")).toHaveLength(1);
    act(() => { page().editor.commands.undo(); });
    expect(docOf(id)).toMatchObject({ raw: "two\n\n- two\n- x two\n\n```\ntwo\n```\n", dirty: false });
  });

  it("does not turn an address into a link by itself", () => {
    const id = show("go home now\n");
    find("home");
    replaceWith("https://e.x");
    click("Replace all");
    expect(page().querySelector("a")).toBeNull();
    expect(docOf(id).raw).toContain("https://e.x");
  });
});

it("a read-only page can be searched but not changed", () => {
  const raw = '<!doctype html><html><head><style>p{}</style></head><body><p>one two</p></body></html>';
  const id = show(raw, "a.html");
  act(() => page().focus());
  expect(document.activeElement).toBe(page());
  press(page(), "h", { ctrlKey: true });
  expect(document.activeElement).toBe(field("search"));
  expect(field("replace")).toBeNull();
  act(() => { fireEvent.input(field("search")!, { target: { value: "two" } }); });
  press(field("search")!, "Enter");
  expect(marked()).toEqual(["two"]);
  press(field("search")!, "Escape");
  expect(document.activeElement).toBe(page());
  expect(docOf(id)).toMatchObject({ raw, dirty: false });
});
