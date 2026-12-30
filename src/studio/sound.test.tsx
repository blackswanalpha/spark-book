import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@bridge/library", () => ({ takeKeep: async () => ({}), takeList: async () => [], takeRestore: async () => {}, mediaList: async () => [] }));
vi.mock("./focus", () => ({ focusBox: () => {}, focusStage: () => {} }));
vi.mock("@shell/DocSurface", async () => {
  const { createElement } = await import("react");
  return { DocSurface: ({ doc, mode }: { doc: { name: string }; mode: string }) => createElement(mode === "audio" ? "audio" : mode === "video" ? "video" : "p", { "data-testid": doc.name }) };
});
vi.mock("./library/thumbs", async (real) => ({ ...(await real<object>()), stillOf: async () => ({ kind: "wave", bars: [], seconds: 9, title: "Night Desk" }) }));

import { useDocs, type DocMode, type OpenDoc } from "@store/documents";
import { useThreads } from "@store/threads";
import { askAgent } from "./ask";
import { NowPlaying } from "./NowPlaying";
import { useSound } from "./sound";
import { Stage } from "./stage/Stage";

const NAMES: [string, DocMode][] = [["song.mp3", "audio"], ["other.flac", "audio"], ["film.mp4", "video"], ["poster.png", "image"]];
let ids: Record<string, string>;
/** The window: the stage and the bar over it. */
function Window({ front }: { front: string | null }) {
  const doc: OpenDoc | null = useDocs((s) => (front ? s.docs[front] : null)) ?? null;
  return <><NowPlaying front={front} /><Stage doc={doc} surfaceRef={null} /></>;
}
const player = (name: string) => screen.queryByTestId(name) as HTMLMediaElement | null;
/** jsdom plays nothing, so it is told that something does. */
function set(el: HTMLMediaElement, playing: boolean): void {
  Object.defineProperty(el, "paused", { value: !playing, configurable: true });
  fireEvent(el, new Event(playing ? "play" : "pause"));
}
const bar = () => screen.queryByRole("group", { name: /^Sound:/ });

beforeEach(() => {
  HTMLMediaElement.prototype.play = vi.fn(async function (this: HTMLMediaElement) { set(this, true); });
  HTMLMediaElement.prototype.pause = vi.fn(function (this: HTMLMediaElement) { set(this, false); });
  useDocs.setState({ docs: {}, order: [], active: null, history: {} });
  ids = Object.fromEntries(NAMES.map(([name, mode]) => [name, useDocs.getState().open({ name, path: `/p/${name}`, mode, raw: "" })]));
});
afterEach(cleanup);

