/* sparkBook · PostsBoard.test.tsx
   The board and calendar over a small disk, with the real document store. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { FileChangeEvent } from "@bridge/events";

const disk = vi.hoisted(() => ({
  files: new Map<string, string>(),
  refuse: false,
  hold: null as Promise<void> | null,
  tell: null as ((e: FileChangeEvent) => void) | null,
  opened: [] as string[],
}));

vi.mock("@bridge/commands", async (original) => ({
  ...(await original<typeof import("@bridge/commands")>()),
  readFile: vi.fn(async (p: string) => {
    if (!disk.files.has(p)) throw new Error("No such file");
    return disk.files.get(p);
  }),
  writeFile: vi.fn(async (p: string, text: string) => {
    if (disk.hold) await disk.hold;
    if (disk.refuse) throw new Error("Permission denied");
    disk.files.set(p, text);
  }),
}));
vi.mock("@bridge/events", async (original) => ({
  ...(await original<typeof import("@bridge/events")>()),
  onFileChanged: vi.fn(async (h: (e: FileChangeEvent) => void) => { disk.tell = h; return () => { disk.tell = null; }; }),
}));
vi.mock("@shell/openDocument", () => ({ openPath: vi.fn(async (p: string) => { disk.opened.push(p); }) }));

import { useDocs } from "@store/documents";
import { PostsBoard } from "./index";

const file = (title: string, status: string, date = "", body = "Text.") =>
  `---\ntitle: ${title}\nstatus: ${status}   # keep\n${date && `date: ${date}\n`}platforms: [x, linkedin]\n---\n\n${body}\n`;

const A = "/p/a.post.md";
const B = "/p/b.post.md";
const C = "/p/c.post.md";
const PATHS = [A, B, C];

const column = (name: string) => within(screen.getByRole("region", { name }));
const cardOf = (title: string) => screen.getByText(title).closest("button") as HTMLButtonElement;
const titles = (name: string) => [...screen.getByRole("region", { name }).querySelectorAll(".pb-card__title")].map((e) => e.textContent);
const show = async (props: Partial<Parameters<typeof PostsBoard>[0]> = {}) => {
  const view = render(<PostsBoard root="/p" paths={PATHS} {...props} />);
  await screen.findByText("Alpha");
  return view;
};
const pickFromMenu = async (title: string, item: string) => {
  fireEvent.keyDown(screen.getByRole("button", { name: `Move or open ${title}` }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 11, 29, 12) });
  useDocs.setState({ docs: {}, order: [], active: null, history: {} });
  Object.assign(disk, { refuse: false, hold: null, opened: [] });
  disk.files = new Map([
    [A, file("Alpha", "draft")],
    [B, file("Beta", "scheduled", "2026-12-30T09:00")],
    [C, file("Gamma", "scheduled", "2026-12-15", "b".repeat(3001))],
  ]);
  localStorage.clear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("the board", () => {
  it("puts each post under its status, in order of date", async () => {
    await show();
    expect(titles("Draft")).toEqual(["Alpha"]);
    expect(titles("Scheduled")).toEqual(["Gamma", "Beta"]);
    expect(titles("Ready")).toEqual([]);
  });

  it("shows platforms, a mark for text over a limit, and a missing date", async () => {
    disk.files.set(B, file("Beta", "scheduled"));
    await show();
    expect(cardOf("Gamma").textContent).toContain("Over the limit on LinkedIn");
    expect(cardOf("Gamma").textContent).toContain("X, LinkedIn");
    expect(cardOf("Beta").textContent).toContain("No date set");
    expect(cardOf("Beta").textContent).not.toContain("Over the limit");
  });

  it("takes the direction of a title from its own words", async () => {
    await show();
    expect(screen.getByText("Alpha").getAttribute("dir")).toBe("auto");
  });

  it("opens a post on click", async () => {
    await show();
    fireEvent.click(cardOf("Beta"));
    expect(disk.opened).toEqual([B]);
  });

  it("moves a card from its menu and writes only the status", async () => {
    await show();
    await pickFromMenu("Alpha", "Ready");
    expect(titles("Ready")).toEqual(["Alpha"]);
    await waitFor(() => expect(disk.files.get(A)).toBe(file("Alpha", "ready")));
    expect(screen.getByRole("status").textContent).toBe("Alpha: Ready");
  });

  it("moves a card with Alt and the arrow keys and keeps the focus on it", async () => {
    await show();
    act(() => cardOf("Alpha").focus());
    fireEvent.keyDown(cardOf("Alpha"), { key: "ArrowRight", altKey: true });
    fireEvent.keyDown(cardOf("Alpha"), { key: "ArrowRight", altKey: true });
    expect(titles("Scheduled")).toContain("Alpha");
    expect(document.activeElement).toBe(cardOf("Alpha"));
    await waitFor(() => expect(disk.files.get(A)).toContain("status: scheduled   # keep"));
    fireEvent.keyDown(cardOf("Alpha"), { key: "ArrowLeft" });
    expect(titles("Scheduled")).toContain("Alpha");
  });

  it("leaves the focus alone after the current status was picked again", async () => {
    await show();
    await pickFromMenu("Alpha", "Draft");
    const elsewhere = document.body.appendChild(document.createElement("input"));
    await waitFor(() => { elsewhere.focus(); expect(screen.queryByRole("menu")).toBeNull(); });
    act(() => elsewhere.focus());
    disk.files.set(B, file("Beta", "ready"));
    act(() => disk.tell?.({ path: B, kind: "modified" }));
    await waitFor(() => expect(titles("Ready")).toEqual(["Beta"]));
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it("shows the new place before the write is done, and puts the card back if it fails", async () => {
    await show();
    let release = () => {};
    disk.hold = new Promise((r) => { release = r; });
    disk.refuse = true;
    const toast = vi.fn();
    window.addEventListener("spark:toast:error", toast);
    await pickFromMenu("Alpha", "Posted");
    expect(titles("Posted")).toEqual(["Alpha"]);
    await act(async () => release());
    await waitFor(() => expect(titles("Draft")).toEqual(["Alpha"]));
    expect((toast.mock.calls[0][0] as CustomEvent).detail).toEqual({
      title: "“Alpha” was not moved", body: "The file could not be saved. Permission denied",
    });
    expect(disk.files.get(A)).toBe(file("Alpha", "draft"));
    window.removeEventListener("spark:toast:error", toast);
  });

  it("asks for a new post with the status of its column", async () => {
    const onCreate = vi.fn();
    await show({ onCreate });
    fireEvent.click(column("Ready").getByRole("button", { name: "New post in Ready" }));
    expect(onCreate).toHaveBeenCalledWith({ status: "ready" });
  });

  it("has no New post buttons without onCreate", async () => {
    await show();
    expect(screen.queryByRole("button", { name: /New post/ })).toBeNull();
  });

  it("holds back all but the latest posted posts", async () => {
    const many = Array.from({ length: 15 }, (_, i) => `/p/old-${i}.post.md`);
    many.forEach((p, i) => disk.files.set(p, file(`Old ${i}`, "posted", `2026-11-${String(i + 1).padStart(2, "0")}`)));
    await show({ paths: [...PATHS, ...many] });
    await waitFor(() => expect(titles("Posted")).toHaveLength(12));
    expect(titles("Posted")[0]).toBe("Old 14");
    fireEvent.click(screen.getByRole("button", { name: "Show 3 older" }));
    expect(titles("Posted")).toHaveLength(15);
  });

  it("shows the older posts when a card that is moved goes among them", async () => {
    const many = Array.from({ length: 12 }, (_, i) => `/p/old-${i}.post.md`);
    many.forEach((p, i) => disk.files.set(p, file(`Old ${i}`, "posted", `2026-11-${String(i + 1).padStart(2, "0")}`)));
    disk.files.set(A, file("Alpha", "scheduled"));
    await show({ paths: [...PATHS, ...many] });
    await waitFor(() => expect(titles("Posted")).toHaveLength(12));
    act(() => cardOf("Alpha").focus());
    fireEvent.keyDown(cardOf("Alpha"), { key: "ArrowRight", altKey: true });
    expect(titles("Posted")).toContain("Alpha");
    expect(document.activeElement).toBe(cardOf("Alpha"));
  });
});

describe("posts open in the editor", () => {
  const open = (raw: string) => useDocs.getState().open({ name: "a.post.md", path: A, mode: "social", raw });
  const doc = (id: string) => useDocs.getState().docs[id];

  it("shows the text in the editor, not the one on disk", async () => {
    const id = open(file("Alpha", "draft"));
    await show();
    act(() => useDocs.getState().setRaw(id, file("Alpha two", "ready")));
    expect(titles("Ready")).toEqual(["Alpha two"]);
  });

  it("changes the buffer as one undo step and saves a tab that had nothing unsaved", async () => {
    const id = open(file("Alpha", "draft"));
    await show();
    await pickFromMenu("Alpha", "Ready");
    await waitFor(() => expect(disk.files.get(A)).toBe(file("Alpha", "ready")));
    expect(doc(id).raw).toBe(file("Alpha", "ready"));
    await waitFor(() => expect(doc(id).dirty).toBe(false));
    expect(useDocs.getState().history[id].past).toHaveLength(1);
  });

  it("leaves unsaved text unsaved", async () => {
    const id = open(file("Alpha", "draft"));
    await show();
    act(() => useDocs.getState().setRaw(id, file("Alpha", "draft", "", "Half a thought")));
    await pickFromMenu("Alpha", "Ready");
    await waitFor(() => expect(doc(id).raw).toBe(file("Alpha", "ready", "", "Half a thought")));
    expect(doc(id).dirty).toBe(true);
    expect(disk.files.get(A)).toBe(file("Alpha", "draft"));
  });

  it("takes in what a surface is still holding", async () => {
    const id = open(file("Alpha", "draft"));
    await show();
    const holding = () => useDocs.getState().setRaw(id, file("Alpha", "draft", "", "Typed just now"));
    window.addEventListener("spark:surface:flush", holding, { once: true });
    await pickFromMenu("Alpha", "Ready");
    await waitFor(() => expect(doc(id).raw).toBe(file("Alpha", "ready", "", "Typed just now")));
  });

  it("puts the buffer back when the save fails", async () => {
    const id = open(file("Alpha", "draft"));
    await show();
    disk.refuse = true;
    await pickFromMenu("Alpha", "Ready");
    await waitFor(() => expect(titles("Draft")).toEqual(["Alpha"]));
    expect(doc(id).raw).toBe(file("Alpha", "draft"));
    expect(doc(id).dirty).toBe(false);
  });

  it("reads the file again when the tab closes", async () => {
    const id = open(file("Alpha", "draft"));
    await show();
    disk.files.set(A, file("Alpha", "posted"));
    act(() => useDocs.setState((s) => { const { [id]: _, ...docs } = s.docs; return { docs }; }));
    await waitFor(() => expect(titles("Posted")).toEqual(["Alpha"]));
  });
});

describe("changes on disk", () => {
  it("follows a post that changes, goes away and comes back", async () => {
    await show();
    disk.files.set(A, file("Alpha", "ready"));
    act(() => disk.tell?.({ path: A, kind: "modified" }));
    await waitFor(() => expect(titles("Ready")).toEqual(["Alpha"]));
    act(() => disk.tell?.({ path: A, kind: "removed" }));
    expect(titles("Ready")).toEqual([]);
    act(() => disk.tell?.({ path: A, kind: "created" }));
    await waitFor(() => expect(titles("Ready")).toEqual(["Alpha"]));
    disk.files.set(B, file("Beta", "draft"));
    act(() => disk.tell?.({ path: "", kind: "bulk" }));
    await waitFor(() => expect(titles("Draft")).toEqual(["Beta"]));
  });

  it("reads new paths", async () => {
    const { rerender } = await show({ paths: [A] });
    rerender(<PostsBoard root="/p" paths={[A, B]} />);
    await waitFor(() => expect(titles("Scheduled")).toEqual(["Beta"]));
  });

  it("says which post could not be read and tries again", async () => {
    disk.files.delete(B);
    await show();
    await screen.findByText("b could not be read.");
    disk.files.set(B, file("Beta", "draft"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(titles("Draft")).toEqual(["Alpha", "Beta"]));
  });
});

describe("the calendar", () => {
  it("comes back at the month it was left at, and Today leads to today", async () => {
    localStorage.setItem("spark.posts.view", "calendar");
    const seen = vi.fn();
    Element.prototype.scrollIntoView = function () { seen(this.getAttribute("aria-label")); };
    const { unmount } = await show();
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByText("January 2027")).toBeTruthy();
    unmount();
    const other = await show();
    expect(screen.getByText("January 2027")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(screen.getByText("December 2026")).toBeTruthy();
    expect(seen).toHaveBeenLastCalledWith(expect.stringContaining("December 29"));
    // The month on show already, and today further down the page.
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(seen).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    other.rerender(<PostsBoard root="/other" paths={PATHS} />);
    expect(screen.getByText("December 2026")).toBeTruthy();
    // It is remembered while the app runs. Leave it as the next test expects.
    other.rerender(<PostsBoard root="/p" paths={PATHS} />);
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  const calendar = async (props = {}) => {
    localStorage.setItem("spark.posts.view", "calendar");
    return show(props);
  };

  it("remembers the view", async () => {
    const { unmount } = await show();
    fireEvent.click(screen.getByRole("button", { name: "Calendar" }));
    expect(screen.getByText("December 2026")).toBeTruthy();
    unmount();
    await show();
    expect(screen.getByText("December 2026")).toBeTruthy();
  });

  it("puts posts on their day and the rest in the tray", async () => {
    await calendar();
    expect(titles("Unscheduled")).toEqual(["Alpha"]);
    expect(titles("Wednesday, December 30, 2026")).toEqual(["Beta"]);
    expect(titles("Tuesday, December 15, 2026")).toEqual(["Gamma"]);
  });

  it("moves a post by days with Alt and the arrow keys, into the next month too", async () => {
    await calendar();
    fireEvent.keyDown(cardOf("Beta"), { key: "ArrowDown", altKey: true });
    expect(screen.getByText("January 2027")).toBeTruthy();
    expect(titles("Wednesday, January 6, 2027")).toEqual(["Beta"]);
    expect(document.activeElement).toBe(cardOf("Beta"));
    await waitFor(() => expect(disk.files.get(B)).toContain("date: 2027-01-06T09:00\n"));
  });

  it("clears a date from the menu", async () => {
    await calendar();
    await pickFromMenu("Beta", "Clear date");
    expect(titles("Unscheduled")).toEqual(["Alpha", "Beta"]);
    await waitFor(() => expect(disk.files.get(B)).toContain("date:\n"));
  });

  it("sets a date from the menu", async () => {
    await calendar();
    await pickFromMenu("Alpha", "Set a date");
    fireEvent.click(await screen.findByRole("button", { name: "Thursday, December 31, 2026" }));
    expect(titles("Thursday, December 31, 2026")).toEqual(["Alpha"]);
    await waitFor(() => expect(disk.files.get(A)).toContain("date: 2026-12-31T09:00\n"));
  });

  it("asks for a new post on a day, and is one stop for the Tab key", async () => {
    const onCreate = vi.fn();
    await calendar({ onCreate });
    const days = screen.getAllByRole("button", { name: /^New post on/ });
    expect(days.filter((d) => d.tabIndex === 0)).toHaveLength(1);
    const today = screen.getByRole("button", { name: "New post on Tuesday, December 29, 2026" });
    expect(today.tabIndex).toBe(0);
    act(() => today.focus());
    fireEvent.keyDown(today, { key: "ArrowDown" });
    const next = screen.getByRole("button", { name: "New post on Tuesday, January 5, 2027" });
    expect(document.activeElement).toBe(next);
    fireEvent.click(next);
    expect(onCreate).toHaveBeenCalledWith({ date: "2027-01-05T09:00" });
  });
});

describe("dragging", () => {
  let under: Element | null = null;
  beforeEach(() => { document.elementFromPoint = () => under; });
  const at = (clientX: number, clientY: number) => ({ pointerId: 1, button: 0, clientX, clientY });
  // jsdom has no PointerEvent, so make mouse events that carry its fields.
  const fire = (el: Element | Window, type: string, init: ReturnType<typeof at>) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: init.clientX, clientY: init.clientY });
    Object.defineProperty(e, "pointerId", { value: 1 });
    act(() => { el.dispatchEvent(e); });
  };
  const lift = (title: string, onto: string) => {
    fire(cardOf(title), "pointerdown", at(10, 10));
    under = screen.getByRole("region", { name: onto });
    fire(window, "pointermove", at(60, 60));
  };

  it("drops a card on a status without opening it", async () => {
    await show();
    lift("Alpha", "Ready");
    expect(screen.getByRole("region", { name: "Ready" }).hasAttribute("data-over")).toBe(true);
    expect(document.querySelector(".pb-ghost")).toBeTruthy();
    fire(window, "pointerup", at(60, 60));
    fireEvent.click(cardOf("Alpha"));
    expect(disk.opened).toEqual([]);
    expect(titles("Ready")).toEqual(["Alpha"]);
    expect(document.activeElement).toBe(cardOf("Alpha"));
    expect(document.querySelector(".pb-ghost")).toBeNull();
    await waitFor(() => expect(disk.files.get(A)).toBe(file("Alpha", "ready")));
  });

  it("keeps the time when a card goes to another day", async () => {
    localStorage.setItem("spark.posts.view", "calendar");
    await show();
    lift("Beta", "Thursday, December 31, 2026");
    fire(window, "pointerup", at(60, 60));
    await waitFor(() => expect(disk.files.get(B)).toContain("date: 2026-12-31T09:00\n"));
  });

  it("drops on what the wheel has brought under the pointer", async () => {
    await show();
    lift("Alpha", "Draft");
    under = screen.getByRole("region", { name: "Ready" });
    fireEvent.scroll(document);
    expect(screen.getByRole("region", { name: "Ready" }).hasAttribute("data-over")).toBe(true);
    fire(window, "pointerup", at(60, 60));
    fireEvent.click(cardOf("Alpha"));
    expect(titles("Ready")).toEqual(["Alpha"]);
  });

  it("stops at Escape", async () => {
    await show();
    lift("Alpha", "Ready");
    fireEvent.keyDown(window, { key: "Escape" });
    fire(window, "pointerup", at(60, 60));
    expect(titles("Draft")).toEqual(["Alpha"]);
    expect(document.querySelector(".pb-ghost")).toBeNull();
  });

  it("takes a small slip of the hand for a click", async () => {
    await show();
    fire(cardOf("Alpha"), "pointerdown", at(10, 10));
    fire(window, "pointermove", at(12, 11));
    fire(window, "pointerup", at(12, 11));
    fireEvent.click(cardOf("Alpha"));
    expect(disk.opened).toEqual([A]);
  });
});

it("explains itself when there are no posts", () => {
  const onCreate = vi.fn();
  render(<PostsBoard root="/p" paths={[]} onCreate={onCreate} />);
  fireEvent.click(screen.getByRole("button", { name: "New post" }));
  expect(onCreate).toHaveBeenCalledWith({});
});
