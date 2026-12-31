/* ============================================================
   sparkBook · src/commands/registry.ts
   Central command table consumed by the palette, the menu,
   the title bar's MenuMirror, and keybinding dispatch.
   ============================================================ */
import { isStreamMode, switchableModes, useDocs, viewsOf, type DocMode } from "@store/documents";
import { useTerminal, activeSession } from "@store/terminal";
import { openFileDialog, openFolderDialog } from "@bridge/commands";
import { openPath, reopenClosedTab } from "@shell/openDocument";
import { hostErrorMessage } from "@bridge/checkpoint";
import { AGENTS, startAgent } from "@shell/agents";
import { CREATE, create } from "@shell/create";
import { save, saveAs } from "@shell/save";
import { canFormat } from "@editor/CodeEditor/format";
import { langIdOf } from "@editor/CodeEditor/languages";
import { useProjects } from "@store/projects";
import { mirrorProject } from "@shell/checkpointManager";
import { projectRoot } from "@shell/project/ProjectPicker";
import { lastTaskFor, runTask } from "@shell/project/tasks";
import { mode, setMode, showNextInNeed, startThread, stepThread, toggleMode } from "@studio/mode";
import { toggleDirector } from "@studio/layout";
import { needsYou, useThreads } from "@store/threads";
import { focusConsole, toggleConsole, useConsole, type View } from "@/console/layout";
import { resumeLast } from "@/console/launch";

export interface CommandSpec {
  id: string;
  title: string;
  category?: string;
  icon?: string;
  shortcut?: string;
  keywords?: string[];
  /** Whether it would do something now. Without it, it always does. The
      menu greys out what would not, the search box leaves it out, and
      `run` does nothing. */
  enabled?: () => boolean;
  /** Whether it has a place in the menu now. Without it, it always does. */
  listed?: () => boolean;
  run: () => unknown;
}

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

/** Shows the editor an undo or redo. Returns whether it is left for the store. */
function offer(name: string, doc: { id: string; mode: DocMode }): boolean {
  const free = window.dispatchEvent(new CustomEvent(name, { detail: { docId: doc.id }, cancelable: true }));
  // These are not text, so the store's copies say nothing about them.
  return free && !["imageedit", "video", "audio"].includes(doc.mode);
}

const front = () => {
  const { docs, active } = useDocs.getState();
  return active ? docs[active] ?? null : null;
};
const hasFile = () => front() !== null;

/* What the surfaces answer. Each listens for the commands it knows, so
   one that is not named here would hear nothing. */
const shownAs = (...modes: DocMode[]) => modes.some((mode) => mode === front()?.mode);
/** What only the surface knows, such as a rich page that is read-only. */
const onScreen = (selector: string) => document.querySelector(selector) !== null;
const hasLines = () => shownAs("markdown", "code", "html");
const hasRichPage = () => shownAs("rich") && onScreen(".rich-editor .ProseMirror");
const hasText = () => hasLines() || hasRichPage();
const canWriteRich = () => hasRichPage() && onScreen('.rich-editor .ProseMirror[contenteditable="true"]');
const canReplace = () => hasLines() || canWriteRich();
const hasFormats = () => shownAs("markdown") || canWriteRich();
const canWrap = () => shownAs("markdown", "code") || hasRichPage() || (shownAs("svg") && onScreen(".svg-editor__source"));

/** An editor may keep steps of its own, so it is always asked. A viewer has
    only what an editor of the same file left in the store. */
const canStep = (way: "past" | "future") => () => {
  const doc = front();
  if (!doc) return false;
  if (doc.mode === "rich") return canWriteRich();
  return !shownAs("image", "pdf") || (useDocs.getState().history[doc.id]?.[way].length ?? 0) > 0;
};

/** What is about a shell or the console, which the Studio does not show. */
const ABOUT_SHELLS = /^(terminal\.|agent\.|console\.(now|history|artifacts|changes)$|view\.(toggleTerminal|toggleConsole|terminalNew|terminalRoot|toggleStatusBar)$|project\.(runTask|rerunTask)$)/;

