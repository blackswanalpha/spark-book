import { describe, it, expect } from "vitest";
import { ChangeSet, Text } from "@codemirror/state";
import { applyToRaw, lineBreakOf, toEditorText } from "./lineEndings";

const edit = (raw: string, changes: { from: number; to?: number; insert?: string }[], eol = "\r\n") =>
  applyToRaw(raw, ChangeSet.of(changes, toEditorText(raw).length), eol);

describe("applyToRaw", () => {
  it("keeps every ending outside the edit, and gives new lines the file's own", () => {
    expect(edit("a\r\nb\nc\rd", [{ from: 2, to: 3, insert: "x\ny" }, { from: 7, insert: "!" }]))
      .toBe("a\r\nx\r\ny\nc\rd!");
  });

  it("deletes a two-character line break whole", () => {
    expect(edit("a\r\nb\r\nc", [{ from: 1, to: 2 }])).toBe("ab\r\nc");
  });

  it("does not fuse a lone return with the newline it lands beside", () => {
    expect(toEditorText(edit("a\rb\nc", [{ from: 2, to: 3 }]))).toBe("a\n\nc");
  });

  it("always reads back as the editor's text, for any endings and any edits", () => {
    let seed = 7;
    const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const pick = (parts: string[], n: number) => Array.from({ length: rand(n) }, () => parts[rand(parts.length)]).join("");
    for (let i = 0; i < 3000; i++) {
      const raw = pick(["a", "bc", "\n", "\r\n", "\r"], 14);
      const shown = toEditorText(raw);
      const from = rand(shown.length + 1);
      const to = from + rand(shown.length - from + 1);
      const next = to + rand(shown.length - to + 1);
      const changes = ChangeSet.of(
        [{ from, to, insert: Text.of(pick(["x", "\n"], 5).split("\n")) }, { from: next, insert: pick(["y", "\n"], 3) }],
        shown.length,
      );
      const eol = ["\n", "\r\n", "\r"][rand(3)];
      expect(toEditorText(applyToRaw(raw, changes, eol)), JSON.stringify({ raw, from, to, next, eol }))
        .toBe(changes.apply(Text.of(shown.split("\n"))).toString());
    }
  });
});

describe("lineBreakOf", () => {
  it("reads the first line break", () => {
    expect(["a\r\nb\n", "a\nb\r\n", "a\rb", "a"].map(lineBreakOf)).toEqual(["\r\n", "\n", "\r", null]);
  });
});
