/* sparkBook · bugs.test.tsx
   Things a person using the players ran into. Each test plays the
   situation through the mounted component and a fake media element. */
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
import { usePictureInPicture } from "./videoHooks";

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
    expect(document.querySelector(".mp__stage")!.textContent).toMatch(/no picture/i);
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
