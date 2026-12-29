/* Task lists: boxes in the preview that tick the file, and their marks in
   the source. */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, fireEvent } from "@testing-library/react";
import MarkdownIt from "markdown-it";
import { cmView, docOf, mount, openDoc, resetDocs } from "@editor/shared/text/testing";
import { useDocs } from "@store/documents";
import { CodeEditor } from "@editor/CodeEditor";
import { MarkdownEditor } from "./index";
import { renderBlocks, renderMd } from "./renderMd";

beforeEach(resetDocs);
afterEach(() => { vi.useRealTimers(); });

function dom(md: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = renderMd(md);
  return el;
}

/** The lists and quotes under `root` as an outline: boxes as ☐ and ☑. */
function outline(root: Element): string {
  const parts = [...root.childNodes].map((node) => {
    if (node instanceof Text) return node.data.replace(/\s+/g, " ");
    const el = node as Element;
    if (el.localName === "input") return el.hasAttribute("checked") ? "☑" : "☐";
    const start = el.getAttribute("start");
    return `<${el.localName}${start ? ` ${start}` : ""}>${outline(el)}</${el.localName}>`;
  });
  return parts.join("").replace(/([☐☑]) /g, "$1").replace(/ *(<\/?(?:li|ul|ol|p|blockquote|hr|h\d)[^>]*>) */g, "$1").trim();
}

const reader = new MarkdownIt("commonmark");
reader.core.ruler.before("inline", "boxes", ({ tokens }) => {
  tokens.forEach((t, i) => {
    if (tokens[i - 1]?.type !== "paragraph_open" || tokens[i - 2]?.type !== "list_item_open") return;
    t.content = t.content.replace(/^\[ \](\s+|$)/, "☐").replace(/^\[x\](\s+|$)/i, "☑");
  });
});
function asGfm(md: string): string {
  const el = document.createElement("div");
  el.innerHTML = reader.render(md);
  return outline(el);
}

describe("the preview", () => {
  it("shows a box in place of the brackets", () => {
    const el = dom("- [x] Cut\n- [ ] Paste **it**\n- plain\n");
    expect(outline(el)).toBe("<ul><li>☑Cut</li><li>☐Paste <strong>it</strong></li><li>plain</li></ul>");
    expect([...el.querySelectorAll("li")].map((li) => li.className)).toEqual(["task", "task", ""]);
  });

  it.each([
    ["a paragraph", "[x] a"],
    ["the middle of an item", "- a [x] b"],
    ["no space after it", "- [x]a"],
    ["an escaped mark", "- \\[x] a"],
    ["something else inside", "- [y] a"],
    ["a heading", "# [x] a"],
    ["code", "```\n- [x] a\n```"],
    ["the second paragraph of an item", "- a\n\n  [x] b"],
  ])("leaves brackets alone in %s", (_what, md) => {
    expect(dom(md).querySelector("input")).toBeNull();
    expect(dom(md).textContent).toContain("[");
  });

  it.each([
    ["nested lists", "- [ ] a\n  - [x] b\n    1. c\n    2. [ ] d\n  - e\n- f"],
    ["a list nested by four spaces", "- a\n    - [x] b\n- c"],
    ["a list nested by a tab", "- a\n\t- [x] b\n\t\t- c\n- d"],
    ["numbered lists", "3. [x] a\n4. b\n\n1) c"],
    ["an indented list", " - a\n - [ ] b"],
    ["items with blank lines between them", "- [ ] a\n\n- [x] b"],
    ["items with a blank line inside", "- [ ] a\n\n  more\n- b"],
    ["numbers that go on after a blank line", "1. a\n\n2. b\n\n3. c"],
    ["text that goes on below", "- [ ] a\n  b\nc\n- d"],
    ["a quote", "> - [x] a\n>   - [ ] b\n>\n> text\n> 1. [ ] c"],
    ["a quote in an item", "- a\n  > - [ ] b\n  > c\n- d"],
    ["an empty item", "- [ ]\n- [x]\n-\n- a"],
    ["a mark on a line of its own", "- [ ]\n  a"],
    ["another marker, which starts another list", "- a\n* b\n+ [ ] c"],
    ["a year in a paragraph", "It was in\n1984. I think"],
    ["code in an item", "- [ ] a\n  ```\n  - [ ] b\n  ```\n- c"],
    ["a rule", "- a\n\n* * *\n\n- - -"],
    ["a heading in an item", "- # h\n- [ ] # a\n- # [ ] b"],
  ])("reads %s as GFM does", (_what, md) => {
    expect(outline(dom(md))).toBe(asGfm(md));
  });

  it("reads random lists as GFM does", () => {
    let seed = 11;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const pick = (from: string[]) => from[next(from.length)];
    for (let i = 0; i < 3_000; i++) {
      const lines = Array.from({ length: 2 + next(8) }, () => {
        const indent = "  ".repeat(next(4));
        const text = pick(["a", "b **c**", "d"]);
        return pick([
          "", `${indent}${text}`, `${indent}- ${text}`, `${indent}- [ ] ${text}`, `${indent}+ [x] ${text}`,
          `${indent}1. ${text}`, `${indent}2. [X] ${text}`, `> - [ ] ${text}`, `> ${text}`,
        ]);
      });
      const md = lines.join("\n");
      // Of an item indented this far the reader makes code, GitHub text.
      if (/<pre>/.test(reader.render(md))) continue;
      expect(outline(dom(md)), JSON.stringify(md)).toBe(asGfm(md));
    }
  });

  it("ends for lists and quotes nested without end", () => {
    for (const mark of ["- ", "> ", "1. ", "* [ ] "]) expect(dom(`${mark.repeat(5_000)}x`).textContent).toContain("x");
    const steps = Array.from({ length: 2_000 }, (_, i) => `${"  ".repeat(i)}- a`).join("\n");
    expect(dom(steps).querySelectorAll("li").length).toBeGreaterThan(20);
  }, 5_000);
});

