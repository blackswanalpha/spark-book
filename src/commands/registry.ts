/* ============================================================
   sparkBook · src/commands/registry.ts
   Central command table consumed by the palette, the menu,
   the title bar's MenuMirror, and keybinding dispatch.
   ============================================================ */
import { useDocs, switchableModes, type DocMode } from "@store/documents";
import { useTerminal, activeSession } from "@store/terminal";
import { openFileDialog, openFolderDialog } from "@bridge/commands";
import { openPath, reopenClosedTab } from "@shell/openDocument";
import { hostErrorMessage } from "@bridge/checkpoint";
import { AGENTS, startAgent } from "@shell/agents";
import { save, saveAs } from "@shell/save";
import { useProjects } from "@store/projects";
import { mirrorProject } from "@shell/checkpointManager";
import { projectRoot } from "@shell/project/ProjectPicker";
import { lastTaskFor, runTask } from "@shell/project/tasks";
import { emptyScene, serializeScene } from "@editor/AnimationBuilder/model";

export interface CommandSpec {
  id: string;
  title: string;
  category?: string;
  icon?: string;
  shortcut?: string;
  keywords?: string[];
  run: () => unknown;
}

let palette: { open: () => void; close: () => void } | null = null;
export function bindPalette(p: { open: () => void; close: () => void }) { palette = p; }
export const openPalette = () => palette?.open();

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const send = (event: string, detail?: unknown) => { window.dispatchEvent(new CustomEvent(event, { detail })); };
/** Report what went wrong instead of leaving a command that did nothing. */
const attempt = (what: string, fn: () => Promise<unknown>) => async () => {
  try {
    await fn();
  } catch (e) {
    send("spark:toast:error", { title: what, body: hostErrorMessage(e) });
  }
};
const mod = (key: string) => isMac ? `⌘+${key}` : `Ctrl+${key}`;

