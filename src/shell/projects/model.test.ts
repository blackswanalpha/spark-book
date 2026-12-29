import { describe, expect, it } from "vitest";
import { EMPTY_WORKSPACE, type Project } from "@store/projects";
import {
  avatarIndex,
  filterRows,
  folderNameProblem,
  initials,
  parentOf,
  repoName,
  suggestedLocation,
  tildify,
  AVATAR_COLORS,
} from "./model";

const project = (id: string, lastOpened: number): Project => ({
  id, rootPath: id, name: id.split("/").pop() ?? id, lastOpened, workspace: EMPTY_WORKSPACE,
});

describe("filterRows", () => {
  const rows = [
    project("/home/me/code/spark-book", 3),
    project("/home/me/work/api", 2),
    project("/srv/sites/blog", 1),
  ];

  it("returns everything for an empty query", () => {
    expect(filterRows(rows, "  ")).toHaveLength(3);
  });

  it("ranks name matches before path and branch matches", () => {
    const branches = new Map([["/srv/sites/blog", "sb-redesign"]]);
    const out = filterRows(rows, "sb", branches).map((m) => m.row.id);
    expect(out[0]).toBe("/home/me/code/spark-book");
    expect(out).toContain("/srv/sites/blog");
    expect(out).not.toContain("/home/me/work/api");
  });

  it("matches a path segment", () => {
    expect(filterRows(rows, "work").map((m) => m.row.id)).toEqual(["/home/me/work/api"]);
  });
});

describe("presentation", () => {
  it("derives two-letter initials", () => {
    expect(initials("spark-book")).toBe("SB");
    expect(initials("sparkEditor")).toBe("SE");
    expect(initials("API")).toBe("AP");
    expect(initials("x")).toBe("X");
    expect(initials("---")).toBe("?");
    expect(initials("my great app")).toBe("MG");
  });

  it("keeps avatar colours stable and in range", () => {
    const i = avatarIndex("/home/me/app");
    expect(i).toBe(avatarIndex("/home/me/app"));
    expect(i).toBeGreaterThanOrEqual(0);
    expect(i).toBeLessThan(AVATAR_COLORS);
  });

  it("shortens paths under home", () => {
    expect(tildify("/home/me/code", "/home/me")).toBe("~/code");
    expect(tildify("/home/me", "/home/me/")).toBe("~");
    expect(tildify("/home/meow/x", "/home/me")).toBe("/home/meow/x");
    expect(tildify("/srv/x", null)).toBe("/srv/x");
  });

  it("finds the parent folder", () => {
    expect(parentOf("/home/me/app")).toBe("/home/me");
    expect(parentOf("/home/me/app/")).toBe("/home/me");
    expect(parentOf("/app")).toBe("/");
  });

  it("suggests the latest project's parent, else home", () => {
    const rows = [project("/a/one", 1), project("/b/two", 5), { ...project("loose", 9), rootPath: null }];
    expect(suggestedLocation(rows, "/home/me")).toBe("/b");
    expect(suggestedLocation([], "/home/me")).toBe("/home/me");
    expect(suggestedLocation([], null)).toBe("/");
  });
});

describe("names", () => {
  it("rejects names that are not one folder", () => {
    expect(folderNameProblem("app")).toBeNull();
    expect(folderNameProblem(" ")).not.toBeNull();
    expect(folderNameProblem("..")).not.toBeNull();
    expect(folderNameProblem("a/b")).not.toBeNull();
    expect(folderNameProblem("a\\b")).not.toBeNull();
    expect(folderNameProblem("x".repeat(256))).not.toBeNull();
  });

  it("picks the folder git would clone into", () => {
    expect(repoName("https://github.com/a/spark-book.git")).toBe("spark-book");
    expect(repoName("git@github.com:a/b.git")).toBe("b");
    expect(repoName("https://github.com/a/b/")).toBe("b");
    expect(repoName("")).toBe("");
  });
});
