/* Enter in a list, as the source of a Markdown file. */
import { beforeEach, expect, it } from "vitest";
import { act, fireEvent } from "@testing-library/react";
import { cmView, mount, openDoc, resetDocs } from "@editor/shared/text/testing";
import { MarkdownEditor } from "./index";

beforeEach(resetDocs);

const enterAtEnd = (raw: string) => {
  mount(<MarkdownEditor docId={openDoc({ name: "a.md", raw })} />);
  act(() => cmView().dispatch({ selection: { anchor: raw.length } }));
  act(() => { fireEvent.keyDown(cmView().contentDOM, { key: "Enter", keyCode: 13 }); });
  return cmView().state.doc.toString();
};

it.each([
  ["goes on with the list", "- one", "- one\n- "],
  ["counts on", "1. one", "1. one\n2. "],
  ["starts a new task that is not done", "- [x] one", "- [x] one\n- [ ] "],
  ["ends the list on an empty item", "- one\n- ", "- one\n"],
  ["goes back a level on an empty item", "- one\n  - two\n  - ", "- one\n  - two\n- "],
  ["ends a list on an empty task", "- [ ] one\n- [ ] ", "- [ ] one\n"],
  ["is a plain new line in a paragraph", "one", "one\n"],
])("%s", (_what, raw, after) => { expect(enterAtEnd(raw)).toBe(after); });
