/* The local files a previewed page asks for. */
import { describe, it, expect, beforeEach, vi } from "vitest";

const { read, picture } = vi.hoisted(() => ({
  read: vi.fn(async (path: string) => `/* ${path} */`),
  picture: vi.fn(async (_path: string) => "cGlj"),
}));
vi.mock("@bridge/commands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bridge/commands")>()),
  readFile: read,
  readFileBase64: picture,
}));
import { bundleHtml } from "./bundle";

beforeEach(() => {
  read.mockReset().mockImplementation(async (path) => `/* ${path} */`);
  picture.mockClear();
});

const sheet = (href: string) => `<link rel="stylesheet" href="${href}"><p>x</p>`;

describe("bundleHtml", () => {
  it.each([
    ["/site/pages/a.html", "../css/a.css", "/site/css/a.css"],
    ["/site/a.html", "my%20style.css?v=2#x", "/site/my style.css"],
    ["/site/a.html", "/abs/a.css", "/abs/a.css"],
    ["C:/site/pages/a.html", "../css/a.css", "C:/site/css/a.css"],
    ["C:\\site\\pages\\a.html", "../css/a.css", "C:\\site\\css\\a.css"],
    ["C:\\site\\a.html", "C:/other/a.css", "C:\\other\\a.css"],
    ["\\\\srv\\share\\site\\a.html", "css/a.css", "\\\\srv\\share\\site\\css\\a.css"],
    ["\\\\srv\\share\\a.html", "../../a.css", "\\\\srv\\share\\a.css"],
    [null, "a.css", "/a.css"],
  ])("for %s reads %s from %s", async (page, href, path) => {
    const { html, warnings } = await bundleHtml(sheet(href), page);
    expect(read.mock.calls).toEqual([[path]]);
    expect(warnings).toEqual([]);
    expect(html).toContain("<style");
  });

  it.each(["https://e.x/a.css", "//e.x/a.css", "data:text/css,p{}", "blob:x", "#a"])("leaves %s alone", async (href) => {
    await bundleHtml(sheet(href), "/site/a.html");
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps the head of a page that starts with a byte order mark", async () => {
    const { html } = await bundleHtml("\uFEFF<!doctype html><html><head><title>T</title></head><body>x</body></html>", null);
    expect(html).toContain("<title>T</title></head><body>x</body>");
  });

  it("finds what a stylesheet names from where the stylesheet is", async () => {
    read.mockImplementation(async (path) => ({
      "/site/css/main.css": `@import "part.css" print;\n@import url(main.css);\n/* url(no.png) */ a{background:url("../img/a.png")}`,
      "/site/css/part.css": `b{content:"$&";background:url(b.png#x)}`,
    })[path] ?? "");
    const { html, warnings } = await bundleHtml(sheet("css/main.css"), "/site/a.html");
    expect(warnings).toEqual([]);
    expect(picture.mock.calls.flat().sort()).toEqual(["/site/css/b.png", "/site/img/a.png"]);
    const css = new DOMParser().parseFromString(html, "text/html").querySelector("style")!.textContent!;
    expect(css).toContain('a{background:url("data:image/png;base64,cGlj")}');
    expect(css).toContain("/* url(no.png) */");
    const part = /@import url\("data:text\/css;charset=utf-8;base64,([^"]+)"\) print;/.exec(css)!;
    expect(atob(part[1])).toBe(`b{content:"$&";background:url("data:image/png;base64,cGlj#x")}`);
    // It imports itself.
    expect(css.match(/@import/g)).toHaveLength(1);
  });

  it("keeps a script where and when it runs, whatever is in it", async () => {
    read.mockImplementation(async () => `const s = "</script>é";`);
    const { html } = await bundleHtml(`<head><script defer src="a.js"></script></head><p>x</p>`, "/site/a.html");
    const page = new DOMParser().parseFromString(html, "text/html");
    const script = page.querySelector("head script")!;
    expect(script.hasAttribute("defer")).toBe(true);
    const text = Uint8Array.from(atob(script.getAttribute("src")!.split(",")[1]), (c) => c.charCodeAt(0));
    expect(new TextDecoder().decode(text)).toBe(`const s = "</script>é";`);
    expect(page.body.textContent).toBe("x");
  });

  it("puts every size of a picture in the page", async () => {
    const { html } = await bundleHtml(`<img src="a.png" srcset="a.png, b.png 2x,https://e.x/c,d.png 3x">`, "/site/a.html");
    const img = new DOMParser().parseFromString(html, "text/html").querySelector("img")!;
    expect(img.getAttribute("srcset"))
      .toBe("data:image/png;base64,cGlj, data:image/png;base64,cGlj 2x,https://e.x/c,d.png 3x");
  });

  it("gives the page an address of its own, unless it has one", async () => {
    expect((await bundleHtml(`<p>x</p>`, null)).html).toContain('<head><base href="about:srcdoc"></head>');
    expect((await bundleHtml(`<base href="https://e.x/"><p>x</p>`, null)).html).not.toContain("about:srcdoc");
  });
});
