/* How a repository stands, in words, and which session belongs to which folder. */
import { describe, expect, it } from "vitest";
import type { Repo, SessionCard } from "@bridge/console";
import { checked, knownPulls, lastIn, standing, uncommitted } from "./words";

const repo = (more: Partial<Repo>): Repo => ({ root: "/app", name: "app", branch: "main", upstream: "origin/main", ahead: 0, behind: 0, changed: [], total: 0, worktrees: [], web: "https://github.com/a/app", ...more });
const card = (id: string, cwd: string, pulls: string[] = []): SessionCard => ({
  agent: "claude", id, cwd, title: id, lastPrompt: null, recap: null, branch: null, started: 1, updated: 2, prompts: 1, cost: null, bytes: 1,
  pulls: pulls.map((url) => ({ url, number: 1, repo: "a/app" })),
});

describe("words", () => {
  it.each([
    [{ ahead: 1 }, "1 commit to push"], [{ behind: 3 }, "3 commits to pull"], [{ ahead: 2, behind: 1 }, "2 to push and 1 to pull"], [{}, "Nothing to push or pull"],
    // Without a copy elsewhere, zero commits ahead says nothing.
    [{ upstream: null }, "Not pushed yet"], [{ upstream: null, web: null }, "Only on this computer"], [{ branch: null, upstream: null }, "Not on a branch"],
  ])("%o stands as %s", (more, says) => expect(standing(repo(more))).toBe(says));

  it("says when GitHub was asked, also after a week", () => {
    const at = new Date(2026, 11, 1).getTime();
    expect([0, 5, 300].map((m) => checked(at, at + m * 60_000))).toEqual(["Checked now", "Checked 5m ago", "Checked 5h ago"]);
    expect(checked(at, at + 9 * 86_400_000)).not.toMatch(/ago/);
  });
  it("does not call a worktree clean that nobody looked at", () => {
    const tree = (changed: number | null) => uncommitted({ path: "/x", branch: null, changed });
    expect([tree(0), tree(3), tree(null)]).toEqual(["Clean", "3 not committed", "Not looked at"]);
  });
  it("gives a session to the innermost checkout that it ran in", () => {
    const folders = ["/app", "/app/.worktrees/map", "/app/.worktrees/map-two"];
    const cards = [card("two", "/app/.worktrees/map-two"), card("deep", "/app/.worktrees/map/site"), card("older", "/app/.worktrees/map"), card("main", "/app/src")];
    expect(folders.map((f) => lastIn(f, folders, cards)?.id)).toEqual(["main", "deep", "two"]);
    expect(lastIn("/elsewhere", folders, cards)).toBeNull();
  });
  it("lists a pull request once, and only for its own repository", () => {
    const cards = [card("new", "/app", ["https://github.com/a/app/pull/1"]), card("old", "/app", ["https://github.com/a/app/pull/1", "https://github.com/a/app-two/pull/9"])];
    expect(knownPulls(cards, new Map(), "https://github.com/a/app").map((p) => [p.url, p.session.id])).toEqual([["https://github.com/a/app/pull/1", "new"]]);
    expect(knownPulls(cards, new Map(), null)).toHaveLength(2);
    // What a transcript had more than the list of sessions.
    const read = { files: [], links: [], pulls: [1, 2].map((number) => ({ number, url: `https://github.com/a/app/pull/${number}`, repo: "a/app" })) };
    expect(knownPulls(cards, new Map([["claude-old", read]]), "https://github.com/a/app").map((p) => [p.number, p.session.id])).toEqual([[1, "new"], [2, "old"]]);
  });
});
