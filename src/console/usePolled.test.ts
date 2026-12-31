/* sparkBook · src/console/usePolled.test.ts · the host is asked only while the answer can be seen. */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setMode } from "@studio/mode";
import { usePolled } from "./usePolled";

beforeEach(() => { vi.useFakeTimers(); setMode("terminal"); });
afterEach(() => { vi.useRealTimers(); setMode("terminal"); });
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

it("asks nothing while the Studio hides the console, and at once when it is back", async () => {
  let n = 0;
  const read = vi.fn(async () => ({ n: ++n }));
  const { result } = renderHook(() => usePolled("a question", read, 1000));
  await pass(2500);
  expect(read).toHaveBeenCalledTimes(3);
  act(() => setMode("studio"));
  await pass(10_000);
  expect(read).toHaveBeenCalledTimes(3);
  expect(result.current.data).toEqual({ n: 3 });
  act(() => setMode("terminal"));
  await pass(0);
  expect(read).toHaveBeenCalledTimes(4);
  expect(result.current.data).toEqual({ n: 4 });
});
