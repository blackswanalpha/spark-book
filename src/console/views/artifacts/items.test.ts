/* What came of the work, in one list, and whose work it was. */
import { describe, expect, it } from "vitest";
import type { LiveAgent, SessionCard } from "@bridge/console";
import { onlyAtWork } from "./atWork";
import { isOf, itemsOf, matches, type Found, type Kind } from "./items";

const card = (id: string, started: number, updated: number, more: Partial<SessionCard> = {}): SessionCard => ({
  agent: "claude", id, cwd: "/app", title: id, lastPrompt: null, recap: null, branch: null, started, updated, prompts: 1, pulls: [], cost: null, bytes: 1, ...more,
});
const live = (session: string, status: LiveAgent["status"]): LiveAgent => ({ agent: "claude", session, status, pid: 1, cwd: "/app", name: null, since: 0, terminal: null, attended: true });
const media = (path: string, modified: number) => ({ path, modified, size: 1 });

describe("onlyAtWork", () => {
  const cards = [card("b", 200, 300), card("a", 100, 250)];
  it("names a session only when it was the only one at work", () => {
    expect(onlyAtWork(cards, [], 150)?.id).toBe("a");
    expect(onlyAtWork(cards, [], 280)?.id).toBe("b");
    expect(onlyAtWork(cards, [], 225)).toBeNull();
    expect(onlyAtWork(cards, [], 50)).toBeNull();
    expect(onlyAtWork(cards, [], 400)).toBeNull();
  });
  it("counts one that is busy with a long command, though its transcript stands still", () => {
    expect(onlyAtWork(cards, [live("a", "busy")], 280)).toBeNull();
    expect(onlyAtWork(cards, [live("a", "busy")], 400)?.id).toBe("a");
    expect(onlyAtWork(cards, [live("a", "waiting")], 280)?.id).toBe("b");
  });
});

describe("itemsOf", () => {
  const found = (files: string[], links: string[] = [], pulls: Found["pulls"] = []): Found => ({ files: files.map((path) => ({ path, edits: 1 })), links: links.map((url) => ({ url, title: null })), pulls });
  const pull = { number: 7, url: "https://github.com/a/b/pull/7", repo: "a/b" };
  const cards = [card("new", 200, 300, { pulls: [pull] }), card("old", 100, 150, { pulls: [pull] })];
  const items = itemsOf("/app", cards, [], new Map([
    ["claude-new", found(["/app/a.ts", "/tmp/scratch/try.py"], ["https://claude.ai/x"])],
    ["claude-old", found(["/app/a.ts", "/app/notes.md"])],
  ]), [media("/app/film.mp4", 120), media("/app/notes.md", 900), media("/app/photo.png", 20)]);
  const by = (id: string) => items.find((i) => i.id === id);

  it("lists each thing once, the latest first, with the session that touched it last", () => {
    expect(items.map((i) => [i.id, i.session?.id ?? null])).toEqual([
      ["/app/a.ts", "new"], ["https://claude.ai/x", "new"], [pull.url, "new"], ["/app/notes.md", "old"], ["/app/film.mp4", "old"], ["/app/photo.png", null],
    ]);
  });
  it("tells what a session changed from what was only written while it ran", () => {
    expect(by("/app/notes.md")).toMatchObject({ edited: true, t: 150 });
    expect(by("/app/film.mp4")).toMatchObject({ edited: false, t: 120 });
  });
  it("adds the pull requests that only the transcript has, each once", () => {
    const older = { number: 3, url: "https://github.com/a/b/pull/3", repo: "a/b" };
    const all = itemsOf("/app", cards, [], new Map([["claude-old", found([], [], [older, pull])]]), []);
    expect(all.map((i) => [i.id, i.session?.id])).toEqual([[pull.url, "new"], [older.url, "old"]]);
  });
  it("sorts them into kinds", () => {
    const of = (kind: Kind) => items.filter((i) => isOf(i, kind)).map((i) => i.id);
    expect(of("file")).toEqual(["/app/a.ts", "/app/notes.md"]);
    expect(of("media")).toEqual(["/app/notes.md", "/app/film.mp4", "/app/photo.png"]);
    expect(of("page")).toEqual(["https://claude.ai/x"]);
    expect(of("pull")).toEqual([pull.url]);
  });
  it("finds a thing by words of its name and folder, but not by the project's own path", () => {
    expect(items.filter((i) => matches(i, "NOTES md", "/app")).map((i) => i.id)).toEqual(["/app/notes.md"]);
    expect(items.filter((i) => i.kind === "file" && matches(i, "app", "/app"))).toEqual([]);
    expect(items.filter((i) => matches(i, "#7", "/app")).map((i) => i.id)).toEqual([pull.url]);
  });
});
