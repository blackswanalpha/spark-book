/* Which HTML the rich surface may edit: only what it writes back whole. */
import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import "@editor/shared/text/testing";
import { loadHtml } from "./html";
import { EXTENSIONS } from "./session";

const load = (html: string) => loadHtml(html, EXTENSIONS);

describe("loadHtml", () => {
  it.each([
    ["<!doctype html><p>x</p>", "page-level tags"],
    ["<html lang=en><p>x</p></html>", "page-level tags"],
    ["<title>T</title><p>x</p>", "page-level tags"],
    ["<style>p{}</style><p>x</p>", "styles"],
    ["<p>x</p><script>go()</script>", "scripts"],
    ["<p>x</p><!-- note -->", "comments"],
    ["<!-- note --><p>x</p>", "comments"],
    ['<p class="lead">x</p>', "class attributes"],
    ['<h1 id="top">x</h1>', "id attributes"],
    ['<p>x <span>y</span></p>', "<span> tags"],
    ["<div>x</div>", "<div> tags"],
    ['<p><code class="language-js">x</code></p>', "class attributes"],
    ['<p><img src="a.png"></p>', "images"],
    ["<table><tr><td>x</td></tr></table>", "tables"],
    ['<p><a href="x.html"><code>x</code></a></p>', "nested formatting"],
    ["<p><strong><code>x</code></strong></p>", "nested formatting"],
    ["<pre><strong>x</strong> y</pre>", "nested formatting"],
    ["<p><a>x</a></p>", "nested formatting"],
    ["<p><b>a</b>\n<b>b</b></p>", "nested formatting"],
  ])("opens %s read-only for its %s", (html, reason) => {
    expect(load(html).readOnlyReason).toContain(reason);
  });

  it("names a few reasons, not every one", () => {
    expect(load('<!doctype html><style></style><script></script><!-- --><div class="a">x</div>').readOnlyReason)
      .toBe("This file has page-level tags, styles, scripts and more.");
  });

  it.each([
    "",
    "just text",
    "Hello <b>there</b> <i>you</i>, <del>gone</del>\n",
    "<h1>T</h1>\n\n<p>one\n   two<br>\nthree</p>\n<hr>\n<ul>\n  <li>a</li>\n  <li>b <em><strong>c</strong></em>\n    <ol start=\"3\"><li>d</li></ol>\n  </li>\n</ul>",
    "<blockquote>q</blockquote><pre>a\n  b</pre>",
    '<p>caf&eacute; &lt;b&gt; <a href="x.html">x</a></p>',
  ])("lets %j be edited", (html) => {
    expect(load(html).readOnlyReason).toBeNull();
  });

  it("lets a file be edited again after the editor has written it", () => {
    const editor = new Editor({
      extensions: EXTENSIONS,
      content: '<h2>T</h2><p><a href="https://e.x">x</a> <s>y</s><br>z</p><pre><code class="language-js">a\n  b</code></pre><ol start="2"><li>a</li></ol><p></p>',
    });
    const written = editor.getHTML();
    expect(load(written)).toMatchObject({ readOnlyReason: null, normalises: false });
    editor.destroy();
  });

  it("says when an edit will reformat the file", () => {
    expect(load("<p>a</p>\n<p>b</p>").normalises).toBe(true);
    expect(load("<p>a</p><p>b</p>\n").normalises).toBe(false);
  });
});
