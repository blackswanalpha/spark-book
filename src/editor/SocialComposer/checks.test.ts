import { describe, expect, it } from "vitest";
import { parsePost, type Post } from "@/content/post";
import type { PlatformId } from "@/content/platforms";
import { notesFor, ratioLabel, type MediaFacts } from "./checks";

const post = (patch: Partial<Post>): Post => ({ ...parsePost(""), title: "A title", ...patch });
const texts = (platform: PlatformId, patch: Partial<Post>, media: MediaFacts[] = []) =>
  notesFor(platform, post(patch), media).map((n) => n.text);

const picture = (width: number, height: number, path = "a.png"): MediaFacts => ({ path, kind: "image", width, height });
const video = (width: number, height: number, path = "v.mp4"): MediaFacts => ({ path, kind: "video", width, height });

describe("notesFor", () => {
  it("has nothing to say about a post that fits", () => {
    for (const p of ["x", "linkedin", "threads", "bluesky", "facebook"] as const) {
      expect(texts(p, { shared: "Short. https://a.io #one" }, [picture(1600, 900)])).toEqual([]);
    }
    expect(texts("instagram", { shared: "Short. #one" }, [picture(1080, 1350)])).toEqual([]);
  });

  it("says how far over the limit a text is, in the platform's own count", () => {
    expect(texts("linkedin", { shared: "word ".repeat(601).trim() })).toContain("4 characters over LinkedIn's limit of 3,000.");
    expect(notesFor("linkedin", post({ shared: "a".repeat(3001) }), [])[0].tone).toBe("danger");
  });

  it("says a long post goes out as a thread instead", () => {
    const notes = notesFor("x", post({ shared: "word ".repeat(80) }), []);
    expect(notes).toEqual([{ id: "thread", tone: "info", text: "Goes out on X as a thread of 2 posts." }]);
  });

  it("reads the platform's own text", () => {
    expect(texts("linkedin", { shared: "Short.", own: { linkedin: "a".repeat(3001) } })).toHaveLength(2);
  });

  it("counts hashtags against the limit", () => {
    expect(texts("threads", { shared: "#a #b" })).toEqual(["2 hashtags. Threads takes 1. Only the first tag becomes the topic."]);
    expect(texts("instagram", { shared: "#a #b #c #d #e #f" }, [picture(1, 1)])).toEqual(["6 hashtags. Instagram is reported to take 5."]);
  });

  it("warns that a link in a caption cannot be clicked", () => {
    expect(texts("instagram", { shared: "https://a.io" }, [picture(1, 1)])).toEqual(["A link in an Instagram caption cannot be clicked."]);
    expect(texts("tiktok", { shared: "https://a.io" }, [picture(1, 1)])).toEqual(["A link in a TikTok caption cannot be clicked."]);
  });

  it("warns about a first line longer than the feed shows", () => {
    expect(texts("linkedin", { shared: `${"a ".repeat(125).trim()}\nMore.` }))
      .toEqual(["The first line is 249 characters. The feed shows about 210 before “more”."]);
  });

  it("asks for what a platform cannot do without", () => {
    expect(texts("instagram", {})).toEqual(["Instagram needs a picture or a video."]);
    expect(texts("youtube", { title: "" })).toEqual(["YouTube needs a title.", "YouTube needs a video."]);
    expect(texts("youtube", {}, [picture(1, 1)])).toEqual(["YouTube needs a video."]);
  });

  it("checks how many files there are and whether they go together", () => {
    const five = [1, 2, 3, 4, 5].map((n) => picture(100, 100, `${n}.png`));
    expect(texts("x", {}, five)).toEqual(["5 files. X takes 4."]);
    expect(texts("linkedin", {}, [picture(100, 100), video(100, 100)])).toEqual(["LinkedIn takes pictures or a video in one post, not both."]);
    expect(texts("youtube", { title: "T" }, [picture(100, 100), video(1920, 1080)])).toEqual(["YouTube takes a video and no pictures."]);
  });

  it("checks the shape of each file", () => {
    expect(texts("instagram", {}, [picture(3000, 1000, "media/wide.png")])).toEqual(["wide.png is 3:1. Instagram takes 4:5 to 1.91:1 and crops the rest."]);
    expect(texts("instagram", {}, [video(1920, 1080)])).toEqual(["v.mp4 is 16:9. Instagram recommends 9:16 for video."]);
    expect(texts("youtube", {}, [video(1080, 1920)])).toEqual(["v.mp4 is 9:16. YouTube posts it as a Short if it runs 3 minutes or less."]);
  });

  it("does not judge a file whose size is not known yet", () => {
    expect(texts("instagram", {}, [{ path: "a.png", kind: "image" }])).toEqual([]);
  });
});

describe("ratioLabel", () => {
  it.each([[1920, 1080, "16:9"], [1080, 1350, "4:5"], [500, 500, "1:1"], [1920, 1088, "16:9"], [1910, 1000, "1.91:1"], [1000, 700, "1.43:1"], [700, 1000, "1:1.43"]])(
    "%i by %i is %s", (w, h, label) => expect(ratioLabel(w / h)).toBe(label));
});
