/* sparkBook — the application menu and the keyboard it borrows */
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { CommandSpec } from "@commands/registry";
import { MenuBar } from "./MenuBar";

/** What ran, and what had the keyboard then. */
const ran = vi.fn((_id: string, _focus: string | null) => {});
const label = () => document.activeElement?.getAttribute("aria-label") ?? null;
const command = (id: string, title: string, category: string, more: Partial<CommandSpec> = {}): CommandSpec =>
  ({ id, title, category, run: () => ran(id, label()), ...more });

let formats = false;
const COMMANDS = [
  command("file.new", "New Untitled File", "File"),
  command("file.save", "Save", "File"),
  command("edit.find", "Find", "Edit", { run: () => { ran("edit.find", label()); screen.getByLabelText("find").focus(); } }),
  command("format.bold", "Toggle Bold", "Format", { enabled: () => formats }),
  command("format.quote", "Block Quote", "Format", { enabled: () => formats }),
];

function Shell() {
  const [tab, setTab] = useState(true);
  useEffect(() => {
    const run = (e: Event) => COMMANDS.find((c) => c.id === (e as CustomEvent<{ id: string }>).detail.id)!.run();
    const close = () => setTab(false);
    window.addEventListener("spark:command", run);
    window.addEventListener("close-tab", close);
    return () => { window.removeEventListener("spark:command", run); window.removeEventListener("close-tab", close); };
  }, []);
  return (
    <>
      <MenuBar commands={COMMANDS} />
      {tab && <textarea aria-label="editor" defaultValue="some words" />}
      <input aria-label="find" />
    </>
  );
}

const editor = () => screen.getByLabelText<HTMLTextAreaElement>("editor");
const button = () => screen.getByRole("button", { name: "Menu", hidden: true });
const item = (name: string) => screen.getByRole("menuitem", { name });
const press = (key: string, more = {}) => fireEvent.keyDown(document.activeElement!, { key, ...more });
/** A real press gives focus to what it lands on, unless that is refused. */
const click = (el: HTMLElement) => {
  if (fireEvent.mouseDown(el)) act(() => el.focus());
  fireEvent.mouseUp(el);
  fireEvent.click(el);
};

beforeEach(() => {
  ran.mockClear();
  formats = false;
  render(<Shell />);
  act(() => editor().focus());
  editor().setSelectionRange(2, 6);
});
afterEach(cleanup);

const unchanged = () => {
  expect(screen.queryByRole("menubar")).toBeNull();
  expect(document.activeElement).toBe(editor());
  expect([editor().selectionStart, editor().selectionEnd]).toEqual([2, 6]);
};

describe("the keyboard", () => {
  it("is back in the text, selection and all, when a command chosen with it runs", () => {
    press("f", { altKey: true });
    expect(document.activeElement).toBe(item("File"));
    press("ArrowDown");
    press("ArrowDown");
    expect(document.activeElement).toBe(item("Save"));
    press("Enter");
    expect(ran.mock.calls).toEqual([["file.save", "editor"]]);
    unchanged();
  });

  it("is back in the text when a command was clicked", () => {
    click(button());
    click(item("Save"));
    expect(ran.mock.calls).toEqual([["file.save", "editor"]]);
    unchanged();
  });

  it.each(["File", "Save"])("is back in the text after Escape on %s", (on) => {
    press("f", { altKey: true });
    if (on === "Save") { press("ArrowDown"); press("ArrowDown"); }
    press("Escape");
    unchanged();
  });

  it("works the menu that the mouse opened or moved to", () => {
    vi.useFakeTimers();
    click(button());
    expect(document.activeElement).toBe(item("File"));
    press("ArrowDown");
    fireEvent.mouseEnter(item("Edit"));
    act(() => { vi.advanceTimersByTime(200); });
    vi.useRealTimers();
    expect(document.activeElement).toBe(item("Edit"));
    press("Escape");
    unchanged();
    click(button());
    click(item("File"));
    unchanged();
  });

  it("stays in the menu that is open when the way to its items leads over the other names", () => {
    // Where the button stays, the names are stacked above the open menu.
    Object.defineProperty(button(), "offsetParent", { value: document.body });
    vi.useFakeTimers();
    click(button());
    fireEvent.mouseEnter(item("Edit"));
    act(() => { vi.advanceTimersByTime(200); });
    vi.useRealTimers();
    expect(document.activeElement).toBe(item("File"));
    click(item("Edit"));
    expect(document.activeElement).toBe(item("Edit"));
  });

  it("stays where a command puts it", () => {
    press("e", { altKey: true });
    press("ArrowDown");
    press("Enter");
    expect(label()).toBe("find");
  });

  it("goes back to the button that was pressed, but does not hold it from what a command opens", () => {
    act(() => button().focus());
    click(button());
    press("Escape");
    expect(document.activeElement).toBe(button());
    fireEvent.click(button());
    press("ArrowDown");
    press("Enter");
    expect(ran.mock.calls).toEqual([["file.new", null]]);
    expect(document.activeElement).toBe(document.body);
  });

  it("is on the button after Escape when the text is gone", () => {
    press("f", { altKey: true });
    act(() => { window.dispatchEvent(new Event("close-tab")); });
    press("Escape");
    expect(document.activeElement).toBe(button());
  });
});

describe("what a command can do now", () => {
  it("is asked each time the menu opens", () => {
    press("o", { altKey: true });
    expect((item("Toggle Bold") as HTMLButtonElement).disabled).toBe(true);
    press("ArrowDown");
    expect(document.activeElement).toBe(item("Format"));
    press("Escape");
    formats = true;
    press("o", { altKey: true });
    expect((item("Toggle Bold") as HTMLButtonElement).disabled).toBe(false);
  });
});
