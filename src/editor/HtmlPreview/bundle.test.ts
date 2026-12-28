/* The local files a previewed page asks for. */
import { describe, it, expect, beforeEach, vi } from "vitest";

const read = vi.hoisted(() => vi.fn(async (path: string) => `/* ${path} */`));
vi.mock("@bridge/commands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bridge/commands")>()),
  readFile: read,
}));
import { bundleHtml } from "./bundle";

beforeEach(() => read.mockClear());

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
    expect(html).toContain("<head><title>T</title></head><body>x</body>");
  });
});
