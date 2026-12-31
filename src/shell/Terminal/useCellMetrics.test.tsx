/* One measurement serves every terminal. Each view once measured for
   itself, and each measurement made the page lay out all of its text, so
   eight shells froze the window while the font slider moved. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { useCellMetrics } from "./useCellMetrics";

let advance = 0.6;
const probes = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
  const size = parseFloat(this.style.fontSize);
  return { width: 100 * size * advance, height: size * parseFloat(this.style.lineHeight) } as DOMRect;
});

afterEach(() => {
  cleanup();
  probes.mockClear();
  advance = 0.6;
});

const seen: number[] = [];
function View({ size }: { size: number }) {
  seen.push(useCellMetrics("mono", size, 1.5).width);
  return null;
}
const views = (size: number) => <>{Array.from({ length: 8 }, (_, i) => <View key={i} size={size} />)}</>;

describe("useCellMetrics", () => {
  it("measures a new size once for all the terminals there are", async () => {
    const { rerender } = render(views(10));
    await act(async () => {});
    probes.mockClear();
    seen.length = 0;
    await act(async () => rerender(views(11)));
    expect(probes).toHaveBeenCalledTimes(1);
    expect(new Set(seen)).toEqual(new Set([11 * 0.6]));
  });

  it("measures again when the window changes, and tells every terminal", () => {
    render(views(12));
    probes.mockClear();
    seen.length = 0;
    advance = 0.7;
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(probes).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(8);
    expect(seen.every((w) => Math.abs(w - 12 * 0.7) < 1e-9)).toBe(true);
  });

  it("draws nothing again when the new measurement is the same", () => {
    render(views(13));
    seen.length = 0;
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(seen).toHaveLength(0);
  });
});
