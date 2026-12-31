import { describe, expect, it } from "vitest";
import { EMPTY_WORKSPACE, type Project } from "@store/projects";
import type { SessionCard } from "@bridge/console";
import { rowsFor, type Sources } from "./rows";

const project = (id: string): Project => ({ id, rootPath: id, name: id.split("/").pop()!, lastOpened: 1, workspace: EMPTY_WORKSPACE });
const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;
const session = (id: string, title: string, more: Partial<SessionCard> = {}): SessionCard => ({
  agent: "claude", id, title, cwd: "/work/teaser", lastPrompt: null, recap: null, branch: "main", started: NOW - 9 * HOUR, updated: NOW - 3 * HOUR,
  prompts: 2, pulls: [], cost: null, bytes: 1, ...more,
});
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
  sessions: [],
  now: NOW,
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

  it.each(["", "post", "new post script", "script", "app", "fix the", ">", "claude"])("no two rows are the same for %j", (q) => {
    const ids = flat(q).map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  describe("sessions with agents", () => {
    const sessions = [
      session("1", "Rework the species index", { lastPrompt: "sort it by family" }),
      session("2", "Fix the map that jumps", { agent: "codex", branch: null, lastPrompt: "open the pull request" }),
      session("3", "Captions for the film"), session("4", "Fix the search"),
    ];
    const of = (q: string) => rowsFor(q, { ...sources, sessions }).find((g) => g.title === "Sessions")?.rows ?? [];

    it("are there before anything is typed: the latest three, after the recent files", () => {
      expect(rowsFor("", { ...sources, sessions }).map((g) => g.title)).toEqual(["Create", "Recent files", "Sessions", "Projects"]);
      expect(of("").map((r) => r.detail)).toEqual(["Claude Code · main · 3h", "Codex · 3h", "Claude Code · main · 3h"]);
    });

    it("are found by title, and by what was asked last", () => {
      expect(of("fix the").map((r) => r.title)).toEqual(["Fix the search", "Fix the map that jumps"]);
      expect(of("species")[0]).toMatchObject({ action: { do: "session", card: { id: "1" } }, hits: [11, 12, 13, 14, 15, 16, 17] });
      expect(of("pull request").map((r) => r.title)).toEqual(["Fix the map that jumps"]);
      expect(of("zebra")).toEqual([]);
    });

    it("are five at most, and never before the command that is named", () => {
      const many = Array.from({ length: 9 }, (_, i) => session(`c${i}`, "Start Claude Code in CI"));
      const groups = rowsFor("start claude", { ...sources, sessions: many });
      expect(groups[0].rows[0].id).toBe("cmd:agent.claude");
      expect(groups.find((g) => g.title === "Sessions")?.rows).toHaveLength(5);
    });
  });
});
