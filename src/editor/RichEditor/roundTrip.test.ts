/* Markdown through the rich surface with one edit in it: every block the
   edit did not touch must say what it said before. Judged by markdown-it's
   own rendering, so a loss the editor's schema cannot see still counts. */
import { describe, it, expect, vi } from "vitest";
import MarkdownIt from "markdown-it";
import { getSchema } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import { MarkdownSerializerState } from "@tiptap/pm/markdown";
import { EditorState } from "@tiptap/pm/state";
import { loadMarkdown } from "./markdown";
import { EXTENSIONS } from "./session";
import { toMarkdown } from "./toMarkdown";

const schema = getSchema(EXTENSIONS);
const judge = new MarkdownIt("commonmark", { html: true }).enable(["strikethrough", "table"]);
// To plain Markdown "[x]" and "\[x\]" look the same, and only one is a task.
judge.core.ruler.before("inline", "boxes", ({ tokens }) => {
  tokens.forEach((t, i) => {
    if (tokens[i - 1]?.type !== "paragraph_open" || tokens[i - 2]?.type !== "list_item_open") return;
    t.content = t.content.replace(/^\[ \](\s+|$)/, "\u2610").replace(/^\[x\](\s+|$)/i, "\u2611");
  });
});

/** Rendered HTML with each run of text wrapped in its marks in one fixed
    order, since "~~**a**~~" and "**~~a~~**" look the same. */
function settled(html: string): string {
  const inline = new Set(["EM", "STRONG", "S", "A", "CODE"]);
  const page = new DOMParser().parseFromString(html, "text/html");
  const write = (node: Node, marks: string[]): string => {
    if (node instanceof Text) return node.data.split("").map((c) => `${[...new Set(marks)].sort().join("")}|${c}`).join("\n");
    const el = node as Element;
    const inside = (now: string[]) => [...el.childNodes].map((child) => write(child, now)).join("\n");
    const tag = (el.cloneNode() as Element).outerHTML.replace(/<\/.*/, "");
    return inline.has(el.tagName) ? inside([...marks, tag]) : `${tag}\n${inside(marks)}\n</${el.localName}>`;
  };
  return [...page.body.childNodes].map((child) => write(child, [])).join("\n");
}

/** Each top-level block of `md`: what it shows, and its own lines. */
function blocksOf(md: string): { html: string; source: string }[] {
  const env = {};
  const tokens = judge.parse(md, env);
  const lines = md.split("\n");
  const blocks: { html: string; source: string }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const from = i;
    if (tokens[i].nesting === 1) while (!(tokens[i].nesting === -1 && tokens[i].level === 0)) i++;
    const html = judge.renderer.render(tokens.slice(from, i + 1), judge.options, env);
    const [first, last] = tokens[from].map!;
    blocks.push({
      // A line break inside a paragraph or a heading is shown as a space.
      html: settled(/^<pre/.test(html) ? html : html.replace(/\s+/g, " ")),
      source: lines.slice(first, last).join("\n").trimEnd(),
    });
  }
  return blocks;
}

const parse = (md: string): PMNode => {
  const load = loadMarkdown(md, EXTENSIONS);
  expect(load.readOnlyReason, md).toBeNull();
  return PMNode.fromJSON(schema, load.content as object);
};

/** Type into block `at`, at the end of its first run of text. */
function editBlock(doc: PMNode, at: number): PMNode {
  let pos = 0;
  for (let i = 0; i < at; i++) pos += doc.child(i).nodeSize;
  let end = -1;
  doc.nodesBetween(pos, pos + doc.child(at).nodeSize, (node, p) => {
    if (end < 0 && node.isTextblock) end = p + 1 + node.content.size;
    return end < 0;
  });
  if (end < 0) return doc;
  return EditorState.create({ doc }).tr.insertText("Edited", end).doc;
}

