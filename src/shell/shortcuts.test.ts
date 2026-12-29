import { afterEach, describe, expect, it } from "vitest";
import { onDesk, shortcutFor } from "./shortcuts";

const press = (key: string, mods: KeyboardEventInit = {}, target?: Element) => {
  const e = new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, ...mods });
  if (target) Object.defineProperty(e, "target", { value: target });
  return shortcutFor(e);
};

afterEach(() => { document.body.innerHTML = ""; });

describe("shortcutFor", () => {
  it("maps keys to commands, whatever the case the browser reports", () => {
    expect(press("s")).toBe("file.save");
    expect(press("S", { shiftKey: true })).toBe("file.saveAs");
    expect(press("s", { shiftKey: true })).toBe("file.saveAs");
    expect(press("k")).toBe("view.search");
    expect(press("j")).toBe("view.toggleTerminal");
  });

  it("does not take a shifted key for the plain one", () => {
    // Ctrl+Shift+K deletes a line in the code editor.
    expect(press("K", { shiftKey: true })).toBeNull();
    expect(press("J", { shiftKey: true })).toBeNull();
  });

  it("goes to an open project by number and to a tab with Ctrl+Tab", () => {
    expect(press("3")).toBe("project:3");
    expect(press("&", { code: "Digit1" })).toBe("project:1");
    expect(press("0", { code: "Digit0" })).toBe("view.zoomReset");
    expect(press("Tab")).toBe("tab.next");
    expect(press("Tab", { shiftKey: true })).toBe("tab.prev");
    expect(press("Unidentified", { shiftKey: true, code: "Tab" })).toBe("tab.prev");
  });

  it("knows the backquote key by its place on the keyboard", () => {
    expect(press("~", { shiftKey: true, code: "Backquote" })).toBe("view.terminalNew");
    expect(press("`", { code: "Backquote" })).toBe("view.toggleTerminal");
  });

  it("leaves AltGr characters and unmodified keys alone", () => {
    expect(press("s", { altKey: true })).toBeNull();
    expect(press("s", { ctrlKey: false })).toBeNull();
  });

  it("leaves Ctrl+K to the writing surfaces when text is selected in them", () => {
    document.body.innerHTML = `<div class="md-editor"><textarea>hello there</textarea></div>`;
    const area = document.querySelector("textarea")!;
    area.setSelectionRange(0, 5);
    expect(press("k", {}, area)).toBeNull();
    area.setSelectionRange(3, 3);
    expect(press("k", {}, area)).toBe("view.search");
  });
});

it("the keys of tabs are the threads' in Desktop mode, and those of files do nothing", () => {
  const desk = (key: string, mods?: KeyboardEventInit) => onDesk(press(key, mods)!);
  expect(desk("n")).toBe("thread.new");
  expect(desk("Tab")).toBe("thread.next");
  expect(desk("w")).toBeNull();
  expect(desk("s")).toBeNull();
  expect(desk("k")).toBe("view.search");
  expect(desk("d", { shiftKey: true })).toBe("view.mode");
});
