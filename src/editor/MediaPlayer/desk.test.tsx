/* sparkBook · desk.test.tsx
   The desk through the mounted player: notes, the range, exports. */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act, within } from "@testing-library/react";

class NoopResizeObserver { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", NoopResizeObserver);
vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:mock"), revokeObjectURL: vi.fn() }));

const disk = vi.hoisted(() => ({ files: new Map<string, string>(), broken: new Set<string>() }));
const clipboard = vi.hoisted(() => ({ text: "" }));

vi.mock("@bridge/clipboard", async (importOriginal) => ({
  ...await importOriginal<typeof import("@bridge/clipboard")>(),
  writeClipboardText: vi.fn(async (text: string) => { clipboard.text = text; return true; }),
}));
vi.mock("@bridge/commands", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@bridge/commands")>();
  const read = async (path: string) => {
    if (disk.broken.has(path)) throw { kind: "PermissionDenied", data: { path } };
    if (!disk.files.has(path)) throw { kind: "NotFound", data: { path } };
    return disk.files.get(path)!;
  };
  return {
    ...actual,
    readFile: vi.fn(read),
    readFileBase64: vi.fn(read),
    writeFile: vi.fn(async (path: string, text: string) => { disk.files.set(path, text); return { size: text.length, mtime: "" }; }),
    readDir: vi.fn(async (dir: string) => [...disk.files.keys()].filter((p) => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes("/"))
      .map((p) => ({ name: p.split("/").pop()!, isFile: true, isDir: false }))),
    stat: vi.fn(async (path: string) => ({ path, isFile: true, isDir: false, size: 1, mtime: "" })),
  };
});

import { writeFile } from "@bridge/commands";
import { useDocs, type DocMode } from "@store/documents";
import { fake, key, media, pause, play, ready, root } from "./fakeMedia";
import { MediaPlayer } from "./index";

const NOTES = "/media/teaser.notes.md";

async function start(name = "teaser.mp4", mode: DocMode = "video", duration = 60) {
  const id = useDocs.getState().open({ name, path: `/media/${name}`, mode, raw: "AAAA" });
  let out!: ReturnType<typeof render>;
  await act(async () => { out = render(<MediaPlayer docId={id} />); });
  ready(duration);
  return { id, ...out };
}
const at = (t: number) => act(() => { media().currentTime = t; });
const press = (k: string, init?: KeyboardEventInit) => act(async () => { key(k, init); });
const typeIn = async (label: RegExp | string, text: string, end: "Enter" | "Escape" | null = "Enter") => {
  const input = screen.getByRole("textbox", { name: label });
  act(() => input.focus());
  fireEvent.change(input, { target: { value: text } });
  if (end) await act(async () => { fireEvent.keyDown(input, { key: end }); });
  return input;
};
const texts = () => [...document.querySelectorAll(".mp-note__go")].map((n) => n.textContent);

beforeEach(async () => {
  await act(async () => { cleanup(); });
  localStorage.clear();
  disk.files.clear();
  disk.broken.clear();
  clipboard.text = "";
  useDocs.setState({ docs: {}, order: [], active: null, history: {} });
  play.mockClear();
  pause.mockClear();
  vi.mocked(writeFile).mockClear();
});