describe("a block nobody edited", () => {
  it.each([
    ["a code link", "[`code`](https://e.x)"],
    ["bold code", "**`x`** y"],
    ["italic code", "*`x`* y"],
    ["struck code", "~~`x`~~ y"],
    ["bold code in a link", "[**`x`**](https://e.x) y"],
    ["code beside other text in one link", "[see `x` now](https://e.x)"],
    ["bold with code inside", "**a `b` c** d"],
    ["a bold link", "Read **[the docs](https://e.x)** now"],
    ["bold from a link into the text", "**[the docs](https://e.x) say** so"],
    ["bold from the text into a link", "**see [the docs](https://e.x)** now"],
    ["a bold address", "**<https://e.x>**"],
    ["marks that nest both ways", "***a** b* and **c *d***"],
    ["code holding markup", "**`a*b_c[d]`**"],
    ["a link title", '[a](https://e.x "the title")'],
    ["escaped tags", "&lt;div&gt; and \\<b> and &amp;lt;"],
    ["a loose list", "- a\n\n- b\n\n- c"],
    ["a list counted from nought", "0. a\n1. b"],
    ["a list numbered with brackets", "1) a\n2) b"],
    ["two lists in a row", "- a\n- b\n\n* c\n* d"],
    ["two numbered lists in a row", "1. a\n\n1) b"],
    ["a heading over two lines", "one\ntwo\n==="],
    ["a heading with a hard break", "one\\\ntwo\n==="],
    ["a line that only looks like a list", "1\\) a"],
    ["later lines that only look like blocks", "a\n\\- b\n\\# c\n\\> d\n1\\. e\n\\=== "],
    ["the same after a change of format", "**a**\n\\- b"],
    ["a fence inside a fence", "````md\n```js\nx\n```\n````"],
    ["a fence of tildes with a backtick in its name", "~~~ a`b\nx\n~~~"],
    ["code by indentation", "b\n\n    code"],
    ["a list holding everything", "- a\n\n  > q\n\n  ```\n  x\n  ```\n\n  1. n\n- b"],
    ["an autolink", "<https://e.x/a_b?c=1&d=2>"],
    ["an address with brackets", "[a](https://e.x/b_(c))"],
    ["an address with a space", "[a](<b c.md>)"],
    ["a task list", "- [ ] a\n- [x] **b**\n- c"],
    ["tasks in tasks", "- [ ] a\n  - [x] b\n    - [ ] c\n- [ ] d"],
    ["a numbered task list", "1. [ ] a\n2. [x] b"],
    ["a loose task list", "- [ ] a\n\n  more\n\n- [x] b"],
    ["a task list in a quote", "> - [ ] a\n> - [x] b"],
    ["a task without text", "- [ ]\n- [x] \n- a"],
    ["a task without text and with a list", "- [ ]\n  - a\n  - [x]\n\n    ```\n    c\n    ```"],
    ["a task over two lines", "- [ ] a\n  b\n- [x]\n  c"],
    ["a task that starts like something else", "- [ ] # a\n- [ ] - b\n- [x] 1. c\n- [ ] > d\n- [ ] [ ] e"],
    ["what only looks like a task", "- \\[ ] a\n- [ ]b\n- [y] c\n- a [x] d\n- # [x] e\n- [x] f\n  ---\n\n[x] g"],
  ])("keeps %s", (_what, block) => {
    const md = `first\n\n${block}\n\nlast\n`;
    const before = blocksOf(md);
    const after = blocksOf(toMarkdown(editBlock(parse(md), 0)));
    expect(after.slice(1).map((b) => b.html)).toEqual(before.slice(1).map((b) => b.html));
  });

  it("keeps its meaning in random documents", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const { md, at } = randomDocument(seed);
      const before = blocksOf(md);
      const doc = parse(md);
      expect(doc.childCount, `seed ${seed}\n${md}`).toBe(before.length);
      const after = blocksOf(toMarkdown(editBlock(doc, at)));
      const untouched = (all: typeof before) => all.map((b) => b.html).filter((_, i) => i !== at);
      expect(untouched(after), `seed ${seed}, block ${at}\n${md}`).toEqual(untouched(before));
    }
  });

  it("keeps every byte once the file is written the editor's way", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const { md, at } = randomDocument(seed);
      const canonical = toMarkdown(parse(md));
      const before = blocksOf(canonical);
      const after = blocksOf(toMarkdown(editBlock(parse(canonical), at)));
      const untouched = (all: typeof before) => all.map((b) => b.source).filter((_, i) => i !== at);
      expect(untouched(after), `seed ${seed}, block ${at}\n${canonical}`).toEqual(untouched(before));
    }
  });
});

