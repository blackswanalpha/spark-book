/* What a person reads off the toolbars of the text editors: icons that
   each mean one thing, and tooltips whose keys work. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, cleanup, fireEvent } from "@testing-library/react";
import type { Editor } from "@tiptap/core";

// The bubble menu's positioner, tippy.js, does not load under vitest.
vi.mock("@tiptap/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tiptap/react")>()),
  BubbleMenu: () => null,
}));
import { CodeEditor } from "@editor/CodeEditor";
import { HtmlPreview } from "@editor/HtmlPreview";
import { MarkdownEditor } from "@editor/MarkdownEditor";
import { RichEditor } from "@editor/RichEditor";
import { useSettings } from "@store/settings";
import { cmView, docOf, mount, openDoc, resetDocs } from "./testing";

beforeEach(resetDocs);

const bar = () => document.querySelector<HTMLElement>("[role=toolbar]")!;
const buttons = () => [...bar().querySelectorAll("button")];

describe.each([
  ["Code", CodeEditor, "a.ts"], ["Markdown", MarkdownEditor, "a.md"], ["Rich", RichEditor, "a.md"], ["HTML", HtmlPreview, "a.html"],
])("the %s toolbar", (_name, Surface, name) => {
  beforeEach(() => { mount(<Surface docId={openDoc({ name, raw: "one" })} />); });

  it("has an icon of its own for each thing it does", () => {
    const icons = buttons().flatMap((b) => [...b.querySelectorAll("svg")].map((svg) => svg.innerHTML));
    expect(icons.length).toBeGreaterThan(3);
    expect(icons).not.toContain("");
    expect(new Set(icons).size).toBe(icons.length);
  });

  it("puts separators only between buttons", () => {
    const kinds = [...bar().children].map((el) =>
      /divider/.test(el.className) ? "|" : el.matches("button") ? "b" : el.textContent ? "t" : " ").join("").replaceAll(" ", "");
    expect(kinds).toMatch(/^b+(\|b+)*t?$/);
  });

  it("names every button that shows only an icon, and Ctrl where there is no Command key", () => {
    for (const b of buttons()) if (!b.textContent) expect(b.title || b.getAttribute("aria-label")).toBeTruthy();
    expect(bar().innerHTML).not.toContain("⌘");
  });
});

describe("the word wrap button", () => {
  const button = () => bar().querySelector<HTMLElement>("[title='Word wrap']")!;
  const isOn = () => {
    const on = button().getAttribute("aria-pressed") === "true";
    expect(button().classList.contains("btn--secondary")).toBe(on);
    expect(cmView().contentDOM.classList.contains("cm-lineWrapping")).toBe(on);
    return on;
  };
  const setting = (wordWrap: boolean) => act(() => useSettings.getState().setEditor({ wordWrap }));

  it("shows whether lines wrap, whatever turned it on or off", () => {
    setting(true);
    const id = openDoc({ name: "a.ts", raw: "one" });
    mount(<CodeEditor docId={id} />);
    expect(isOn()).toBe(true);
    setting(false);
    expect(isOn()).toBe(false);
    act(() => { window.dispatchEvent(new CustomEvent("spark:view:toggleWordWrap")); });
    expect(isOn()).toBe(true);
    act(() => { fireEvent.click(button()); });
    expect(isOn()).toBe(false);
    // From here on this document no longer follows the setting.
    setting(true);
    expect(isOn()).toBe(false);
    cleanup();
    mount(<CodeEditor docId={id} />);
    expect(isOn()).toBe(false);
    cleanup();
    mount(<CodeEditor docId={openDoc({ name: "b.ts", raw: "two" })} />);
    expect(isOn()).toBe(true);
  });
});

// Markdown inside a list, where Ctrl+I used to select the whole item first.
describe.each([
  ["Markdown", MarkdownEditor, "- one two three\n"], ["Rich", RichEditor, "one two three\n"],
] as const)("the keys in the %s tooltips", (_name, Surface, raw) => {
  /** Selects "two" in a fresh document, acts, and says what came of it. */
  const outcome = (run: () => void) => {
    resetDocs();
    const id = openDoc({ name: "a.md", raw, mode: "markdown" });
    mount(<Surface docId={id} />);
    const page = document.querySelector<HTMLElement & { editor?: Editor }>(".ProseMirror");
    act(() => {
      if (page) page.editor!.commands.setTextSelection({ from: 5, to: 8 });
      else cmView().dispatch({ selection: { anchor: 6, head: 9 } });
    });
    act(run);
    const link = document.querySelector("input[placeholder^=http]");
    const said = `${docOf(id).raw}${link ? " asks for an address" : ""}`;
    cleanup();
    return said;
  };
  const press = (chord: string) => {
    const keys = chord.split("+");
    const key = keys.pop()!;
    fireEvent.keyDown(document.querySelector(".ProseMirror, .cm-content")!, {
      key: { "8": "*", "7": "&", ".": ">" }[key] ?? key.toLowerCase(),
      keyCode: key === "." ? 190 : key.charCodeAt(0),
      ctrlKey: true, shiftKey: keys.includes("Shift"),
    });
  };

  it("do what the button does", () => {
    mount(<Surface docId={openDoc({ name: "a.md", raw: "x" })} />);
    const named = buttons().flatMap((b, i) => {
      const chord = /Ctrl\+(?:Shift\+)?\S(?=[ )])/.exec(b.title)?.[0];
      return chord ? [{ i, chord, title: b.title }] : [];
    });
    expect(named.map((n) => n.title.split(" (")[0])).toEqual(["Bold", "Italic", "Inline code", "Link", "Bulleted list", "Numbered list", "Quote"]);
    for (const { i, chord, title } of named) {
      const pressed = outcome(() => press(chord));
      expect({ title, does: pressed }).toEqual({ title, does: outcome(() => fireEvent.click(buttons()[i])) });
      expect(`${title}: ${pressed}`).not.toBe(`${title}: ${raw}`);
    }
  });
});
