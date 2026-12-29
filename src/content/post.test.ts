import { describe, expect, it } from "vitest";
import { newPost, overLimit, parsePost, patchPost, postSlug, textFor, threadsOf, tidyText, type PostPatch } from "./post";

const SAMPLE = `---
title: Launch week, day 1
status: draft            # draft | ready | scheduled | posted
date: 2026-12-30T09:00   # local time, optional
platforms: [x, linkedin, instagram]
media: [media/teaser.mp4]
campaign: spring   # not ours
---

The shared text of the post.

<!-- platform: x -->
A shorter text for X only.
`;

const BLOCK = `---
# Week one
title: "Launch: day 1"
platforms:
  - x
  # the big one
  - linkedin # B2B
  - mastodon
media:
- "media/a, b.png"
- media/c.png
tags:
  - keep: me
status: ready
---
Text.
`;

/** Lines of `after` that are not in `before`, and the other way round. */
function changed(before: string, after: string): [string[], string[]] {
  const a = before.split(/(?<=\n)/);
  const b = after.split(/(?<=\n)/);
  return [a.filter((l) => !b.includes(l)), b.filter((l) => !a.includes(l))];
}

describe("parsePost", () => {
  it("reads every field", () => {
    expect(parsePost(SAMPLE)).toEqual({
      title: "Launch week, day 1",
      status: "draft",
      date: "2026-12-30T09:00",
      platforms: ["x", "linkedin", "instagram"],
      media: ["media/teaser.mp4"],
      shared: "The shared text of the post.",
      own: { x: "A shorter text for X only." },
    });
  });

  it("reads block lists, quotes and comments", () => {
    expect(parsePost(BLOCK)).toMatchObject({
      title: "Launch: day 1",
      status: "ready",
      platforms: ["x", "linkedin"],
      media: ["media/a, b.png", "media/c.png"],
      shared: "Text.",
    });
  });

  it("reads a file with no front matter", () => {
    expect(parsePost("Just text.\n")).toEqual({
      title: "", status: "draft", date: null, platforms: [], media: [], shared: "Just text.", own: {},
    });
    expect(parsePost("").shared).toBe("");
  });

  it("does not take a thread break for front matter", () => {
    expect(parsePost("One.\n\n---\n\nTwo.\n").shared).toBe("One.\n\n---\n\nTwo.");
    expect(parsePost("---\nnever closed").shared).toBe("---\nnever closed");
  });

  it("falls back on values it does not know", () => {
    const post = parsePost("---\nstatus: someday\ndate: soon\nplatforms: [myspace, X]\n---\n");
    expect(post).toMatchObject({ status: "draft", date: null, platforms: ["x"] });
  });

  it.each([
    ["2026-12-30", "2026-12-30"],
    ["'2026-12-30 9:05'", "2026-12-30T09:05"],
    ["2026-12-30T09:00:00", "2026-12-30T09:00"],
    ["2026-02-31", null],
    ["2026-12-30T25:00", null],
  ])("reads the date %s as %s", (written, read) => {
    expect(parsePost(`---\ndate: ${written}\n---\n`).date).toBe(read);
  });

  it("reads folded titles and escapes", () => {
    expect(parsePost("---\ntitle: >-\n  A long\n  title\nstatus: ready\n---\n")).toMatchObject({ title: "A long title", status: "ready" });
    expect(parsePost("---\ntitle: 'It''s here'\n---\n").title).toBe("It's here");
    expect(parsePost('---\ntitle: "Say \\"hi\\" \\u00e9"\n---\n').title).toBe('Say "hi" é');
    expect(parsePost("---\ntitle: C#4 for all # note\n---\n").title).toBe("C#4 for all");
  });

  it("ends a section at a marker for a platform it does not know", () => {
    const post = parsePost("Shared.\n<!-- platform: x -->\nFor X.\n<!-- platform: mastodon -->\nFor Mastodon.\n");
    expect(post.own).toEqual({ x: "For X." });
  });

  it("gives text with plain line breaks whatever the file uses", () => {
    expect(parsePost("---\r\ntitle: A\r\n---\r\n\r\nOne\r\nTwo\r\n")).toMatchObject({ title: "A", shared: "One\nTwo" });
  });
});

describe("textFor", () => {
  it("uses the shared text until the platform has its own, even an empty one", () => {
    const post = parsePost(`${SAMPLE}<!-- platform: linkedin -->\n`);
    expect(textFor(post, "instagram")).toBe("The shared text of the post.");
    expect(textFor(post, "x")).toBe("A shorter text for X only.");
    expect(textFor(post, "linkedin")).toBe("");
  });
});

