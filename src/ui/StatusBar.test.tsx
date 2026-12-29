import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OpenDoc } from "@store/documents";
import { countWords, StatusBar } from "./StatusBar";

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

describe("StatusBar", () => {
  afterEach(() => { vi.useRealTimers(); });
  const bar = (raw: string) => <StatusBar doc={{ name: "a.md", mode: "markdown", raw, cursor: { line: 1, col: 1 } } as OpenDoc} />;

  it("counts a long text once the typing pauses, and a short one at once", () => {
    vi.useFakeTimers();
    const long = "word ".repeat(20_000);
    const { container, rerender } = render(bar(long));
    expect(container.textContent).toContain("20,000 words");
    rerender(bar(`${long}one `));
    act(() => { vi.advanceTimersByTime(200); });
    rerender(bar(`${long}one two `));
    act(() => { vi.advanceTimersByTime(200); });
    expect(container.textContent).toContain("20,000 words");
    act(() => { vi.advanceTimersByTime(100); });
    expect(container.textContent).toContain("20,002 words");
    rerender(bar("only three words"));
    expect(container.textContent).toContain("3 words");
  });
});
