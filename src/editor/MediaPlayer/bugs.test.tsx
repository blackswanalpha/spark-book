/* sparkBook · bugs.test.tsx
   Things a person using the players ran into. Each test plays the
   situation through the mounted component and a fake media element. */
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, renderHook, screen, fireEvent, cleanup, act } from "@testing-library/react";

class NoopResizeObserver { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", NoopResizeObserver);
vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:mock"), revokeObjectURL: vi.fn() }));

const disk = vi.hoisted(() => ({ files: new Map<string, string>() }));

vi.mock("@bridge/commands", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@bridge/commands")>();
  const missing = (path: string) => ({ kind: "NotFound", path });
  return {
    ...actual,
    readDir: vi.fn(async () => []),
    readFileBase64: vi.fn(async (p: string) => {
      if (!disk.files.has(p)) throw missing(p);
      return disk.files.get(p)!;
    }),
    stat: vi.fn(async (path: string) => ({ path, isFile: disk.files.has(path), isDir: false, size: 0, mtime: "" })),
  };
});

import { useDocs, type DocMode } from "@store/documents";
import { fake, key, load, media, pause, play, ready, root } from "./fakeMedia";
import { MediaPlayer } from "./index";
import { useFrames, usePictureInPicture } from "./videoHooks";

function open(name: string, mode: DocMode = "video", raw = "AAAA") {
  return useDocs.getState().open({ name, path: `/media/${name}`, mode, raw });
}

async function mount(id: string) {
  let out!: ReturnType<typeof render>;
  await act(async () => { out = render(<MediaPlayer docId={id} />); });
  return out;
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
  disk.files.clear();
  useDocs.setState({ docs: {}, order: [], active: null, history: {} });
  play.mockClear();
  pause.mockClear();
  load.mockClear();
});

