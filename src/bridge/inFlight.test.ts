/* sparkBook — quitting waits for changes that are still being written */
import { afterEach, describe, expect, it, vi } from "vitest";
import { inFlight, written } from "./inFlight";

afterEach(() => { vi.useRealTimers(); });

const later = () => {
  let done!: () => void;
  let fail!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => { done = res; fail = rej; });
  return { promise, done, fail };
};

describe("written", () => {
  it("resolves at once when nothing is being written", async () => {
    await expect(written()).resolves.toBeUndefined();
  });

  it("waits for every write, a failed one and one begun meanwhile included", async () => {
    const a = later(), b = later(), c = later();
    void inFlight(a.promise).catch(() => {});
    void inFlight(b.promise);
    let over = false;
    void written().then(() => { over = true; });
    a.fail(new Error("disk full"));
    void inFlight(c.promise);
    b.done();
    await new Promise((r) => setTimeout(r));
    expect(over).toBe(false);
    c.done();
    await new Promise((r) => setTimeout(r));
    expect(over).toBe(true);
  });

  it("does not wait for ever for one that never answers", async () => {
    vi.useFakeTimers();
    const stuck = later();
    void inFlight(stuck.promise);
    let over = false;
    void written().then(() => { over = true; });
    await vi.advanceTimersByTimeAsync(5000);
    expect(over).toBe(true);
    stuck.done();
    await vi.advanceTimersByTimeAsync(0);
  });
});
