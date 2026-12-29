/* sparkBook · host.test.tsx
   What only happens in the desktop app: files streamed from disk that
   change while they are open, and exports that run in a terminal. */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";

class NoopResizeObserver { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", NoopResizeObserver);

type Changed = (e: { path: string; kind: string }) => void;
const host = vi.hoisted(() => ({
  files: new Map<string, { size: number; mtime: string }>(),
  listeners: new Set<Changed>(),
  shell: "/bin/bash",
  inside: null as MediaInfo | null,
  probed: [] as string[],
}));

vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tauri-apps/api/core")>(),
  convertFileSrc: (path: string) => `asset://localhost${path}`,
}));
vi.mock("./probe", async (importOriginal) => ({
  ...await importOriginal<typeof import("./probe")>(),
  probeUrl: async (url: string) => { host.probed.push(url); return host.inside; },
}));
vi.mock("@bridge/events", async (importOriginal) => ({
  ...await importOriginal<typeof import("@bridge/events")>(),
  onFileChanged: vi.fn(async (fn: Changed) => { host.listeners.add(fn); return () => host.listeners.delete(fn); }),
}));
vi.mock("@bridge/pty", async (importOriginal) => ({
  ...await importOriginal<typeof import("@bridge/pty")>(),
  ptyDefaultShell: vi.fn(async () => host.shell),
}));
vi.mock("@bridge/commands", async (importOriginal) => {
  const missing = (path: string) => ({ kind: "NotFound", data: { path } });
  return {
    ...await importOriginal<typeof import("@bridge/commands")>(),
    isTauri: true,
    mediaUrl: vi.fn(async () => "http://127.0.0.1:4000/token"),
    openWithOS: vi.fn(async () => undefined),
    readFile: vi.fn(async (path: string) => { throw missing(path); }),
    readFileBase64: vi.fn(async (path: string) => { throw missing(path); }),
    readDir: vi.fn(async () => [...host.files.keys()].map((p) => ({ name: p.split("/").pop()!, isFile: true, isDir: false }))),
    stat: vi.fn(async (path: string) => {
      const f = host.files.get(path);
      if (!f) throw missing(path);
      return { path, isFile: true, isDir: false, ...f };
    }),
  };
});

import { mediaUrl, openWithOS, readFileBase64 } from "@bridge/commands";
import type { MediaInfo } from "./probe";
import { useDocs } from "@store/documents";
import { useTerminal } from "@store/terminal";
import { fake, key, media, play, ready, root } from "./fakeMedia";
import { MediaPlayer } from "./index";
import { BLOB_LIMIT } from "./source";

const CLIP = "/clips/teaser.mp4";
const changed = (path = CLIP, kind = "modified") => host.listeners.forEach((fn) => fn({ path, kind }));
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function start() {
  const id = useDocs.getState().open({ name: "teaser.mp4", path: CLIP, mode: "video", raw: "" });
  await act(async () => { render(<MediaPlayer docId={id} />); });
  await pass(1000);
}

