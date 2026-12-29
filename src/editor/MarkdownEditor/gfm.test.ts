/* What a README has besides plain paragraphs, against markdown-it's reading
   of the same text. */
import { describe, it, expect } from "vitest";
import MarkdownIt from "markdown-it";
import { renderBlocks, renderMd } from "./renderMd";

const reader = new MarkdownIt({ html: true, linkify: true });
reader.linkify.set({ fuzzyLink: false, fuzzyEmail: false });

function dom(html: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html;
  return el;
}

/** What a page says, without the differences that nobody sees. */
function seen(root: Element): string {
  const write = (el: Element): string => [...el.childNodes].map((node) => {
    if (node instanceof Text) return node.data.replace(/[ \n]+/g, " ");
    if (!(node instanceof Element)) return "";
    if (node.localName === "a") node.setAttribute("href", node.getAttribute("href")!.replaceAll("%20", " "));
    if (node.className === "md-table") return write(node);
    const name = { s: "del", br: "br" }[node.localName] ?? node.localName;
    const align = node.getAttribute("align") ?? /text-align:(\w+)/.exec(node.getAttribute("style") ?? "")?.[1];
    const about = [align, ...["href", "src", "alt", "title", "start"].map((a) => node.getAttribute(a))].filter(Boolean);
    return `<${[name, ...about].join(" ")}>${node.localName === "pre" ? JSON.stringify(node.textContent!.trimEnd()) : write(node)}</${name}>`;
  }).join("");
  return write(root).replace(/ +/g, " ").replace(/ *(<\/?(?:p|li|ul|ol|blockquote|hr|h\d|pre|table|thead|tbody|tr|td|th|br)\b[^>]*>) */g, "$1").trim();
}
const mine = (md: string) => seen(dom(renderMd(md)));
const theirs = (md: string) => seen(dom(reader.render(md)));

describe("a table", () => {
  it("has a header, rows, and columns to the side its marks say", () => {
    const el = dom(renderMd("| Cut | Length | Shape |\n| --- | ---: | :-: |\n| **A** | 12 | [x](https://e.x) |\n"));
    expect(el.querySelectorAll("div.md-table > table")).toHaveLength(1);
    expect(seen(el)).toBe(
      "<table><thead><tr><th>Cut</th><th right>Length</th><th center>Shape</th></tr></thead>"
      + "<tbody><tr><td><strong>A</strong></td><td right>12</td><td center><a https://e.x>x</a></td></tr></tbody></table>");
  });

  it.each([
    ["without outer bars", "a | b\n--|:--\n1 | 2"],
    ["with one column", "| a |\n|---|\n| 1 |\n2"],
    ["with rows too short and too long", "| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |\n|"],
    ["with bars in cells", "| a \\| b | `c \\| d` |\n|---|---|\n| \\| | x\\|y |"],
    ["with empty cells", "| a | |\n|---|---|\n| | b |\n|  |  |"],
    ["with styled cells", "| *a* | ~~b~~ |\n|---|---|\n| `x` ![i](p.png) | a<br>b |"],
    ["that ends at a blank line", "| a |\n|---|\n| 1 |\n\n| 2 |"],
    ["that ends at a heading", "| a |\n|---|\n| 1 |\n# h"],
    ["that ends at a quote, a list, code or a rule", "| a |\n|---|\n> q\n\n| a |\n|---|\n- i\n\n| a |\n|---|\n3. i\n\n| a |\n|---|\n```\nc\n```\n\n| a |\n|---|\n***"],
    ["that goes on in a line without a bar", "| a | b |\n|---|---|\ntext\nmore"],
    ["right under a paragraph", "text\nmore\n| a |\n|---|\n| 1 |"],
    ["under a header alone", "| a |\n|---|"],
    ["in a quote", "> | a |\n> |---|\n> | 1 |\n>\n> text"],
    ["in a list item", "- | a |\n  |---|\n  | 1 |\n- b\n\n  | a |\n  |---|\n  | 1 |\ntext"],
    ["indented a little", "  | a |\n   |---|\n | 1 |"],
  ])("is read as GFM does %s", (_what, md) => {
    expect(theirs(md)).toContain("<table>");
    expect(mine(md)).toBe(theirs(md));
  });

  it.each([
    ["no marks under the header", "| a | b |\n| 1 | 2 |"],
    ["fewer marks than columns", "| a | b |\n|---|\n| 1 | 2 |"],
    ["other text among the marks", "| a | b |\n|---|-x-|"],
    ["no bar in the header", "a\n:-:"],
    ["marks that make a list", "a | b\n- | -"],
    ["code around it", "```\n| a |\n|---|\n```"],
  ])("is not made of text with %s", (_what, md) => {
    expect(dom(renderMd(md)).querySelector("table")).toBeNull();
    expect(mine(md)).toBe(theirs(md));
  });

  it("does not grow without end from a wide header over short rows", () => {
    const html = renderMd(`${"|a".repeat(2_000)}|\n${"|-".repeat(2_000)}|\n${"|1|\n".repeat(2_000)}`);
    expect(html.length).toBeLessThan(2_000_000);
  });

  it("never lets a cell become markup", () => {
    const el = dom(renderMd('| <img src=x onerror=alert> | "a |\n|---|---|\n| </td><script> | [x](javascript:alert) |'));
    expect(el.querySelector("img, script, a")).toBeNull();
    expect(el.querySelectorAll("td")).toHaveLength(2);
    expect(el.textContent).toContain("</td><script>");
  });
});

