/* sparkBook · src/console/views/history/find.test.ts */
import { describe, expect, it } from "vitest";
import type { Entry } from "../../model";
import { choices, excerpt, insideOf, itemOf, markOne, markTo, matches, NO_MARKS, pieces, wordsOf } from "./find";

const entry = (to: Partial<Entry>): Entry => ({
  agent: "claude", id: "a", cwd: "/p", title: "Fix the map", lastPrompt: null, recap: null, branch: null,
  started: 0, updated: 0, prompts: null, pulls: [], cost: null, bytes: 0, live: null, thread: null, ...to,
});

describe("finding", () => {
  it("wants every word, wherever it is", () => {
    const e = entry({ lastPrompt: "open the pull request", recap: "Two listeners on one gesture.", branch: "fix/map-zoom" });
    expect(matches(e, wordsOf("ZOOM  listeners"))).toBe(true);
    expect(matches(e, wordsOf("pull map"))).toBe(true);
    expect(matches(e, wordsOf("map heron"))).toBe(false);
    // Its letters are all there, in order.
    expect(matches(e, wordsOf("fxmp"))).toBe(false);
    expect(matches(e, wordsOf("   "))).toBe(true);
  });

  it("shows the line that has the word, and the recap when neither is asked for", () => {
    const e = entry({ recap: "It is fixed.", lastPrompt: "open the pull request" });
    expect(itemOf(e, []).line?.text).toBe("It is fixed.");
    expect(itemOf(e, ["pull"]).line?.text).toBe("open the pull request");
    expect(itemOf(entry({ lastPrompt: "Fix the map" }), []).line).toBeNull();
  });

  it("marks what was looked for, also when it looks like a pattern", () => {
    expect(pieces("Maps and map", ["map", "maps"])).toEqual(["", "Maps", " and ", "map", ""]);
    expect(pieces("a (b) c", ["(b)"])).toEqual(["a ", "(b)", " c"]);
    expect(pieces("as it is", [])).toEqual(["as it is"]);
  });

  it("starts a long text shortly before the word", () => {
    const text = `${"word ".repeat(200)}heron\nplate ${"word ".repeat(200)}`;
    const cut = excerpt(text, ["heron"]);
    expect(cut).toMatch(/^…(word )+heron plate word/);
    expect(cut.indexOf("heron")).toBeLessThan(30);
    expect(cut.length).toBeLessThan(300);
    expect(excerpt("short heron", ["heron"])).toBe("short heron");
    expect(excerpt(`${"x".repeat(90)}heron`, ["heron"])).toMatch(/^…x+heron$/);
  });

  it("lists a session once, with the first hit in it", () => {
    const hit = { agent: "claude" as const, at: 0, who: "you" as const };
    const items = insideOf(
      "the map",
      [{ ...hit, id: "a", text: "listed" }, { ...hit, id: "b", text: "one" }, { ...hit, id: "b", text: "two" }, { ...hit, id: "gone", text: "no card" }],
      [entry({ id: "a" }), entry({ id: "b" })],
      new Set(["claude-a"]),
    );
    expect(items.map((i) => [i.key, i.line?.text, i.words])).toEqual([["claude-b", "one", ["the map"]]]);
  });

  it("offers a choice only where there is one", () => {
    const pull = [{ number: 1, url: "u", repo: "r" }];
    expect(choices([entry({ branch: "main", pulls: pull }), entry({ branch: "main", pulls: pull }), entry({})])).toEqual({ agents: [], branches: [], pulls: true });
    expect(choices([entry({ branch: "main", pulls: pull }), entry({ agent: "codex", branch: "b", pulls: pull })])).toEqual({ agents: ["claude", "codex"], branches: ["main", "b"], pulls: false });
  });
});

describe("marking", () => {
  const order = ["a", "b", "c", "d", "e"];
  const keys = (m: { keys: ReadonlySet<string> }) => [...m.keys].sort().join("");

  it("lets a range grow and shrink, and keeps what was marked before", () => {
    let m = markOne(markOne(NO_MARKS, "e"), "b");
    m = markTo(m, order, "b", "d");
    expect(keys(m)).toBe("bcde");
    m = markTo(m, order, "d", "a");
    expect(keys(m)).toBe("abe");
    expect(keys(markOne(m, "e"))).toBe("ab");
  });

  it("starts from the chosen row when the one marked last is filtered out", () => {
    const m = markOne(NO_MARKS, "x");
    expect(keys(markTo(m, order, "b", "c"))).toBe("bcx");
  });
});