it.each([
  ["bold inside bold", "**a **b** c**", "nested formatting"],
  ["a comment written as a link", "[//]: # (note)", "link definitions nothing uses"],
  ["a definition with the name of a ticked box", "- [x] a\n\n[x]: https://e.x", "link definitions nothing uses"],
])("opens %s read-only, since an edit would lose it", (_what, block, reason) => {
  expect(loadMarkdown(`first\n\n${block}\n`, EXTENSIONS).readOnlyReason).toBe(`This file has ${reason}.`);
});

it("writes only the block an edit changed", () => {
  const doc = parse("Some **bold** text.\n\n- a\n- b\n\n".repeat(200));
  toMarkdown(doc);
  const written = vi.spyOn(MarkdownSerializerState.prototype, "renderInline");
  const out = toMarkdown(editBlock(doc, 100));
  expect(written).toHaveBeenCalledTimes(1);
  expect(out.match(/Edited/g)).toHaveLength(1);
  written.mockRestore();
});

describe("text the editor made", () => {
  const paragraph = (...runs: [string, ...string[]][]) => schema.node("doc", null, [
    schema.node("paragraph", null, runs.map(([text, ...marks]) => schema.text(text, marks.map((m) => schema.mark(m, m === "link" ? { href: "u" } : null))))),
  ]);
  it.each<[string, PMNode, string]>([
    ["bold from a space to the next line", paragraph(["x"], [" a\nb", "bold"], ["."]), "<p>x <strong>a b</strong>.</p>"],
    ["bold across a link and a line", paragraph(["a", "bold", "link"], [" b\nc", "bold"], [" d"]), '<p><strong><a href="u">a</a> b c</strong> d</p>'],
    ["marks that overlap", paragraph(["a ", "bold"], ["b ", "bold", "italic"], ["c", "italic"]), "<p><strong>a <em>b</em></strong> <em>c</em></p>"],
    ["bold that ends in a space", paragraph(["a ", "bold"], ["b"]), "<p><strong>a</strong> b</p>"],
    ["bold that ends in punctuation", paragraph(["Note:", "bold"], ["this"]), "<p><strong>Note</strong>:this</p>"],
    ["bold in Japanese", paragraph(["\u65e5\u672c\u3002", "bold"], ["\u6b21"]), "<p><strong>\u65e5\u672c</strong>\u3002\u6b21</p>"],
    ["code over two lines", paragraph(["a\n- b", "code"]), "<p><code>a - b</code></p>"],
    ["text that starts with spaces", paragraph(["    a"]), "<p>a</p>"],
    ["text that looks like a list", paragraph(["1)"]), "<p>1)</p>"],
    ["text that looks like a heading's end", schema.node("doc", null, [schema.node("heading", { level: 2 }, [schema.text("a #")])]), "<h2>a #</h2>"],
    ["text that looks like a table", paragraph(["a|b\n:-:|:-:"]), "<p>a|b :-:|:-:</p>"],
  ])("writes %s so that it reads back", (_what, doc, html) => {
    expect(judge.render(toMarkdown(doc)).replace(/\s+/g, " ").trim()).toBe(html);
  });
});

/* ---------- Random Markdown ---------- */