describe("text", () => {
  it.each([
    ["emphasis", "_a_ __b__ *c* **d** ***e*** ___f___ ~~g~~"],
    ["emphasis inside emphasis", "**a *b* c** *a **b** c* __a _b_ c__ **a `*` b** ~~a **b**~~"],
    ["marks that are none", "snake_case_name 2 * 3 * 4 a * b* **a ** __init__.py a_b_ * _ ** ~~ a~"],
    ["unbalanced marks", "**a* *b** ***c** **d*** *e_ _f*"],
    ["escaped marks", "\\*a\\* \\_b\\_ \\`c\\` \\[d](e) \\<b> \\& \\\\ \\a 1\\. \\\""],
    ["code", "``a`b`` `` `c` `` `\\` `a  b` `<b>&amp;` ``d"],
    ["addresses", "https://e.x/a_b_c?d=1&e=*f*, (https://e.x/a_(b)) https://e.x. \"https://e.x\" xhttps://e.x https:// https://e.x/a;"],
    ["styled addresses", "**https://e.x** [https://e.x/a](https://e.x/b) `https://e.x`"],
    ["addresses in angle brackets", "<https://e.x/a_b?c=1&d=2> <mailto:a@e.x> [x](<https://e.x>)"],
    ["links with titles", "[a](https://e.x \"it's \\\"b\\\"\") [a](b.md 'c d') ![a](b.png \"c\")"],
    ["links with code in their title", "[a](b.md \"c `d` <e>\")"],
    ["links with brackets", "[a [b] c](d) [a [b [c]] d](e) [a](https://e.x/b_(c)) [a](<b c.md>) [a](b\\_c.md) [a](https://e.x/?a&amp;b)"],
    ["styled links", "**[a](b)** [**a** _b_ `c`](d) [![i](p.png)](https://e.x) [*a*](b)*c*"],
    ["entities", "a&nbsp;b &copy; &#35; &#x23; &lt;b&gt; &nosuch; AT&T &amp;copy; `&copy;`"],
    ["comments", "a <!-- b *c* --> d <!-- e"],
    ["line breaks", "a  \nb\\\nc \nd<br>e<br/>f  \n\ng\\\\\nh `i  \nj`\\"],
  ])("with %s is read as GFM does", (_what, md) => {
    expect(mine(md)).toBe(theirs(md));
  });

  it("keeps an address whole that ends in marks of emphasis", () => {
    expect(mine("_https://e.x_ *https://e.x/a* ~~https://e.x~~")).toBe(
      "<p><em><a https://e.x>https://e.x</a></em> <em><a https://e.x/a>https://e.x/a</a></em> <del><a https://e.x>https://e.x</a></del></p>");
  });

  it("does not take a web page's tags for its own", () => {
    expect(dom(renderMd("<b>a</b> <br onclick=x> <BR>")).innerHTML).toBe("<p>&lt;b&gt;a&lt;/b&gt; &lt;br onclick=x&gt; <br></p>");
  });

  it.each(["[a](javascript\\:x)", "[a](javascript&colon;x)", "[a](&#106;avascript:x)", "[a](\\javascript:x)", "<javascript:x>", "[a][b]\n\n[b]: javascript:x", "[a](<javascript:x>)"])(
    "gives %j no way to run script", (md) => {
      for (const a of dom(renderMd(md)).querySelectorAll("a")) expect(a.protocol).not.toBe("javascript:");
    });
});

