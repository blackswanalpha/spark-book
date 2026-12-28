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
}));

vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tauri-apps/api/core")>(),
  convertFileSrc: (path: string) => `asset://localhost${path}`,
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
    mediaAllow: vi.fn(async () => undefined),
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

import { openWithOS, readFileBase64 } from "@bridge/commands";
import { useDocs } from "@store/documents";
import { useTerminal } from "@store/terminal";
import { fake, key, media, play, ready, root } from "./fakeMedia";
import { MediaPlayer } from "./index";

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
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("a file that changes while it is open", () => {
  it("is loaded again once it has stopped growing, at the same place and still playing", async () => {
    await start();
    ready(60);
    act(() => { media().currentTime = 20; });
    act(() => { root().focus(); key(" "); });
    const before = media().getAttribute("src");
    expect(before).toBe("asset://localhost/clips/teaser.mp4");

    host.files.set(CLIP, { size: 150, mtime: "2" });
    changed();
    await pass(300);
    host.files.set(CLIP, { size: 220, mtime: "3" });
    changed();
    await pass(450);
    expect(media().getAttribute("src")).toBe(before);

    host.files.set(CLIP, { size: 240, mtime: "4" });
    await pass(1500);
    expect(media().getAttribute("src")).toBe("asset://localhost/clips/teaser.mp4?v=1");
    play.mockClear();
    // The engine drops the old file: back to the start and paused.
    act(() => { Object.assign(fake(media()), { currentTime: 0, paused: true, readyState: 0 }); media().dispatchEvent(new Event("emptied")); });
    ready(70);
    expect(media().currentTime).toBe(20);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("keeps playing what it has when the file is only gone, and loads it when it is back", async () => {
    await start();
    ready(60);
    host.files.delete(CLIP);
    changed(CLIP, "removed");
    await pass(1500);
    expect(media().getAttribute("src")).toBe("asset://localhost/clips/teaser.mp4");
    expect(screen.queryByRole("alert")).toBeNull();
    host.files.set(CLIP, { size: 90, mtime: "9" });
    changed(CLIP, "created");
    await pass(1500);
    expect(media().getAttribute("src")).toBe("asset://localhost/clips/teaser.mp4?v=1");
  });

  it("is not touched by other files, or by a report about nothing", async () => {
    await start();
    changed("/clips/other.mp4");
    changed();
    await pass(1500);
    expect(media().getAttribute("src")).toBe("asset://localhost/clips/teaser.mp4");
  });
});

describe("a file that will not play", () => {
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
