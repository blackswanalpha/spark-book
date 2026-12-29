/* sparkBook — selection over glyphs that are not one cell, one code unit

   The bug these pin down: a row was flattened to a string with one code
   point per cell and then sliced by UTF-16 offset. The blank left in a
   wide glyph's second cell was copied as a space, and everything after an
   emoji came back shifted by one. */
import { describe, expect, it } from "vitest";
import type { PtyRow } from "@bridge/pty";
import type { Grid } from "./grid";
import { linkAt, linksIn } from "./links";
import { selectionText, wordAt, type Selection } from "./selection";

const COLS = 40;

/** A row exactly as the host sends one: each wide glyph is a span of its
    own and the next span starts two columns on. */
function row(y: number, ...spans: [number, string][]): PtyRow {
  return { y, spans: spans.map(([col, text]) => ({ col, text })) };
}

const NIHONGO: [number, string][] = [[0, "日"], [2, "本"], [4, "語"]];
const DEPLOY: Grid = [row(0, [0, "🚀"], [2, " deploy now"])];

function copy(grid: Grid, from: number, to: number): string {
  const sel: Selection = { anchor: { row: 0, col: from }, focus: { row: 0, col: to }, mode: "char" };
  return selectionText(grid, sel, COLS);
}

function doubleClick(grid: Grid, col: number): string {
  return selectionText(grid, wordAt(grid, { row: 0, col }, COLS), COLS);
}

describe("copying wide glyphs", () => {
  it("copies CJK without spaces between the glyphs", () => {
    expect(copy([row(0, ...NIHONGO)], 0, COLS)).toBe("日本語");
    expect(copy([row(0, ...NIHONGO, [6, " ok"])], 0, COLS)).toBe("日本語 ok");
  });

  it("copies the columns that are highlighted after an emoji", () => {
    expect(copy(DEPLOY, 3, 9)).toBe("deploy");
    expect(copy(DEPLOY, 0, 9)).toBe("🚀 deploy");
  });

  it("keeps a real space next to a wide glyph", () => {
    expect(copy([row(0, [0, "日"], [2, " "], [3, "本"])], 0, COLS)).toBe("日 本");
  });

  it("copies a glyph when only one of its halves is highlighted", () => {
    const grid = [row(0, ...NIHONGO)];
    expect(copy(grid, 1, 4)).toBe("日本");
    expect(copy(grid, 2, 5)).toBe("本語");
  });

  it("keeps a combining mark with its letter, and the columns after it", () => {
    // vt100 stores the mark in its base's cell, and the host sends such a
    // cell as a span of its own.
    const grid = [row(0, [0, "caf"], [3, "e\u0301"], [4, " noir"])];
    expect(copy(grid, 0, COLS)).toBe("cafe\u0301 noir");
    expect(copy(grid, 5, 9)).toBe("noir");
  });
});

describe("double click near wide glyphs", () => {
  it("takes the word under the pointer after an emoji", () => {
    expect(doubleClick(DEPLOY, 3)).toBe("deploy");
    expect(doubleClick(DEPLOY, 8)).toBe("deploy");
    expect(doubleClick(DEPLOY, 10)).toBe("now");
  });

  it("takes a wide glyph from either of its halves, and highlights both", () => {
    const grid = [row(0, ...NIHONGO)];
    for (const col of [2, 3]) {
      expect(wordAt(grid, { row: 0, col }, COLS)).toMatchObject({
        anchor: { row: 0, col: 2 },
        focus: { row: 0, col: 4 },
      });
      expect(doubleClick(grid, col)).toBe("本");
    }
    // Nothing follows the last glyph on the wire to say how wide it is.
    expect(doubleClick(grid, 5)).toBe("語");
  });

  it("does not stretch a narrow glyph that ends its row", () => {
    const grid = [row(0, [0, "ok "], [3, "✓"])];
    expect(wordAt(grid, { row: 0, col: 3 }, COLS).focus.col).toBe(4);
  });
});

describe("links on a row with wide glyphs", () => {
  it("covers the columns the link is painted on", () => {
    const r = row(0, [0, "🚀"], [2, " https://a.com now"]);
    expect(linksIn(r, COLS)).toEqual([{ url: "https://a.com", start: 3, end: 16 }]);
    expect(linkAt(r, 15, COLS)?.url).toBe("https://a.com");
    expect(linkAt(r, 16, COLS)).toBeNull();
    expect(linkAt(r, 2, COLS)).toBeNull();
  });

  it("does not cut a link off at its first wide glyph", () => {
    const r = row(0, [0, "https://ja.wikipedia.org/"], [25, "日"], [27, "本"], [29, " x"]);
    expect(linksIn(r, COLS)).toEqual([
      { url: "https://ja.wikipedia.org/日本", start: 0, end: 29 },
    ]);
  });
});
