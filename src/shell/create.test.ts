import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = new Map<string, string>();
const dirs: string[] = [];
vi.mock("@bridge/commands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bridge/commands")>()),
  createFile: vi.fn(async (path: string, contents: string) => {
    if (disk.has(path)) throw { kind: "AlreadyExists", data: { path } };
    disk.set(path, contents);
  }),
  mkdir: vi.fn(async (path: string) => { dirs.push(path); }),
}));
vi.mock("./openDocument", () => ({ openPath: vi.fn(async (path: string) => ({ id: path, created: true })) }));

import { create, createNamed, isFileName } from "./create";
import { createFile } from "@bridge/commands";
import { useDocs } from "@store/documents";
import { useProjects } from "@store/projects";

const day = new Date(2026, 11, 29, 9);

beforeEach(() => {
  disk.clear();
  dirs.length = 0;
  vi.mocked(createFile).mockClear();
  useProjects.setState({ projects: [], openIds: [], activeId: null });
});

describe("create, with a project open", () => {
  beforeEach(() => { useProjects.getState().openProject("/work/teaser"); });

  it("writes a post into posts/, named by day and title", async () => {
    expect(await create("post", "Launch day!", {}, day)).toBe("/work/teaser/posts/2026-12-29-launch-day.post.md");
    expect(dirs).toEqual(["/work/teaser/posts"]);
    expect(disk.get("/work/teaser/posts/2026-12-29-launch-day.post.md")).toContain("title: Launch day!");
  });

  it("takes the next free name rather than touching a file that is there", async () => {
    disk.set("/work/teaser/storyboards/untitled.shots.md", "mine");
    expect(await create("storyboard", "", {}, day)).toBe("/work/teaser/storyboards/untitled-2.shots.md");
    expect(disk.get("/work/teaser/storyboards/untitled.shots.md")).toBe("mine");
  });

  it("says so when the folder cannot be written, and opens nothing", async () => {
    vi.mocked(createFile).mockRejectedValueOnce({ kind: "PermissionDenied", data: { path: "/work/teaser/notes.md" } });
    const said = vi.fn();
    window.addEventListener("spark:toast:error", said, { once: true });
    expect(await create("document", "notes", {}, day)).toBeNull();
    expect((said.mock.calls[0][0] as CustomEvent).detail.body).toContain("permission denied");
  });

  it("makes a file by name, with its folders", async () => {
    expect(await createNamed("src/lib/time.ts")).toBe("/work/teaser/src/lib/time.ts");
    expect(dirs).toEqual(["/work/teaser/src/lib"]);
  });
});

it("without a project, starts an untitled buffer and writes nothing", async () => {
  const id = await create("post", "", {}, day);
  expect(useDocs.getState().docs[id!]).toMatchObject({ name: "Untitled.post.md", path: null, mode: "social" });
  expect(createFile).not.toHaveBeenCalled();
});

it("knows a file name from a title", () => {
  expect(isFileName("app.ts")).toBe(true);
  expect(isFileName("src/app.ts")).toBe(true);
  expect(isFileName("Launch day teaser")).toBe(false);
  expect(isFileName("v2.0 launch")).toBe(false);
  expect(isFileName("../x.ts")).toBe(false);
  expect(isFileName("/etc/x.conf")).toBe(false);
});