describe("notes", () => {
  it("N while playing: pauses, takes the caret, and Enter saves and plays on", async () => {
    await start();
    await press(" ");
    at(12.48);
    await press("n");
    expect(fake(media()).paused).toBe(true);
    const input = screen.getByRole("textbox", { name: "Note at 00:12.480" });
    expect(document.activeElement).toBe(input);
    play.mockClear();
    // Every key of the player is just a letter here.
    for (const k of ["k", " ", "i", "x"]) expect(fireEvent.keyDown(input, { key: k })).toBe(true);
    expect(play).not.toHaveBeenCalled();
    await typeIn("Note at 00:12.480", "Colour is too warm here");
    expect(disk.files.get(NOTES)).toBe("- [ ] 00:12.480 Colour is too warm here\n");
    expect(play).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(root());
  });

  it("does not start playing after a note made while paused", async () => {
    await start();
    at(3);
    await press("n");
    await typeIn(/Note at/, "Hold");
    expect(play).not.toHaveBeenCalled();
  });

  it("never writes on open, on Escape, or for an empty note", async () => {
    const { unmount } = await start();
    await press("n");
    await typeIn(/Note at/, "never mind", "Escape");
    await press("n");
    await typeIn(/Note at/, "   ");
    unmount();
    expect(writeFile).not.toHaveBeenCalled();
    expect(disk.files.has(NOTES)).toBe(false);
  });

  it("keeps what was being typed when the tab goes away", async () => {
    const { unmount } = await start();
    at(4);
    await press("n");
    await typeIn(/Note at/, "half a thou", null);
    await act(async () => { unmount(); });
    expect(disk.files.get(NOTES)).toBe("- [ ] 00:04.000 half a thou\n");
  });

  it("saves on a flush without ending the typing, and Enter does not add it twice", async () => {
    await start();
    at(4);
    await press("n");
    await typeIn(/Note at/, "half", null);
    await act(async () => { window.dispatchEvent(new CustomEvent("spark:surface:flush", { detail: {} })); });
    expect(disk.files.get(NOTES)).toBe("- [ ] 00:04.000 half\n");
    const input = document.querySelector<HTMLInputElement>(".mp-note__input")!;
    fireEvent.change(input, { target: { value: "half and half" } });
    await act(async () => { fireEvent.keyDown(input, { key: "Enter" }); });
    expect(disk.files.get(NOTES)).toBe("- [ ] 00:04.000 half and half\n");
  });

  it("jumps, ticks, edits and deletes in place, leaves other text alone, and takes it all back", async () => {
    const before = "# With Ana\r\n\r\n- [ ] 00:02.000 One\r\n- [ ] 00:08.000 Two\r\n\r\nTail";
    disk.files.set(NOTES, before);
    await start();
    expect(texts()).toEqual(["00:02.000One", "00:08.000Two"]);
    await act(async () => { fireEvent.click(screen.getByText("Two")); });
    expect(media().currentTime).toBeCloseTo(8, 2);
    await act(async () => { fireEvent.click(screen.getByRole("checkbox", { name: "Done: One" })); });
    expect(disk.files.get(NOTES)).toBe(before.replace("[ ] 00:02", "[x] 00:02"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Edit: Two" })); });
    await typeIn("Note at 00:08.000", "Two, louder");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Delete: One" })); });
    expect(disk.files.get(NOTES)).toBe("# With Ana\r\n\r\n- [ ] 00:08.000 Two, louder\r\n\r\nTail");
    root().focus();
    for (let i = 0; i < 3; i++) await press("z", { ctrlKey: true });
    expect(disk.files.get(NOTES)).toBe(before);
    await press("z", { ctrlKey: true, shiftKey: true });
    expect(disk.files.get(NOTES)).toBe(before.replace("[ ] 00:02", "[x] 00:02"));
  });

  it("keeps the focus on a box that was ticked, so Space unticks it and does not play", async () => {
    disk.files.set(NOTES, "- [ ] 00:02.000 One\n- [ ] 00:08.000 Two\n");
    await start();
    const box = screen.getByRole("checkbox", { name: "Done: Two" });
    box.focus();
    await act(async () => { fireEvent.click(box); });
    expect(disk.files.get(NOTES)).toContain("[x] 00:08.000");
    expect(document.activeElement).toBe(screen.getByRole("checkbox", { name: "Done: Two" }));
    // A line more above it leaves it alone as well.
    at(1);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Add note/ })); });
    await typeIn(/Note at/, "Zero");
    expect(screen.getByRole("checkbox", { name: "Done: Two" })).toBe(box);
  });

  it("goes to the next and the previous note", async () => {
    disk.files.set(NOTES, "- [ ] 00:02.000 One\n- [ ] 00:08.000 Two\n");
    await start();
    await press("]");
    expect(media().currentTime).toBeCloseTo(2, 2);
    await press("]");
    expect(media().currentTime).toBeCloseTo(8, 2);
    await press("]");
    expect(media().currentTime).toBeCloseTo(8, 2);
    await press("[");
    expect(media().currentTime).toBeCloseTo(2, 2);
    expect(document.querySelectorAll(".mp-seek .mp-mark")).toHaveLength(2);
  });

  it("edits the buffer when the file is open in a tab, and leaves unsaved typing unsaved", async () => {
    disk.files.set(NOTES, "Intro\n");
    const { id } = await start();
    const tab = useDocs.getState().open({ name: "teaser.notes.md", path: NOTES, mode: "markdown", raw: "Intro\n" });
    act(() => { useDocs.getState().setRaw(tab, "Intro, longer\n"); });
    at(5);
    root().focus();
    await press("n");
    await typeIn(/Note at/, "Note");
    expect(useDocs.getState().docs[tab].raw).toBe("Intro, longer\n\n- [ ] 00:05.000 Note\n");
    expect(disk.files.get(NOTES)).toBe("Intro\n");
    expect(texts()).toEqual(["00:05.000Note"]);
    expect(useDocs.getState().docs[id].dirty).toBe(false);
  });

  it("writes nothing over a notes file it cannot read", async () => {
    disk.files.set(NOTES, "private");
    disk.broken.add(NOTES);
    await start();
    expect(screen.getByRole("alert").textContent).toMatch(/teaser\.notes\.md could not be read/);
    await press("n");
    expect(screen.queryByRole("textbox", { name: /Note at/ })).toBeNull();
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("two notes in quick succession are both kept", async () => {
    await start();
    at(1);
    await press("n");
    fireEvent.change(screen.getByRole("textbox", { name: /Note at/ }), { target: { value: "first" } });
    act(() => { fireEvent.keyDown(document.activeElement!, { key: "Enter" }); });
    at(2);
    act(() => { key("n"); });
    fireEvent.change(screen.getByRole("textbox", { name: /Note at/ }), { target: { value: "second" } });
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: "Enter" }); });
    expect(disk.files.get(NOTES)).toBe("- [ ] 00:01.000 first\n- [ ] 00:02.000 second\n");
  });

  it("copies all notes as text, and the time as a shot reference", async () => {
    disk.files.set(NOTES, "- [x] 00:02.000 One\n- [ ] 00:08.000 Two\n");
    await start();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copy all" })); });
    expect(clipboard.text).toBe("00:02.000 One (done)\n00:08.000 Two");
    at(12.48);
    root().focus();
    await press("c");
    expect(clipboard.text).toBe("teaser.mp4 00:12.480");
  });
});

