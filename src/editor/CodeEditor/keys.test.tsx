/* Shortcuts the menus advertise. Only CodeMirror hears these keys while
   the caret is in the text, so a surface that does not bind one leaves
   it dead. */
import { describe, it, expect, beforeEach } from "vitest";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { HtmlPreview } from "@editor/HtmlPreview";
import { MarkdownEditor } from "@editor/MarkdownEditor";
import { cmView, mount, openDoc, resetDocs } from "@editor/shared/text/testing";
import { CodeEditor } from "./index";

beforeEach(resetDocs);

// Selecting a field's text focuses it in a browser, but not in jsdom.
HTMLInputElement.prototype.select = function () { this.focus(); };

const press = (el: Element, key: string, init: KeyboardEventInit = {}) =>
  act(() => { fireEvent.keyDown(el, { key, keyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 27, ...init }); });
const panel = () => document.querySelector(".find");
const focused = () => (document.activeElement as HTMLInputElement | null)?.name;

describe.each([["Code", CodeEditor], ["Markdown", MarkdownEditor], ["HTML", HtmlPreview]])("%s", (_name, Surface) => {
  beforeEach(() => { mount(<Surface docId={openDoc({ raw: "one\ntwo\nthree" })} />); });

  it("finds with Ctrl+F and closes the panel with Escape", () => {
    press(cmView().contentDOM, "f", { ctrlKey: true });
    expect(focused()).toBe("search");
    press(document.activeElement!, "Escape");
    expect(panel()).toBeNull();
  });

  it("replaces with Ctrl+H, from the text or from the find field, once there is something to find", () => {
    const replace = () => { press(document.activeElement!, "h", { ctrlKey: true }); return focused(); };
    cmView().contentDOM.focus();
    expect(replace()).toBe("search");
    expect(replace()).toBe("search");
    act(() => { fireEvent.input(document.activeElement!, { target: { value: "two" } }); });
    expect(replace()).toBe("replace");
    press(document.activeElement!, "Escape");
    expect(replace()).toBe("replace");
  });

  it("goes from the find field to the replacement with Tab", () => {
    press(cmView().contentDOM, "h", { ctrlKey: true });
    press(document.activeElement!, "Tab", { keyCode: 9, shiftKey: true });
    expect(focused()).toBe("search");
    press(document.activeElement!, "Tab", { keyCode: 9 });
    expect(focused()).toBe("replace");
  });

  it("selects every match with Select all, for the next key to replace", () => {
    press(cmView().contentDOM, "f", { ctrlKey: true });
    act(() => { fireEvent.input(document.activeElement!, { target: { value: "t" } }); });
    act(() => { fireEvent.click(document.querySelector("[title='Select every match']")!); });
    expect(document.activeElement).toBe(cmView().contentDOM);
    act(() => cmView().dispatch(cmView().state.replaceSelection("T")));
    expect(cmView().state.doc.toString()).toBe("one\nTwo\nThree");
  });

  it("finds and replaces a backslash as it is written, unless it is a regular expression", () => {
    const type = (name: string, value: string) =>
      act(() => { fireEvent.input(document.querySelector(`.find input[name=${name}]`)!, { target: { value } }); });
    act(() => cmView().dispatch({ changes: { from: 0, to: 13, insert: String.raw`a\nb` }, selection: { anchor: 0, head: 4 } }));
    press(cmView().contentDOM, "f", { ctrlKey: true });
    const all = () => act(() => { fireEvent.click(document.querySelector("[title='Replace every match']")!); });
    type("replace", String.raw`C:\new`);
    all();
    expect(cmView().state.doc.toString()).toBe(String.raw`C:\new`);
    type("search", ":");
    type("replace", String.raw`\n`);
    act(() => { fireEvent.click(document.querySelector(".find input[name=regexp]")!); });
    all();
    expect(cmView().state.doc.toString()).toBe("C\n\\new");
  });

  it("answers Edit > Find and Edit > Replace", () => {
    const from = (command: string) => { act(() => { window.dispatchEvent(new CustomEvent(`spark:edit:${command}`)); }); return focused(); };
    expect([from("find"), from("replace")]).toEqual(["search", "search"]);
    press(document.activeElement!, "Escape");
    act(() => cmView().dispatch({ selection: { anchor: 0, head: 3 } }));
    expect(from("replace")).toBe("replace");
    expect(document.querySelector<HTMLInputElement>(".find input[name=search]")!.value).toBe("one");
  });
});

it.each([["Code", CodeEditor], ["Markdown", MarkdownEditor]])("%s has the caret in its place as soon as it is given the focus", (_name, Surface) => {
  mount(<Surface docId={openDoc({ raw: "one\ntwo\nthree" })} />);
  act(() => cmView().dispatch({ selection: { anchor: 6 } }));
  // Read during the event. A browser leaves a caret that is in the page by
  // then alone, and jsdom moves it all the same.
  let caret: unknown;
  cmView().contentDOM.addEventListener("focus", () => { caret = [getSelection()!.anchorNode?.textContent, getSelection()!.anchorOffset]; });
  cmView().contentDOM.focus();
  expect(caret).toEqual(["two", 2]);
});

describe("Go to Line", () => {
  const field = () => document.querySelector<HTMLInputElement>(".code-editor__goto input");
  beforeEach(() => { mount(<CodeEditor docId={openDoc({ raw: "one\ntwo\nthree" })} />); });

  it.each([
    ["Ctrl+G", () => press(cmView().contentDOM, "g", { ctrlKey: true })],
    ["the menu", () => act(() => { window.dispatchEvent(new CustomEvent("spark:code:gotoLine")); })],
  ])("from %s takes a number straight away and moves the caret", async (_how, open) => {
    open();
    expect(panel()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(field()));
    fireEvent.change(field()!, { target: { value: "2" } });
    press(field()!, "Enter", { keyCode: 13 });
    expect(cmView().state.selection.main.head).toBe(4);
    expect(field()).toBeNull();
  });
});
