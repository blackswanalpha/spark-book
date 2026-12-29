/* What the three CodeMirror surfaces owe a document whichever one shows
   it: its line endings, its undo history, and the user's editor settings. */
import { describe, it, expect, beforeEach } from "vitest";
import { act, cleanup } from "@testing-library/react";
import { undo, redo } from "@codemirror/commands";
import { getIndentUnit } from "@codemirror/language";
import { CodeEditor } from "@editor/CodeEditor";
import { MarkdownEditor } from "@editor/MarkdownEditor";
import { HtmlPreview } from "@editor/HtmlPreview";
import { useDocs } from "@store/documents";
import { useSettings } from "@store/settings";
import { cmView, docOf, mount, openDoc, resetDocs } from "./testing";

beforeEach(() => {
  resetDocs();
  useSettings.getState().setEditor({ fontSize: 13.5, tabSize: 2, wordWrap: true, lineNumbers: true });
});

function type(text: string, at = cmView().state.doc.length): void {
  act(() => cmView().dispatch({ changes: { from: at, insert: text }, userEvent: "input.type" }));
}
const shown = () => cmView().state.doc.toString();

describe.each([
  ["Code", CodeEditor],
  ["Markdown", MarkdownEditor],
  ["HTML", HtmlPreview],
])("%s", (_name, Surface) => {
  const show = (raw: string, name = "a.txt") => {
    const id = openDoc({ name, raw });
    mount(<Surface docId={id} />);
    return id;
  };

  describe("line endings", () => {
    it.each(["a\r\nb\r\n", "a\r\nb\nc\rd\r\n", "a\nb\n"])("opening %j leaves it untouched", (raw) => {
      const id = show(raw);
      expect(docOf(id)).toMatchObject({ raw, dirty: false });
      expect(shown()).toBe(raw.replace(/\r\n?/g, "\n"));
    });

    it("types the file's own line break, and leaves the others as they were", () => {
      const id = show("a\r\nb\nc");
      type("x\ny");
      type("!", 1);
      expect(docOf(id).raw).toBe("a!\r\nb\ncx\r\ny");
    });

    it("remembers the line break when the last one is deleted", () => {
      const id = show("a\r\nb");
      act(() => cmView().dispatch({ changes: { from: 0, to: 3, insert: "z" } }));
      expect(docOf(id).raw).toBe("z");
      act(() => { undo(cmView()); });
      expect(docOf(id).raw).toBe("a\r\nb");
    });

    it("shows a change made in the store without writing it back", () => {
      const id = show("one\r\ntwo\r\nthree");
      act(() => cmView().dispatch({ selection: { anchor: shown().length } }));
      act(() => useDocs.getState().setRaw(id, "one\ntwo\r\n"));
      act(() => useDocs.getState().markClean(id));
      expect(shown()).toBe("one\ntwo\n");
      expect(docOf(id)).toMatchObject({ raw: "one\ntwo\r\n", dirty: false });
    });

    it("follows an undo made in the store", () => {
      const id = show("a\r\nb");
      type("c");
      act(() => useDocs.getState().undo(id));
      expect(shown()).toBe("a\nb");
      expect(docOf(id).raw).toBe("a\r\nb");
    });
  });

  describe("a byte order mark", () => {
    it("is kept, but is no part of the text", () => {
      const id = show("\uFEFF# a\r\nb");
      expect(shown()).toBe("# a\nb");
      type("x", 0);
      type("!");
      expect(docOf(id).raw).toBe("\uFEFFx# a\r\nb!");
      act(() => cmView().dispatch({ changes: { from: 0, to: shown().length } }));
      expect(docOf(id).raw).toBe("\uFEFF");
      act(() => useDocs.getState().setRaw(id, "\uFEFFnew"));
      expect(shown()).toBe("new");
    });
  });

  describe("Edit > Undo and Redo", () => {
    /** Whether the surface took the command, as the menu asks. */
    const menu = (what: "undo" | "redo", docId: string) => {
      let free = true;
      act(() => {
        free = window.dispatchEvent(new CustomEvent(`spark:surface:${what}`, { detail: { docId }, cancelable: true }));
      });
      return !free;
    };

    it("walk the same history as Ctrl+Z", () => {
      const id = show("a");
      type("b");
      act(() => cmView().dispatch({ selection: { anchor: 0 } }));
      type("c");
      act(() => { undo(cmView()); });
      expect(docOf(id).raw).toBe("ab");
      expect(menu("undo", id)).toBe(true);
      expect(docOf(id).raw).toBe("a");
      expect(menu("undo", id)).toBe(true);
      expect(docOf(id).raw).toBe("a");
      menu("redo", id);
      act(() => { redo(cmView()); });
      expect(docOf(id).raw).toBe("abc");
    });

    it("leave other documents alone", () => {
      const id = show("a");
      type("b");
      expect(menu("undo", "another")).toBe(false);
      expect(docOf(id).raw).toBe("ab");
    });
  });

  describe("undo after the surface has been away", () => {
    it("still undoes, and redoes", () => {
      const id = show("a\r\nb");
      type("c");
      cleanup();
      mount(<Surface docId={id} />);
      act(() => { undo(cmView()); });
      expect(docOf(id).raw).toBe("a\r\nb");
      act(() => { redo(cmView()); });
      expect(docOf(id).raw).toBe("a\r\nbc");
    });

    /** Another program rewrites the file while the tab is in the background. */
    const changeOnDisk = (id: string, raw: string) => {
      cleanup();
      useDocs.getState().setRaw(id, raw);
      useDocs.getState().markClean(id);
      mount(<Surface docId={id} />);
    };

    it("goes back past a change that came from the disk meanwhile", () => {
      const id = show("abc");
      type("d");
      changeOnDisk(id, "x\r\ny");
      expect(shown()).toBe("x\ny");
      expect(docOf(id)).toMatchObject({ raw: "x\r\ny", dirty: false });
      act(() => { undo(cmView()); });
      expect(docOf(id)).toMatchObject({ raw: "abcd", dirty: true });
      act(() => { undo(cmView()); });
      expect(docOf(id).raw).toBe("abc");
      act(() => { redo(cmView()); redo(cmView()); });
      expect(docOf(id)).toMatchObject({ raw: "x\r\ny", dirty: false });
    });

    it("keeps every step when only the line endings changed on disk", () => {
      const id = show("a\nb");
      type("c");
      changeOnDisk(id, "a\r\nbc");
      act(() => { undo(cmView()); });
      expect(docOf(id).raw).toBe("a\r\nb");
    });
  });

  describe("editor settings", () => {
    const lineNumbers = () => document.querySelector(".cm-lineNumbers");
    const wraps = () => cmView().contentDOM.classList.contains("cm-lineWrapping");

    it("apply when the surface opens", () => {
      useSettings.getState().setEditor({ tabSize: 7, lineNumbers: false, wordWrap: false });
      show("a");
      expect(cmView().state.tabSize).toBe(7);
      expect(getIndentUnit(cmView().state)).toBe(7);
      expect(lineNumbers()).toBeNull();
      expect(wraps()).toBe(false);
    });

    it("apply to an open surface, which keeps its history", () => {
      const id = show("a");
      type("b");
      expect(wraps()).toBe(true);
      expect(lineNumbers()).not.toBeNull();
      act(() => useSettings.getState().setEditor({ tabSize: 3, lineNumbers: false, wordWrap: false }));
      expect(cmView().state.tabSize).toBe(3);
      expect(lineNumbers()).toBeNull();
      expect(wraps()).toBe(false);
      act(() => { undo(cmView()); });
      expect(docOf(id).raw).toBe("a");
    });
  });
});