describe("a sound on the stage", () => {
  it("plays on in the same player while a picture is looked at, and is there again", async () => {
    const { rerender } = render(<Window front={ids["song.mp3"]} />);
    const song = player("song.mp3")!;
    expect(bar()).toBeNull();
    act(() => set(song, true));
    await act(async () => rerender(<Window front={ids["poster.png"]} />));
    expect(player("song.mp3")).toBe(song);
    expect(song.closest("[data-sound]")!.hasAttribute("hidden")).toBe(true);
    expect(bar()!.getAttribute("aria-label")).toBe("Sound: Night Desk");
    // Nothing in front at all.
    await act(async () => rerender(<Window front={null} />));
    expect(player("song.mp3")).toBe(song);
    await act(async () => rerender(<Window front={ids["song.mp3"]} />));
    expect(player("song.mp3")).toBe(song);
    expect(song.closest("[data-sound]")!.hasAttribute("hidden")).toBe(false);
    expect(bar()).toBeNull();
  });
  it("waits when it is paused from the bar, and goes when it is stopped there", async () => {
    const { rerender } = render(<Window front={ids["song.mp3"]} />);
    act(() => set(player("song.mp3")!, true));
    await act(async () => rerender(<Window front={ids["poster.png"]} />));
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await act(async () => rerender(<Window front={ids["film.mp4"]} />));
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(useSound.getState().playing).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(bar()).toBeNull();
    expect(player("song.mp3")).toBeNull();
  });
  it("goes with its file when it is silent, and when the file is closed", async () => {
    const { rerender } = render(<Window front={ids["song.mp3"]} />);
    await act(async () => rerender(<Window front={ids["poster.png"]} />));
    expect(player("song.mp3")).toBeNull();
    await act(async () => rerender(<Window front={ids["song.mp3"]} />));
    act(() => set(player("song.mp3")!, true));
    await act(async () => rerender(<Window front={ids["poster.png"]} />));
    await act(async () => useDocs.getState().close(ids["song.mp3"]));
    expect(bar()).toBeNull();
    expect(useSound.getState().id).toBeNull();
  });
  it("makes room for another sound, which goes on when one was playing", async () => {
    const { rerender } = render(<Window front={ids["song.mp3"]} />);
    act(() => set(player("song.mp3")!, true));
    await act(async () => rerender(<Window front={ids["other.flac"]} />));
    expect(player("song.mp3")).toBeNull();
    fireEvent.loadedMetadata(player("other.flac")!);
    expect(useSound.getState()).toMatchObject({ id: ids["other.flac"], playing: true });
  });
  it("is quiet for a film that is heard, and not for a muted one", async () => {
    const { rerender } = render(<Window front={ids["song.mp3"]} />);
    act(() => set(player("song.mp3")!, true));
    await act(async () => rerender(<Window front={ids["film.mp4"]} />));
    const film = player("film.mp4")!;
    film.muted = true;
    act(() => set(film, true));
    expect(useSound.getState().playing).toBe(true);
    film.muted = false;
    fireEvent(film, new Event("volumechange"));
    expect(useSound.getState().playing).toBe(false);
  });
  it("quiets a film when it is played again", async () => {
    const { rerender } = render(<Window front={ids["song.mp3"]} />);
    act(() => set(player("song.mp3")!, true));
    await act(async () => rerender(<Window front={ids["film.mp4"]} />));
    const film = player("film.mp4")!;
    act(() => set(film, true));
    expect(player("song.mp3")!.paused).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect([film.paused, player("song.mp3")!.paused]).toEqual([true, false]);
  });
  it("goes on in the player that takes its place, and does not say it plays when it is gone", async () => {
    const { rerender } = render(<Window front={ids["song.mp3"]} />);
    const old = player("song.mp3")!;
    act(() => set(old, true));
    await act(async () => rerender(<Window front={ids["poster.png"]} />));
    const next = document.createElement("audio");
    const from = old.parentElement!;
    from.replaceChild(next, old);
    // The engine pauses what is taken out of the page.
    act(() => set(old, false));
    expect(useSound.getState()).toMatchObject({ el: null, playing: false });
    expect(bar()).toBeNull();
    fireEvent.loadedMetadata(next);
    expect(useSound.getState()).toMatchObject({ el: next, playing: true });
    // The other way round: the next one is ready before the old one is heard of.
    const third = document.createElement("audio");
    from.replaceChild(third, next);
    fireEvent.loadedMetadata(third);
    act(() => set(next, false));
    expect(useSound.getState()).toMatchObject({ el: third, playing: true });
    from.replaceChild(old, third);
  });
  it("does not outlive Studio", async () => {
    const { unmount } = render(<Window front={ids["song.mp3"]} />);
    act(() => set(player("song.mp3")!, true));
    unmount();
    expect(useSound.getState()).toMatchObject({ id: null, el: null, playing: false });
  });
});

describe("asking an agent for a file that can be shown", () => {
  it("adds to what is in the box, in a thread and before there is one", () => {
    useThreads.setState({ threads: [], activeId: null, draft: "Hello" });
    askAgent("Make a PNG of this file.");
    askAgent("Make a PNG of this file.");
    expect(useThreads.getState().draft).toBe("Hello\n\nMake a PNG of this file.");
    useThreads.setState({ threads: [{ id: "t", draft: "" } as never], activeId: "t" });
    askAgent("Make a PNG of this file.");
    expect(useThreads.getState().get("t")!.draft).toBe("Make a PNG of this file.");
  });
});
