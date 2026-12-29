/* sparkBook · SocialComposer.test.tsx
   The composer against the real document store: what it writes to the
   file, what it copies, and how it follows changes made elsewhere. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const host = vi.hoisted(() => ({
  copied: [] as string[],
  opened: [] as string[],
  pick: null as string[] | null,
  clipboardWorks: true,
}));

vi.mock("@bridge/clipboard", () => ({
  writeClipboardText: vi.fn(async (t: string) => { if (host.clipboardWorks) host.copied.push(t); return host.clipboardWorks; }),
}));
vi.mock("@bridge/commands", async (original) => ({
  ...(await original<typeof import("@bridge/commands")>()),
  openUrl: vi.fn(async (u: string) => { host.opened.push(u); }),
  openFileDialog: vi.fn(async () => host.pick),
  readFileBase64: vi.fn(async () => "AAAA"),
}));

import { openUrl } from "@bridge/commands";
import { useDocs } from "@store/documents";
import { SocialComposer } from "./index";
import { changeEnd, followCaret } from "./TextBox";
import { runsOf } from "./runs";

const RAW = `---
title: Launch week, day 1
status: draft            # draft | ready
platforms: [x, linkedin]
---

The shared text.
`;

const open = (raw = RAW) => useDocs.getState().open({ name: "a.post.md", path: "/p/posts/a.post.md", mode: "social", raw });
const doc = (id: string) => useDocs.getState().docs[id];
const steps = (id: string) => useDocs.getState().history[id].past.length;
const pause = () => act(() => { vi.advanceTimersByTime(600); });
const tab = (name: RegExp) => screen.getByRole("tab", { name });
const typeIn = (el: HTMLElement, value: string) => { act(() => el.focus()); fireEvent.change(el, { target: { value } }); };
const shared = () => screen.getByLabelText("Text for all platforms") as HTMLTextAreaElement;
const previewOf = (name: string) => within(screen.getByRole("region", { name: `${name} preview` }));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  useDocs.setState({ docs: {}, order: [], active: null, history: {} });
  Object.assign(host, { copied: [], opened: [], pick: null, clipboardWorks: true });
  localStorage.clear();
  URL.createObjectURL ??= () => "blob:x";
  URL.revokeObjectURL ??= () => {};
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("the file", () => {
  it("is not touched by opening, looking around and closing", () => {
    const id = open();
    const { unmount } = render(<SocialComposer docId={id} />);
    fireEvent.click(tab(/^X,/));
    fireEvent.click(tab(/^LinkedIn,/));
    act(() => screen.getByLabelText("Title").focus());
    fireEvent.blur(screen.getByLabelText("Title"));
    pause();
    unmount();
    expect(doc(id).raw).toBe(RAW);
    expect(doc(id).dirty).toBe(false);
    expect(steps(id)).toBe(0);
  });

  it("takes a burst of typing as one step", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    for (const t of ["N", "Ne", "New", "New."]) typeIn(shared(), t);
    expect(steps(id)).toBe(0);
    pause();
    expect(steps(id)).toBe(1);
    expect(doc(id).raw).toBe(RAW.replace("The shared text.", "New."));
  });

  it("gets typing at once when the app asks for it, and when the tab closes", () => {
    const id = open();
    const { unmount } = render(<SocialComposer docId={id} />);
    typeIn(shared(), "One.");
    act(() => { window.dispatchEvent(new CustomEvent("spark:surface:flush", { detail: { id: "other" } })); });
    expect(doc(id).raw).toBe(RAW);
    act(() => { window.dispatchEvent(new CustomEvent("spark:surface:flush", { detail: {} })); });
    expect(doc(id).raw).toContain("One.");
    typeIn(shared(), "Two.");
    unmount();
    expect(doc(id).raw).toContain("Two.");
  });

  it("changes the title without touching the rest", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    typeIn(screen.getByLabelText("Title"), "Day 2: more");
    pause();
    expect(doc(id).raw).toBe(RAW.replace("Launch week, day 1", '"Day 2: more"'));
  });

  it("undoes in steps from outside a text field", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    typeIn(shared(), "New.");
    act(() => shared().blur());
    fireEvent.click(screen.getByRole("button", { name: "Threads" }));
    expect(doc(id).raw).toContain("platforms: [x, linkedin, threads]");
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(doc(id).raw).not.toContain("threads");
    expect(shared().value).toBe("New.");
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(shared().value).toBe("The shared text.");
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true, shiftKey: true });
    expect(shared().value).toBe("New.");
  });
});

describe("following the file", () => {
  it("keeps the blank line and the caret of a field being typed in", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    typeIn(shared(), "One.\n");
    shared().setSelectionRange(2, 2);
    pause();
    expect(doc(id).raw).toContain("One.\n");
    expect(shared().value).toBe("One.\n");
    expect(shared().selectionStart).toBe(2);
  });

  it("shows text that changed on disk", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    act(() => useDocs.getState().setRaw(id, RAW.replace("The shared text.", "From the terminal.")));
    expect(shared().value).toBe("From the terminal.");
  });

  it("does not lose typing to a change made to another field meanwhile", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    typeIn(shared(), "Typed.");
    act(() => useDocs.getState().setRaw(id, RAW.replace("status: draft ", "status: ready ")));
    pause();
    expect(doc(id).raw).toBe(RAW.replace("status: draft ", "status: ready ").replace("The shared text.", "Typed."));
  });

  it("types over several lines in a file with Windows line ends", () => {
    const id = open(RAW.replaceAll("\n", "\r\n").replace("The shared text.", "One.\r\n\r\nTwo."));
    render(<SocialComposer docId={id} />);
    expect(shared().value).toBe("One.\n\nTwo.");
    pause();
    expect(steps(id)).toBe(0);
    typeIn(shared(), "One.\n\nTwo.\n\nThree");
    expect(shared().value).toBe("One.\n\nTwo.\n\nThree");
    pause();
    expect(shared().value).toBe("One.\n\nTwo.\n\nThree");
    expect(doc(id).raw).toContain("One.\r\n\r\nTwo.\r\n\r\nThree\r\n");
    expect(doc(id).raw).not.toMatch(/[^\r]\n/);
  });

  it("moves the caret with text inserted above it", () => {
    expect(followCaret("one two", "zero one two", 5)).toBe(10);
    expect(followCaret("one two", "one two three", 3)).toBe(3);
    expect(followCaret("one two", "one 2 two", 7)).toBe(9);
    expect(followCaret("one", "", 2)).toBe(0);
  });

  it("splits off a section whose marker is typed into the text", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    typeIn(shared(), "All.\n<!-- platform: x -->\nJust X.");
    expect(shared().value).toBe("All.");
    typeIn(shared(), "All!");
    pause();
    expect(doc(id).raw).toContain("All!\n<!-- platform: x -->\nJust X.");
    expect(doc(id).raw.match(/platform: x/g)).toHaveLength(1);
  });
});

describe("Ctrl+Z in a text field", () => {
  const OWN = `${RAW}\n<!-- platform: x -->\nAn hour of work for X.\n`;
  const inX = () => screen.getByLabelText("Text for X") as HTMLTextAreaElement;
  const title = () => screen.getByLabelText("Title") as HTMLInputElement;
  const undo = (el: HTMLElement) => fireEvent.keyDown(el, { key: "z", ctrlKey: true });
  const redo = (el: HTMLElement) => fireEvent.keyDown(el, { key: "Z", ctrlKey: true, shiftKey: true });

  it("goes back through typing and Use shared text in the order they were done", () => {
    const id = open(OWN);
    render(<SocialComposer docId={id} />);
    fireEvent.click(tab(/^X,/));
    typeIn(inX(), "An hour of work for X. One");
    fireEvent.click(screen.getByRole("button", { name: "Use shared text" }));
    expect(inX().value).toBe("The shared text.");
    expect(document.activeElement).toBe(inX());
    undo(inX());
    expect(inX().value).toBe("An hour of work for X. One");
    typeIn(inX(), "An hour of work for X. One Two");
    pause();
    undo(inX());
    expect(inX().value).toBe("An hour of work for X. One");
    undo(inX());
    expect(inX().value).toBe("An hour of work for X.");
    expect(doc(id).raw).toBe(OWN);
    redo(inX());
    expect(inX().value).toBe("An hour of work for X. One");
    fireEvent.keyDown(inX(), { key: "y", ctrlKey: true });
    expect(inX().value).toBe("An hour of work for X. One Two");
  });

  it("brings back the text that a change on disk replaced, and the title", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    act(() => useDocs.getState().setRaw(id, RAW.replace("The shared text.", "Theirs.").replace("Launch week, day 1", "Theirs")));
    act(() => shared().focus());
    undo(shared());
    expect(shared().value).toBe("The shared text.");
    act(() => title().focus());
    redo(title());
    expect(title().value).toBe("Theirs");
    undo(title());
    expect(title().value).toBe("Launch week, day 1");
  });

  it("takes back what was typed a moment ago", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    typeIn(shared(), "The shared text. More");
    undo(shared());
    expect(shared().value).toBe("The shared text.");
    pause();
    expect(doc(id).raw).toBe(RAW);
  });

  it("takes back blank lines at the end, which the file never had", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    typeIn(shared(), "Written.");
    pause();
    typeIn(shared(), "Written.\n\n");
    undo(shared());
    expect(shared().value).toBe("Written.");
    undo(shared());
    expect(shared().value).toBe("The shared text.");
  });

  it("leaves the caret where the text changed", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    typeIn(shared(), "The BIG shared text.");
    pause();
    shared().setSelectionRange(20, 20);
    undo(shared());
    expect(shared().selectionStart).toBe(4);
    redo(shared());
    expect([shared().selectionStart, shared().selectionEnd]).toEqual([8, 8]);
  });

  it("shows the text it changed when that is not the one in view", () => {
    const id = open(OWN);
    render(<SocialComposer docId={id} />);
    fireEvent.click(tab(/^X,/));
    typeIn(inX(), "An hour of work.");
    fireEvent.click(tab(/^All/));
    act(() => shared().focus());
    undo(shared());
    expect(inX().value).toBe("An hour of work for X.");
    expect(document.activeElement).toBe(inX());
  });

  it("answers Undo from the menu too", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    typeIn(shared(), "New.");
    const menu = new CustomEvent("spark:surface:undo", { detail: { docId: id }, cancelable: true });
    act(() => { window.dispatchEvent(menu); });
    expect(menu.defaultPrevented).toBe(true);
    expect(shared().value).toBe("The shared text.");
  });

  it("knows where a change ends", () => {
    expect(changeEnd("one two", "one big two")).toBe(8);
    expect(changeEnd("one big two", "one two")).toBe(4);
    expect(changeEnd("", "one")).toBe(3);
    // These share a full stop, not a text.
    expect(changeEnd("Something else.", "A post.")).toBe(7);
  });
});

it("takes the direction of each text from its own words", () => {
  const id = open(RAW.replace("[x, linkedin]", "[x, youtube]"));
  const { container } = render(<SocialComposer docId={id} />);
  for (const s of [".soc__title", ".soc-box__text", ".soc-box__paint", ".pv__text"]) {
    expect(container.querySelector(s)?.getAttribute("dir"), s).toBe("auto");
  }
  fireEvent.click(tab(/^YouTube,/));
  expect(container.querySelector(".pv__title p")?.getAttribute("dir")).toBe("auto");
});

describe("a platform's own text", () => {
  it("starts with typing in its tab and goes with Use shared text", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    fireEvent.click(tab(/^X,/));
    const box = screen.getByLabelText("Text for X") as HTMLTextAreaElement;
    expect(box.value).toBe("The shared text.");
    typeIn(box, "Short.");
    pause();
    expect(doc(id).raw).toBe(`${RAW}\n<!-- platform: x -->\nShort.\n`);
    expect(tab(/^X,.*own text/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use shared text" }));
    expect(doc(id).raw).toBe(RAW);
    expect((screen.getByLabelText("Text for X") as HTMLTextAreaElement).value).toBe("The shared text.");
  });

  it("goes back to the shared tab when the platform is switched off", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    fireEvent.click(tab(/^X,/));
    fireEvent.click(screen.getByRole("button", { name: "X" }));
    expect(shared()).toBeTruthy();
    expect(doc(id).raw).toContain("platforms: [linkedin]");
  });

  it("moves between tabs with the arrow keys", () => {
    render(<SocialComposer docId={open()} />);
    fireEvent.keyDown(tab(/^All/), { key: "ArrowRight" });
    expect(document.activeElement).toBe(tab(/^X,/));
    fireEvent.keyDown(tab(/^X,/), { key: "ArrowLeft" });
    fireEvent.keyDown(tab(/^All/), { key: "ArrowLeft" });
    expect(tab(/^LinkedIn,/).getAttribute("aria-selected")).toBe("true");
  });
});

describe("limits", () => {
  it("counts for every platform while typing, before the file has the text", () => {
    render(<SocialComposer docId={open()} />);
    typeIn(shared(), "Hello https://example.com/a/long/address");
    expect(tab(/^X, 29 of 280 characters$/)).toBeTruthy();
    expect(tab(/^LinkedIn, 40 of 3,000 characters$/)).toBeTruthy();
  });

  it("marks the characters past the limit in the text and in the preview", () => {
    const id = open(RAW.replace("[x, linkedin]", "[linkedin]").replace("The shared text.", `${"a".repeat(3000)}TOO MUCH`));
    const { container } = render(<SocialComposer docId={id} />);
    expect(container.querySelector(".soc-box__paint .is-over")?.textContent).toBe("TOO MUCH");
    expect(container.querySelector(".pv__text .is-over")?.textContent).toBe("TOO MUCH");
    expect(tab(/^LinkedIn, 3,008 of 3,000 characters, over the limit$/)).toBeTruthy();
    expect(screen.getByText("8 characters over LinkedIn's limit of 3,000.")).toBeTruthy();
  });

  it("shows a long X post as a thread", () => {
    render(<SocialComposer docId={open(RAW.replace("The shared text.", "A sentence here. ".repeat(30)))} />);
    expect(previewOf("X").getAllByRole("listitem")).toHaveLength(2);
    expect(previewOf("X").getByText(/\(1\/2\)$/)).toBeTruthy();
  });
});

describe("copying", () => {
  const key = () => act(async () => { fireEvent.keyDown(shared(), { key: "Enter", ctrlKey: true }); });

  it("copies the platform in view with Ctrl+Enter, including what was typed a moment ago", async () => {
    render(<SocialComposer docId={open()} />);
    typeIn(shared(), "Fresh.");
    await key();
    expect(host.copied).toEqual(["Fresh."]);
    expect(previewOf("X").getByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("offers Mark as posted after copying, not before", async () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    expect(screen.queryByRole("button", { name: "Mark as posted" })).toBeNull();
    await key();
    fireEvent.click(screen.getByRole("button", { name: "Mark as posted" }));
    expect(doc(id).raw).toContain("status: posted            # draft | ready");
    expect(screen.queryByRole("button", { name: "Mark as posted" })).toBeNull();
  });

  it("goes through a thread one post at a time", async () => {
    render(<SocialComposer docId={open(RAW.replace("The shared text.", "One.\n\n---\n\nTwo."))} />);
    await key();
    expect(host.copied).toEqual(["One. (1/2)"]);
    expect(screen.queryByRole("button", { name: "Mark as posted" })).toBeNull();
    fireEvent.click(previewOf("X").getByRole("button", { name: "Copy 2 of 2" }));
    await waitFor(() => expect(host.copied).toEqual(["One. (1/2)", "Two. (2/2)"]));
    expect(screen.getByRole("button", { name: "Mark as posted" })).toBeTruthy();
  });

  it("knows which posts of a thread were copied, in any order", async () => {
    render(<SocialComposer docId={open(RAW.replace("The shared text.", "One.\n\n---\n\nTwo.\n\n---\n\nThree."))} />);
    const part = (n: number) => previewOf("X").getByRole("button", { name: `Copy post ${n} of 3` });
    const ticked = () => [1, 2, 3].filter((n) => part(n).hasAttribute("data-copied"));
    const next = () => previewOf("X").getByRole("button", { name: /^Cop(y \d of 3|ied)$/ });
    await act(async () => { fireEvent.click(part(3)); });
    expect(ticked()).toEqual([3]);
    expect(screen.queryByRole("button", { name: "Mark as posted" })).toBeNull();
    expect(next().textContent).toBe("Copy 1 of 3");
    await act(async () => { fireEvent.click(part(2)); });
    await act(async () => { fireEvent.click(next()); });
    expect(host.copied.at(-1)).toBe("One. (1/3)");
    expect(ticked()).toEqual([1, 2, 3]);
    expect(next().textContent).toBe("Copied");
    await act(async () => { fireEvent.click(part(2)); });
    expect(ticked()).toEqual([1, 2, 3]);
    await act(async () => { fireEvent.click(next()); });
    expect(ticked()).toEqual([1]);
  });

  it("ticks the title of a video once it is copied, until it changes", async () => {
    render(<SocialComposer docId={open(RAW.replace("[x, linkedin]", "[youtube]"))} />);
    const button = () => screen.getByRole("button", { name: "Copy the title" });
    await act(async () => { fireEvent.click(button()); });
    expect(host.copied).toEqual(["Launch week, day 1"]);
    expect(button().hasAttribute("data-copied")).toBe(true);
    typeIn(screen.getByLabelText("Title"), "Launch week, day 2");
    expect(button().hasAttribute("data-copied")).toBe(false);
  });

  it("starts over when the text changes", async () => {
    render(<SocialComposer docId={open()} />);
    await key();
    typeIn(shared(), "Other.");
    expect(previewOf("X").getByRole("button", { name: "Copy" })).toBeTruthy();
  });

  it("says so when the clipboard refuses", async () => {
    host.clipboardWorks = false;
    const toast = vi.fn();
    window.addEventListener("spark:toast:error", toast);
    render(<SocialComposer docId={open()} />);
    await key();
    expect(toast).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Mark as posted" })).toBeNull();
    window.removeEventListener("spark:toast:error", toast);
  });

  it("does not say that the text is on the clipboard when there is none", async () => {
    const toast = vi.fn();
    window.addEventListener("spark:toast:error", toast);
    vi.mocked(openUrl).mockRejectedValue(new Error("no browser"));
    for (const [text, body] of [["The shared text.", /on the clipboard/], ["", /^(?!.*clipboard)/]] as const) {
      render(<SocialComposer docId={open(RAW.replace("The shared text.", text))} />);
      await act(async () => { fireEvent.click(previewOf("X").getByRole("button", { name: "Open X" })); });
      expect((toast.mock.lastCall![0] as CustomEvent).detail.body ?? "").toMatch(body);
      cleanup();
      useDocs.setState({ docs: {}, order: [], active: null, history: {} });
    }
    vi.mocked(openUrl).mockImplementation(async (u) => { host.opened.push(u); });
    window.removeEventListener("spark:toast:error", toast);
  });

  it("copies, then opens the platform's page with the text filled in", async () => {
    render(<SocialComposer docId={open()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open X" }));
    await waitFor(() => expect(host.opened).toEqual(["https://x.com/intent/tweet?text=The%20shared%20text."]));
    expect(host.copied).toEqual(["The shared text."]);
  });
});

describe("media", () => {
  it("adds picked files relative to the post", async () => {
    const id = open();
    host.pick = ["/p/media/teaser.mp4", "/p/posts/a, b.png"];
    render(<SocialComposer docId={id} />);
    fireEvent.click(screen.getByRole("button", { name: "Add pictures or video" }));
    await waitFor(() => expect(doc(id).raw).toContain('media: [../media/teaser.mp4, "a, b.png"]'));
  });

  it("takes a file dropped from the explorer, even onto the text", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    const dataTransfer = { types: ["text/plain"], getData: () => "/p/posts/pic.png", dropEffect: "none" };
    fireEvent.drop(shared(), { dataTransfer });
    expect(doc(id).raw).toContain("media: [pic.png]");
  });

  it("lets other text drop into the text", () => {
    const id = open();
    render(<SocialComposer docId={id} />);
    const dataTransfer = { types: ["text/plain"], getData: () => "some words", dropEffect: "none" };
    expect(fireEvent.drop(shared(), { dataTransfer })).toBe(true);
    expect(doc(id).raw).toBe(RAW);
  });

  it("moves and removes files from the keyboard", () => {
    const id = open(RAW.replace("---\n\n", "media: [a.png, b.png]\n---\n\n"));
    render(<SocialComposer docId={id} />);
    fireEvent.keyDown(screen.getByRole("button", { name: /^b\.png/ }), { key: "ArrowLeft", altKey: true });
    expect(doc(id).raw).toContain("media: [b.png, a.png]");
    fireEvent.keyDown(screen.getByRole("button", { name: /^b\.png/ }), { key: "Delete" });
    expect(doc(id).raw).toContain("media: [a.png]");
  });
});

describe("dates", () => {
  it("sets a day from the keyboard and a time by typing", () => {
    const id = open(RAW.replace("---\n\n", "date: 2026-12-30T09:00\n---\n\n"));
    render(<SocialComposer docId={id} />);
    fireEvent.click(screen.getByRole("button", { name: /^Date/ }));
    const grid = screen.getByRole("grid");
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(doc(id).raw).toContain("date: 2027-01-01T09:00\n");
    fireEvent.click(screen.getByRole("button", { name: /^Date/ }));
    const time = screen.getByLabelText("Time");
    fireEvent.change(time, { target: { value: "5:30pm" } });
    fireEvent.blur(time);
    expect(doc(id).raw).toContain("date: 2027-01-01T17:30\n");
    fireEvent.change(time, { target: { value: "later" } });
    fireEvent.blur(time);
    expect(time.getAttribute("aria-invalid")).toBe("true");
    expect(doc(id).raw).toContain("date: 2027-01-01T17:30\n");
  });
});

describe("runsOf", () => {
  it("lets the later layer win and joins stretches of one tone", () => {
    expect(runsOf(10, [{ from: 2, to: 8, tone: "a" }, { from: 6, to: 10, tone: "b" }, { from: 1, to: 3, tone: "a" }])).toEqual([
      { from: 0, to: 1, tone: null }, { from: 1, to: 6, tone: "a" }, { from: 6, to: 10, tone: "b" },
    ]);
  });
});

describe("coming to a post", () => {
  it("puts the caret after the last letter", () => {
    render(<SocialComposer docId={open()} />);
    expect([shared().selectionStart, shared().value.length]).toEqual([16, 16]);
  });

  it("finds the platform and the caret as they were left", () => {
    const id = open();
    const { unmount } = render(<SocialComposer docId={id} />);
    fireEvent.click(tab(/^LinkedIn,/));
    const box = () => screen.getByLabelText<HTMLTextAreaElement>("Text for LinkedIn");
    act(() => box().focus());
    box().setSelectionRange(4, 10);
    unmount();
    render(<SocialComposer docId={id} />);
    expect(tab(/^LinkedIn,/).getAttribute("aria-selected")).toBe("true");
    expect([box().selectionStart, box().selectionEnd]).toEqual([4, 10]);
  });
});
