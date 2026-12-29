/* Ctrl+A on text that is only shown takes that text and not the window. */
import { beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent } from "@testing-library/react";
import { MarkdownEditor } from "@editor/MarkdownEditor";
import { RichEditor } from "@editor/RichEditor";
import { cmView, mount, openDoc, resetDocs } from "@editor/shared/text/testing";

// The bubble menu's positioner, tippy.js, does not load under vitest.
vi.mock("@tiptap/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tiptap/react")>()),
  BubbleMenu: () => null,
}));

beforeEach(() => { resetDocs(); getSelection()!.removeAllRanges(); });

const TABLE = "Title\n\n| a |\n|---|\n| 1 |\n";
const page = () => document.querySelector(".ProseMirror")!;
const selected = () => { const s = getSelection()!; return s.rangeCount ? s.getRangeAt(0).cloneContents().textContent : ""; };
/** False when the browser is kept from selecting the window. */
const ctrlA = (on: Element) => fireEvent.keyDown(on, { key: "a", ctrlKey: true });

it("in a read-only rich page, whether it was clicked or only given the focus", () => {
  mount(<RichEditor docId={openDoc({ name: "a.md", raw: TABLE, mode: "rich" })} />);
  (page() as HTMLElement).focus();
  getSelection()!.removeAllRanges();
  expect(ctrlA(page())).toBe(false);
  expect(selected()).toBe(page().textContent);
  (document.activeElement as HTMLElement).blur();
  getSelection()!.collapse(document.querySelector(".rich-notice__text")!.firstChild, 2);
  expect(ctrlA(document.body)).toBe(false);
  expect(selected()).toBe(page().textContent);
});

it("in a read-only rich page from the menu", () => {
  mount(<RichEditor docId={openDoc({ name: "a.md", raw: TABLE, mode: "rich" })} />);
  act(() => { window.dispatchEvent(new CustomEvent("spark:selection:selectAll")); });
  expect(selected()).toBe(page().textContent);
});

it("leaves the find field of a read-only page its own text", () => {
  mount(<RichEditor docId={openDoc({ name: "a.md", raw: TABLE, mode: "rich" })} />);
  fireEvent.keyDown(page(), { key: "f", ctrlKey: true });
  const field = document.querySelector<HTMLInputElement>(".find input[name=search]")!;
  field.focus();
  expect(ctrlA(field)).toBe(true);
});

it("in the Markdown preview that was clicked, and not while the source has the focus", () => {
  mount(<MarkdownEditor docId={openDoc({ raw: "# Title\n\ntext" })} />);
  const preview = document.querySelector(".md-rendered")!;
  getSelection()!.collapse(preview.querySelector("p")!.firstChild, 1);
  expect(ctrlA(document.body)).toBe(false);
  expect(selected()).toBe(preview.textContent);
  cmView().focus();
  ctrlA(cmView().contentDOM);
  expect(cmView().state.selection.main).toMatchObject({ from: 0, to: 13 });
  expect(preview.contains(getSelection()!.anchorNode)).toBe(false);
});