beforeEach(() => {
  vi.useFakeTimers();
  cleanup();
  localStorage.clear();
  host.files.clear();
  host.files.set(CLIP, { size: 100, mtime: "1" });
  useDocs.setState({ docs: {}, order: [], active: null, history: {} });
  play.mockClear();
  vi.mocked(readFileBase64).mockClear();
  host.inside = null;
  host.probed = [];
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("a file that changes while it is open", () => {
  it("is loaded again once it has stopped growing, at the same place and still playing", async () => {
    await start();
    ready(60);
    act(() => { media().currentTime = 20; });
    act(() => { root().focus(); key(" "); });
    const before = media().getAttribute("src");
    expect(before).toBe("http://127.0.0.1:4000/token");

    host.files.set(CLIP, { size: 150, mtime: "2" });
    changed();
    await pass(300);
    host.files.set(CLIP, { size: 220, mtime: "3" });
    changed();
    await pass(450);
    expect(media().getAttribute("src")).toBe(before);

    host.files.set(CLIP, { size: 240, mtime: "4" });
    await pass(1500);
    expect(media().getAttribute("src")).toBe("http://127.0.0.1:4000/token?v=1");
    play.mockClear();
    // The engine drops the old file: back to the start and paused.
    act(() => { Object.assign(fake(media()), { currentTime: 0, paused: true, readyState: 0 }); media().dispatchEvent(new Event("emptied")); });
    ready(70);
    expect(media().currentTime).toBe(20);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("waits when it is written over while it plays, and plays on once that is done", async () => {
    await start();
    ready(60);
    act(() => { media().currentTime = 20; });
    act(() => { root().focus(); key(" "); });
    // Cut short under the player, and the watcher has not said so.
    host.files.set(CLIP, { size: 10, mtime: "2" });
    const fails = async () => {
      fake(media()).error = { code: 2 };
      act(() => { fake(media()).paused = true; media().dispatchEvent(new Event("pause")); media().dispatchEvent(new Event("error")); });
      await pass(10);
    };
    await fails();
    expect(screen.getByRole("alert").textContent).toMatch(/being written/);
    expect(screen.queryByRole("button", { name: "Open with the system player" })).toBeNull();
    for (let size = 20; size < 60; size += 10) { host.files.set(CLIP, { size, mtime: "3" }); await pass(700); }
    expect(media().getAttribute("src")).toBe("http://127.0.0.1:4000/token");
    expect(readFileBase64).not.toHaveBeenCalled();

    await pass(3000);
    expect(media().getAttribute("src")).toBe("http://127.0.0.1:4000/token?v=1");
    expect(screen.queryByRole("alert")).toBeNull();
    play.mockClear();
    fake(media()).error = null;
    ready(50);
    expect(media().currentTime).toBe(20);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("plays on after a look at it half done, and does not blame a codec for that", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:half", revokeObjectURL: () => {} }));
    vi.mocked(readFileBase64).mockResolvedValueOnce("AAAA");
    host.inside = { video: null, audio: null, unfinished: true };
    await start();
    ready(60);
    act(() => { media().currentTime = 20; });
    act(() => { root().focus(); key(" "); });
    const loses = async () => {
      act(() => { Object.assign(fake(media()), { currentTime: 0, paused: true, readyState: 0, error: { code: 4 } }); media().dispatchEvent(new Event("emptied")); });
      await act(async () => { media().dispatchEvent(new Event("error")); });
      await pass(10);
    };
    // The encoder thinks for longer than the player waits.
    host.files.set(CLIP, { size: 48, mtime: "2" });
    changed();
    await pass(3000);
    expect(media().getAttribute("src")).toBe("http://127.0.0.1:4000/token?v=1");
    await loses();
    expect(media().getAttribute("src")).toBe("blob:half");
    await loses();
    expect(screen.getByRole("alert").textContent).toMatch(/incomplete/);
    expect(screen.getByRole("alert").textContent).not.toMatch(/GStreamer/);

    host.files.set(CLIP, { size: 900, mtime: "3" });
    changed();
    await pass(3000);
    fake(media()).error = null;
    play.mockClear();
    ready(50);
    expect(media().getAttribute("src")).toBe("http://127.0.0.1:4000/token?v=2");
    expect(media().currentTime).toBe(20);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("is streamed again after one version of it had to play from memory", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:one", revokeObjectURL: () => {} }));
    vi.mocked(readFileBase64).mockResolvedValueOnce("AAAA");
    await start();
    fake(media()).error = { code: 4 };
    await act(async () => { media().dispatchEvent(new Event("error")); });
    await pass(10);
    expect(media().getAttribute("src")).toBe("blob:one");
    host.files.set(CLIP, { size: 300, mtime: "2" });
    changed();
    await pass(3000);
    expect(media().getAttribute("src")).toBe("http://127.0.0.1:4000/token?v=1");
  });

  it("keeps playing what it has when the file is only gone, and loads it when it is back", async () => {
    await start();
    ready(60);
    host.files.delete(CLIP);
    changed(CLIP, "removed");
    await pass(1500);
    expect(media().getAttribute("src")).toBe("http://127.0.0.1:4000/token");
    expect(screen.queryByRole("alert")).toBeNull();
    host.files.set(CLIP, { size: 90, mtime: "9" });
    changed(CLIP, "created");
    await pass(1500);
    expect(media().getAttribute("src")).toBe("http://127.0.0.1:4000/token?v=1");
  });

  it("is not touched by other files, or by a report about nothing", async () => {
    await start();
    changed("/clips/other.mp4");
    changed();
    await pass(1500);
    expect(media().getAttribute("src")).toBe("http://127.0.0.1:4000/token");
  });
});

const H264: MediaInfo = { video: { codec: "h264", name: "H.264", width: 1920, height: 1080, fps: 30, reorders: true }, audio: { codec: "aac", name: "AAC" } };
const PRORES: MediaInfo = { video: { codec: "prores", name: "ProRes 422 HQ", width: 1920, height: 1080, fps: 25, reorders: false }, audio: null };
const refuse = async (code: number) => {
  fake(media()).error = { code };
  await act(async () => { media().dispatchEvent(new Event("error")); });
  await pass(10);
};

describe("the address a file is played from", () => {
  it("is the host's, and its header is read through the asset protocol", async () => {
    host.inside = H264;
    await start();
    ready(60);
    await pass(10);
    expect(media().getAttribute("src")).toBe("http://127.0.0.1:4000/token");
    expect(host.probed).toEqual(["asset://localhost/clips/teaser.mp4"]);
  });

  it("may be refused: a small file plays from memory, a large one says why not", async () => {
    vi.mocked(mediaUrl).mockRejectedValueOnce({ kind: "Internal", data: { message: "no port is free" } });
    vi.mocked(readFileBase64).mockResolvedValueOnce("AAAA");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:one", revokeObjectURL: () => {} }));
    await start();
    expect(media().getAttribute("src")).toBe("blob:one");

    cleanup();
    useDocs.setState({ docs: {}, order: [], active: null, history: {} });
    vi.mocked(readFileBase64).mockClear();
    host.files.set(CLIP, { size: 900 * 1024 * 1024, mtime: "1" });
    vi.mocked(mediaUrl).mockRejectedValueOnce({ kind: "Internal", data: { message: "no port is free" } });
    await start();
    const said = screen.getByRole("alert").textContent;
    expect(said).toMatch(/could not be streamed from disk \(no port is free\)/);
    expect(said).toMatch(/900 MB.*memory.*256 MB/);
    expect(readFileBase64).not.toHaveBeenCalled();
  });
});

describe("a file that will not play", () => {
  it("is not blamed on a codec that is there", async () => {
    const plays = vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockImplementation((type) => (/avc1|mp4a/.test(type) ? "probably" : ""));
    host.files.set(CLIP, { size: 900 * 1024 * 1024, mtime: "1" });
    host.inside = H264;
    await start();
    await refuse(4);
    const said = screen.getByRole("alert").textContent;
    expect(said).toMatch(/H\.264.*AAC/);
    expect(said).toMatch(/could not be streamed from disk.*900 MB.*memory.*256 MB/);
    expect(said).not.toMatch(/gst|GStreamer|codecs/);
    plays.mockRestore();
  });

  it("is blamed on the codec when that is missing, whatever its size", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockImplementation((type) => (/avc1|mp4a/.test(type) ? "probably" : ""));
    host.files.set(CLIP, { size: 900 * 1024 * 1024, mtime: "1" });
    host.inside = PRORES;
    await start();
    await refuse(4);
    const said = screen.getByRole("alert").textContent;
    expect(said).toMatch(/The picture is ProRes 422 HQ/);
    expect(said).not.toMatch(/memory|streamed/);
  });

  it("offers the system player, and does not pull gigabytes through memory first", async () => {
    host.files.set(CLIP, { size: 4e9, mtime: "1" });
    await start();
    fake(media()).error = { code: 4 };
    await act(async () => { media().dispatchEvent(new Event("error")); });
    expect(readFileBase64).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Open with the system player" })); });
    expect(openWithOS).toHaveBeenCalledWith(CLIP);
  });

  it("says that the file is gone when that is why", async () => {
    await start();
    ready(60);
    host.files.set(CLIP, { size: 4e9, mtime: "1" });
    fake(media()).error = { code: 2 };
    host.files.delete(CLIP);
    vi.mocked(readFileBase64).mockRejectedValueOnce({ kind: "NotFound" });
    await act(async () => { media().dispatchEvent(new Event("error")); });
    await pass(10);
    expect(screen.getByRole("alert").textContent).toMatch(/moved or deleted/);
  });
});

describe("exports", () => {
  it("run in a terminal tab in the video's folder, two at once under two names", async () => {
    const open = vi.fn();
    const addSession = vi.fn();
    useTerminal.setState({ open, addSession });
    await start();
    ready(60);
    act(() => { media().currentTime = 2; });
    act(() => { root().focus(); key("i"); });
    fireEvent.click(screen.getByRole("tab", { name: "Export" }));
    const cut = screen.getByRole("button", { name: /^Cut/ });
    await act(async () => { fireEvent.click(cut); });
    await act(async () => { fireEvent.click(cut); });
    expect(open).toHaveBeenCalledTimes(2);
    const calls = addSession.mock.calls as Array<[string, { name: string; initialInput: string }]>;
    expect(calls.map(([folder, o]) => [folder, o.name])).toEqual([["/clips", "Cut teaser.mp4"], ["/clips", "Cut teaser.mp4"]]);
    expect(calls[0][1].initialInput).toMatch(/ -ss 2 -i \.\/teaser\.mp4 .*\.\/teaser-cut\.mp4\r$/);
    expect(calls[1][1].initialInput).toMatch(/\.\/teaser-cut-2\.mp4\r$/);
    expect(document.querySelector(".mp-command")).toBeNull();
  });

  it("S saves the frame on screen", async () => {
    const addSession = vi.fn();
    useTerminal.setState({ open: vi.fn(), addSession });
    await start();
    ready(60);
    act(() => { media().currentTime = 12.48; });
    await act(async () => { root().focus(); key("s"); });
    const [folder, o] = addSession.mock.calls[0] as [string, { name: string; initialInput: string }];
    expect([folder, o.name]).toEqual(["/clips", "Frame of teaser.mp4"]);
    expect(o.initialInput).toMatch(/^mkdir -p \.\/frames && .* -ss 12\.48 .*\.\/frames\/teaser-00-12-480\.png\r$/);
  });
});

it("starts a looping film over itself, because the engine's own loop freezes a streamed one", async () => {
  await start();
  ready(60);
  act(() => { root().focus(); key("r"); key(" "); });
  expect(media().loop).toBe(false);
  play.mockClear();
  act(() => { Object.assign(fake(media()), { currentTime: 60, paused: true, ended: true }); media().dispatchEvent(new Event("ended")); });
  expect(media().currentTime).toBe(0);
  expect(play).toHaveBeenCalledTimes(1);
});

describe("a large streamed film that has ended", () => {
  /** What the engine does when its source is set. */
  const loads = () => vi.spyOn(HTMLMediaElement.prototype, "src", "set").mockImplementation(function (this: HTMLMediaElement) {
    Object.assign(fake(this), { currentTime: 0, duration: NaN, paused: true, ended: false, readyState: 0 });
    this.dispatchEvent(new Event("emptied"));
  });
  const large = () => host.files.set(CLIP, { size: BLOB_LIMIT + 1, mtime: "1" });
  const end = () => {
    act(() => { Object.assign(fake(media()), { currentTime: 60, paused: true, ended: true }); media().dispatchEvent(new Event("ended")); });
    act(() => { root().focus(); });
  };
  const seeks = () => act(() => { fake(media()).ended = false; media().dispatchEvent(new Event("seeking")); });

  it("is loaded anew to start over, because the engine would copy all of it to disk", async () => {
    large();
    await start();
    ready(60);
    end();
    const set = loads();
    act(() => { key(" "); });
    seeks();
    expect(set.mock.calls).toEqual([["http://127.0.0.1:4000/token"]]);
    // The clock does not go blank for that moment.
    expect(document.querySelector(".mp-time")!.textContent).toMatch(/1:00/);
    play.mockClear();
    ready(60);
    expect(play).toHaveBeenCalledTimes(1);
    expect(media().currentTime).toBe(0);
    // Once is enough.
    act(() => { key("ArrowRight"); });
    seeks();
    expect(set).toHaveBeenCalledTimes(1);
    set.mockRestore();
  });

  it("does what the keys and clicks of that moment asked for", async () => {
    large();
    await start();
    ready(60);
    end();
    const set = loads();
    act(() => { key("ArrowLeft"); });
    seeks();
    act(() => { key("ArrowLeft"); key("ArrowLeft"); });
    play.mockClear();
    ready(60);
    expect(media().currentTime).toBeCloseTo(45, 1);
    expect(play).not.toHaveBeenCalled();

    end();
    act(() => { key(" "); });
    seeks();
    act(() => { fireEvent.click(document.querySelector(".mp-btn--play")!); });
    ready(60);
    expect(media().paused).toBe(true);

    end();
    act(() => { key(" "); });
    seeks();
    act(() => { key("5"); });
    ready(60);
    expect(media().currentTime).toBe(30);
    expect(media().paused).toBe(false);
    set.mockRestore();
  });

  it("is left to the engine when it is small, which starts it over without a gap", async () => {
    await start();
    ready(60);
    end();
    const set = loads();
    act(() => { key(" "); });
    seeks();
    expect(set).not.toHaveBeenCalled();
    set.mockRestore();
  });
});