describe("undo history", () => {
  it("passes from one surface to another", () => {
    const id = openDoc({ raw: "a" });
    mount(<CodeEditor docId={id} />);
    type("b");
    cleanup();
    mount(<MarkdownEditor docId={id} />);
    act(() => { undo(cmView()); });
    expect(docOf(id).raw).toBe("a");
  });
});

describe.each([["Code", CodeEditor], ["Markdown", MarkdownEditor]])("Toggle Word Wrap in %s", (_name, Surface) => {
  const toggle = () => act(() => { window.dispatchEvent(new CustomEvent("spark:view:toggleWordWrap")); });
  const wraps = () => cmView().contentDOM.classList.contains("cm-lineWrapping");

  it.each([true, false])("flips what the setting (%j) chose, for this document only", (wordWrap) => {
    useSettings.getState().setEditor({ wordWrap });
    const id = openDoc({ raw: "a" });
    mount(<Surface docId={id} />);
    toggle();
    expect(wraps()).toBe(!wordWrap);
    cleanup();
    mount(<Surface docId={id} />);
    expect(wraps()).toBe(!wordWrap);
    cleanup();
    mount(<Surface docId={openDoc({ name: "b.txt", raw: "b" })} />);
    expect(wraps()).toBe(wordWrap);
  });
});
