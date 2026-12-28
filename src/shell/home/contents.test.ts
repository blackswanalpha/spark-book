import { describe, expect, it } from "vitest";
import { folderIn, sortFiles, sortTasks } from "./contents";

describe("a project's home", () => {
  it("picks posts, storyboards and clips out of the files", () => {
    expect(sortFiles("/work/teaser/", ["posts/2026-01-02-b.post.md", "posts/2026-02-01-a.post.md", "cut.MP4", "a.shots.md", "readme.md"])).toEqual({
      posts: ["/work/teaser/posts/2026-02-01-a.post.md", "/work/teaser/posts/2026-01-02-b.post.md"],
      boards: ["/work/teaser/a.shots.md"],
      clips: ["/work/teaser/cut.MP4"],
    });
  });

  it("puts the daily scripts first and keeps the order of the rest", () => {
    const task = (label: string) => ({ id: `npm:${label}`, label: `npm: ${label}`, command: label, source: "npm" });
    expect(sortTasks(["icons", "lint", "test:watch", "dev", "release"].map(task)).map((t) => t.command))
      .toEqual(["dev", "test:watch", "lint", "icons", "release"]);
  });

  it("names a file's folder from the project", () => {
    expect(folderIn("/work/teaser/src/app.ts", "/work/teaser")).toBe("src");
    expect(folderIn("/work/teaser/app.ts", "/work/teaser")).toBe("");
    expect(folderIn("/home/me/notes.md", "/work/teaser")).toBe("/home/me");
  });
});
