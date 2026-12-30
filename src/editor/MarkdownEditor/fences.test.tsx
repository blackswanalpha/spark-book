/* Code between fences: coloured in the source and in the preview. */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act } from "@testing-library/react";
import { forceParsing } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { cmView, mount, openDoc, resetDocs } from "@editor/shared/text/testing";
import { codeHighlight } from "@editor/CodeEditor/highlightBridge";
import { fenceLanguage } from "@editor/CodeEditor/languages";
import { CodeEditor } from "@editor/CodeEditor";
import { MarkdownEditor } from "./index";

beforeEach(resetDocs);
afterEach(() => { vi.unstubAllGlobals(); });

const show = (raw: string) => mount(<MarkdownEditor docId={openDoc({ name: "a.md", raw })} />);
const KEYWORD = codeHighlight.style([tags.keyword])!;
/** The words under `root` that are coloured as keywords. */
const keywords = (root: Element) => [...root.querySelectorAll(`.${KEYWORD}`)].map((el) => el.textContent);
const pane = () => document.querySelector(".md-rendered")!;

describe("the language after a fence", () => {
  it.each([
    ["ts", "typescript"], ["TypeScript title=\"a.ts\"", "typescript"], ["js{1,3}", "javascript"], ["{.python .numbers}", "python"],
    ["c++", "cpp"], ["c#", "csharp"], ["golang", "go"], ["ruby", "ruby"], ["shell", "shell"], ["rust", "rust"],
  ])("%s is known", (info) => { expect(fenceLanguage(info)).not.toBeNull(); });

  it.each(["", "text", "constructor", "nonsense", "```"])("%j is plain text", (info) => { expect(fenceLanguage(info)).toBeNull(); });

  it("is made once", () => { expect(fenceLanguage("rb")).toBe(fenceLanguage("ruby")); });
});

describe("in the source", () => {
  it.each([["Markdown", MarkdownEditor], ["Code", CodeEditor]])("is coloured in the %s editor", (_name, Surface) => {
    mount(<Surface docId={openDoc({ name: "a.md", raw: "const x\n\n```ts\nconst y = 1;\n```\n\n```text\nconst z\n```\n" })} />);
    // The editor parses for 20 ms before it shows a file, and does the rest after.
    act(() => { forceParsing(cmView(), cmView().state.doc.length, 5000); });
    expect(keywords(cmView().contentDOM)).toEqual(["const"]);
  });

  it.each([["Markdown", MarkdownEditor], ["Code", CodeEditor]])("stays plain in a large file in the %s editor", (_name, Surface) => {
    mount(<Surface docId={openDoc({ name: "a.md", raw: "```ts\nconst y = 1;\n```\n\n" + "long line of prose\n".repeat(6_000) })} />);
    act(() => { forceParsing(cmView(), 30, 5000); });
    expect(cmView().contentDOM.querySelector(".cm-line span")).not.toBeNull();
    expect(keywords(cmView().contentDOM)).toEqual([]);
  });

  it("stays in the code font, whatever the language", () => {
    show("a `b`\n\n```ts\nx = 1\n```\n\n```\ny\n```\nend\n");
    const inFont = [...document.querySelectorAll(".md-code-line")].map((el) => el.textContent);
    expect(inFont).toEqual(["```ts", "x = 1", "```", "```", "y", "```"]);
  });
});

describe("in the preview", () => {
  it("is coloured, and says what the file says", () => {
    show("```ts\nconst a = '<b>&amp;</b>';\n\nlet b;\n```\n\n```ruby\ndef x\nend\n```\n\n```\nconst c\n```\n");
    const [ts, rb, plain] = pane().querySelectorAll("pre");
    expect(keywords(ts)).toEqual(["const", "let"]);
    expect(ts.textContent).toBe("const a = '<b>&amp;</b>';\n\nlet b;");
    expect(ts.querySelector("b")).toBeNull();
    expect(keywords(rb)).toEqual(["def", "end"]);
    expect(plain.innerHTML).toBe("<code>const c</code>");
  });

  it("is coloured again as it is typed", () => {
    show("```ts\nconst a = 1;\n```\n");
    act(() => cmView().dispatch({ changes: { from: 18, insert: "\nlet b;" } }));
    expect(keywords(pane())).toEqual(["const", "let"]);
  });

  it("in a long page waits until it comes near the pane", () => {
    vi.useFakeTimers();
    const seen: { el: Element; see: () => void }[] = [];
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private readonly tell: (entries: object[]) => void) {}
      // CodeMirror watches itself with one as well.
      observe(el: Element) { if (el.matches("pre")) seen.push({ el, see: () => this.tell([{ target: el, isIntersecting: true }]) }); }
      unobserve() {}
      disconnect() {}
    });
    show("```ts\nconst a = 1;\n```\n\n".repeat(6_000));
    act(() => { vi.advanceTimersByTime(3_000); });
    vi.useRealTimers();
    expect(pane().querySelectorAll("pre")).toHaveLength(6_000);
    const coloured = keywords(pane()).length;
    expect(coloured).toBeLessThan(6_000);
    expect(coloured + seen.length).toBe(6_000);
    act(() => seen[seen.length - 1].see());
    expect(keywords(pane().lastElementChild!)).toEqual(["const"]);
    expect(keywords(pane())).toHaveLength(coloured + 1);
  });
});
