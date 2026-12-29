/* sparkBook — a command is on where it does something, and only there

   The surfaces answer commands as window events. This mounts each one and
   holds what the registry says against what it listens to, so a surface
   that learns or drops a command fails here until the registry knows. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup } from "@testing-library/react";

vi.mock("@bridge/commands", async (original) => ({
  ...(await original<typeof import("@bridge/commands")>()),
  isTauri: false,
}));

import { CodeEditor } from "@editor/CodeEditor";
import { HtmlPreview } from "@editor/HtmlPreview";
import { MarkdownEditor } from "@editor/MarkdownEditor";
import { RichEditor } from "@editor/RichEditor";
import { SocialComposer } from "@editor/SocialComposer";
import { Storyboard } from "@editor/Storyboard";
import { SvgEditor } from "@editor/SvgEditor";
import { mount, openDoc, resetDocs } from "@editor/shared/text/testing";
import { useDocs, type DocMode } from "@store/documents";
import { useProjects } from "@store/projects";
import { useTerminal } from "@store/terminal";
import { buildCommands } from "./registry";

const commands = buildCommands();
const on = (id: string) => commands.find((c) => c.id === id)!.enabled?.() ?? true;
/** The commands that a surface answers, rather than the app. */
const TO_SURFACE = commands.map((c) => c.id).filter((id) => /^(format|selection|code)\.|^edit\.(find|replace)$|^view\.toggle(WordWrap|Preview)$/.test(id));

/* What is being listened to. */
const heard = new Map<string, number>();
const count = (type: string, by: number) => heard.set(type, (heard.get(type) ?? 0) + by);
beforeAll(() => {
  const { addEventListener, removeEventListener } = window;
  type Args = [string, EventListener, AddEventListenerOptions?];
  Object.assign(window, {
    addEventListener: (...args: Args) => { count(args[0], 1); addEventListener.apply(window, args); },
    removeEventListener: (...args: Args) => { count(args[0], -1); removeEventListener.apply(window, args); },
  });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});

/** The events a command sends. */
function sends(id: string): string[] {
  const seen: string[] = [];
  const send = vi.spyOn(window, "dispatchEvent").mockImplementation((e) => { seen.push(e.type); return true; });
  commands.find((c) => c.id === id)!.run();
  send.mockRestore();
  return seen;
}
/** What a surface listens for to answer a command. */
function eventFor(id: string): RegExp {
  const [group, name] = id.split(".");
  if (group === "format") return new RegExp(`^spark:(md|rich|code):format:${name}$`);
  return new RegExp(`^spark:${group}:${name}$`, "i");
}

beforeEach(() => {
  resetDocs();
  useDocs.setState({ closed: [] });
  useProjects.setState({ projects: [], openIds: [], activeId: null });
});
afterEach(cleanup);

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="3" height="3"/></svg>';
const POST = "---\ntitle: A\nplatforms: [x]\n---\n\nText.\n";
const BOARD = "---\ntitle: T\n---\n\n## Hook\n\n> Stop.\n";

describe("commands for the open file", () => {
  it.each<[DocMode, string, string, (p: { docId: string }) => JSX.Element | null]>([
    ["markdown", "a.md", "one\ntwo\n", MarkdownEditor],
    ["rich", "a.md", "one\n\ntwo\n", RichEditor],
    ["code", "a.ts", "const a = 1;\n", CodeEditor],
    ["html", "a.html", "<p>one</p>\n", HtmlPreview],
    ["svg", "a.svg", SVG, SvgEditor],
    ["social", "a.post.md", POST, SocialComposer],
    ["storyboard", "a.shots.md", BOARD, Storyboard],
  ])("in %s are on when the surface listens", (mode, name, raw, Surface) => {
    const id = openDoc({ name, mode, raw });
    mount(<Surface docId={id} />);
    const listens = (command: string) => [...heard].some(([type, n]) => n > 0 && eventFor(command).test(type));
    expect(TO_SURFACE.filter(on)).toEqual(TO_SURFACE.filter(listens));
    for (const command of TO_SURFACE.filter(on)) expect(heard.get(sends(command)[0])).toBeGreaterThan(0);
  });

  it.each<DocMode>(["image", "imageedit", "pdf", "video", "audio", "animation"])("in %s are all off", (mode) => {
    openDoc({ name: "a.bin", mode, raw: "" });
    expect(TO_SURFACE.filter(on)).toEqual([]);
  });

  it("are off when no file is open", () => {
    expect(TO_SURFACE.filter(on)).toEqual([]);
    expect(["file.save", "file.saveAs", "file.revert", "tab.close", "edit.undo", "edit.redo", "view.code", "view.switchMode"].filter(on)).toEqual([]);
  });

  it("do nothing when they are off, however they are run", () => {
    openDoc({ name: "a.post.md", mode: "social", raw: POST });
    expect(sends("format.bold")).toEqual([]);
    expect(sends("edit.find")).toEqual([]);
  });

  it("change nothing on a rich page that is read-only", () => {
    const id = openDoc({ name: "a.md", mode: "rich", raw: "one\n\n<div>kept</div>\n" });
    mount(<RichEditor docId={id} />);
    expect(["format.bold", "format.quote", "edit.replace", "edit.undo", "edit.redo"].filter(on)).toEqual([]);
    expect(["edit.find", "selection.selectAll"].filter(on)).toEqual(["edit.find", "selection.selectAll"]);
    cleanup();
    // Nothing is shown of a file that is not text for reading.
    mount(<RichEditor docId={openDoc({ name: "a.py", mode: "rich", raw: "a = 1\n" })} />);
    expect(TO_SURFACE.filter(on)).toEqual([]);
  });

  it("wrap the source of a drawing while it is shown", () => {
    mount(<SvgEditor docId={openDoc({ name: "a.svg", mode: "svg", raw: SVG })} />);
    expect(on("view.toggleWordWrap")).toBe(false);
    act(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "Split")!.click());
    expect(on("view.toggleWordWrap")).toBe(true);
  });

  it("format code in a language that has a formatter", () => {
    openDoc({ name: "a.ts", mode: "code", raw: "" });
    expect(on("code.format")).toBe(true);
    openDoc({ name: "a.rs", mode: "code", raw: "" });
    expect(on("code.format")).toBe(false);
  });
});

