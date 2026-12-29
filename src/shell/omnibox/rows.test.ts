import { describe, expect, it } from "vitest";
import { EMPTY_WORKSPACE, type Project } from "@store/projects";
import { rowsFor, type Sources } from "./rows";

const project = (id: string): Project => ({ id, rootPath: id, name: id.split("/").pop()!, lastOpened: 1, workspace: EMPTY_WORKSPACE });
const command = (id: string, title: string, keywords: string[] = []) => ({ id, title, keywords, category: "View", run: () => {} });

const sources: Sources = {
  commands: [
    command("view.toggleSidebar", "Toggle Sidebar", ["explorer"]),
    command("file.save", "Save"),
    command("agent.claude", "Start Claude Code", ["agent", "ai"]),
  ],
  projects: [project("/work/teaser"), project("/work/api")],
  frontId: "/work/teaser",
  root: "/work/teaser",
  files: ["src/save.ts", "src/app.ts", "posts/launch.post.md"],
  recents: ["/work/teaser/src/app.ts", "/home/me/notes.md"],
};
const flat = (q: string) => rowsFor(q, sources).flatMap((g) => g.rows);

describe("rowsFor", () => {
  it("offers something to start, recent files and the other projects before anything is typed", () => {
    const groups = rowsFor("", sources);
    expect(groups.map((g) => g.title)).toEqual(["Create", "Recent files", "Projects"]);
    expect(groups[2].rows.map((r) => r.title)).toEqual(["api"]);
  });

  it("reads what to make and its name from one line", () => {
    for (const q of ["post Launch day", "new post Launch day", "tweet Launch day"]) {
      expect(flat(q)[0].action).toEqual({ do: "create", kind: "post", title: "Launch day" });
    }
    expect(flat("storyb")[0].action).toEqual({ do: "create", kind: "storyboard", title: "" });
  });

  describe("one word that names a file as well as a kind of thing to make", () => {
    const first = (q: string, files: string[], projects: Project[] = []) =>
      rowsFor(q, { ...sources, files, recents: [], projects: [...sources.projects, ...projects] }).flatMap((g) => g.rows)[0];

    it.each([
      ["script", "script.md"], ["thread", "thread.md"], ["intro", "intro.md"], ["Script", "notes/launch-script.md"],
      ["thread", "posts/2026-12-30-thread-one.post.md"], ["text", "src/richText.ts"],
      // A word half typed is as much the start of a name as of a kind.
      ["doc", "docker-compose.yml"], ["ima", "images.ts"],
    ])("%s finds %s", (q, file) => {
      expect(first(q, ["src/save.ts", "scripts/build.ts", file, "a.shots.md"]).action).toMatchObject({ do: "file", path: `/work/teaser/${file}` });
    });

    it("finds a recent file elsewhere, and another project", () => {
      const recents = ["/home/me/script.md"];
      expect(rowsFor("script", { ...sources, recents })[0].rows[0].action).toEqual({ do: "file", path: "/home/me/script.md" });
      expect(first("script", ["script.md"], [project("/work/script")]).action).toMatchObject({ do: "project", project: { id: "/work/script" } });
      // The one in front is no place to go.
      const front = project("/work/script");
      expect(rowsFor("script", { ...sources, projects: [front], frontId: front.id })[0].rows[0].action).toMatchObject({ do: "create" });
    });

    it.each([
      ["post", "posts/2026-12-30-launch.post.md"], ["post", "postcss.config.js"], ["script", "scripts/build.ts"],
      ["storyboard", "teaser.shots.md"], ["image", "logo.png"], ["png", "logo.png"],
    ])("%s still creates beside %s", (q, file) => {
      expect(first(q, [file]).action).toMatchObject({ do: "create", title: "" });
    });

    it("still creates when it is told to, or given a title", () => {
      expect(first("new script", ["script.md"]).action).toEqual({ do: "create", kind: "storyboard", title: "" });
      expect(first("script intro", ["script.md"]).action).toEqual({ do: "create", kind: "storyboard", title: "intro" });
    });
  });

  it("turns any title into something new, last in the list", () => {
    const rows = flat("Summer campaign");
    expect(rows.slice(-3).map((r) => r.action)).toEqual([
      { do: "create", kind: "post", title: "Summer campaign" },
      { do: "create", kind: "storyboard", title: "Summer campaign" },
      { do: "create", kind: "document", title: "Summer campaign" },
    ]);
  });

  it("finds a file, with the line to go to", () => {
    expect(flat("app.ts:12")[0].action).toMatchObject({ do: "file", path: "/work/teaser/src/app.ts", line: 12 });
  });

  it("finds a command by title or keyword", () => {
    expect(flat("claude")[0].action).toEqual({ do: "command", id: "agent.claude" });
    expect(flat("explorer").map((r) => r.id)).toContain("cmd:view.toggleSidebar");
  });

  it("switches project by name", () => {
    expect(flat("api").find((r) => r.action.do === "project")?.title).toBe("api");
  });

  it("shows commands alone after >", () => {
    expect(rowsFor(">", sources)[0].rows).toHaveLength(3);
    expect(rowsFor("> sav", sources).flatMap((g) => g.rows).map((r) => r.id)).toEqual(["cmd:file.save"]);
  });

  it("offers a new file for a name with an ending", () => {
    expect(flat("src/time.ts").at(-1)?.action).toEqual({ do: "createFile", name: "src/time.ts" });
  });
});
