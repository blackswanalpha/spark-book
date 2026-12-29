import { it, expect, beforeEach } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { cmView, docOf, mount, openDoc, resetDocs } from "@editor/shared/text/testing";
import { MarkdownEditor } from "./index";

beforeEach(resetDocs);

it.each([
  [/^Heading 1/, "one\ntwo words", "one\n# two words"],
  [/^Heading 2/, "one\n# two words", "one\n## two words"],
  [/^Heading 2/, "one\n## two words", "one\ntwo words"],
  [/^Bulleted list/, "one\ntwo words", "one\n- two words"],
  [/^Numbered list/, "one\ntwo words", "one\n1. two words"],
  [/^Quote/, "one\ntwo words", "one\n> two words"],
])("%s marks the line the caret is in", (title, before, after) => {
  const id = openDoc({ name: "a.md", raw: before });
  mount(<MarkdownEditor docId={id} />);
  act(() => cmView().dispatch({ selection: { anchor: before.length - 5 } }));
  fireEvent.click(screen.getByTitle(title));
  expect(docOf(id).raw).toBe(after);
  expect(cmView().state.sliceDoc(cmView().state.selection.main.head)).toBe("words");
});

it("leaves the counts to the status bar", () => {
  mount(<MarkdownEditor docId={openDoc({ name: "a.md", raw: "one two" })} />);
  expect(document.querySelector(".md-editor__toolbar")!.textContent).toBe("Hide preview");
});
