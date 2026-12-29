import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

const host = vi.hoisted(() => ({
  mediaAllow: vi.fn(async () => {}),
  mediaUrl: vi.fn(async () => "http://127.0.0.1:4000/token"),
  readFileBase64: vi.fn(async () => "AAAA"),
}));
vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (path: string) => `asset://localhost${path}` }));
vi.mock("@bridge/commands", async (importOriginal) => ({ ...await importOriginal<typeof import("@bridge/commands")>(), isTauri: true, ...host }));

import { mediaKind, pathInPost, pathOnDisk, useMediaSource } from "./media";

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

describe("a file of a post on screen", () => {
  const show = async (path: string) => {
    const hook = renderHook(() => useMediaSource(path));
    await act(async () => {});
    return hook.result.current;
  };

  it("plays a video from the address the host streams it at", async () => {
    expect((await show("/p/t.mp4")).url).toBe("http://127.0.0.1:4000/token");
    expect(host.mediaUrl).toHaveBeenCalledWith("/p/t.mp4");
    expect(host.readFileBase64).not.toHaveBeenCalled();
  });

  it("shows a picture through the asset protocol", async () => {
    host.mediaUrl.mockClear();
    expect((await show("/p/t.png")).url).toBe("asset://localhost/p/t.png");
    expect(host.mediaAllow).toHaveBeenCalledWith("/p/t.png");
    expect(host.mediaUrl).not.toHaveBeenCalled();
  });
});