describe("the range", () => {
  it("is set with I and O, measured, survives a tab switch, and X clears it", async () => {
    const { id, unmount } = await start();
    at(2);
    await press("i");
    at(5.5);
    await press("o");
    expect(screen.getByText("00:03.500 long")).toBeTruthy();
    await act(async () => { unmount(); });
    await act(async () => { render(<MediaPlayer docId={id} />); });
    ready(60);
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "In, as a timecode" }).value).toBe("00:02.000");
    root().focus();
    await press("x");
    expect(screen.getByText("Whole file")).toBeTruthy();
  });

  it("takes a typed time, and says no to nonsense", async () => {
    await start();
    await typeIn("In, as a timecode", "7,5");
    // The keys are the player's again.
    expect(document.activeElement).toBe(root());
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "In, as a timecode" }).value).toBe("00:07.500");
    const out = await typeIn("Out, as a timecode", "soon");
    expect(out.getAttribute("aria-invalid")).toBe("true");
    act(() => out.blur());
    expect((out as HTMLInputElement).value).toBe("");
    await typeIn("Out, as a timecode", "9:00");
    expect((out as HTMLInputElement).value).toBe("01:00.000");
    // The same once more, where nothing is left to change.
    await typeIn("Out, as a timecode", "9:30");
    expect((out as HTMLInputElement).value).toBe("01:00.000");
  });

  it("loops only what is played, so a paused picture past Out stays put", async () => {
    await start();
    at(2);
    await press("i");
    at(4);
    await press("o");
    await press("r");
    at(4.5);
    expect(media().currentTime).toBe(4.5);
    await press(" ");
    // Play from past Out starts at In.
    expect(media().currentTime).toBe(2);
    at(3.9);
    at(4.02);
    expect(media().currentTime).toBe(2);
  });
});

