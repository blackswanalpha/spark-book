import { describe, expect, it } from "vitest";
import { mediaKind, pathInPost, pathOnDisk } from "./media";

describe("a media path in a post", () => {
  it.each([
    ["/p/posts/a.post.md", "/p/posts/media/t.mp4", "media/t.mp4"],
    ["/p/posts/a.post.md", "/p/media/t.mp4", "../media/t.mp4"],
    ["/p/a/b/c.post.md", "/q/t.mp4", "../../../q/t.mp4"],
    ["/a.post.md", "/t.mp4", "t.mp4"],
    ["C:\\p\\posts\\a.post.md", "c:\\p\\media\\t.mp4", "../media/t.mp4"],
    ["C:\\p\\a.post.md", "D:\\t.mp4", "D:\\t.mp4"],
  ])("from %s to %s is %s", (post, file, link) => {
    expect(pathInPost(post, file)).toBe(link);
  });

  it.each([
    ["/p/posts/a.post.md", "../media/t.mp4", "/p/media/t.mp4"],
    ["/p/posts/a.post.md", "/abs/t.mp4", "/abs/t.mp4"],
    ["C:\\p\\posts\\a.post.md", "../media/t.mp4", "C:\\p\\media\\t.mp4"],
    ["C:\\p\\a.post.md", "D:\\t.mp4", "D:\\t.mp4"],
    [null, "/abs/t.mp4", "/abs/t.mp4"],
    [null, "t.mp4", null],
  ])("in %s, %s is the file %s", (post, link, file) => {
    expect(pathOnDisk(post, link)).toBe(file);
  });

  it("is absolute in a post that has no file yet", () => {
    expect(pathInPost(null, "/p/t.mp4")).toBe("/p/t.mp4");
  });
});

it("knows pictures and videos by their ending", () => {
  expect([mediaKind("a.PNG"), mediaKind("b.mov"), mediaKind("c.txt"), mediaKind("d")]).toEqual(["image", "video", null, null]);
});