describe("patchPost", () => {
  const FILES = [
    SAMPLE, BLOCK, SAMPLE.replace(/\n/g, "\r\n"), "", "\n\n", "Just text.", "\ufeff---\ntitle: a\n---",
    "---\n---\n", "---\ntitle:\nstatus: someday\ndate: soon\nplatforms: x\nmedia:\n---\n\n\n  Indented.  \n\n\n",
    "---\ntitle: >\n  folded\n  title\nplatforms: [\n  x, # one\n  linkedin\n]\n---\nHi\n<!-- platform: x -->",
  ];

  it.each(FILES)("changes nothing when the values are the ones in the file (%#)", (raw) => {
    expect(patchPost(raw, {})).toBe(raw);
    expect(patchPost(raw, parsePost(raw))).toBe(raw);
  });

  const PATCHES: PostPatch[] = [
    { title: "A: new # title" }, { title: "" }, { title: "'quoted'" }, { title: "- dash" }, { title: "yes" },
    { status: "scheduled" }, { date: "2027-01-02T10:30" }, { date: null },
    { platforms: ["linkedin"] }, { platforms: [] }, { platforms: ["bluesky", "x"] },
    { platforms: ["instagram", "linkedin", "x", "threads"] },
    { media: ["../a, b [1].png", "c #2.mp4"] }, { media: [] },
    { shared: "New.\n\n---\n\nText." }, { shared: "" }, { shared: "---\ntitle: trap\n---\nText" },
    { own: { x: "Only X." } }, { own: { x: "", threads: "T." } },
    { title: "All", status: "posted", date: "2027-01-02", platforms: ["facebook"], media: ["m.png"], shared: "S", own: { facebook: "F" } },
  ];

  it.each(FILES)("writes values that read back the same (%#)", (raw) => {
    for (const patch of PATCHES) {
      const after = parsePost(patchPost(raw, patch));
      const before = parsePost(raw);
      expect(after).toEqual({ ...before, ...patch, own: { ...before.own, ...patch.own } });
    }
  });

  it("touches only the line of the field it changes", () => {
    expect(changed(SAMPLE, patchPost(SAMPLE, { status: "ready" }))).toEqual([
      ["status: draft            # draft | ready | scheduled | posted\n"],
      ["status: ready            # draft | ready | scheduled | posted\n"],
    ]);
    expect(changed(SAMPLE, patchPost(SAMPLE, { date: "2026-12-31T09:00" }))[1])
      .toEqual(["date: 2026-12-31T09:00   # local time, optional\n"]);
    expect(changed(SAMPLE, patchPost(SAMPLE, { shared: "Other." }))).toEqual([["The shared text of the post.\n"], ["Other.\n"]]);
    expect(changed(SAMPLE, patchPost(SAMPLE, { own: { x: "Other." } }))).toEqual([["A shorter text for X only.\n"], ["Other.\n"]]);
  });

  it("keeps a list in the style it was written in", () => {
    expect(changed(BLOCK, patchPost(BLOCK, { platforms: ["linkedin", "threads"] }))).toEqual([["  - x\n"], ["  - threads\n"]]);
    expect(changed(BLOCK, patchPost(BLOCK, { media: ["media/a, b.png", "media/c.png", "d.png"] }))).toEqual([[], ["- d.png\n"]]);
    expect(changed(SAMPLE, patchPost(SAMPLE, { platforms: ["x", "linkedin"] }))[1]).toEqual(["platforms: [x, linkedin]\n"]);
  });

  it("keeps platforms it does not know", () => {
    const raw = "---\nplatforms: [x, mastodon, linkedin]\n---\n";
    expect(patchPost(raw, { platforms: ["linkedin", "threads"] })).toBe("---\nplatforms: [mastodon, linkedin, threads]\n---\n");
    expect(patchPost(raw, { platforms: [] })).toBe("---\nplatforms: [mastodon]\n---\n");
  });

  it("reorders media in place", () => {
    const next = patchPost(BLOCK, { media: ["media/c.png", "media/a, b.png"] });
    expect(next).toContain('media:\n- media/c.png\n- "media/a, b.png"\ntags:');
  });

  it("keeps the quotes a value had", () => {
    expect(patchPost(BLOCK, { title: "Day 2" })).toContain('title: "Day 2"\n');
    expect(patchPost("---\ntitle: 'a'\n---\n", { title: "it's" })).toBe("---\ntitle: 'it''s'\n---\n");
  });

  it("adds a missing field at the end of the front matter", () => {
    expect(patchPost(BLOCK, { date: "2027-01-01" })).toBe(BLOCK.replace("status: ready\n", "status: ready\ndate: 2027-01-01\n"));
  });

  it("starts front matter in a file without any", () => {
    expect(patchPost("Just text.\n", { status: "ready" })).toBe("---\nstatus: ready\n---\n\nJust text.\n");
  });

  it("writes the line endings of the file", () => {
    const crlf = SAMPLE.replace(/\n/g, "\r\n");
    const next = patchPost(crlf, { title: "B", shared: "One\nTwo", own: { linkedin: "L\nL2" }, media: [] });
    expect(next.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(parsePost(next).own.linkedin).toBe("L\nL2");
  });

  it("adds a platform's own text at the end, and takes it away again", () => {
    const added = patchPost(SAMPLE, { own: { linkedin: "For LinkedIn." } });
    expect(added).toBe(`${SAMPLE}\n<!-- platform: linkedin -->\nFor LinkedIn.\n`);
    expect(patchPost(added, { own: { linkedin: undefined } })).toBe(SAMPLE);
  });

  it("takes away one section and leaves the others", () => {
    const raw = "Shared.\n\n<!-- platform: x -->\nFor X.\n\n<!-- platform: linkedin -->\nFor LinkedIn.\n";
    expect(patchPost(raw, { own: { x: undefined } })).toBe("Shared.\n\n<!-- platform: linkedin -->\nFor LinkedIn.\n");
  });

  it("keeps an entry written as a map, and takes all of it away", () => {
    const raw = "---\nmedia:\n  - path: a.png\n    alt: One\n  - b.png\n---\n";
    expect(patchPost(raw, { media: ["path: a.png", "c.png"] })).toBe("---\nmedia:\n  - path: a.png\n    alt: One\n  - c.png\n---\n");
    expect(patchPost(raw, { media: ["b.png"] })).toBe("---\nmedia:\n  - b.png\n---\n");
  });

  it("empties a block list and fills it again", () => {
    const empty = patchPost(BLOCK, { media: [] });
    expect(empty).toContain("media: []\ntags:");
    expect(patchPost(empty, { media: ["z.png"] })).toContain("media: [z.png]\ntags:");
  });

  it("does not pile up blank lines when the text ends in one", () => {
    let raw = SAMPLE;
    for (let i = 0; i < 3; i++) raw = patchPost(raw, { shared: "\n\nHello\n\n" });
    expect(raw).toBe(SAMPLE.replace("The shared text of the post.", "Hello"));
  });

  it("keeps the text of a platform that is switched off", () => {
    expect(parsePost(patchPost(SAMPLE, { platforms: ["linkedin"] })).own.x).toBe("A shorter text for X only.");
  });
});

describe("tidyText", () => {
  it("drops blank lines around the text and keeps its indent", () => {
    expect(tidyText("\n \n  Hi\r\nyou \n\n")).toBe("  Hi\nyou");
  });
});

describe("newPost", () => {
  it("makes a file that reads back", () => {
    const raw = newPost({ title: "Launch: day 1", date: "2026-12-30T09:00", platforms: ["x", "threads"], status: "scheduled" });
    expect(raw).toBe('---\ntitle: "Launch: day 1"\nstatus: scheduled\ndate: 2026-12-30T09:00\nplatforms: [x, threads]\nmedia: []\n---\n\n');
    expect(parsePost(newPost({ title: "A" }))).toMatchObject({ title: "A", status: "draft", date: null, platforms: [] });
  });
});

describe("postSlug", () => {
  it.each([
    ["Launch week, day 1!", "launch-week-day-1"],
    ["  Café à Paris ", "cafe-a-paris"],
    ["日本語 のポスト", "日本語-のポスト"],
    ["???", "post"],
  ])("%s becomes %s", (title, slug) => expect(postSlug(title)).toBe(slug));

  it("stays short, ending on a whole word", () => {
    const slug = postSlug("word ".repeat(40));
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug).toMatch(/word$/);
  });
});

describe("limits across a post", () => {
  const long = "word ".repeat(100);
  it("names the platforms that cannot take the text", () => {
    const post = parsePost(newPost({ title: "t".repeat(101), platforms: ["x", "linkedin", "youtube"] }) + long.repeat(7));
    expect(overLimit(post)).toEqual(["linkedin", "youtube"]);
  });
  it("counts the posts of a thread", () => {
    const post = parsePost(newPost({ title: "", platforms: ["x", "linkedin", "bluesky"] }) + long);
    expect(overLimit(post)).toEqual([]);
    expect(threadsOf(post)).toEqual([{ platform: "x", posts: 2 }, { platform: "bluesky", posts: 2 }]);
  });
});