describe("shuttle", () => {
  it("L doubles, K stops, and the chosen speed comes back", async () => {
    await start();
    await press(">");
    await press("l");
    expect([fake(media()).paused, media().playbackRate]).toEqual([false, 1.25]);
    await press("l");
    await press("l");
    expect(media().playbackRate).toBe(4);
    await press("k");
    expect([fake(media()).paused, media().playbackRate]).toEqual([true, 1.25]);
  });

  it("offers Pause while J goes backwards, which is what the button does then", async () => {
    await start();
    at(20);
    await press("j");
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    expect(play).not.toHaveBeenCalled();
  });
});

describe("exports in the browser", () => {
  it("shows the command, with a name that is free, and copies it", async () => {
    disk.files.set("/media/teaser-cut.mp4", "x");
    await start();
    at(2);
    await press("i");
    fireEvent.click(screen.getByRole("tab", { name: "Export" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Cut/ })); });
    const shown = document.querySelector(".mp-command pre")!.textContent!;
    expect(shown).toContain("ffmpeg -hide_banner -n -ss 2 -i ./teaser.mp4");
    expect(shown).toMatch(/\.\/teaser-cut-2\.mp4$/);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copy command" })); });
    expect(clipboard.text).toBe(shown);
  });

  it("says why an export is not there instead of doing nothing", async () => {
    await start();
    fireEvent.click(screen.getByRole("tab", { name: "Export" }));
    const cut = screen.getByRole("button", { name: /^Cut/ });
    expect(cut.getAttribute("aria-disabled")).toBe("true");
    expect(cut.textContent).toContain("Set In or Out first.");
    expect(screen.getByRole("button", { name: /^Burn in subtitles/ }).textContent).toContain("Turn on a subtitle file first.");
  });
});

describe("a range that holds nothing", () => {
  it("is named once, beside the range, and the frame on screen can still be saved", async () => {
    await start();
    await press("o");
    fireEvent.click(screen.getByRole("tab", { name: "Export" }));
    const said = screen.getAllByText("Out has to come after In.");
    expect(said).toHaveLength(1);
    expect(said[0].closest(".mp-desk__range")).not.toBeNull();
    const cut = screen.getByRole("button", { name: /^Cut/ });
    expect(cut.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(cut.getAttribute("aria-describedby")!)).toBe(said[0]);
    // A reason of its own stays where it belongs.
    expect(screen.getByRole("button", { name: /^Burn in subtitles/ }).textContent).toMatch(/Turn on a subtitle file first/);

    const frame = screen.getByRole("button", { name: /^Save this frame/ });
    expect(frame.getAttribute("aria-disabled")).toBeNull();
    await act(async () => { fireEvent.click(frame); });
    expect(document.querySelector(".mp-command pre")!.textContent).toMatch(/frames\/teaser-00-00-000\.png/);

    // Still said while the notes are open, and gone with the range.
    fireEvent.click(screen.getByRole("tab", { name: "Notes" }));
    expect(screen.getAllByText("Out has to come after In.")).toHaveLength(1);
    act(() => root().focus());
    await press("x");
    expect(screen.queryByText("Out has to come after In.")).toBeNull();
  });
});

describe("audio", () => {
  it("starts with the desk closed, opens it for a note, and has no picture exports", async () => {
    await start("voice.mp3", "audio");
    expect(screen.queryByRole("complementary")).toBeNull();
    at(1.5);
    await press("n");
    await typeIn(/Note at/, "Breath");
    expect(disk.files.get("/media/voice.notes.md")).toBe("- [ ] 00:01.500 Breath\n");
    fireEvent.click(screen.getByRole("tab", { name: "Export" }));
    const desk = within(screen.getByRole("complementary"));
    expect(desk.getByRole("button", { name: /^MP3/ })).toBeTruthy();
    expect(desk.queryByRole("button", { name: /^Vertical/ })).toBeNull();
    expect(desk.queryByRole("button", { name: /^Save this frame/ })).toBeNull();
  });
});
