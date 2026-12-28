/* The preview renderer: every input ends, and no link leaves it that
   could run script. */
import { describe, it, expect } from "vitest";
import { renderMd } from "./renderMd";

function dom(md: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = renderMd(md);
  return el;
}

describe("fenced code", () => {
  it.each([
    ["c++", "c++"],
    ["c#", "c#"],
    ['js title="x"', "js"],
    ["{r}", "{r}"],
    ["", ""],
  ])("accepts the info string %j", (info, lang) => {
    const pre = dom(`\`\`\`${info}\nint x;\n\`\`\`\nafter`).querySelector("pre")!;
    expect(pre.textContent).toBe("int x;");
    expect(pre.dataset.lang).toBe(lang);
  });

  it("closes only on a fence of the same character, at least as long", () => {
    const el = dom("````md\n```\ninner\n```\n~~~~\n`````\nafter");
    expect(el.querySelector("pre")!.textContent).toBe("```\ninner\n```\n~~~~");
    expect(el.querySelector("p")!.textContent).toBe("after");
  });

  it("accepts tildes, and runs to the end when never closed", () => {
    expect(dom("~~~py\n```\nx").querySelector("pre")!.textContent).toBe("```\nx");
  });

  it("interrupts a paragraph", () => {
    const el = dom("text\n```c++\nx\n```");
    expect(el.querySelector("p")!.textContent).toBe("text");
    expect(el.querySelector("pre")!.textContent).toBe("x");
  });
});

describe("text no block rule accepts", () => {
  it.each(["``` a`b", "# a\u2028b", "```x``` inline", "~~~\u2028"])("still ends for %j", (md) => {
    expect(dom(`${md}\n\nafter`).textContent).toContain("after");
  });
});

describe("links and code spans", () => {
  it("escapes once, so an address keeps its query and code keeps its angle brackets", () => {
    const el = dom("[a & b](https://e.x/?a=1&b=2) `<T>` ![x & y](i.png?a&b)");
    expect(el.querySelector("a")!.getAttribute("href")).toBe("https://e.x/?a=1&b=2");
    expect(el.querySelector("a")!.textContent).toBe("a & b");
    expect(el.querySelector("code")!.textContent).toBe("<T>");
    expect(el.querySelector("img")!.getAttribute("src")).toBe("i.png?a&b");
  });

  it("never lets document text become markup", () => {
    const el = dom('[x](https://e.x/"onclick="alert) <img src=x onerror=alert> `<script>`');
    expect(el.querySelector("img, script")).toBeNull();
    expect(el.querySelector("a")!.getAttributeNames().sort()).toEqual(["href", "rel"]);
  });

  it.each([
    "![a[b](x)](onmouseover=location='javascript:x'//)",
    "[t](![onmouseover=x//](b))",
    "![`a`](x)[`b`](onclick=x)",
    "[a[b](c)](onclick=x) ![[q](onerror=x)](y)",
  ])("keeps nested syntax out of attributes: %j", (md) => {
    for (const el of dom(md).querySelectorAll("*")) {
      expect(el.getAttributeNames().filter((n) => !["href", "rel", "src", "alt"].includes(n))).toEqual([]);
    }
  });

  it("leaves code and addresses alone when they hold other syntax", () => {
    const el = dom("`**a** [b](c)` [x](https://e.x/*a*/**b**) [![badge](b.png)](https://e.x)");
    expect(el.querySelector("code")!.innerHTML).toBe("**a** [b](c)");
    const [plain, badge] = el.querySelectorAll("a");
    expect(plain.getAttribute("href")).toBe("https://e.x/*a*/**b**");
    expect(badge.querySelector("img")!.getAttribute("src")).toBe("b.png");
  });

  it.each(["javascript:alert", "JavaScript:alert", "data:text/html,x", "vbscript:x", "file:///etc/passwd", "\u0001javascript:x"])(
    "shows only the text of a link to %j",
    (href) => {
      const el = dom(`[click](${href})`);
      expect(el.querySelector("a")).toBeNull();
      expect(el.textContent).toBe("click");
    },
  );
});

it("reads a first line that follows a byte order mark", () => {
  expect(renderMd("\uFEFF# T")).toBe("<h1>T</h1>");
});