const pane = () => document.querySelector(".md-rendered")!;
const boxes = () => [...pane().querySelectorAll<HTMLInputElement>("input")];
const show = (raw: string) => {
  const id = openDoc({ name: "a.md", raw });
  mount(<MarkdownEditor docId={id} />);
  return id;
};
const click = (i: number) => fireEvent.click(boxes()[i]);
const states = () => boxes().map((box) => box.checked);

describe("a box in the preview", () => {
  it("says what it is for", () => {
    show("- [ ] Cut **the** film\n  - [x] second\n- [ ] ![](a.png)\n");
    expect(boxes().map((box) => box.getAttribute("aria-label"))).toEqual(["Cut the film", "second", "Task"]);
  });

  it.each([
    ["the second of two that say the same", "- [ ] a\n- [ ] a\n", 1, "- [ ] a\n- [x] a\n"],
    ["a ticked one", "- [x] a\n", 0, "- [ ] a\n"],
    ["one with a large X", "- [X] a\n", 0, "- [ ] a\n"],
    ["one in a quote", "text\n\n> q\n>\n> - [ ] a\n>   - [ ] b\n", 1, "text\n\n> q\n>\n> - [ ] a\n>   - [x] b\n"],
    ["a nested, numbered one after others", "# h\n\n1. [ ] a\n   1. x\n   2. [ ] a [ ] b\n\n- [ ] a\n", 1, "# h\n\n1. [ ] a\n   1. x\n   2. [x] a [ ] b\n\n- [ ] a\n"],
    ["one in a list in a list on one line", "- - [ ] a\n", 0, "- - [x] a\n"],
    ["one with odd line breaks", "\uFEFFa\r\n\r\n- [ ] a\n- [ ] b\r\n", 1, "\uFEFFa\r\n\r\n- [ ] a\n- [x] b\r\n"],
  ])("ticks %s in the file", (_what, raw, at, after) => {
    const id = show(raw);
    const was = states();
    click(at);
    expect(docOf(id).raw).toBe(after);
    expect(states()).toEqual(was.map((on, i) => (i === at ? !on : on)));
    act(() => useDocs.getState().undo(id));
    expect(docOf(id).raw).toBe(raw);
    expect(states()).toEqual(was);
  });

  it("is a step of undo of its own, next to typing and to other boxes", () => {
    const id = show("- [ ] a\n- [ ] b\n");
    act(() => cmView().dispatch({ changes: { from: 7, insert: "!" }, userEvent: "input.type" }));
    click(0);
    click(1);
    expect(docOf(id).raw).toBe("- [x] a!\n- [x] b\n");
    const back = () => { act(() => useDocs.getState().undo(id)); return docOf(id).raw; };
    expect([back(), back(), back()]).toEqual(["- [x] a!\n- [ ] b\n", "- [ ] a!\n- [ ] b\n", "- [ ] a\n- [ ] b\n"]);
  });

  it("stays the same box, so the keyboard stays on it", () => {
    show("- [ ] a\n- [ ] b\n");
    const box = boxes()[0];
    box.focus();
    click(0);
    expect(boxes()[0]).toBe(box);
    expect(document.activeElement).toBe(box);
    click(0);
    expect(box.checked).toBe(false);
  });

  it("answers the undo keys, since it has the focus after a click", () => {
    const id = show("- [ ] a\n- [ ] b\n");
    const press = (keys: object) => {
      fireEvent.keyDown(document.activeElement!, { ctrlKey: true, ...keys });
      return [docOf(id).raw, boxes().indexOf(document.activeElement as HTMLInputElement)];
    };
    boxes()[0].focus();
    click(0);
    boxes()[1].focus();
    click(1);
    expect(press({ key: "z" })).toEqual(["- [x] a\n- [ ] b\n", 1]);
    expect(press({ key: "z" })).toEqual(["- [ ] a\n- [ ] b\n", 1]);
    expect(press({ key: "Z", shiftKey: true })).toEqual(["- [x] a\n- [ ] b\n", 1]);
    expect(press({ key: "y" })).toEqual(["- [x] a\n- [x] b\n", 1]);
  });

  it("in a large file ticks the right line while the preview waits", () => {
    vi.useFakeTimers();
    const filler = `${"A line of text. ".repeat(100)}\n\n`.repeat(40);
    const id = show(`${filler}- [ ] a\n\nb\n\n- [ ] a\n- [ ] a\n`);
    act(() => { vi.advanceTimersByTime(2_000); });
    // Two in a row, and one after lines above it have moved.
    click(1);
    click(2);
    expect(docOf(id).raw.slice(filler.length)).toBe("- [ ] a\n\nb\n\n- [x] a\n- [x] a\n");
    act(() => cmView().dispatch({ changes: { from: 0, insert: "new\n\n" } }));
    click(0);
    expect(docOf(id).raw.slice(filler.length + 5)).toBe("- [x] a\n\nb\n\n- [x] a\n- [x] a\n");
  });

  it("changes nothing when its line is gone", () => {
    vi.useFakeTimers();
    const filler = `${"A line of text. ".repeat(100)}\n\n`.repeat(40);
    const id = show(`${filler}- [ ] a\n- [ ] b\n`);
    act(() => { vi.advanceTimersByTime(2_000); });
    act(() => cmView().dispatch({ changes: { from: filler.length, to: filler.length + 8 } }));
    const { raw } = docOf(id);
    click(0);
    expect(docOf(id).raw).toBe(raw);
    expect(boxes().map((b) => b.getAttribute("aria-label"))).toEqual(["b"]);
    expect(states()).toEqual([false]);
  });
});

