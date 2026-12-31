/* sparkBook — the search box as a user drives it */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";

const host = vi.hoisted(() => ({ sessions: [] as Promise<unknown>[], goOn: vi.fn(async (_card: unknown) => {}) }));
vi.mock("@bridge/console", () => ({ consoleSessions: () => host.sessions.shift() ?? new Promise(() => {}) }));
vi.mock("@/console/launch", () => ({ goOn: host.goOn }));
vi.mock("@bridge/commands", async (original) => ({
  ...(await original<typeof import("@bridge/commands")>()), listProjectFiles: () => new Promise(() => {}),
}));

import type { CommandSpec } from "@commands/registry";
import { useDocs } from "@store/documents";
import { useProjects } from "@store/projects";
import { Omnibox, OPEN_EVENT } from "./Omnibox";

// On a busy computer a drawing takes longer than the second it gets by itself.
configure({ asyncUtilTimeout: 15_000 });

const ran = vi.fn((_id: string) => {});
const scrolledTo = vi.fn((_el: Element) => {});

const COMMANDS: CommandSpec[] = [
  { id: "edit.find", title: "Find", run: () => screen.getByLabelText("find").focus() },
  { id: "file.save", title: "Save", enabled: () => useDocs.getState().active !== null, run: () => ran("file.save") },
  ...Array.from({ length: 72 }, (_, i) => ({ id: `cmd.${i}`, title: `Command ${i}`, run: () => ran(`cmd.${i}`) })),
];

beforeEach(() => {
  ran.mockClear();
  scrolledTo.mockClear();
  useDocs.getState().open({ name: "a.md", raw: "" });
  // jsdom lays nothing out and has no scrollIntoView.
  Element.prototype.scrollIntoView = function (this: Element) { scrolledTo(this); };
});
afterEach(cleanup);

function Shell() {
  return (
    <>
      <textarea aria-label="editor" />
      <input aria-label="find" />
      <Omnibox commands={COMMANDS} />
    </>
  );
}

const editor = () => screen.getByLabelText("editor");
const search = () => screen.getByRole<HTMLInputElement>("combobox", { hidden: true });
const rows = () => screen.getAllByRole("option", { hidden: true });
const active = () => screen.getByRole("option", { hidden: true, selected: true });
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

async function open(query?: string) {
  act(() => editor().focus());
  act(() => void window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { query } })));
  await waitFor(() => expect(document.activeElement).toBe(search()));
}
async function closed() {
  await waitFor(() => expect(document.querySelector(".omni")).toBeNull());
  // Radix settles focus a tick after the content unmounts.
  await act(() => new Promise<void>((r) => setTimeout(r, 20)));
}

describe("Omnibox", () => {
  it("returns the keyboard to the editor on Escape", async () => {
    render(<Shell />);
    await open();
    press("Escape");
    await closed();
    expect(document.activeElement).toBe(editor());
  });

  it("leaves the keyboard where the command put it", async () => {
    render(<Shell />);
    await open(">find");
    // Coming back to the window focuses the field again, and from then on
    // Radix pulls focus back to it for as long as the box is open.
    act(() => { search().blur(); search().focus(); });
    press("Enter");
    expect(document.activeElement).toBe(screen.getByLabelText("find"));
    await closed();
    expect(document.activeElement).toBe(screen.getByLabelText("find"));
  });

  it("starts from what it was opened with each time", async () => {
    render(<Shell />);
    await open();
    fireEvent.change(search(), { target: { value: "command 7" } });
    press("Escape");
    await closed();
    await open();
    expect(search().value).toBe("");
  });

  it("lists every command after >", async () => {
    render(<Shell />);
    await open(">");
    expect(rows()).toHaveLength(COMMANDS.length);
  });

  it("leaves out a command that would do nothing now", async () => {
    useDocs.setState({ docs: {}, order: [], active: null });
    render(<Shell />);
    await open(">save");
    expect(screen.queryAllByRole("option", { hidden: true })).toHaveLength(0);
  });

  it("keeps the highlighted row in view, runs it, and goes around the ends", async () => {
    render(<Shell />);
    await open(">");
    press("ArrowUp");
    expect(active().textContent).toBe("Command 71");
    for (let i = 0; i < 32; i++) press("ArrowDown");
    expect(active().textContent).toBe("Command 29");
    expect(scrolledTo).toHaveBeenLastCalledWith(active());
    press("Enter");
    expect(ran.mock.calls).toEqual([["cmd.29"]]);
  });

  it("follows the pointer when it moves, not when the list moves under it", async () => {
    render(<Shell />);
    await open(">");
    const at = (i: number, x: number, y: number) => fireEvent.mouseMove(rows()[i], { clientX: x, clientY: y });
    // The box opened under a resting pointer.
    at(9, 50, 90);
    expect(active()).toBe(rows()[0]);
    at(9, 50, 92);
    expect(active()).toBe(rows()[9]);
    press("ArrowDown");
    at(12, 50, 92);
    expect(active()).toBe(rows()[10]);
  });

  describe("sessions with agents", () => {
    const card = (id: string) => ({ agent: "claude", id, title: `Session ${id}`, cwd: "/p", branch: null, lastPrompt: null, updated: Date.now() });
    const titles = () => rows().map((r) => r.querySelector(".omni__title")!.textContent);
    beforeEach(() => {
      const projects = ["/p", "/other"].map((p) => ({ id: p, rootPath: p, name: p.slice(1) }));
      useProjects.setState({ projects: projects as never, openIds: ["/p", "/other"], activeId: "/p" });
    });
    afterEach(() => { act(() => useProjects.setState({ projects: [], openIds: [], activeId: null })); host.sessions = []; });

    it("do not take Enter from what was typed when they come late", async () => {
      let read!: (cards: unknown[]) => void;
      host.sessions = [new Promise((r) => { read = r; })];
      useProjects.setState({ activeId: "/other" });
      render(<Shell />);
      await open();
      fireEvent.change(screen.getByRole("combobox"), { target: { value: "session" } });
      const was = active().textContent;
      await act(async () => read([card("a"), card("b")]));
      expect(titles()).toContain("Session a");
      expect(active().textContent).toBe(was);
      // The next key is typed with them on screen.
      fireEvent.change(screen.getByRole("combobox"), { target: { value: "session b" } });
      expect(active().textContent).toContain("Session b");
      press("Escape");
      await closed();
    });

    it("come when they are read, and Enter still means the row it was on", async () => {
      let read!: (cards: unknown[]) => void;
      host.sessions = [new Promise((r) => { read = r; })];
      render(<Shell />);
      await open();
      press("ArrowUp");
      expect(active().textContent).toContain("other");
      await act(async () => read([card("a"), card("b")]));
      expect(titles().slice(-3)).toEqual(["Session a", "Session b", "other"]);
      expect(active().textContent).toContain("other");
      press("ArrowUp");
      press("Enter");
      expect(host.goOn).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }));
      await closed();
      // The next time they are there at once, while they are read again.
      await open();
      expect(titles()).toContain("Session a");
    });
  });
});