describe("switching tabs and back", () => {
  it("comes back at the same place, speed and loop, even in a short clip", async () => {
    const id = open("teaser.mp4");
    const first = await mount(id);
    ready(8);
    act(() => { media().currentTime = 3.2; });
    key(">");
    key("r");
    expect(media().playbackRate).toBe(1.25);
    first.unmount();

    await mount(id);
    ready(8);
    expect(media().currentTime).toBeCloseTo(3.2);
    expect(media().playbackRate).toBe(1.25);
    expect(media().loop).toBe(true);
  });

  it("does not carry the state over to another file", async () => {
    const first = await mount(open("one.mp4"));
    ready(8);
    act(() => { media().currentTime = 3.2; });
    key("r");
    first.unmount();
    await mount(open("two.mp4"));
    ready(8);
    expect(media().currentTime).toBe(0);
    expect(media().loop).toBe(false);
  });

  it("lets go of the file when the tab goes away", async () => {
    vi.useFakeTimers();
    try {
      const out = await mount(open("teaser.mp4"));
      const el = media();
      out.unmount();
      act(() => { vi.runAllTimers(); });
      expect(el.hasAttribute("src")).toBe(false);
      expect(load).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("keys", () => {
  it("End does nothing harmful before the length is known", async () => {
    await mount(open("teaser.mp4"));
    root().focus();
    const thrown = vi.fn((e: ErrorEvent) => e.preventDefault());
    window.addEventListener("error", thrown);
    key("End");
    window.removeEventListener("error", thrown);
    expect(thrown).not.toHaveBeenCalled();
    expect(media().currentTime).toBe(0);
  });

  it("K still works after the volume slider was used", async () => {
    await mount(open("teaser.mp4"));
    ready(8);
    screen.getByRole("slider", { name: "Volume" }).focus();
    key("k");
    expect(play).toHaveBeenCalledTimes(1);
    key("ArrowRight");
    expect(media().currentTime).toBe(0);
  });

  it("keeps the keyboard after the big play button goes away", async () => {
    await mount(open("teaser.mp4"));
    ready(8);
    const big = document.querySelector<HTMLElement>(".mp-bigplay")!;
    big.focus();
    fireEvent.click(big);
    expect(document.activeElement).toBe(root());
  });

  it("holding Space plays once instead of flickering", async () => {
    await mount(open("teaser.mp4"));
    ready(8);
    root().focus();
    key(" ");
    key(" ", { repeat: true });
    key(" ", { repeat: true });
    expect(play).toHaveBeenCalledTimes(1);
    expect(pause).not.toHaveBeenCalled();
  });
});

describe("sound", () => {
  it("unmuting a player whose volume was dragged to zero makes sound", async () => {
    await mount(open("teaser.mp4"));
    ready(8);
    const slider = screen.getByRole("slider", { name: "Volume" });
    fireEvent.change(slider, { target: { value: "0.6" } });
    fireEvent.change(slider, { target: { value: "0" } });
    root().focus();
    key("m");
    expect(media().muted).toBe(false);
    expect(media().volume).toBeCloseTo(0.6);
  });
});

describe("the clock", () => {
  it("never shows a double minus when the picture runs past the stated length", async () => {
    await mount(open("teaser.mp4"));
    ready(8);
    fireEvent.click(screen.getByTitle("Show remaining time"));
    act(() => { media().currentTime = 8.02; });
    expect(screen.getByTitle("Show elapsed time").textContent).toContain("-0:00/");
    expect(screen.getByTitle("Show elapsed time").textContent).not.toContain("--");
  });
});

it("has an Ogg file read to its end, where its length is, and no other", async () => {
  for (const [name, mode, want] of [["song.ogg", "audio", "auto"], ["voice.opus", "audio", "auto"], ["song.mp3", "audio", "metadata"], ["teaser.mp4", "video", "metadata"]] as const) {
    const { unmount } = await mount(open(name, mode));
    expect(media().preload).toBe(want);
    unmount();
  }
});

describe("files that cannot be played", () => {
  it("a missing file can be tried again once it is back", async () => {
    await mount(open("gone.mp4", "video", ""));
    expect(screen.getByRole("alert").textContent).toMatch(/moved or deleted/);
    disk.files.set("/media/gone.mp4", "AAAA");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(media()).toBeTruthy();
  });

  it("an empty file is called empty, not a codec problem", async () => {
    disk.files.set("/media/empty.mp4", "");
    await mount(open("empty.mp4", "video", ""));
    expect(screen.getByRole("alert").textContent).toMatch(/is empty/);
    expect(screen.getByRole("alert").textContent).not.toMatch(/GStreamer|codec/);
  });

  it("a video with sound and no picture says so", async () => {
    await mount(open("voice.webm"));
    fake(media()).videoWidth = 0;
    ready(8);
    // Not at once: the size of some films comes late.
    expect((await screen.findByText(/no picture/i, {}, { timeout: 4000 })).closest(".mp__stage")).toBeTruthy();
  });

  it("audio that cannot be played stops promising a waveform", async () => {
    await mount(open("song.wma", "audio"));
    fake(media()).error = { code: 4 };
    await act(async () => { media().dispatchEvent(new Event("error")); });
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(document.body.textContent).not.toContain("Drawing waveform");
  });
});

describe("picture in picture", () => {
  it("is off again after the picture is replaced", () => {
    const one = document.createElement("video");
    const two = document.createElement("video");
    const { result, rerender } = renderHook(({ v }) => usePictureInPicture(v), { initialProps: { v: one } });
    act(() => { one.dispatchEvent(new Event("enterpictureinpicture")); });
    expect(result.current.active).toBe(true);
    rerender({ v: two });
    expect(result.current.active).toBe(false);
  });
});

describe("fullscreen without the engine's help", () => {
  it("Escape leaves it even when the player has lost focus", async () => {
    await mount(open("teaser.mp4"));
    root().focus();
    await act(async () => { key("f"); });
    expect(root().className).toContain("mp--pseudo-fs");
    act(() => { (document.activeElement as HTMLElement).blur(); });
    act(() => { fireEvent.keyDown(document.body, { key: "Escape" }); });
    expect(root().className).not.toContain("mp--pseudo-fs");
  });
});

/* How WebKitGTK behaves with a file it streams. */
describe("a streamed file", () => {
  const frames = (n: number) => act(async () => { for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r)); });

  it("shows no spinner while the picture moves, whatever the engine says is ready", async () => {
    await mount(open("streamed.mp4"));
    ready(60);
    act(() => { root().focus(); key(" "); });
    act(() => { fake(media()).readyState = 2; media().dispatchEvent(new Event("waiting")); });
    expect(screen.queryByRole("status", { name: "Loading" })).not.toBeNull();
    for (let t = 1; t < 1.2; t += 0.04) { fake(media()).currentTime = t; await frames(1); }
    act(() => { media().dispatchEvent(new Event("progress")); });
    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull();
  });

  it("is started again when it says that it plays and stands still after a seek", async () => {
    vi.useFakeTimers();
    try {
      await mount(open("streamed.mp4"));
      ready(60);
      // All that WebKitGTK ever says of a streamed film, playing or stuck.
      fake(media()).readyState = 2;
      act(() => { root().focus(); key(" "); });
      play.mockClear();
      act(() => { media().currentTime = 1; media().dispatchEvent(new Event("seeked")); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(play).toHaveBeenCalledTimes(1);
      expect(fake(media()).paused).toBe(false);

      // Not while it plays, has no picture yet or is paused.
      play.mockClear();
      act(() => { media().dispatchEvent(new Event("seeked")); });
      for (let i = 0; i < 40; i++) { fake(media()).currentTime += 0.1; await act(async () => { await vi.advanceTimersByTimeAsync(100); }); }
      fake(media()).readyState = 1;
      act(() => { media().dispatchEvent(new Event("seeked")); });
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      fake(media()).readyState = 4;
      act(() => { key(" "); media().dispatchEvent(new Event("seeked")); });
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(play).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("goes to its end without being sent to the very end, which the engine takes for the start", async () => {
    const id = open("streamed.mp4");
    const { unmount } = await mount(id);
    ready(60);
    const sent: number[] = [];
    media().addEventListener("timeupdate", () => sent.push(media().currentTime));
    const nearly = () => { const t = sent.pop()!; return t < 60 && t > 59.99; };
    act(() => { root().focus(); key("End"); });
    expect(nearly()).toBe(true);
    // It is the end all the same, for the clock and for Out.
    expect(document.querySelector(".mp-time")!.textContent).toBe("1:00/1:00");
    act(() => { key("o"); });
    expect((screen.getByRole("textbox", { name: "Out, as a timecode" }) as HTMLInputElement).value).toBe("01:00.000");
    act(() => { key("."); });
    expect(media().currentTime).toBeLessThan(60);
    act(() => { key("x"); });
    act(() => { key("End"); });

    unmount();
    await mount(id);
    ready(60);
    expect(media().currentTime).toBeGreaterThan(59.99);
    expect(media().currentTime).toBeLessThan(60);
    // Played from there, it starts over.
    act(() => { root().focus(); key(" "); });
    expect(media().currentTime).toBe(0);
  });

  it("stands still at its end when it is sent there while it plays, unless it loops", async () => {
    await mount(open("streamed.mp4"));
    ready(60);
    act(() => { root().focus(); key(" "); key("End"); });
    expect(media().paused).toBe(true);
    expect(document.querySelector(".mp-time")!.textContent).toBe("1:00/1:00");
    act(() => { key(" "); });
    act(() => { key("r"); });
    act(() => { key("End"); });
    expect(media().paused).toBe(false);
  });

  it("stays paused after fast forward, though the engine plays on when its speed was changed first", async () => {
    await mount(open("streamed.mp4"));
    ready(60);
    act(() => { root().focus(); key("l"); key("l"); });
    expect(media().playbackRate).toBe(2);
    const speeds: number[] = [];
    pause.mockImplementationOnce(function (this: HTMLMediaElement) {
      speeds.push(this.playbackRate);
      fake(this).paused = true;
      this.dispatchEvent(new Event("pause"));
    });
    act(() => { key("k"); });
    expect(speeds).toEqual([2]);
    expect(media().playbackRate).toBe(1);
    // As when the speed menu was used just before.
    act(() => { fake(media()).paused = false; media().dispatchEvent(new Event("play")); });
    expect(media().paused).toBe(true);
    act(() => { key("k"); });
    expect(media().paused).toBe(false);
  });

  it("is not read from start to end for a thumbnail", async () => {
    await mount(open("streamed.mp4"));
    ready(60);
    const create = vi.spyOn(document, "createElement");
    fireEvent.pointerMove(document.querySelector(".mp-seek")!, { clientX: 40 });
    const made = create.mock.results.map((r) => r.value as HTMLElement).filter((el) => el.tagName === "VIDEO") as HTMLVideoElement[];
    create.mockRestore();
    expect(made.map((v) => v.preload)).toEqual(["metadata"]);
  });
});

describe("stepping through frames", () => {
  /** Paused, and as WebKitGTK does it: after a seek, the frame that comes up
      is said to start at the time that was asked for. */
  class Engine extends EventTarget {
    paused = true; ended = false; seeking = false; readyState = 4; duration = 1; isConnected = true;
    private at = 0;
    private next: ((now: number, meta: { mediaTime: number }) => void) | null = null;
    pause() {}
    requestVideoFrameCallback(cb: Engine["next"]) { this.next = cb; return 1; }
    cancelVideoFrameCallback() {}
    get currentTime() { return this.at; }
    set currentTime(t: number) {
      this.at = t;
      this.dispatchEvent(new Event("seeking"));
      queueMicrotask(() => { const cb = this.next; this.next = null; cb?.(0, { mediaTime: t }); });
    }
  }
  const even = Float64Array.from({ length: 25 }, (_, i) => i / 25);
  const uneven = Float64Array.of(0, 0.04, 0.24, 0.28, 0.6, 0.64);
  it.each([
    ["listed, of one length", { fps: 25, starts: even }, [40, 80, 120, 80, 40, 0, 0]],
    ["listed, of different lengths", { fps: 6, starts: uneven }, [40, 240, 280, 240, 40, 0, 0]],
    ["known by their rate", { fps: 25 }, [40, 80, 120, 80, 40, 0, 0]],
  ])("comes to every one of them, there and back, when they are %s", async (_, file, want) => {
    const engine = new Engine();
    const { result } = renderHook(() => useFrames(engine as unknown as HTMLVideoElement, file));
    const seen: number[] = [];
    for (const dir of [1, 1, 1, -1, -1, -1, -1] as const) {
      await act(async () => { result.current.step(dir); });
      seen.push(Math.round(result.current.now() * 1000));
    }
    expect(seen).toEqual(want);
  });
});

it("shows the frame under the pointer as a film of its own, because WebKitGTK draws none on a canvas", async () => {
  await mount(open("a.mp4"));
  ready(60);
  const bar = document.querySelector(".mp-seek")!;
  const shown = () => document.querySelector<HTMLVideoElement>(".mp-seek__tip video");
  fireEvent.pointerMove(bar, { clientX: 40 });
  const film = shown()!;
  expect(film).not.toBeNull();
  const seeked = () => act(() => { fake(film).readyState = 4; film.dispatchEvent(new Event("loadedmetadata")); film.dispatchEvent(new Event("seeked")); });
  // Nothing to see before the first frame, and not the old one when the pointer comes back.
  expect(film.className).toBe("");
  seeked();
  expect(film.className).toBe("is-there");
  fireEvent.pointerLeave(bar);
  expect(shown()).toBeNull();
  fireEvent.pointerMove(bar, { clientX: 40 });
  expect(shown()).toBe(film);
});

it("has no empty box over the seek bar when the file has no picture", async () => {
  await mount(open("sound.mp4"));
  fake(media()).videoWidth = 0;
  ready(60);
  fireEvent.pointerMove(document.querySelector(".mp-seek")!, { clientX: 40 });
  expect(document.querySelector(".mp-seek__tip")).not.toBeNull();
  expect(document.querySelector(".mp-seek__preview")).toBeNull();
});

it("keeps a menu inside the screen, which is low and narrow with the desk below it", async () => {
  await mount(open("teaser.mp4"));
  ready(8);
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom }) as DOMRect;
  const rects = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.matches(".mp__screen") ? box(260, 80, 580, 300) : box(390, 260, 434, 294);
  });
  const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(210);
  fireEvent.click(screen.getByRole("button", { name: "Playback speed" }));
  const { maxHeight, right } = screen.getByRole("dialog", { name: "Speed" }).style;
  rects.mockRestore();
  width.mockRestore();
  // Its top is 8 below the screen's and its left 8 inside.
  expect([maxHeight, right]).toEqual(["164px", "-44px"]);
});

it("draws its focus ring for someone who tabs to it, and not because it opened or a key was pressed", async () => {
  await mount(open("a.mp4"));
  ready(60);
  const ring = () => root().dataset.tabbed !== undefined;
  expect(document.activeElement).toBe(root());
  expect(ring()).toBe(false);
  act(() => { key(" "); });
  expect(ring()).toBe(false);
  act(() => { key("Tab"); document.querySelector<HTMLElement>(".mp-seek")!.focus(); });
  expect(ring()).toBe(false);
  act(() => { key("Unidentified", { code: "Tab", shiftKey: true }); root().focus(); });
  expect(ring()).toBe(true);
  act(() => { root().blur(); });
  expect(ring()).toBe(false);
  act(() => { fireEvent.pointerDown(document.body); root().focus(); });
  expect(ring()).toBe(false);
});

it("measures every width its stylesheet asks about, on the element it asks", async () => {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(10_000);
  const css = readFileSync("src/editor/MediaPlayer/MediaPlayer.css", "utf8");
  expect(css).not.toMatch(/@container/);
  for (const [name, mode] of [["a.mp4", "video"], ["a.mp3", "audio"]] as const) {
    const { unmount } = await mount(open(name, mode));
    const asked = (what: string) => new Set([...css.matchAll(new RegExp(`${what}[^{]*?data-from~="(\\d+)"`, "g"))].map((m) => m[1]));
    expect(new Set(root().dataset.from?.split(" "))).toEqual(asked("\\.mp(?:--video|--audio)?:(?:not|where)"));
    expect(new Set(document.querySelector<HTMLElement>(".mp__screen")!.dataset.from?.split(" "))).toEqual(asked("\\.mp__screen:not"));
    unmount();
  }
  width.mockRestore();
});

describe("the media keys", () => {
  it("stay with a song that plays on when a film beside it goes", async () => {
    const handlers: Record<string, unknown> = {};
    const session = { metadata: null as { title: string } | null, playbackState: "none", setActionHandler: (name: string, fn: unknown) => { handlers[name] = fn; } };
    vi.stubGlobal("MediaMetadata", class { constructor(of: object) { Object.assign(this, of); } });
    Object.defineProperty(navigator, "mediaSession", { value: session, configurable: true });
    try {
      const song = await mount(open("song.mp3", "audio"));
      const el = document.querySelector("audio")!;
      fake(el).paused = false;
      fireEvent(el, new Event("play"));
      expect(session.metadata?.title).toContain("song");
      // A film that is only looked at does not take them from it.
      const film = await mount(open("film.mp4"));
      expect(session.metadata?.title).toContain("song");
      const picture = document.querySelector("video")!;
      fake(picture).paused = false;
      fireEvent(picture, new Event("play"));
      expect(session.metadata?.title).toContain("film");
      film.unmount();
      expect(session.metadata?.title).toContain("song");
      expect(handlers.pause).toBeTypeOf("function");
      song.unmount();
      expect([session.metadata, session.playbackState, handlers.pause]).toEqual([null, "none", null]);
    } finally {
      delete (navigator as { mediaSession?: unknown }).mediaSession;
    }
  });
});

it("does not say that a film has no picture when it cannot tell", async () => {
  await mount(open("film.mxf"));
  fake(media()).videoWidth = 0;
  vi.useFakeTimers();
  try {
    ready(3);
    // Its size may still come.
    expect(document.querySelector(".mp-pictureless")).toBeNull();
    act(() => { vi.advanceTimersByTime(2600); });
  } finally { vi.useRealTimers(); }
  const said = document.querySelector(".mp-pictureless")!;
  expect(said.textContent).toContain("No picture of this file can be shown here.");
});
