import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const decode = vi.hoisted(() => ({ of: vi.fn() }));
vi.mock("@editor/MediaPlayer/peaks", async (real) => ({ ...(await real<object>()), decodePeaks: decode.of }));
vi.mock("@editor/MediaPlayer/tags", () => ({ readTags: () => ({ title: "Night Desk" }) }));
vi.mock("@bridge/commands", async (real) => ({ ...(await real<object>()), readFileBase64: async () => "AAAA" }));

import { useRestoring } from "@shell/workspace";
import { stillOf } from "./thumbs";

const heard = { peaks: new Float32Array([-1, 1]), channels: 1, duration: 9 };
beforeEach(() => { vi.useFakeTimers(); decode.of.mockReset().mockResolvedValue(heard); });
afterEach(() => { vi.useRealTimers(); useRestoring.setState({}, true); });

describe("small pictures", () => {
  it("do not all wait for one that is stuck", async () => {
    let answer!: (d: typeof heard) => void;
    decode.of.mockReturnValueOnce(new Promise((go) => { answer = go; }));
    const seen: string[] = [];
    void stillOf("/a.mp3", 1, 9).then(() => seen.push("a"));
    void stillOf("/b.mp3", 1, 9).then(() => seen.push("b"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(seen).toEqual([]);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(seen).toEqual(["b"]);
    // Late, it is there all the same.
    answer(heard);
    await vi.advanceTimersByTimeAsync(10);
    expect(seen).toEqual(["b", "a"]);
  });
  it("keep the title of a sound that cannot be decoded", async () => {
    decode.of.mockRejectedValueOnce(new Error("Decoding failed"));
    const still = stillOf("/c.caf", 1, 9);
    await vi.advanceTimersByTimeAsync(10);
    expect(await still).toMatchObject({ kind: "wave", bars: [], title: "Night Desk" });
  });
  it("come after the files of the last session", async () => {
    useRestoring.setState({ p: Symbol("p") });
    const seen = vi.fn();
    void stillOf("/d.mp3", 1, 9).then(seen);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(seen).not.toHaveBeenCalled();
    useRestoring.setState({}, true);
    await vi.advanceTimersByTimeAsync(10);
    expect(seen).toHaveBeenCalled();
  });
});