function randomDocument(seed: number): { md: string; at: number } {
  let state = seed * 2654435761;
  const random = () => { // mulberry32
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n: number) => Math.floor(random() * n);
  const pick = <T,>(from: readonly T[]): T => from[below(from.length)];
  const times = (min: number, max: number, make: () => string) => Array.from({ length: min + below(max - min + 1) }, make);

  const word = () => pick([
    "alpha", "beta", "x", "snake_case", "a.b", "AT&T", "&amp;", "&lt;div&gt;", "\\*star\\*", "\\<b>", "2 < 3", "1.", "\\[ \\]",
    "it's", "\"quoted\"", "C#", "caf\u00e9", "\u65e5\u672c", "a|b", "100%", "\\`tick\\`", "under\\_score", "!", "\\\\", "~5", "#tag",
  ]);
  const code = () => pick(["`x`", "`a b`", "`` a`b ``", "`<b>`", "`a*b*`", "`[a](b)`", "`\\`", "`&amp;`"]);
  const href = () => pick(["https://e.x", "https://e.x/a_b?c=1&d=2", "docs/a.md", "#top", "https://e.x/b_(c)", "<b c.md>"]);
  const title = () => pick(["", "", ' "a title"', " 'a \"b\" c'"]);
  // `on` is the marks around it: one inside itself opens read-only.
  const inline = (depth: number, on = ""): string => times(1, 4, () => {
    const marked = (mark: string) => {
      if (on.includes(`${mark} `)) return word();
      const inside = () => inline(depth - 1, `${on}${mark} `);
      return mark + pick([code, inside, inside, () => `${pick(["a", "wx", "p"])} ${inside()} ${pick(["z", "q"])}`])() + mark;
    };
    switch (depth > 0 ? below(9) : below(4)) {
      case 0: case 1: case 2: return word();
      case 3: return code();
      case 4: return marked("**");
      case 5: return marked("*");
      case 6: return marked("~~");
      case 7: return on.includes("[") ? word() : `[${random() < 0.5 ? code() : inline(depth - 1, `${on}[`)}](${href()}${title()})`;
      default: return on.includes("[") ? word() : "<https://e.x/auto_link>";
    }
  }).join(" ");
  const line = () => `${pick(["Some", "The", "A"])} ${inline(2)}`;
  const indent = (text: string, by: string) => text.split("\n").map((l) => (l ? by + l : l)).join("\n");

  const block = (depth: number): string => {
    switch (depth > 0 ? below(10) : below(7)) {
      case 0: case 1: return times(1, 3, line).join(pick(["\n", "\n", "\\\n", "  \n"]));
      case 2: return `${"#".repeat(1 + below(6))} ${line()}`;
      case 3: return `${times(1, 2, line).join("\n")}\n${pick(["===", "---"])}`;
      case 4: return pick(["```\nplain\n\n  text\n```", "```js title=\"a\"\nlet a = `b`;\n```", "~~~\n```\nx\n```\n~~~", "    indented\n\n    code", "```\n```"]);
      case 5: return pick(["***", "* * *", "___"]);
      case 6: return times(1, 2, line).join("\n");
      case 7: return indent(blocks(1 + below(2), depth - 1), "> ").replace(/^$/gm, ">");
      default: {
        const loose = random() < 0.4;
        const marker = pick(["-", "*", "+", "1.", "7.", "0.", "3)"]);
        const width = " ".repeat(marker.length + 1);
        const box = pick(["", "", "[ ] ", "[x] "]);
        return times(1, 4, () => {
          if (box && random() < 0.2) return `${marker} ${box}`;
          const task = random() < 0.8 ? box : "";
          const inner = task + (random() < 0.3 ? `${line()}${loose ? "\n\n" : "\n"}${block(depth - 1).replace(/^ {4}.*$/gms, "x")}` : line());
          return `${marker} ${indent(inner, width).slice(width.length)}`;
        }).join(loose ? "\n\n" : "\n");
      }
    }
  };
  const blocks = (n: number, depth: number): string => times(n, n, () => block(depth)).join("\n\n");
  const count = 2 + below(4);
  // Judged again here, because two random blocks can read as one.
  const md = `${blocks(count, 2)}\n`;
  return { md, at: below(blocksOf(md).length) };
}
