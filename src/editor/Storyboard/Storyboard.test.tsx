/* The storyboard over a real document in the store, with the in-memory
   files the bridge serves outside the desktop app. */
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFile, readFile, readFileBase64, writeFileBase64 } from "@bridge/commands";
import { flushSurfaces, useDocs } from "@store/documents";
import { useExplorer } from "@store/explorer";
import { moveShot, parseShots, removeShot } from "@/content/shots";
import { dropIndex } from "./reorder";
import { heightAt, wordsAt } from "./pace";
import { Storyboard } from "./index";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
URL.createObjectURL = () => "blob:picture";
URL.revokeObjectURL = () => {};

const FILE = `---
title: Teaser
aspect: 9:16
target: 10
mood: calm # ours
---

## Hook
- size: CU
- duration: 3

She looks up.

> You are losing people.

## Reveal
- duration: 4

The product turns.

## Close

> Get it today.
`;

let clock = 0;
let frames: Array<(t: number) => void> = [];
/** Let the animation frames of `seconds` pass, sixty to the second. */
const run = (seconds: number) => act(() => {
  for (let i = 0; i < seconds * 60; i++) {
    clock += 1000 / 60;
    const due = frames;
    frames = [];
    due.forEach((f) => f?.(clock));
  }
});

let files = 0;
function open(raw = FILE, path: string | null = `/video-${++files}/teaser.shots.md`): string {
  return useDocs.getState().open({ name: "teaser.shots.md", path, mode: "storyboard", raw });
}
function mount(raw?: string, path?: string | null) {
  const id = open(raw, path);
  return { id, ...render(<Storyboard docId={id} />) };
}
const doc = (id: string) => useDocs.getState().docs[id];
const steps = (id: string) => useDocs.getState().history[id].past.length;
const names = (id: string) => parseShots(doc(id).raw).shots.map((s) => s.name);
const shot = (n: number) => document.querySelector<HTMLElement>(`[data-shot="${n - 1}"]`)!;
const field = (n: number, name: string) => shot(n).querySelector<HTMLInputElement>(`[data-field="${name}"]`)!;
const key = (k: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(document.activeElement!, { key: k, ...init });
const type = (el: HTMLElement, value: string) => { act(() => el.focus()); fireEvent.change(el, { target: { value } }); };

beforeEach(() => {
  localStorage.clear();
  useDocs.setState({ docs: {}, order: [], active: null, parked: {}, history: {} });
  useExplorer.setState({ root: null });
  clock = 0;
  frames = [];
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  vi.stubGlobal("requestAnimationFrame", (f: (t: number) => void) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", (n: number) => { delete frames[n - 1]; });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("looking without touching", () => {
  it.each([["LF", FILE], ["CRLF", FILE.replace(/\n/g, "\r\n")], ["no shots", "---\ntitle: x\n---\n"], ["empty", ""]])(
    "leaves a file with %s as it is through every view", (_, raw) => {
      const { id, unmount } = mount(raw);
      fireEvent.click(screen.getByRole("button", { name: "List" }));
      document.querySelectorAll<HTMLElement>("[data-field]").forEach((el) => { act(() => el.focus()); act(() => el.blur()); });
      fireEvent.click(screen.getByRole("button", { name: "Play" }));
      run(0.5);
      key("Escape");
      fireEvent.click(screen.getByRole("button", { name: "Teleprompter" }));
      key("Escape");
      act(() => flushSurfaces(id));
      unmount();
      expect(doc(id)).toMatchObject({ raw, dirty: false });
      expect(steps(id)).toBe(0);
    });
});

describe("writing", () => {
  it("hands a burst of typing over as one step to undo", () => {
    vi.useFakeTimers();
    const { id } = mount();
    const action = field(1, "action");
    for (const text of ["She", "She smi", "She smiles. "]) { type(action, text); act(() => { vi.advanceTimersByTime(100); }); }
    expect(doc(id).raw).toBe(FILE);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(doc(id).raw).toBe(FILE.replace("She looks up.", "She smiles."));
    expect(steps(id)).toBe(1);
    // The text came back from the file without its last space.
    expect(action.value).toBe("She smiles. ");
    act(() => action.blur());
    expect(action.value).toBe("She smiles.");
    act(() => useDocs.getState().undo(id));
    expect(action.value).toBe("She looks up.");
  });

  it("hands text over when asked to and when it goes away", () => {
    const { id, unmount } = mount();
    type(field(2, "voice"), "Look");
    act(() => flushSurfaces("another"));
    expect(doc(id).raw).toBe(FILE);
    act(() => flushSurfaces(id));
    expect(parseShots(doc(id).raw).shots[1].voice).toBe("Look");
    type(field(2, "voice"), "Look here");
    unmount();
    expect(parseShots(doc(id).raw).shots[1].voice).toBe("Look here");
  });

  it("follows a change made elsewhere", () => {
    const { id } = mount();
    type(field(1, "name"), "Hoo");
    act(() => flushSurfaces(id));
    act(() => useDocs.getState().setRaw(id, FILE.replace("## Hook", "## Opening").replace("Teaser", "Trailer")));
    expect(field(1, "name").value).toBe("Opening");
    expect(screen.getByLabelText("Title")).toHaveProperty("value", "Trailer");
    act(() => flushSurfaces());
    expect(names(id)[0]).toBe("Opening");
  });

  it("keeps what is still being typed as a step after a change made elsewhere", () => {
    const { id } = mount();
    type(field(1, "name"), "Hoo");
    act(() => useDocs.getState().setRaw(id, FILE.replace("## Hook", "## Opening").replace("Teaser", "Trailer")));
    expect(field(1, "name").value).toBe("Hoo");
    expect(screen.getByLabelText("Title")).toHaveProperty("value", "Trailer");
    key("z", { ctrlKey: true });
    expect(field(1, "name").value).toBe("Opening");
    key("Z", { ctrlKey: true, shiftKey: true });
    expect(field(1, "name").value).toBe("Hoo");
  });

  it("does not write what is being typed into another shot when shots come and go elsewhere", () => {
    const { id } = mount();
    type(field(1, "name"), "Hoo");
    const theirs = `${FILE}`.replace("## Hook", "## New\n\n## Hook");
    act(() => useDocs.getState().setRaw(id, theirs));
    act(() => flushSurfaces());
    expect(doc(id).raw).toBe(theirs);
  });

  it("leaves a name alone that starts like a number", () => {
    const { id } = mount();
    for (const text of ["1.", "1.5x", "1.5x zoom"]) {
      type(field(2, "name"), text);
      act(() => flushSurfaces(id));
      expect(field(2, "name").value).toBe(text);
    }
    expect(names(id)[1]).toBe("1.5x zoom");
  });

  it("sets a length, shows the estimate for a shot without one and ignores nonsense", () => {
    const { id } = mount();
    expect(field(3, "duration")).toMatchObject({ value: "", placeholder: "~1.2s" });
    type(field(3, "duration"), "2,5");
    key("Enter");
    expect(doc(id).raw).toContain("## Close\n- duration: 2.5\n");
    type(field(1, "duration"), "soon");
    expect(field(1, "duration").getAttribute("aria-invalid")).toBe("true");
    act(() => field(1, "duration").blur());
    expect(field(1, "duration").value).toBe("3s");
    act(() => field(1, "duration").focus());
    key("ArrowUp"); key("ArrowUp"); key("Enter");
    expect(doc(id).raw).toContain("- duration: 4\n");
  });

  it("takes a size as typed or from the suggestions", () => {
    const { id } = mount();
    type(field(2, "size"), "mcu");
    key("Enter");
    expect(parseShots(doc(id).raw).shots[1].size).toBe("MCU");
    type(field(2, "size"), "over");
    expect(screen.getByRole("option", { name: /Over the shoulder/ })).toBeTruthy();
    key("ArrowDown"); key("Enter");
    expect(parseShots(doc(id).raw).shots[1].size).toBe("OTS");
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("changes the title, the format, the target and the notes, and nothing else", async () => {
    const { id } = mount();
    type(screen.getByLabelText("Title"), "Cut: two");
    type(screen.getByLabelText("Target"), "0:45");
    type(screen.getByLabelText("Notes"), "Shot on a phone.");
    act(() => flushSurfaces());
    fireEvent.keyDown(screen.getByLabelText("Format 9:16"), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /16:9/ }));
    expect(doc(id).raw).toBe(FILE
      .replace("title: Teaser", 'title: "Cut: two"').replace("9:16", "16:9").replace("target: 10", "target: 45")
      .replace("---\n\n## Hook", "---\n\nShot on a phone.\n\n## Hook"));
  });
});

describe("keyboard", () => {
  it("moves between shots, edits and leaves", () => {
    mount();
    act(() => shot(1).focus());
    key("ArrowRight");
    expect(document.activeElement).toBe(shot(2));
    key("End");
    expect(document.activeElement).toBe(shot(3));
    key("Home"); key("Enter");
    expect(document.activeElement).toBe(field(1, "name"));
    key("Escape");
    expect(document.activeElement).toBe(shot(1));
  });

  it("adds, duplicates, reorders and removes, one undo each", () => {
    const { id } = mount();
    act(() => shot(1).focus());
    key("Enter", { ctrlKey: true });
    expect(names(id)).toEqual(["Hook", "", "Reveal", "Close"]);
    expect(document.activeElement).toBe(field(2, "name"));
    // Nothing typed yet, so Ctrl+Z here means the shot.
    key("z", { ctrlKey: true });
    expect(doc(id).raw).toBe(FILE);

    act(() => shot(1).focus());
    key("d", { ctrlKey: true });
    expect(names(id)).toEqual(["Hook", "Hook", "Reveal", "Close"]);
    expect(document.activeElement).toBe(shot(2));
    key("ArrowRight", { altKey: true });
    expect(names(id)).toEqual(["Hook", "Reveal", "Hook", "Close"]);
    expect(document.activeElement).toBe(shot(3));
    key("Delete");
    expect(names(id)).toEqual(["Hook", "Reveal", "Close"]);
    expect(document.activeElement).toBe(shot(3));
    expect(steps(id)).toBe(3);
    for (let i = 0; i < 3; i++) key("z", { ctrlKey: true });
    expect(doc(id)).toMatchObject({ raw: FILE, dirty: false });
    key("z", { ctrlKey: true, shiftKey: true });
    expect(names(id)).toHaveLength(4);
  });

  it("undoes the removal of the only shot from the keyboard", () => {
    const only = "## Hook\n\n> Hey.\n";
    const { id } = mount(only);
    act(() => shot(1).focus());
    key("Delete");
    expect(names(id)).toEqual([]);
    expect(document.activeElement).toBe(document.querySelector(".shots"));
    key("z", { ctrlKey: true });
    expect(doc(id).raw).toBe(only);
    expect(document.activeElement).toBe(shot(1));
    key("z", { ctrlKey: true, shiftKey: true });
    expect(names(id)).toEqual([]);
    key("z", { ctrlKey: true });
    expect(doc(id).raw).toBe(only);
  });

  it("keeps text still being typed with its shot when shots move", () => {
    const { id } = mount();
    type(field(1, "voice"), "Wait for it.");
    key("ArrowDown", { altKey: true });
    // On the board Down is the next row, and without layout there is one row.
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    type(field(1, "voice"), "Wait.");
    key("ArrowDown", { altKey: true });
    expect(names(id)).toEqual(["Reveal", "Hook", "Close"]);
    expect(parseShots(doc(id).raw).shots.map((s) => s.voice)).toEqual(["", "Wait.", "Get it today."]);
    expect(document.activeElement).toBe(field(2, "voice"));
  });

  it("writes down a column of the list", () => {
    const { id } = mount();
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    type(field(1, "name"), "One"); key("Enter");
    expect(document.activeElement).toBe(field(2, "name"));
    type(field(2, "name"), "Two"); key("ArrowDown");
    expect(document.activeElement).toBe(field(3, "name"));
    type(field(3, "voice"), "Last."); key("Enter", { ctrlKey: true });
    expect(document.activeElement).toBe(field(4, "voice"));
    expect(names(id)).toEqual(["One", "Two", "Close", ""]);
  });

  it("remembers the view", () => {
    const first = mount();
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    first.unmount();
    mount();
    expect(screen.getByRole("button", { name: "List" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("does not delete a shot from a menu or a button", () => {
    const { id } = mount();
    act(() => screen.getByLabelText("Choose a picture for shot 1", { selector: ".shots__picture" }).focus());
    key("Delete"); key("Backspace");
    expect(doc(id).raw).toBe(FILE);
  });
});

/* The browser keeps a history of its own for every field and forgets it when
   the text is set from outside. Here a key it would answer does nothing. */
describe("Ctrl+Z in a text field", () => {
  const undo = () => key("z", { ctrlKey: true });
  const redo = () => key("Z", { ctrlKey: true, shiftKey: true });
  const title = () => screen.getByLabelText("Title") as HTMLInputElement;
  const pause = (id: string) => act(() => flushSurfaces(id));
  const count = (id: string) => [steps(id), useDocs.getState().history[id].future.length];

  const places: Array<[string, string, () => HTMLInputElement, string]> = [
    ["title", "board", title, "Teaser"],
    ["name", "board", () => field(1, "name"), "Hook"],
    ["action", "board", () => field(1, "action"), "She looks up."],
    ["voice", "board", () => field(1, "voice"), "You are losing people."],
    ["name", "list", () => field(1, "name"), "Hook"],
    ["action", "list", () => field(1, "action"), "She looks up."],
    ["voice", "list", () => field(1, "voice"), "You are losing people."],
  ];
  it.each(places)("goes through typing and a change on disk one at a time: %s in the %s", (_, view, el, base) => {
    localStorage.setItem("spark.storyboard.view", view);
    const { id } = mount();
    type(el(), `${base} One`);
    pause(id);
    act(() => useDocs.getState().setRaw(id, doc(id).raw.replace(`${base} One`, `${base} Theirs`)));
    expect(el().value).toBe(`${base} Theirs`);
    undo();
    expect([el().value, ...count(id)]).toEqual([`${base} One`, 1, 1]);
    type(el(), `${base} One Two`);
    pause(id);
    undo();
    expect([el().value, ...count(id)]).toEqual([`${base} One`, 1, 1]);
    undo();
    expect([el().value, ...count(id)]).toEqual([base, 0, 2]);
    expect(doc(id)).toMatchObject({ raw: FILE, dirty: false });
    redo();
    expect([el().value, ...count(id)]).toEqual([`${base} One`, 1, 1]);
    key("y", { ctrlKey: true });
    expect([el().value, ...count(id)]).toEqual([`${base} One Two`, 2, 0]);
  });

  it("takes back two fields newest first, with the caret where the text changed", () => {
    const { id } = mount();
    type(title(), "Big Teaser");
    act(() => title().blur());
    type(field(1, "action"), "She slowly looks up.");
    act(() => field(1, "action").blur());
    type(field(2, "action"), "The product turns. Slowly.");
    undo();
    expect(document.activeElement).toBe(field(2, "action"));
    undo();
    expect(document.activeElement).toBe(field(1, "action"));
    expect([field(1, "action").value, field(1, "action").selectionStart, field(1, "action").selectionEnd]).toEqual(["She looks up.", 4, 4]);
    undo();
    expect(document.activeElement).toBe(title());
    expect([title().value, title().selectionStart]).toEqual(["Teaser", 0]);
    expect(doc(id).raw).toBe(FILE);
    redo(); redo();
    expect(document.activeElement).toBe(field(1, "action"));
    expect(field(1, "action").selectionStart).toBe(11);
  });

  it.each([
    ["action", "She looks up. More ", "She looks up."], ["name", "Hook 2", "Hook"], ["size", "wide", "CU"], ["duration", "9", "3s"], ["sound", "hum", ""],
  ])("takes back a %s typed a moment ago, and brings it back", (name, text, base) => {
    const { id } = mount();
    type(field(1, name), text);
    expect(doc(id).raw).toBe(FILE);
    undo();
    expect([field(1, name).value, doc(id).raw, ...count(id)]).toEqual([base, FILE, 0, 1]);
    redo();
    expect(field(1, name).value.startsWith(text.trim())).toBe(true);
    expect(count(id)).toEqual([1, 0]);
  });

  it("takes back what never reached the file without touching the file", () => {
    const { id } = mount();
    type(field(1, "action"), "Written.");
    pause(id);
    type(field(1, "action"), "Written.\n\n");
    undo();
    expect([field(1, "action").value, ...count(id)]).toEqual(["Written.", 1, 0]);
    type(field(1, "duration"), "soon");
    undo();
    expect([field(1, "duration").value, ...count(id)]).toEqual(["3s", 1, 0]);
  });

  it("answers Undo from the menu too, with what is being typed", () => {
    const { id } = mount();
    type(field(1, "voice"), "Look.");
    const menu = (way: string, docId = id) => {
      const e = new CustomEvent(`spark:surface:${way}`, { detail: { docId }, cancelable: true });
      act(() => { window.dispatchEvent(e); });
      return e.defaultPrevented;
    };
    expect(menu("undo", "another")).toBe(false);
    expect(menu("undo")).toBe(true);
    expect([field(1, "voice").value, ...count(id)]).toEqual(["You are losing people.", 0, 1]);
    expect(menu("redo")).toBe(true);
    expect(field(1, "voice").value).toBe("Look.");
  });

  it("lets the keyboard reach the next field when leaving one writes the file", () => {
    const { id } = mount();
    type(field(1, "action"), "She waits.");
    // Between two fields a browser has the focus nowhere, and draws there.
    const nowhere = vi.spyOn(document, "activeElement", "get").mockReturnValue(document.body);
    const grab = vi.spyOn(HTMLElement.prototype, "focus");
    fireEvent.focusOut(field(1, "action"), { relatedTarget: field(2, "action") });
    expect(parseShots(doc(id).raw).shots[0].action).toBe("She waits.");
    expect(grab).not.toHaveBeenCalled();
    nowhere.mockRestore();
  });

  it("leaves the script box, which is not in the file, to the browser", () => {
    mount("");
    act(() => screen.getByLabelText(/Paste a script/).focus());
    expect(fireEvent.keyDown(document.activeElement!, { key: "z", ctrlKey: true })).toBe(true);
  });
});

describe("timing strip", () => {
  const edge = (n: number) => screen.getByRole("slider", { name: `End of shot ${n}` });

  it("says how the length compares to the target", () => {
    const { id } = mount();
    expect(document.querySelector(".shots-strip__total")!.textContent).toBe("about 8.2s of 10s1.8s left");
    act(() => useDocs.getState().setRaw(id, FILE.replace("duration: 4", "duration: 9")));
    expect(document.querySelector(".shots-strip__total")!.textContent).toBe("about 13.2s of 10s3.2s over");
  });

  it("goes to a shot", () => {
    mount();
    fireEvent.click(screen.getByLabelText(/Go to shot 3/));
    expect(document.activeElement).toBe(shot(3));
  });

  it("writes a dragged length once, on release, and not at all after Escape", () => {
    const { id } = mount();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 24));
    const pull = (to: number) => {
      fireEvent.pointerDown(edge(1), { button: 0, clientX: 300, pointerId: 1 });
      fireEvent.pointerMove(edge(1), { clientX: 350, buttons: 1 });
      fireEvent.pointerMove(edge(1), { clientX: to, buttons: 1 });
    };
    pull(450);
    expect(field(1, "duration").value).toBe("4.5s");
    expect(doc(id).raw).toBe(FILE);
    fireEvent.pointerUp(edge(1));
    expect(doc(id).raw).toBe(FILE.replace("duration: 3", "duration: 4.5"));
    expect(steps(id)).toBe(1);
    pull(900);
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(edge(1));
    expect(steps(id)).toBe(1);
    expect(field(1, "duration").value).toBe("4.5s");
  });

  it("goes to the shot when an edge is pressed and not pulled", () => {
    const { id } = mount();
    fireEvent.pointerDown(edge(2), { button: 0, clientX: 300, pointerId: 1 });
    fireEvent.pointerUp(edge(2));
    expect(document.activeElement).toBe(shot(2));
    expect(doc(id).raw).toBe(FILE);
  });

  it("leaves an estimate alone when the hand shakes, or comes back to where it began", () => {
    const { id } = mount();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 24));
    for (const way of [[901], [960, 900]]) {
      fireEvent.pointerDown(edge(3), { button: 0, clientX: 900, pointerId: 1 });
      way.forEach((clientX) => fireEvent.pointerMove(edge(3), { clientX, buttons: 1 }));
      fireEvent.pointerUp(edge(3));
    }
    expect(doc(id).raw).toBe(FILE);
  });

  it("takes arrow keys on an edge", () => {
    const { id } = mount();
    fireEvent.keyDown(edge(2), { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(edge(2), { key: "ArrowLeft" });
    expect(doc(id).raw).toBe(FILE.replace("duration: 4", "duration: 4.9"));
  });
});

describe("pictures", () => {
  const PNG = "iVBORw0KGgo=";
  const answerDialog = (path: string) => window.addEventListener(
    "spark:dialog:openFile", (e) => (e as CustomEvent).detail.resolve(path), { once: true });
  const paste = (el: Element, file: File) => {
    const event = createEvent.paste(el);
    Object.defineProperty(event, "clipboardData", { value: { files: [file], types: ["Files"], getData: () => "" } });
    fireEvent(el, event);
  };

  it("points to a picture of the project and copies one from elsewhere", async () => {
    await writeFileBase64("/film/art/a b.png", PNG);
    await writeFileBase64("/elsewhere/still.png", PNG);
    act(() => useExplorer.setState({ root: "/film" }));
    const { id } = mount(FILE, "/film/boards/teaser.shots.md");
    answerDialog("/film/art/a b.png");
    fireEvent.click(screen.getByLabelText("Choose a picture for shot 1", { selector: ".shots__picture" }));
    await waitFor(() => expect(doc(id).raw).toContain("- duration: 3\n- frame: ../art/a b.png\n"));
    answerDialog("/elsewhere/still.png");
    fireEvent.click(screen.getByLabelText("Choose a picture for shot 2", { selector: ".shots__picture" }));
    await waitFor(() => expect(doc(id).raw).toContain("- frame: frames/still.png\n"));
    expect(await readFileBase64("/film/boards/frames/still.png")).toBe(PNG);
    await waitFor(() => expect(shot(2).querySelector("img")).toBeTruthy());
  });

  it("gives the picture to the shot it was chosen for, wherever that went meanwhile", async () => {
    await writeFileBase64("/moved/art.png", PNG);
    act(() => useExplorer.setState({ root: "/moved" }));
    const { id } = mount(FILE, "/moved/teaser.shots.md");
    let answer = (_: string) => {};
    window.addEventListener("spark:dialog:openFile", (e) => { answer = (e as CustomEvent).detail.resolve; }, { once: true });
    fireEvent.click(screen.getByLabelText("Choose a picture for shot 1", { selector: ".shots__picture" }));
    act(() => useDocs.getState().setRaw(id, moveShot(doc(id).raw, 0, 2)));
    answer("/moved/art.png");
    await waitFor(() => expect(parseShots(doc(id).raw).shots.map((s) => s.frame)).toEqual(["", "", "art.png"]));
  });

  it("opens the picture on a click", async () => {
    await writeFileBase64("/click/art.png", PNG);
    mount(FILE.replace("- size: CU", "- size: CU\n- frame: art.png"), "/click/teaser.shots.md");
    await waitFor(() => expect(shot(1).querySelector("img")).toBeTruthy());
    fireEvent.click(shot(1).querySelector(".shots__picture")!);
    await waitFor(() => expect(Object.values(useDocs.getState().docs).map((d) => d.path)).toContain("/click/art.png"));
  });

  it("saves a pasted picture under a free name", async () => {
    const { id } = mount(FILE, "/paste/teaser.shots.md");
    await createFile("/paste/frames/hook.png", "mine");
    act(() => shot(1).focus());
    paste(shot(1), new File([new Uint8Array([1, 2, 3])], "image.png", { type: "image/png" }));
    await waitFor(() => expect(doc(id).raw).toContain("- frame: frames/hook-2.png\n"));
    expect(await readFileBase64("/paste/frames/hook-2.png")).toBe("AQID");
    expect(await readFile("/paste/frames/hook.png")).toBe("mine");
    expect(steps(id)).toBe(1);
  });

  it.each(["Play", "Teleprompter"])("does not give a shot a picture that is pasted over it in %s", async (name) => {
    const { id } = mount(FILE, "/over/teaser.shots.md");
    fireEvent.click(screen.getByRole("button", { name }));
    paste(document.activeElement!, new File([new Uint8Array([1])], "image.png", { type: "image/png" }));
    await act(async () => { await new Promise((r) => setTimeout(r)); });
    expect(doc(id).raw).toBe(FILE);
  });

  it("asks for a saved storyboard before keeping pictures", async () => {
    const told = vi.fn();
    window.addEventListener("spark:toast:info", told, { once: true });
    const { id } = mount(FILE, null);
    paste(shot(1), new File(["x"], "image.png", { type: "image/png" }));
    await waitFor(() => expect(told).toHaveBeenCalled());
    expect(doc(id).raw).toBe(FILE);
  });

  it("says so when the picture is not there", async () => {
    mount(FILE.replace("- size: CU", "- size: CU\n- frame: gone.png"));
    expect(await screen.findByText("gone.png was not found")).toBeTruthy();
    expect(shot(1).querySelector("svg.shots-guide")).toBeTruthy();
  });
});

describe("export", () => {
  it("saves next to the storyboard without overwriting", async () => {
    await createFile("/out/teaser.srt", "mine");
    mount(FILE, "/out/teaser.shots.md");
    fireEvent.keyDown(screen.getByRole("button", { name: "Export" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Save subtitles (.srt)" }));
    await waitFor(async () => expect(await readFile("/out/teaser-2.srt")).toContain("00:00:07,000 --> 00:00:08,200\nGet it today."));
    expect(await readFile("/out/teaser.srt")).toBe("mine");
  });
});

describe("without shots", () => {
  it("adds the first shot", () => {
    const { id } = mount("");
    fireEvent.click(screen.getByRole("button", { name: "Add the first shot" }));
    expect(doc(id).raw).toBe("##\n");
    expect(document.activeElement).toBe(field(1, "name"));
  });

  it("makes a shot of every paragraph of a pasted script, in one step", () => {
    const { id } = mount("---\ntitle: T\n---\n");
    const box = screen.getByLabelText(/Paste a script/);
    const event = createEvent.paste(box);
    Object.defineProperty(event, "clipboardData", { value: { files: [], types: ["text/plain"], getData: () => "Stop scrolling now, please.\n\nThis is new." } });
    fireEvent(box, event);
    expect(doc(id).raw).toBe("---\ntitle: T\n---\n\n## Stop scrolling now, please\n\n> Stop scrolling now, please.\n\n## This is new\n\n> This is new.\n");
    expect(steps(id)).toBe(1);
  });
});

describe("animatic", () => {
  it("plays every shot for its length with the voiceover as caption", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    const film = within(screen.getByRole("region", { name: "Animatic" }));
    const position = () => Number(film.getByRole("slider").getAttribute("aria-valuenow"));
    expect(film.getByText("You are losing people.")).toBeTruthy();
    run(3.1);
    expect(film.getByText("2. Reveal")).toBeTruthy();
    expect(film.queryByText("You are losing people.")).toBeNull();
    key(" ");
    const paused = position();
    run(1);
    expect(position()).toBe(paused);
    key("ArrowRight");
    expect(film.getByText("Get it today.")).toBeTruthy();
    key(" ");
    run(3);
    expect(position()).toBe(8.2);
    expect(film.getByRole("button", { name: "Play" })).toBeTruthy();
    key("Escape");
    expect(document.activeElement).toBe(shot(3));
  });
});

it("moves along the film only for a press that began on the bar", () => {
  mount();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 24));
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  const bar = screen.getByRole("slider", { name: "Position" });
  fireEvent.pointerMove(bar, { clientX: 50, buttons: 1 });
  expect(bar.getAttribute("aria-valuenow")).toBe("0.0");
  fireEvent.pointerDown(bar, { button: 0, clientX: 50 });
  expect(bar.getAttribute("aria-valuenow")).toBe("4.1");
});

describe("animatic from the end", () => {
  it("plays from the start when the shot it was opened on has no length", () => {
    mount(`${FILE}\n## New\n`);
    fireEvent.click(screen.getByLabelText(/Go to shot 4/));
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    run(1);
    const film = within(screen.getByRole("region", { name: "Animatic" }));
    expect(film.getByRole("button", { name: "Pause" })).toBeTruthy();
    expect(film.getByText("1. Hook")).toBeTruthy();
  });
});

describe("teleprompter", () => {
  const start = () => {
    fireEvent.click(screen.getByRole("button", { name: "Teleprompter" }));
    return within(screen.getByRole("region", { name: "Teleprompter" }));
  };

  it("counts down at the speed that is set, also while it runs", () => {
    mount(`## A\n\n> ${"word ".repeat(300)}\n`);
    const prompter = start();
    expect(prompter.getByText("2:00")).toBeTruthy();
    key(" ");
    run(10);
    expect(prompter.getByText("1:50")).toBeTruthy();
    for (let i = 0; i < 15; i++) key("ArrowUp");
    expect(prompter.getByText("300 wpm")).toBeTruthy();
    run(10);
    expect(prompter.getByText("45s")).toBeTruthy();
    key("ArrowDown"); key("m");
    expect(prompter.getByRole("switch", { name: "Mirror" }).getAttribute("aria-checked")).toBe("true");
    key("Escape");
    expect(start().getByText("290 wpm")).toBeTruthy();
  });

  it("goes back past a paragraph without words", () => {
    mount("## A\n\n> One two three.\n\n## B\n\n> ...\n\n## C\n\n> Four five six.\n");
    const prompter = start();
    key("ArrowRight"); key("ArrowRight");
    expect(prompter.getByText("0s")).toBeTruthy();
    key("ArrowLeft");
    expect(prompter.getByText("2s")).toBeTruthy();
    key("ArrowLeft");
    expect(prompter.getByText("3s")).toBeTruthy();
  });

  it("leaves Space to a button that was reached with the keyboard", () => {
    mount();
    const prompter = start();
    act(() => prompter.getByRole("switch", { name: "Mirror" }).focus());
    expect(key(" ")).toBe(true);
    expect(prompter.getByRole("button", { name: "Start" })).toBeTruthy();
  });

  it("keeps the keyboard on the speed button at the highest speed", () => {
    mount();
    const prompter = start();
    const more = prompter.getByRole("button", { name: "More, speed" });
    act(() => more.focus());
    for (let i = 0; i < 40; i++) fireEvent.click(more);
    expect(prompter.getByText("400 wpm")).toBeTruthy();
    expect((more as HTMLButtonElement).disabled).toBe(false);
    expect(more.getAttribute("aria-disabled")).toBe("true");
  });

  it("stops its frame loop when it goes away", () => {
    const { unmount } = mount();
    start();
    key(" ");
    run(0.1);
    unmount();
    expect(frames.filter(Boolean)).toEqual([]);
  });

  it("keeps the line when the text gets taller", () => {
    const small = [{ words: 0, y: 0 }, { words: 10, y: 100 }, { words: 40, y: 200 }];
    const large = small.map((m) => ({ ...m, y: m.y * 3 }));
    expect(heightAt(small, 25)).toBe(150);
    expect(heightAt(large, 25)).toBe(450);
    expect(wordsAt(large, 450)).toBe(25);
    expect([heightAt(small, -5), heightAt(small, 99), heightAt([], 3)]).toEqual([0, 200, 0]);
  });
});

describe("where a dragged shot lands", () => {
  const card = (x: number, row: number) => ({ x, y: row * 100 + 50, top: row * 100, bottom: row * 100 + 90 });
  const grid = [card(50, 0), card(150, 0), card(250, 0), card(50, 1), card(150, 1)];
  it("reads the board left to right and then down", () => {
    expect(dropIndex(grid, 0, 170, 40, false)).toBe(1);
    expect(dropIndex(grid, 0, 300, 40, false)).toBe(2);
    expect(dropIndex(grid, 0, 60, 140, false)).toBe(3);
    expect(dropIndex(grid, 4, 10, 10, false)).toBe(0);
    expect(dropIndex(grid, 1, 900, 900, false)).toBe(4);
  });
  it("reads the list from the top", () => {
    const rows = [card(0, 0), card(0, 1), card(0, 2)];
    expect(dropIndex(rows, 0, 500, 160, true)).toBe(1);
    expect(dropIndex(rows, 2, 0, 10, true)).toBe(0);
  });
});

describe("dragging a shot", () => {
  /** Shots of 100 by 100 pixels, `across` to a row. */
  const laid = (across: number) => vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function box(this: HTMLElement) {
    const n = Number(this.dataset.shot);
    return Number.isNaN(n) ? new DOMRect(0, 0, 1000, 1000) : new DOMRect((n % across) * 100, Math.floor(n / across) * 100, 100, 100);
  });
  const picture = () => shot(1).querySelector(".shots__picture")!;
  const press = (x: number, y: number) => fireEvent.pointerDown(picture(), { button: 0, clientX: x, clientY: y, pointerId: 1 });
  const move = (x: number, y: number) => fireEvent.pointerMove(window, { clientX: x, clientY: y, pointerId: 1 });

  it("does not ask for a picture when the button goes up after Escape", () => {
    const { id } = mount();
    laid(3);
    const ask = vi.fn();
    window.addEventListener("spark:dialog:openFile", ask);
    press(50, 20); move(70, 40);
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(window, { pointerId: 1 });
    fireEvent.click(picture());
    expect(ask).not.toHaveBeenCalled();
    expect(doc(id).raw).toBe(FILE);
    window.removeEventListener("spark:dialog:openFile", ask);
  });

  it("counts by height on a board of one column", () => {
    const { id } = mount();
    laid(1);
    press(10, 20); move(10, 180);
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(names(id)).toEqual(["Reveal", "Hook", "Close"]);
  });

  it("lets go of the shot when its new place went away while it was held", () => {
    const { id } = mount();
    laid(3);
    press(50, 20); move(290, 40);
    act(() => useDocs.getState().setRaw(id, removeShot(FILE, 2)));
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(names(id)).toEqual(["Hook", "Reveal"]);
    expect(document.querySelector("[data-dragging]")).toBeNull();
  });
});

it("comes back from another tab at the shot it was left at", () => {
  const { id, unmount } = mount();
  const front = () => document.querySelector("[data-shot][aria-current]");
  expect(front()?.getAttribute("data-shot")).toBe("0");
  fireEvent.click(document.querySelector('[data-shot="2"]')!);
  act(() => document.querySelector<HTMLElement>('[data-shot="2"]')!.focus());
  expect(front()?.getAttribute("data-shot")).toBe("2");
  unmount();
  render(<Storyboard docId={id} />);
  expect(front()?.getAttribute("data-shot")).toBe("2");
  expect(document.activeElement).toBe(front());
});
