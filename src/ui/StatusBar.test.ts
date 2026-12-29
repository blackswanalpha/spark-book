import { describe, expect, it } from "vitest";
import { countWords } from "./StatusBar";

describe("countWords", () => {
  it.each([
    ["", 0],
    ["Hello, world!", 2],
    ["don't re-count it’s fine", 4],
    ["---\ntitle: Not counted\n---\n# Two words\n", 2],
    ["- one\n- two\n\n**three**", 3],
    ["naïve café 2026", 3],
  ])("%j is %i", (text, n) => expect(countWords(text)).toBe(n));
});
