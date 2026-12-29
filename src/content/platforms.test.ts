import { describe, expect, it } from "vitest";
import {
  PLATFORMS, PLATFORM_IDS, composeUrl, findMarks, foldAt, measure, type PlatformId,
} from "./platforms";

const count = (p: PlatformId, text: string) => measure(p, text).count;
const FAMILY = "👨‍👩‍👧‍👦";

describe("the platform table", () => {
  it("names a source for every limit it states", () => {
    for (const id of PLATFORM_IDS) {
      const { text, title, fold, hashtags, media } = PLATFORMS[id];
      for (const fact of [text, title, fold, hashtags, media.max, media.image, media.video, media.bestVideo]) {
        if (fact) expect(fact.source, `${id}`).toMatch(/^https:\/\//);
      }
    }
  });
});

describe("counting", () => {
  it("counts a link on X as 23 whatever its length", () => {
    expect(count("x", `https://example.com/${"a".repeat(200)}`)).toBe(23);
    expect(count("x", "See https://a.io now")).toBe(4 + 23 + 4);
    expect(count("x", "See example.com now")).toBe(4 + 23 + 4);
  });

  it("leaves the full stop after a link outside it", () => {
    expect(count("x", "Read https://example.com/a.")).toBe(5 + 23 + 1);
    expect(count("x", "(https://example.com/a)")).toBe(25);
  });

  it("does not take a file name for a link", () => {
    expect(count("x", "node.js")).toBe(7);
    expect(count("x", "index.html")).toBe(10);
  });

  it("counts an emoji on X as 2 and CJK characters as 2 each", () => {
    expect(count("x", FAMILY)).toBe(2);
    expect(count("x", "🇰🇪")).toBe(2);
    expect(count("x", "日本語")).toBe(6);
    expect(count("x", "“Hi” – é")).toBe(8);
  });

  it("counts a decomposed accent on X as the composed letter", () => {
    expect(count("x", "e\u0301")).toBe(1);
  });

  it("counts graphemes on Bluesky and shortens links the way its app does", () => {
    expect(count("bluesky", FAMILY)).toBe(1);
    expect(count("bluesky", "https://example.com/")).toBe("example.com".length);
    expect(count("bluesky", "https://example.com/a-very-long-path/indeed"))
      .toBe("example.com/a-very-long-...".length);
  });

  it("counts emoji on Threads by their bytes", () => {
    expect(count("threads", "ab")).toBe(2);
    expect(count("threads", "👋")).toBe(4);
  });

  it("counts UTF-16 units elsewhere", () => {
    expect(count("linkedin", "👋a")).toBe(3);
    expect(count("linkedin", "https://example.com/abc")).toBe(23);
  });
});

describe("over the limit", () => {
  it("is not over at exactly the limit", () => {
    expect(measure("x", "a".repeat(280))).toMatchObject({ over: false, overflow: [], posts: ["a".repeat(280)] });
    expect(measure("linkedin", "a".repeat(3000)).over).toBe(false);
  });

  it("marks the characters past the limit", () => {
    expect(measure("linkedin", "a".repeat(3005))).toMatchObject({ over: true, count: 3005, overflow: [[3000, 3005]] });
  });

  it("does not cut an emoji in half", () => {
    const text = `${"a".repeat(2999)}👋b`;
    expect(measure("linkedin", text).overflow).toEqual([[2999, 3002]]);
  });

  it("marks the overflow in the text as written when it holds thread breaks", () => {
    const text = `${"a".repeat(2990)}\n---\n${"b".repeat(20)}`;
    const { overflow, count: n } = measure("linkedin", text);
    expect(n).toBe(2990 + 2 + 20);
    expect(text.slice(...overflow[0])).toBe("b".repeat(12));
  });
});

describe("threads", () => {
  const sentences = Array.from({ length: 12 }, (_, i) => `Sentence number ${i + 1} says a little more about it.`).join(" ");

  it("keeps one post when the text fits", () => {
    expect(measure("x", "Short.").posts).toEqual(["Short."]);
  });

  it("splits at the end of a sentence and numbers the posts", () => {
    const { posts, over } = measure("x", sentences);
    expect(over).toBe(true);
    expect(posts.length).toBeGreaterThan(1);
    posts.forEach((post, i) => {
      expect(post).toMatch(new RegExp(`it\\. \\(${i + 1}/${posts.length}\\)$`));
      expect(count("x", post)).toBeLessThanOrEqual(280);
    });
    expect(posts.map((p) => p.replace(/ \(\d+\/\d+\)$/, "")).join(" ")).toBe(sentences);
  });

  it("splits between words when a sentence is too long", () => {
    const words = Array.from({ length: 80 }, () => "wordy").join(" ");
    const { posts } = measure("bluesky", words);
    for (const p of posts) expect(p.replace(/ \(\d+\/\d+\)$/, "").split(" ").every((w) => w === "wordy")).toBe(true);
  });

  it("breaks a word only when it cannot fit in a post", () => {
    const { posts } = measure("x", "a".repeat(600));
    expect(posts.map((p) => p.replace(/ \(.*$/, "")).join("")).toBe("a".repeat(600));
    for (const p of posts) expect(count("x", p)).toBeLessThanOrEqual(280);
  });

  it("never splits a link", () => {
    const link = `https://example.com/${"p".repeat(60)}`;
    const { posts } = measure("threads", `${"word ".repeat(92)}${link} end`);
    expect(posts.some((p) => p.includes(link))).toBe(true);
  });

  it("makes room for two-digit numbers", () => {
    const { posts } = measure("x", "a word or two ".repeat(260).trim());
    expect(posts.length).toBeGreaterThan(9);
    for (const p of posts) expect(count("x", p)).toBeLessThanOrEqual(280);
  });

  it("breaks at a line of --- even when the text would fit", () => {
    expect(measure("x", "One.\n\n---\n\nTwo.")).toMatchObject({ over: false, posts: ["One. (1/2)", "Two. (2/2)"] });
  });

  it("drops empty posts between breaks", () => {
    expect(measure("x", "---\nOne.\n---\n---\nTwo.\n---").posts).toEqual(["One. (1/2)", "Two. (2/2)"]);
  });

  it("closes the break up where a platform has no threads", () => {
    expect(measure("linkedin", "One.\n\n---\n\nTwo.").posts).toEqual(["One.\n\nTwo."]);
  });

  it("stops on a link longer than a whole post", () => {
    const { posts } = measure("threads", `Look https://example.com/${"p".repeat(600)} there`);
    expect(posts.length).toBe(3);
  });
});

describe("links, mentions and hashtags", () => {
  const kinds = (p: PlatformId, text: string) => findMarks(p, text).map((m) => [m.kind, text.slice(m.start, m.end)]);

  it("finds each one a platform makes clickable", () => {
    expect(kinds("x", "Hi @spark_book, see https://spark.dev/a #launch-day #1"))
      .toEqual([["mention", "@spark_book"], ["link", "https://spark.dev/a"], ["hashtag", "#launch"]]);
  });

  it("leaves a link in an Instagram caption as text", () => {
    expect(kinds("instagram", "https://spark.dev #a")).toEqual([["hashtag", "#a"]]);
  });

  it("does not read an address or a link's fragment as a mention or hashtag", () => {
    expect(kinds("x", "me@example.org https://a.io/#top")).toEqual([["link", "https://a.io/#top"]]);
  });
});

describe("the fold", () => {
  it("shows a short post whole", () => {
    expect(foldAt("linkedin", "Short.")).toBeNull();
  });

  it("cuts between words at about the published length", () => {
    const text = "word ".repeat(100).trim();
    const at = foldAt("linkedin", text)!;
    expect(at).toBeLessThanOrEqual(PLATFORMS.linkedin.fold!.value);
    expect(text.slice(0, at)).toMatch(/word$/);
  });

  it("never cuts where the platform shows the whole post", () => {
    expect(foldAt("x", "word ".repeat(100))).toBeNull();
  });
});

describe("the compose page", () => {
  it("fills in the text where the platform takes it", () => {
    expect(composeUrl("bluesky", "Hi & bye\n#a")).toBe("https://bsky.app/intent/compose?text=Hi%20%26%20bye%0A%23a");
  });

  it("opens the plain page elsewhere", () => {
    expect(composeUrl("tiktok", "Hi")).toBe(PLATFORMS.tiktok.compose.url);
  });
});