describe("a block", () => {
  it.each([
    ["headings with closing marks", "# a #\n## b ##   \n### c#\n#### d \\#\n##### #\n"],
    ["underlined headings", "a\n===\n\nb **c**\nd\n---\n\n---\n\ne\n-\n"],
    ["rules under text", "a\n***\nb\n\n- c\n---\n"],
    ["comments", "<!-- a -->\n\nb\n<!-- c\n\n# d\n-->\ne\n\n- f\n<!-- g -->\n- h\n"],
    ["a comment that does not end", "a\n\n<!-- b\n\nc\n"],
    ["indented code", "a\n\n    b\n      <c>\n\n    d\n\ne\n    f\n\n\tg\n"],
    ["headings and fences indented a little", " # a\nb\n  ## c\n\n   ```js\n   d\n     e\n f\n  ```\n g\n"],
    ["indented code in an item", "- a\n\n      b\n\n  c\n"],
    ["references", "[a][b] [b] [B][] ![i][b] [![i][b]][c] [`d`] [none] [x][none]\n\n[b]: https://e.x \"t\"\n[c]: <d e.md>\n[`d`]: d.md\n"],
    ["definitions under a comment, a heading or code", "[a] [b] [c]\n\n<!-- x -->\n[a]: a.md\n\n# h\n[b]: b.md\n\n```\n```\n[c]: c.md\n"],
    ["definitions in code before the real one", "```\n[a]: sample.md\n```\n\n~~~\n```\n\n[a]: other.md\n~~~\n\n[a]: a.md\n\n[a]\n"],
    ["definitions under a rule or an underlined heading", "***\n[a]: a.md\n\nh\n===\n[b]: b.md\n\n[a] [b]\n"],
    ["definitions in a quote or an item", "text\n> [a]: a.md\n>\n> [a]\n\n- b\n\n  [b]: b.md\n\n[a] [b]\n"],
    ["a definition in a paragraph", "a [b]\n[b]: b.md\n"],
  ])("of %s is read as GFM does", (_what, md) => {
    expect(mine(md)).toBe(theirs(md));
  });

  it("of front matter is shown as it is written", () => {
    expect(mine("---\nname: a\ntags: [b]\n---\n\n# c\n")).toBe('<pre>"name: a\\ntags: [b]"</pre><h1>c</h1>');
    expect(theirs("---\n# a\n\n---\n")).toBe(mine("---\n# a\n\n---\n"));
    expect(mine("---\n\na\n\n---\n")).toBe("<hr></hr><p>a</p><hr></hr>");
  });

  it("that shows nothing is not counted, so the others keep their places", () => {
    expect(renderBlocks("<!-- a -->\n\nb\n\n[c]: d\n\n[c]\n").map((b) => b.line)).toEqual([2, 6]);
  });
});

describe("a random document", () => {
  let seed = 5;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const some = (parts: string[], most: number, between: string) => Array.from({ length: 1 + next(most) }, () => parts[next(parts.length)]).join(between);

  it("of marks and words is read as GFM does", () => {
    const parts = ["*", "**", "***", "_", "__", "~~", "a", "b c", " ", " ", "(", ".", "`x`", "\\*", "[l](u)", "\u00e9", "!", "&amp;", "<br>"];
    for (let i = 0; i < 6_000; i++) {
      const md = `w${some(parts, 12, "")}`;
      // GitHub takes no more than two of these.
      if (md.includes("~~~")) continue;
      expect(mine(md), JSON.stringify(md)).toBe(theirs(md));
    }
  });

  it("of definitions among other blocks is read as GFM does", () => {
    const lines = ["[a]: a.md", "[a]: b.md", "[a]", "text [a]", "", "", "```", "***", "# h", "> [a]: c.md", "> q", "- i", "  [a]: d.md", "---", "    [a]: e.md", "<!-- c -->"];
    for (let i = 0; i < 6_000; i++) {
      const md = some(lines, 9, "\n");
      // Text right under one in a quote or an item still belongs to that.
      if (/^(?:> |  )\[a\]: .*\n *(text )?\[a\]/m.test(md)) continue;
      // Shown as text, or made a link, where GitHub sees through more.
      if (/^> .*\n( *(text )?\[a\].*\n)+> \[a\]:|^- i\n[^]*^ {4}\[a\]:/m.test(md)) continue;
      expect(mine(md), JSON.stringify(md)).toBe(theirs(md));
    }
  });

  it("never loses a definition it does not use", () => {
    // Where one definition ends another list item, say.
    const md = "1. [a]: a.md\n";
    expect(mine(`${md}\n[a]\n`)).toMatch(/a\.md/);
  });

  it("of tables among other blocks is read as GFM does", () => {
    const lines = ["| a | b |", "|---|:-:|", "| - | - |", "|---|", "| 1 |", "x | y | z", "text", "", "", "- i", "- | a | b |", "  |---|---|", "  | 1 | 2 |", "# h", "```", "---", "1. n", "| \\| | `|` |", "<!-- c -->"];
    for (let i = 0; i < 6_000; i++) {
      const md = some(lines, 9, "\n");
      // To GitHub a bare line of dashes makes a heading, whatever is above.
      if (/\|.*\n---(\n|$)/.test(md)) continue;
      // A header that is not in the list item its marks are in.
      if (/^\|.*\n {2}\|-/m.test(md)) continue;
      expect(mine(md), JSON.stringify(md)).toBe(theirs(md));
    }
  });
});

it.each(["[", "[a", "![", "*a ", "_a ", "**a", "`", "``a", "<!-- ", "\\", "https://e.x)", "&lt;", "|", "a|", "[a](", "[a][", "(", "~~a "])("ends soon for %j over and over", (part) => {
  const start = performance.now();
  renderMd(part.repeat(20_000));
  renderMd(`${part}\n`.repeat(20_000));
  expect(performance.now() - start).toBeLessThan(2_000);
}, 20_000);