describe("Switch to …", () => {
  const VIEWS = ["view.markdown", "view.rich", "view.html", "view.svg", "view.code", "view.image", "view.imageEdit", "view.switchMode"];
  it.each<[string, DocMode, string, string[]]>([
    ["a.md", "markdown", "one", ["view.rich", "view.html", "view.code", "view.switchMode"]],
    ["a.svg", "svg", SVG, ["view.markdown", "view.rich", "view.html", "view.code", "view.switchMode"]],
    ["a.post.md", "social", POST, ["view.markdown", "view.code", "view.switchMode"]],
    ["a.png", "image", "", ["view.imageEdit", "view.switchMode"]],
    ["a.pdf", "pdf", "", []],
    // Only one view is made for it, so there is nothing to cycle through.
    ["a.py", "code", "a = 1", ["view.markdown", "view.rich", "view.html"]],
  ])("in %s offers the other views it has", (name, mode, raw, views) => {
    openDoc({ name, mode, raw, binary: mode === "image" || mode === "pdf" });
    expect(VIEWS.filter(on)).toEqual(views);
  });
});

describe("commands for tabs, shells and projects", () => {
  it("are on when there is something to go to or to close", () => {
    const ids = ["tab.next", "tab.prev", "tab.close", "tab.reopen", "view.home"];
    expect(ids.filter(on)).toEqual([]);
    const a = openDoc({ name: "a.md", path: "/a.md", raw: "" });
    expect(ids.filter(on)).toEqual(["tab.close", "view.home"]);
    openDoc({ name: "b.md", raw: "" });
    expect(ids.filter(on)).toEqual(["tab.next", "tab.prev", "tab.close", "view.home"]);
    // From the project's own page a step leads to a tab.
    useDocs.getState().close(a);
    useDocs.getState().showHome();
    expect(ids.filter(on)).toEqual(["tab.next", "tab.prev", "tab.reopen"]);
  });

  it("know the shells and the project", () => {
    const ids = ["terminal.next", "terminal.prev", "terminal.close", "project.close", "project.togglePin"];
    useTerminal.setState({ sessions: [], activeId: null });
    expect(ids.filter(on)).toEqual([]);
    useTerminal.getState().addSession("/a");
    expect(ids.filter(on)).toEqual(["terminal.close"]);
    useTerminal.getState().addSession("/a");
    useProjects.setState({ activeId: "/a" });
    expect(ids.filter(on)).toEqual(ids);
  });
});

describe("undo", () => {
  it("is asked of every surface that can be written in", () => {
    const id = openDoc({ name: "a.md", mode: "rich", raw: "one\n" });
    mount(<RichEditor docId={id} />);
    for (const mode of ["rich", "markdown", "code", "html"] as const) {
      act(() => useDocs.getState().setMode(id, mode));
      expect([mode, on("edit.undo"), on("edit.redo")]).toEqual([mode, true, true]);
    }
  });

  it("is off for a file that is only looked at", () => {
    openDoc({ name: "a.pdf", mode: "pdf", raw: "", binary: true });
    expect([on("edit.undo"), on("edit.redo")]).toEqual([false, false]);
    const id = openDoc({ name: "a.png", mode: "image", raw: "one", binary: true });
    expect(on("edit.undo")).toBe(false);
    useDocs.getState().setRaw(id, "two");
    expect([on("edit.undo"), on("edit.redo")]).toEqual([true, false]);
  });
});
