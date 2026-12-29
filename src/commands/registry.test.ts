/* sparkBook — Edit > Undo and Redo reach the history that made the edit */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@bridge/commands", async (importActual) => ({
  ...(await importActual<typeof import("@bridge/commands")>()),
  isTauri: false,
}));

import { useDocs, type DocMode } from "@store/documents";
import { onHistoryCommand } from "@editor/shared/text/historyCommand";
import { useSettings } from "@store/settings";
import { useTerminal } from "@store/terminal";
import { buildCommands } from "./registry";

const s = () => useDocs.getState();
const run = (id: string) => buildCommands().find((c) => c.id === id)!.run();
let stops: (() => void)[] = [];

function open(mode: DocMode): string {
  const id = s().open({ path: "/a.md", name: "a.md", raw: "one", mode });
  s().setRaw(id, "two");
  return id;
}

beforeEach(() => {
  useDocs.setState({ docs: {}, order: [], active: null, history: {} });
});
afterEach(() => {
  stops.forEach((stop) => stop());
  stops = [];
});

describe("Edit > Undo and Redo", () => {
  it("leaves the text alone when the editor took the command", () => {
    const id = open("code");
    const seen: string[] = [];
    stops.push(onHistoryCommand(id, (what) => { seen.push(what); return true; }));
    run("edit.undo");
    run("edit.redo");
    expect(seen).toEqual(["undo", "redo"]);
    expect(s().docs[id].raw).toBe("two");
  });

  it("uses the document's own history when no editor takes it", () => {
    const id = open("svg");
    stops.push(onHistoryCommand(id, () => false));
    run("edit.undo");
    expect(s().docs[id].raw).toBe("one");
    run("edit.redo");
    expect(s().docs[id].raw).toBe("two");
  });

  it.each(["imageedit", "video", "audio"] as const)("tells the %s surface, and never the document", (mode) => {
    const id = open(mode);
    const seen: unknown[] = [];
    const listen = (e: Event) => seen.push([e.type, (e as CustomEvent).detail]);
    for (const name of ["spark:surface:undo", "spark:surface:redo"]) {
      window.addEventListener(name, listen);
      stops.push(() => window.removeEventListener(name, listen));
    }
    run("edit.undo");
    run("edit.redo");
    expect(seen).toEqual([["spark:surface:undo", { docId: id }], ["spark:surface:redo", { docId: id }]]);
    expect(s().docs[id].raw).toBe("two");
  });
});

describe("in Desktop mode", () => {
  const mode = () => useSettings.getState().settings.workspace.mode;
  beforeEach(() => useSettings.getState().setMode("desktop"));
  afterEach(() => { useSettings.getState().setMode("terminal"); useTerminal.getState().close(); });

  it("a command about a file or a shell brings those back first", () => {
    void run("file.new");
    expect(mode()).toBe("terminal");
  });

  it("the terminal is opened, not closed out of sight", () => {
    useTerminal.getState().open();
    void run("view.toggleTerminal");
    expect([mode(), useTerminal.getState().isOpen]).toEqual(["terminal", true]);
  });

  it("the sidebar, search and settings stay with the threads", () => {
    for (const id of ["view.toggleSidebar", "view.search", "view.settings", "project.switch", "thread.new"]) void run(id);
    expect(mode()).toBe("desktop");
  });

  it("one command goes there and back", () => {
    void run("view.mode");
    expect(mode()).toBe("terminal");
    void run("view.mode");
    expect(mode()).toBe("desktop");
  });
});
