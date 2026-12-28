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
const panel = () => document.querySelector(".cm-search");
const focused = () => (document.activeElement as HTMLInputElement | null)?.name;

describe.each([["Code", CodeEditor], ["Markdown", MarkdownEditor], ["HTML", HtmlPreview]])("%s", (_name, Surface) => {
  beforeEach(() => { mount(<Surface docId={openDoc({ raw: "one\ntwo\nthree" })} />); });

  it("finds with Ctrl+F and closes the panel with Escape", () => {
    press(cmView().contentDOM, "f", { ctrlKey: true });
    expect(focused()).toBe("search");
    press(document.activeElement!, "Escape");
    expect(panel()).toBeNull();
  });

  it("replaces with Ctrl+H, from the text or from the find field", () => {
    press(cmView().contentDOM, "h", { ctrlKey: true });
    expect(focused()).toBe("replace");
    press(document.activeElement!, "Escape");
    press(cmView().contentDOM, "f", { ctrlKey: true });
    press(document.activeElement!, "h", { ctrlKey: true });
    expect(focused()).toBe("replace");
  });

  it.each([["find", "search"], ["replace", "replace"]])("answers Edit > %s", (command, field) => {
    act(() => { window.dispatchEvent(new CustomEvent(`spark:edit:${command}`)); });
    expect(focused()).toBe(field);
  });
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