export function buildCommands(): CommandSpec[] {
  return allCommands().map((c) => ({
    ...c,
    // Read anew each time: a key can mean something else in the Studio.
    get shortcut() { return c.shortcut; },
    run: () => {
      if (c.enabled?.() === false) return undefined;
      const was = mode();
      if (was === "studio" && ABOUT_SHELLS.test(c.id)) {
        setMode("terminal");
        // It is out of sight there, whether it is open or not.
        if (c.id === "view.toggleTerminal") return useTerminal.getState().open();
        if (c.id === "view.toggleConsole" && useConsole.getState().open) return focusConsole();
      }
      return c.run();
    },
  }));
}

function allCommands(): CommandSpec[] {
  /** Go `step` tabs along, around the ends. */
  const cycleTab = (step: 1 | -1) => () => {
    const { order, active, setActive } = useDocs.getState();
    // From the project's page the first step lands on an end of the strip.
    const at = active ? order.indexOf(active) : step > 0 ? -1 : 0;
    setActive(order[(at + step + order.length) % order.length]);
  };
  const canCycleTab = () => {
    const { order, active } = useDocs.getState();
    return order.length > (active ? 1 : 0);
  };
  const hasShells = (count: number) => () => useTerminal.getState().sessions.length >= count;
  const hasProject = () => useProjects.getState().activeId !== null;
  const runIfActive = (fn: (a: NonNullable<ReturnType<typeof front>>) => void) => () => {
    const a = front();
    if (a) fn(a);
  };
  const showConsole = (view: View) => () => { useConsole.getState().show(view); focusConsole(); };
  const showAs = (mode: DocMode): Pick<CommandSpec, "enabled" | "run"> => ({
    enabled: () => { const a = front(); return a !== null && a.mode !== mode && switchableModes(a).includes(mode); },
    run: runIfActive((a) => useDocs.getState().setMode(a.id, mode)),
  });

  return [
    {
      id: "view.search", title: "Search or Create…", category: "View",
      icon: "search", shortcut: mod("K"),
      run: () => send("spark:omnibox:open"),
    },
    {
      id: "view.commandPalette", title: "Command Palette", category: "View",
      icon: "command", shortcut: mod("Shift+P"),
      run: () => send("spark:omnibox:open", { query: ">" }),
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
      id: "view.mode", title: "Switch Between Terminal and Studio", category: "View",
      icon: "mode-storyboard", shortcut: mod("Shift+D"),
      keywords: ["mode", "studio", "terminal", "media", "director", "agents"],
      run: toggleMode,
    },
    {
      id: "view.director", title: "Show or Hide the Agent", category: "View",
      icon: "comment", shortcut: mod("."),
      keywords: ["director", "agent", "claude", "codex", "chat", "threads", "panel"],
      enabled: () => mode() === "studio",
      listed: () => mode() === "studio",
      run: toggleDirector,
    },
    {
      id: "thread.new", title: "New Thread", category: "View",
      icon: "comment",
      keywords: ["thread", "agent", "claude", "codex", "chat", "ask"],
      run: startThread,
    },
    {
      id: "thread.nextInNeed", title: "Go to the Next Thread That Needs You", category: "View",
      icon: "shield-check", shortcut: mod("Shift+A"),
      keywords: ["thread", "waiting", "approve", "question", "agent"],
      enabled: () => useThreads.getState().threads.some((t) => !t.settled && needsYou(t)),
      run: showNextInNeed,
    },
    {
      id: "thread.next", title: "Next Thread", icon: "chevron-down",
      enabled: () => useThreads.getState().threads.some((t) => !t.settled),
      run: () => stepThread(1),
    },
    {
      id: "thread.prev", title: "Previous Thread", icon: "chevron-up",
      enabled: () => useThreads.getState().threads.some((t) => !t.settled),
      run: () => stepThread(-1),
    },
    {
      id: "view.toggleTerminal", title: "Toggle Terminal", category: "View",
      icon: "terminal", shortcut: mod("J"),
      keywords: ["terminal", "shell", "console", "bash", "pty", "root"],
      run: () => { useTerminal.getState().toggle(); },
    },
    {
      id: "view.toggleConsole", title: "Console", category: "View", icon: "sidebar-simple",
      // In the Studio the key shows and hides the agent.
      get shortcut() { return mode() === "studio" ? undefined : mod("."); },
      keywords: ["panel", "sessions", "history", "agents", "progress", "project"],
      run: toggleConsole,
    },
    { id: "console.now", title: "Console: Now", icon: "agents", keywords: ["running", "waiting", "agents", "progress"], run: showConsole("now") },
    { id: "console.history", title: "Console: History", icon: "history", keywords: ["sessions", "conversations", "claude", "codex", "past"], run: showConsole("history") },
    { id: "console.artifacts", title: "Console: Artifacts", icon: "layers", keywords: ["files", "links", "made", "pull requests"], run: showConsole("artifacts") },
    { id: "console.changes", title: "Console: Changes", icon: "git-branch", keywords: ["git", "commits", "worktrees", "branch", "diff"], run: showConsole("changes") },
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
      enabled: hasShells(2),
      run: () => { window.dispatchEvent(new CustomEvent("spark:terminal:cycle", { detail: { step: 1 } })); },
    },
    {
      id: "terminal.prev", title: "Terminal: Previous Tab", category: "Terminal",
      icon: "arrow-left", shortcut: mod("PageUp"),
      keywords: ["terminal", "tab", "previous", "switch", "shell"],
      enabled: hasShells(2),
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
      enabled: hasShells(1),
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
      id: "console.resumeLast", title: "Resume the Last Session", category: "Terminal",
      icon: "history",
      keywords: ["continue", "agent", "claude", "codex", "again", "latest"],
      enabled: () => Boolean(useProjects.getState().active()?.rootPath),
      run: resumeLast,
    },
    {
      id: "view.settings", title: "Settings", category: "View",
      icon: "settings", shortcut: mod(","),
      keywords: ["settings", "preferences", "options", "theme", "font", "density"],
      run: () => { window.dispatchEvent(new CustomEvent("spark:settings:open")); },
    },
    {
      id: "view.toggleWordWrap", title: "Toggle Word Wrap", category: "View",
      icon: "mode-rich",
      enabled: canWrap,
      run: () => { window.dispatchEvent(new CustomEvent("spark:view:toggleWordWrap")); },
    },
    {
      id: "view.togglePreview", title: "Toggle Preview", category: "View",
      icon: "mode-markdown",
      enabled: () => shownAs("markdown"),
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
      enabled: () => { const a = front(); return a !== null && viewsOf(a).length > 1; },
      run: () => {
        const a = front(); if (!a) return;
        const order = viewsOf(a);
        const at = order.indexOf(a.mode);
        const next = order[(at < 0 ? 0 : at + 1) % order.length];
        useDocs.getState().setMode(a.id, next);
      },
    },
    { id: "view.markdown", title: "Switch to Markdown", category: "View", icon: "mode-markdown",
      ...showAs("markdown") },
    { id: "view.rich",     title: "Switch to Rich Text", category: "View", icon: "mode-rich",
      ...showAs("rich") },
    { id: "view.html",     title: "Switch to HTML Preview", category: "View", icon: "mode-html",
      ...showAs("html") },
    { id: "view.svg",      title: "Switch to SVG Editor", category: "View", icon: "mode-svg",
      ...showAs("svg") },
    { id: "view.code",     title: "Switch to Code",      category: "View", icon: "mode-code",
      ...showAs("code") },
    { id: "view.image",    title: "Switch to Image Viewer", category: "View", icon: "mode-image",
      keywords: ["picture", "photo", "png", "jpeg", "preview"],
      ...showAs("image") },
    { id: "view.imageEdit", title: "Switch to Image Editor", category: "View", icon: "mode-imageedit",
      keywords: ["paint", "retouch", "layers", "photoshop", "brush"],
      ...showAs("imageedit") },

    {
      id: "file.new", title: "New Untitled File", category: "File",
      icon: "plus", shortcut: mod("N"),
      run: () => { useDocs.getState().open({ name: "Untitled.md", mode: "markdown", raw: "" }); },
    },
    ...CREATE.map((c): CommandSpec => ({
      id: `new.${c.id}`, title: `New ${c.label[0].toUpperCase()}${c.label.slice(1)}`, category: "File",
      icon: c.icon, keywords: c.keywords,
      run: () => create(c.id),
    })),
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
      enabled: hasProject,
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
      enabled: hasProject,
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
      run: () => send("spark:omnibox:open"),
    },
    {
      id: "file.save", title: "Save", category: "File",
      icon: "save", shortcut: mod("S"),
      enabled: hasFile,
      run: () => { const a = front(); return a && save(a.id); },
    },
    {
      id: "file.saveAs", title: "Save As…", category: "File",
      icon: "save", shortcut: mod("Shift+S"),
      enabled: hasFile,
      run: () => { const a = front(); return a && saveAs(a.id); },
    },
    {
      id: "file.revert", title: "Revert File", category: "File",
      icon: "refresh",
      enabled: () => { const a = front(); return a !== null && a.path !== null && !isStreamMode(a.mode); },
      run: attempt("Could not revert", async () => { const a = front(); if (a) await useDocs.getState().revert(a.id); }),
    },
    {
      id: "tab.close", title: "Close Tab", category: "File",
      icon: "close", shortcut: mod("W"),
      enabled: hasFile,
      run: () => { const a = front(); if (a) window.dispatchEvent(new CustomEvent("spark:tab:close:request", { detail: { id: a.id } })); },
    },
    {
      id: "tab.reopen", title: "Reopen Closed Tab", category: "File",
      icon: "history", shortcut: mod("Shift+T"),
      keywords: ["tab", "undo close", "restore"],
      enabled: () => { const { closed, project } = useDocs.getState(); return closed.some((t) => t.project === project); },
      run: attempt("Could not reopen the tab", reopenClosedTab),
    },
    { id: "view.home", title: "Project Home", category: "View", icon: "home", shortcut: "Alt+Home", keywords: ["dashboard", "posts", "calendar", "tasks", "start"], enabled: hasFile, run: () => useDocs.getState().showHome() },
    { id: "tab.next", title: "Next Tab", category: "View", icon: "arrow-right", shortcut: "Ctrl+Tab", enabled: canCycleTab, run: cycleTab(1) },
    { id: "tab.prev", title: "Previous Tab", category: "View", icon: "arrow-left", shortcut: "Ctrl+Shift+Tab", enabled: canCycleTab, run: cycleTab(-1) },

    /* An editor with a history of its own takes the event. The rest is the
       store's, which would undo an editor's undo. */
    { id: "edit.undo", title: "Undo", category: "Edit", icon: "undo",  shortcut: mod("Z"),
      enabled: canStep("past"),
      run: runIfActive((a) => {
        if (offer("spark:surface:undo", a)) useDocs.getState().undo(a.id);
      }) },
    { id: "edit.redo", title: "Redo", category: "Edit", icon: "redo",  shortcut: mod("Shift+Z"),
      enabled: canStep("future"),
      run: runIfActive((a) => {
        if (offer("spark:surface:redo", a)) useDocs.getState().redo(a.id);
      }) },
    {
      id: "code.goToLine", title: "Go to Line", category: "Edit",
      icon: "go-to-line", shortcut: mod("G"),
      enabled: () => shownAs("code"),
      run: () => { window.dispatchEvent(new CustomEvent("spark:code:gotoLine")); },
    },
    {
      id: "code.toggleComment", title: "Toggle Line Comment", category: "Edit",
      icon: "comment", shortcut: mod("/"),
      enabled: () => shownAs("code"),
      run: () => { window.dispatchEvent(new CustomEvent("spark:code:toggleComment")); },
    },
    {
      id: "code.format", title: "Format Code", category: "Edit",
      icon: "format", shortcut: mod("Shift+I"),
      enabled: () => { const a = front(); return a?.mode === "code" && canFormat(langIdOf(a.name, a.language, a.raw) ?? ""); },
      run: () => { window.dispatchEvent(new CustomEvent("spark:code:format")); },
    },
    {
      id: "edit.find", title: "Find", category: "Edit",
      icon: "search", shortcut: mod("F"),
      enabled: hasText,
      run: () => { window.dispatchEvent(new CustomEvent("spark:edit:find")); },
    },
    {
      id: "edit.replace", title: "Replace", category: "Edit",
      icon: "search", shortcut: mod("H"),
      enabled: canReplace,
      run: () => { window.dispatchEvent(new CustomEvent("spark:edit:replace")); },
    },

    /* ---------- Selection ---------- */
    {
      id: "selection.selectAll", title: "Select All", category: "Selection",
      icon: "search", shortcut: mod("A"),
      enabled: hasText,
      run: () => { window.dispatchEvent(new CustomEvent("spark:selection:selectAll")); },
    },
    {
      id: "selection.copyLineUp", title: "Copy Line Up", category: "Selection",
      icon: "undo", shortcut: mod("Shift+Alt+Up"),
      enabled: hasLines,
      run: () => { window.dispatchEvent(new CustomEvent("spark:selection:copyLineUp")); },
    },
    {
      id: "selection.copyLineDown", title: "Copy Line Down", category: "Selection",
      icon: "chevron-down", shortcut: mod("Shift+Alt+Down"),
      enabled: hasLines,
      run: () => { window.dispatchEvent(new CustomEvent("spark:selection:copyLineDown")); },
    },
    {
      id: "selection.moveLineUp", title: "Move Line Up", category: "Selection",
      icon: "undo", shortcut: "Alt+Up",
      enabled: hasLines,
      run: () => { window.dispatchEvent(new CustomEvent("spark:selection:moveLineUp")); },
    },
    {
      id: "selection.moveLineDown", title: "Move Line Down", category: "Selection",
      icon: "chevron-down", shortcut: "Alt+Down",
      enabled: hasLines,
      run: () => { window.dispatchEvent(new CustomEvent("spark:selection:moveLineDown")); },
    },

    /* ---------- Format ---------- */
    { id: "format.bold",        title: "Toggle Bold",        category: "Format", icon: "bold",        shortcut: mod("B"),
      enabled: hasFormats,
      run: runIfActive((a) => emitFormat(a.mode, "bold")) },
    { id: "format.italic",      title: "Toggle Italic",      category: "Format", icon: "italic",      shortcut: mod("I"),
      enabled: hasFormats,
      run: runIfActive((a) => emitFormat(a.mode, "italic")) },
    { id: "format.inlineCode",  title: "Toggle Inline Code", category: "Format", icon: "code",
      shortcut: mod("E"),
      enabled: hasFormats,
      run: runIfActive((a) => emitFormat(a.mode, "inlineCode")) },
    { id: "format.link",        title: "Toggle Link",        category: "Format", icon: "link",        shortcut: mod("K"),
      enabled: hasFormats,
      run: runIfActive((a) => emitFormat(a.mode, "link")) },
    {
      id: "format.headingPromote", title: "Promote Heading", category: "Format",
      icon: "h1", shortcut: mod("["),
      enabled: hasFormats,
      run: runIfActive((a) => emitFormat(a.mode, "headingPromote")),
    },
    {
      id: "format.headingDemote", title: "Demote Heading", category: "Format",
      icon: "h3", shortcut: mod("]"),
      enabled: hasFormats,
      run: runIfActive((a) => emitFormat(a.mode, "headingDemote")),
    },
    {
      id: "format.listBullet", title: "Bullet List", category: "Format",
      icon: "list-ul", shortcut: mod("Shift+8"),
      enabled: hasFormats,
      run: runIfActive((a) => emitFormat(a.mode, "listBullet")),
    },
    {
      id: "format.listNumber", title: "Numbered List", category: "Format",
      icon: "list-ol", shortcut: mod("Shift+7"),
      enabled: hasFormats,
      run: runIfActive((a) => emitFormat(a.mode, "listNumber")),
    },
    {
      id: "format.quote", title: "Block Quote", category: "Format",
      icon: "quote", shortcut: mod("Shift+."),
      enabled: hasFormats,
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
  const prefix = mode === "rich" ? "spark:rich:format" : "spark:md:format";
  window.dispatchEvent(new CustomEvent(`${prefix}:${kind}`));
}
