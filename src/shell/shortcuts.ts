/* ============================================================
   sparkBook · src/shell/shortcuts.ts
   Window-wide keys. A press maps to a command id, or to "project:N"
   for the Nth open project.
   ============================================================ */

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Ctrl (Cmd on a Mac) + Shift + key. */
const SHIFTED: Record<string, string> = {
  a: "thread.nextInNeed",
  b: "project.runTask",
  d: "view.mode",
  e: "project.switch",
  f: "project.findInFiles",
  n: "project.new",
  o: "file.openFolder",
  p: "view.commandPalette",
  s: "file.saveAs",
  t: "tab.reopen",
  w: "window.close",
  // "+" is what Shift+= reports.
  "+": "view.zoomIn",
};

const PLAIN: Record<string, string> = {
  b: "view.toggleSidebar",
  j: "view.toggleTerminal",
  k: "view.search",
  n: "file.new",
  o: "file.open",
  p: "project.quickOpen",
  s: "file.save",
  w: "tab.close",
  ",": "view.settings",
  ".": "view.toggleConsole",
  "=": "view.zoomIn",
  "+": "view.zoomIn",
  "-": "view.zoomOut",
  "0": "view.zoomReset",
};

/** Whether text is selected where the key was pressed. */
function hasSelection(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    return target.selectionStart !== target.selectionEnd;
  }
  return !(window.getSelection()?.isCollapsed ?? true);
}

export function shortcutFor(e: KeyboardEvent): string | null {
  // Tab always takes Ctrl: Cmd+Tab belongs to macOS. By code as well,
  // since WebKitGTK reports Shift+Tab as "Unidentified".
  if (e.ctrlKey && !e.altKey && !e.metaKey && (e.key === "Tab" || e.code === "Tab")) return e.shiftKey ? "tab.prev" : "tab.next";
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === "Home") return "view.home";
  if (!(isMac ? e.metaKey : e.ctrlKey) || e.altKey) return null;
  // By physical key: with Shift held the browser reports "~", not "`".
  if (e.code === "Backquote") return e.shiftKey ? "view.terminalNew" : "view.toggleTerminal";
  const key = e.key.toLowerCase();
  if (e.shiftKey) return SHIFTED[key] ?? null;
  // By code as well: an AZERTY keyboard types the digits with Shift.
  const digit = /^[1-9]$/.test(key) ? key : /^Digit([1-9])$/.exec(e.code)?.[1];
  if (digit) return `project:${digit}`;
  // Over selected text in a writing surface Ctrl+K makes a link of it.
  if (key === "k" && hasSelection(e.target) && (e.target as Element | null)?.closest?.(".md-editor, .rich-editor, .ProseMirror")) return null;
  return PLAIN[key] ?? null;
}

/** The same in Studio mode, where the keys of files and tabs are the agents'
    while no file is on the stage. */
export function studioShortcutFor(e: KeyboardEvent, stage: boolean): string | null {
  if ((isMac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey && e.key === ".") return "view.director";
  const id = shortcutFor(e);
  if (id === "file.new") return "thread.new";
  if (!stage && id === "tab.next") return "thread.next";
  if (!stage && id === "tab.prev") return "thread.prev";
  return id;
}

/** Keys an editor may want first. They run only when nothing took them. */
export const YIELDS: ReadonlySet<string> = new Set(["view.toggleSidebar"]);
