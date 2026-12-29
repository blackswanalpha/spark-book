/* A desktop call that fails has to say so. The in-memory files behind
   the browser preview must never answer for the real disk. */
import { describe, it, expect, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.hoisted(() => { (globalThis as Record<string, unknown>).window && ((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}); });
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (p: string) => `asset://localhost${p}` }));

import { mediaUrl, writeFile, readFile } from "./commands";

describe("a host call that fails", () => {
  for (const msg of ["Load failed", "Couldn't find callback id 7", "IPC custom protocol failed"]) {
    it(`rejects a save (${msg})`, async () => {
      invoke.mockRejectedValueOnce(new TypeError(msg));
      await expect(writeFile("/real/notes.md", "text")).rejects.toThrow(msg);
    });
  }

  it("rejects a read instead of inventing a file", async () => {
    invoke.mockRejectedValueOnce(new TypeError("Load failed"));
    await expect(readFile("/welcome.md")).rejects.toThrow("Load failed");
  });
});

describe("an address to play a file from", () => {
  it("is the one the host gives, where the engine cannot play the asset protocol", async () => {
    invoke.mockResolvedValueOnce("http://127.0.0.1:4000/abc");
    expect(await mediaUrl("/real/a.mp4")).toBe("http://127.0.0.1:4000/abc");
    expect(invoke).toHaveBeenLastCalledWith("media_url", { path: "/real/a.mp4" });
  });

  it("is the asset protocol everywhere else", async () => {
    invoke.mockResolvedValueOnce(null);
    expect(await mediaUrl("/real/a.mp4")).toBe("asset://localhost/real/a.mp4");
  });
});