export function buildCommands(): CommandSpec[] {
  /** Go `step` tabs along, around the ends. */
  const cycleTab = (step: 1 | -1) => () => {
    const { order, active, setActive } = useDocs.getState();
    if (order.length < 2 || !active) return;
    setActive(order[(order.indexOf(active) + step + order.length) % order.length]);
  };
  const active = () => {
    const a = useDocs.getState().active;
    return a ? useDocs.getState().docs[a] : null;
  };
  const runIfActive = (fn: (a: NonNullable<ReturnType<typeof active>>) => void) => () => {
    const a = active();
    if (a) fn(a);
  };

  return [
    {
      id: "view.commandPalette", title: "Command Palette", category: "View",
      icon: "command", shortcut: mod("Shift+P"),
      keywords: ["palette", "search", "commands"],
      run: () => { openPalette(); },
    },
    {
      id: "view.toggleSidebar", title: "Toggle Sidebar", category: "View",
      icon: "sidebar-toggle", shortcut: mod("B"),
      run: () => { window.dispatchEvent(new CustomEvent("spark:toggleSidebar")); },
    },
    {
      id: "view.toggleStatusBar", title: "Toggle Status Bar", category: "View",
      run: () => { window.dispatchEvent(new CustomEvent("spark:toggleStatusBar")); },
    },
    {
      id: "view.toggleTerminal", title: "Toggle Terminal", category: "View",
      icon: "terminal", shortcut: mod("J"),
      keywords: ["terminal", "shell", "console", "bash", "pty", "root"],
      run: () => { useTerminal.getState().toggle(); },
    },
    {
      id: "view.terminalNew", title: "New Terminal", category: "Terminal",
      icon: "plus", shortcut: mod("Shift+`"),
      keywords: ["terminal", "shell", "new", "tab", "split", "add"],
      run: () => {
        send("spark:terminal:new");
      },
    },
    {
      id: "terminal.next", title: "Terminal: Next Tab", category: "Terminal",
      icon: "arrow-right", shortcut: mod("PageDown"),
      keywords: ["terminal", "tab", "next", "switch", "shell"],
      run: () => { window.dispatchEvent(new CustomEvent("spark:terminal:cycle", { detail: { step: 1 } })); },
    },
    {
      id: "terminal.prev", title: "Terminal: Previous Tab", category: "Terminal",
      icon: "arrow-left", shortcut: mod("PageUp"),
      keywords: ["terminal", "tab", "previous", "switch", "shell"],
      run: () => { window.dispatchEvent(new CustomEvent("spark:terminal:cycle", { detail: { step: -1 } })); },
    },
    {
      id: "terminal.rename", title: "Terminal: Rename Tab…", category: "Terminal",
      icon: "pencil",
      keywords: ["terminal", "tab", "rename", "name", "label"],
      run: () => {
        useTerminal.getState().open();
        // The panel mounts its tab strip on open; ask on the next frame.
        requestAnimationFrame(() => window.dispatchEvent(new CustomEvent("spark:terminal:rename")));
      },
    },
    {
      id: "terminal.close", title: "Terminal: Close Tab", category: "Terminal",
      icon: "close",
      keywords: ["terminal", "tab", "close", "kill", "exit", "shell"],
      run: () => {
        const s = activeSession();
        if (s) useTerminal.getState().closeSession(s.id);
      },
    },
    {
      id: "view.terminalRoot", title: "Terminal: Toggle Root Shell", category: "Terminal",
      icon: "alert",
      keywords: ["root", "sudo", "pkexec", "admin", "superuser", "elevate"],
      run: () => {
        const t = useTerminal.getState();
        t.open();
        const s = activeSession();
        // With no session yet the panel is about to spawn one; the
        // Settings default decides its privilege, not this command.
        if (s) t.setPrivilege(s.id, s.privilege === "root" ? "user" : "root");
      },
    },
    ...AGENTS.map((a): CommandSpec => ({
      id: `agent.${a.id}`, title: `Start ${a.name}`, category: "Terminal",
      icon: "terminal",
      keywords: ["agent", "ai", "assistant", "chat", a.command],
      run: () => startAgent(a),
    })),
    {
      id: "view.settings", title: "Settings", category: "View",
      icon: "settings", shortcut: mod(","),
      keywords: ["settings", "preferences", "options", "theme", "font", "density"],
      run: () => { window.dispatchEvent(new CustomEvent("spark:settings:open")); },
    },
    {
      id: "view.toggleWordWrap", title: "Toggle Word Wrap", category: "View",
      icon: "mode-rich",
      run: () => { window.dispatchEvent(new CustomEvent("spark:view:toggleWordWrap")); },
    },
    {
      id: "view.togglePreview", title: "Toggle Preview", category: "View",
      icon: "mode-markdown",
      run: () => { window.dispatchEvent(new CustomEvent("spark:view:togglePreview")); },
    },
    {
      id: "view.zoomIn", title: "Zoom In", category: "View",
      icon: "plus",
      shortcut: mod("="),
      run: () => { window.dispatchEvent(new CustomEvent("spark:view:zoom:in")); },
    },
    {
      id: "view.zoomOut", title: "Zoom Out", category: "View",
      icon: "minus",
      shortcut: mod("-"),
      run: () => { window.dispatchEvent(new CustomEvent("spark:view:zoom:out")); },
    },
    {
      id: "view.zoomReset", title: "Reset Zoom", category: "View",
      icon: "restore",
      shortcut: mod("0"),
      run: () => { window.dispatchEvent(new CustomEvent("spark:view:zoom:reset")); },
    },
    {
      id: "view.switchMode", title: "Switch Mode (cycle)", category: "View",
      icon: "mode-code",
      run: () => {
        const a = active(); if (!a) return;
        // switchableModes keeps binary documents on surfaces built for
        // their bytes; video, audio and PDF have one surface each.
        const order = switchableModes(a);
        if (order.length < 2) return;
        const at = order.indexOf(a.mode);
        const next = order[(at < 0 ? 0 : at + 1) % order.length];
        useDocs.getState().setMode(a.id, next);
      },
    },
    { id: "view.markdown", title: "Switch to Markdown", category: "View", icon: "mode-markdown",
      run: runIfActive((a) => { useDocs.getState().setMode(a.id, "markdown"); }) },
    { id: "view.rich",     title: "Switch to Rich Text", category: "View", icon: "mode-rich",
      run: runIfActive((a) => { useDocs.getState().setMode(a.id, "rich"); }) },
    { id: "view.html",     title: "Switch to HTML Preview", category: "View", icon: "mode-html",
      run: runIfActive((a) => { useDocs.getState().setMode(a.id, "html"); }) },
    { id: "view.svg",      title: "Switch to SVG Editor", category: "View", icon: "mode-svg",
      run: runIfActive((a) => { useDocs.getState().setMode(a.id, "svg"); }) },
    { id: "view.code",     title: "Switch to Code",      category: "View", icon: "mode-code",
      run: runIfActive((a) => { useDocs.getState().setMode(a.id, "code"); }) },
    { id: "view.image",    title: "Switch to Image Viewer", category: "View", icon: "mode-image",
      keywords: ["picture", "photo", "png", "jpeg", "preview"],
      run: runIfActive((a) => { useDocs.getState().setMode(a.id, "image"); }) },
    { id: "view.imageEdit", title: "Switch to Image Editor", category: "View", icon: "mode-imageedit",
      keywords: ["paint", "retouch", "layers", "photoshop", "brush"],
      run: runIfActive((a) => { useDocs.getState().setMode(a.id, "imageedit"); }) },

    {
      id: "file.new", title: "New Document", category: "File",
      icon: "plus", shortcut: mod("N"),
      run: () => { useDocs.getState().open({ name: "Untitled.md", mode: "markdown", raw: "" }); },
    },
    {
      id: "file.newImage", title: "New Image", category: "File",
      icon: "mode-imageedit",
      keywords: ["canvas", "paint", "draw", "png", "blank"],
      run: () => {
        useDocs.getState().open({ name: "Untitled.png", mode: "imageedit", raw: "", binary: true });
      },
    },
    {
      id: "file.newAnimation", title: "New Animation", category: "File",
      icon: "mode-animation",
      keywords: ["timeline", "keyframe", "motion", "sparkanim"],
      run: () => {
        useDocs.getState().open({
          name: "Untitled.sparkanim",
          mode: "animation",
          raw: serializeScene(emptyScene()),
        });
      },
    },
    {
      id: "file.open", title: "Open File…", category: "File",
      icon: "open", shortcut: mod("O"),
      run: attempt("Could not open the file", async () => {
        const picked = await openFileDialog({ multiple: true });
        for (const path of [picked ?? []].flat()) await openPath(path);
      }),
    },
    {
      id: "file.openFolder", title: "Open Folder…", category: "File",
      icon: "folder-open", shortcut: mod("Shift+O"),
      keywords: ["folder", "directory", "workspace"],
      run: attempt("Could not open the folder", async () => {
        const path = await openFolderDialog();
        if (path) send("spark:folder:open", { path });
      }),
    },
    {
      id: "project.switch", title: "All Projects…", category: "File",
      icon: "folder", shortcut: mod("Shift+E"),
      keywords: ["project", "workspace", "switch", "recent", "folder"],
      run: () => { window.dispatchEvent(new CustomEvent("spark:projects:open")); },
    },
    {
      id: "project.new", title: "New Project…", category: "File",
      icon: "folder-plus", shortcut: mod("Shift+N"),
      keywords: ["project", "create", "folder", "git", "start"],
      run: () => send("spark:project:new"),
    },
    {
      id: "project.clone", title: "Clone Repository…", category: "File",
      icon: "git-branch",
      keywords: ["project", "git", "github", "checkout", "download"],
      run: () => send("spark:project:clone"),
    },
    {
      id: "project.close", title: "Close Project", category: "File",
      icon: "close",
      keywords: ["project", "workspace", "close folder"],
      run: () => { window.dispatchEvent(new CustomEvent("spark:project:close")); },
    },
    {
      id: "project.quickOpen", title: "Go to File…", category: "File",
      icon: "search", shortcut: mod("P"),
      keywords: ["quick open", "file", "find file", "fuzzy", "go to", "jump"],
      run: () => { window.dispatchEvent(new CustomEvent("spark:project:picker", { detail: { mode: "files" } })); },
    },
    {
      id: "project.findInFiles", title: "Find in Files…", category: "Edit",
      icon: "search", shortcut: mod("Shift+F"),
      keywords: ["search", "grep", "project", "find", "text", "across"],
      run: () => { window.dispatchEvent(new CustomEvent("spark:project:picker", { detail: { mode: "search" } })); },
    },
    {
      id: "project.runTask", title: "Run Task…", category: "Terminal",
      icon: "terminal", shortcut: mod("Shift+B"),
      keywords: ["task", "script", "npm", "make", "cargo", "build", "test", "run"],
      run: () => { window.dispatchEvent(new CustomEvent("spark:project:picker", { detail: { mode: "tasks" } })); },
    },
    {
      id: "project.rerunTask", title: "Rerun Last Task", category: "Terminal",
      icon: "refresh",
      keywords: ["task", "again", "repeat", "rerun", "build", "test"],
      run: () => {
        const root = projectRoot();
        const last = root ? lastTaskFor(root) : null;
        if (root && last) runTask(root, last);
        else window.dispatchEvent(new CustomEvent("spark:project:picker", { detail: { mode: "tasks" } }));
      },
    },
    {
      id: "project.togglePin", title: "Pin / Unpin Current Project", category: "File",
      icon: "pin",
      keywords: ["project", "pin", "favourite", "favorite", "keep"],
      run: () => {
        const id = useProjects.getState().activeId;
        const updated = id ? useProjects.getState().togglePin(id) : null;
        if (updated) void mirrorProject(updated);
      },
    },
    {
      id: "file.recent", title: "Open Recent File", category: "File",
      icon: "refresh",
      keywords: ["recent", "history"],
      run: () => send("spark:project:picker", { mode: "recent" }),
    },
    {
      id: "file.save", title: "Save", category: "File",
      icon: "save", shortcut: mod("S"),
      run: () => { const a = active(); return a && save(a.id); },
    },
    {
      id: "file.saveAs", title: "Save As…", category: "File",
      icon: "save", shortcut: mod("Shift+S"),
      run: () => { const a = active(); return a && saveAs(a.id); },
    },
    {
      id: "file.revert", title: "Revert File", category: "File",
      icon: "refresh",
      run: attempt("Could not revert", async () => { const a = active(); if (a) await useDocs.getState().revert(a.id); }),
    },
    {
      id: "tab.close", title: "Close Tab", category: "File",
      icon: "close", shortcut: mod("W"),
      run: () => { const a = active(); if (a) window.dispatchEvent(new CustomEvent("spark:tab:close:request", { detail: { id: a.id } })); },
    },
    {
      id: "tab.reopen", title: "Reopen Closed Tab", category: "File",
      icon: "history", shortcut: mod("Shift+T"),
      keywords: ["tab", "undo close", "restore"],
      run: attempt("Could not reopen the tab", reopenClosedTab),
    },
    { id: "tab.next", title: "Next Tab", category: "View", icon: "arrow-right", shortcut: "Ctrl+Tab", run: cycleTab(1) },
    { id: "tab.prev", title: "Previous Tab", category: "View", icon: "arrow-left", shortcut: "Ctrl+Shift+Tab", run: cycleTab(-1) },

    /* The image editor keeps its own layer-stack history; the text store's
       raw-string undo cannot express it, so those modes get the event and
       everything else goes through the store as before. */
    { id: "edit.undo", title: "Undo", category: "Edit", icon: "undo",  shortcut: mod("Z"),
      run: runIfActive((a) => {
        if (a.mode === "imageedit") {
          window.dispatchEvent(new CustomEvent("spark:surface:undo", { detail: { docId: a.id } }));
          return;
        }
        useDocs.getState().undo(a.id);
      }) },
    { id: "edit.redo", title: "Redo", category: "Edit", icon: "redo",  shortcut: mod("Shift+Z"),
      run: runIfActive((a) => {
        if (a.mode === "imageedit") {
          window.dispatchEvent(new CustomEvent("spark:surface:redo", { detail: { docId: a.id } }));
          return;
        }
        useDocs.getState().redo(a.id);
      }) },
    {
      id: "code.goToLine", title: "Go to Line", category: "Edit",
      icon: "search", shortcut: mod("G"),
      run: () => { window.dispatchEvent(new CustomEvent("spark:code:gotoLine")); },
    },
    {
      id: "code.toggleComment", title: "Toggle Line Comment", category: "Edit",
      icon: "quote", shortcut: mod("/"),
      run: () => { window.dispatchEvent(new CustomEvent("spark:code:toggleComment")); },
    },
    {
      id: "code.format", title: "Format Code", category: "Edit",
      icon: "code", shortcut: mod("Shift+I"),
      run: () => { window.dispatchEvent(new CustomEvent("spark:code:format")); },
    },
    {
      id: "edit.find", title: "Find", category: "Edit",
      icon: "search", shortcut: mod("F"),
      run: () => { window.dispatchEvent(new CustomEvent("spark:edit:find")); },
    },
    {
      id: "edit.replace", title: "Replace", category: "Edit",
      icon: "search", shortcut: mod("H"),
      run: () => { window.dispatchEvent(new CustomEvent("spark:edit:replace")); },
    },

    /* ---------- Selection ---------- */
    {
      id: "selection.selectAll", title: "Select All", category: "Selection",
      icon: "search", shortcut: mod("A"),
      run: () => { window.dispatchEvent(new CustomEvent("spark:selection:selectAll")); },
    },
    {
      id: "selection.copyLineUp", title: "Copy Line Up", category: "Selection",
      icon: "undo", shortcut: mod("Shift+Alt+Up"),
      run: () => { window.dispatchEvent(new CustomEvent("spark:selection:copyLineUp")); },
    },
    {
      id: "selection.copyLineDown", title: "Copy Line Down", category: "Selection",
      icon: "chevron-down", shortcut: mod("Shift+Alt+Down"),
      run: () => { window.dispatchEvent(new CustomEvent("spark:selection:copyLineDown")); },
    },
    {
      id: "selection.moveLineUp", title: "Move Line Up", category: "Selection",
      icon: "undo", shortcut: "Alt+Up",
      run: () => { window.dispatchEvent(new CustomEvent("spark:selection:moveLineUp")); },
    },
    {
      id: "selection.moveLineDown", title: "Move Line Down", category: "Selection",
      icon: "chevron-down", shortcut: "Alt+Down",
      run: () => { window.dispatchEvent(new CustomEvent("spark:selection:moveLineDown")); },
    },

    /* ---------- Format ---------- */
    { id: "format.bold",        title: "Toggle Bold",        category: "Format", icon: "bold",        shortcut: mod("B"),
      run: runIfActive((a) => emitFormat(a.mode, "bold")) },
    { id: "format.italic",      title: "Toggle Italic",      category: "Format", icon: "italic",      shortcut: mod("I"),
      run: runIfActive((a) => emitFormat(a.mode, "italic")) },
    { id: "format.inlineCode",  title: "Toggle Inline Code", category: "Format", icon: "code",
      shortcut: mod("E"),
      run: runIfActive((a) => emitFormat(a.mode, "inlineCode")) },
    { id: "format.link",        title: "Toggle Link",        category: "Format", icon: "link",        shortcut: mod("K"),
      run: runIfActive((a) => emitFormat(a.mode, "link")) },
    {
      id: "format.headingPromote", title: "Promote Heading", category: "Format",
      icon: "h1", shortcut: mod("["),
      run: runIfActive((a) => emitFormat(a.mode, "headingPromote")),
    },
    {
      id: "format.headingDemote", title: "Demote Heading", category: "Format",
      icon: "h3", shortcut: mod("]"),
      run: runIfActive((a) => emitFormat(a.mode, "headingDemote")),
    },
    {
      id: "format.listBullet", title: "Bullet List", category: "Format",
      icon: "list-ul", shortcut: mod("Shift+8"),
      run: runIfActive((a) => emitFormat(a.mode, "listBullet")),
    },
    {
      id: "format.listNumber", title: "Numbered List", category: "Format",
      icon: "list-ol", shortcut: mod("Shift+7"),
      run: runIfActive((a) => emitFormat(a.mode, "listNumber")),
    },
    {
      id: "format.quote", title: "Block Quote", category: "Format",
      icon: "quote", shortcut: mod("Shift+."),
      run: runIfActive((a) => emitFormat(a.mode, "quote")),
    },

    /* ---------- Window ---------- */
    {
      id: "window.minimize", title: "Minimize", category: "Window",
      icon: "minimize",
      run: () => { window.dispatchEvent(new CustomEvent("spark:window:minimize")); },
    },
    {
      id: "window.maximize", title: "Maximize", category: "Window",
      icon: "maximize",
      run: () => { window.dispatchEvent(new CustomEvent("spark:window:maximize")); },
    },
    {
      id: "window.close", title: "Quit", category: "Window",
      icon: "close", shortcut: mod("Shift+W"),
      run: () => { window.dispatchEvent(new CustomEvent("spark:window:close:request")); },
    },

    /* ---------- Help ---------- */
    {
      id: "help.about", title: "About sparkBook", category: "Help",
      icon: "command",
      run: () => { window.dispatchEvent(new CustomEvent("spark:help:about", { detail: { silent: true } })); },
    },
    {
      id: "help.docs", title: "Documentation", category: "Help",
      icon: "file",
      run: () => { window.dispatchEvent(new CustomEvent("spark:help:docs", { detail: { silent: true } })); },
    },
    {
      id: "help.releaseNotes", title: "Release Notes", category: "Help",
      icon: "file",
      run: () => { window.dispatchEvent(new CustomEvent("spark:help:releaseNotes", { detail: { silent: true } })); },
    },
    {
      id: "help.reportIssue", title: "Report Issue", category: "Help",
      icon: "alert",
      run: () => { window.dispatchEvent(new CustomEvent("spark:help:reportIssue", { detail: { silent: true } })); },
    },
    {
      id: "help.welcome", title: "Show Welcome Screen", category: "Help",
      icon: "eye",
      keywords: ["onboarding", "first run", "wizard", "theme"],
      run: () => { window.dispatchEvent(new CustomEvent("spark:help:welcome")); },
    },
    {
      id: "help.checkForUpdates", title: "Check for Updates…", category: "Help",
      icon: "refresh",
      keywords: ["ota", "update", "updater"],
      run: () => { window.dispatchEvent(new CustomEvent("spark:help:checkForUpdates")); },
    },
  ];
}

type FormatKind =
  | "bold" | "italic" | "inlineCode" | "link"
  | "headingPromote" | "headingDemote" | "listBullet" | "listNumber" | "quote";

function emitFormat(mode: DocMode, kind: FormatKind) {
  const prefix = mode === "markdown" ? "spark:md:format"
               : mode === "rich"     ? "spark:rich:format"
               :                       "spark:code:format";
  window.dispatchEvent(new CustomEvent(`${prefix}:${kind}`));
}