describe("in the source", () => {
  it.each([["Markdown", MarkdownEditor], ["Code", CodeEditor]])("the marks are not links in the %s editor", (_name, Surface) => {
    mount(<Surface docId={openDoc({ name: "a.md", raw: "- [x] a\n- [ ] b\n1. [X] c\n> - [x] d\n\n- [x]\n\n[l](https://e.x)\n" })} />);
    const styleOf = (line: number, text: string) => {
      const spans = [...document.querySelectorAll(".cm-line")[line].querySelectorAll("span")];
      return spans.filter((s) => !s.querySelector("span") && s.textContent!.includes(text)).map((s) => s.className).join();
    };
    const link = styleOf(7, "l");
    expect(link).not.toBe("");
    for (const [line, text] of [[0, "[x]"], [1, "[ ]"], [2, "[X]"], [3, "[x]"], [5, "[x]"]] as const) {
      const mark = styleOf(line, text);
      expect(link.split(" ").some((c) => mark.split(" ").includes(c)), text).toBe(false);
    }
  });

  it("only the marker of a list item is coloured, and what is styled inside it", () => {
    const raw = "alpha **bold** `code` [link](https://e.x)\n\n- alpha **bold** `code` [link](https://e.x)\n  - alpha **bold**\n- [ ] alpha **bold**\n\n1. alpha **bold**\n";
    mount(<MarkdownEditor docId={openDoc({ name: "a.md", raw })} />);
    const classesOf = (line: number, text: string) => {
      const el = document.querySelectorAll(".cm-line")[line];
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) if (walk.currentNode.textContent!.includes(text)) break;
      const parent = walk.currentNode.parentElement!;
      return parent === el ? "" : parent.className;
    };
    expect(classesOf(0, "alpha")).toBe("");
    for (const line of [2, 3, 4, 6]) {
      expect(classesOf(line, "alpha"), `line ${line}`).toBe("");
      expect(classesOf(line, "bold")).toBe(classesOf(0, "bold"));
    }
    for (const text of ["code", "link"]) expect(classesOf(2, text)).toBe(classesOf(0, text));
    const marker = classesOf(2, "-");
    expect(marker).not.toBe("");
    // The marks of bold text are grey.
    expect(marker).not.toBe(classesOf(0, "**"));
    expect([classesOf(3, "-"), classesOf(4, "-"), classesOf(6, "1.")]).toEqual([marker, marker, marker]);
  });
});

it("knows the line each block starts on", () => {
  expect(renderBlocks("a\nb\n\n\n- c\n\n  d\n\n```\n\n```\ne").map((b) => b.line)).toEqual([0, 4, 8, 11]);
});
