/* ============================================================
   sparkBook · src/shell/workspace.ts

   Capture and restore the Workspace of a project — the tabs,
   explorer tree, terminal tabs and panel layout that make a relaunch
   land where the last quit left off.

   This is the only module that reads all four stores at once. It
   deliberately does not import React: the autosave subscription runs
   outside the render tree.

   Guard discipline: nothing is written before `hydrated`, and never
   for a project whose saved tabs are still being read, so a restore's
   own store writes never feed back into the snapshot they came from.
   ============================================================ */
import { create } from "zustand";
import { isTauri } from "@bridge/commands";
import { findOpenDoc, readForMode } from "./openDocument";
import { landDrafts } from "./drafts";
import { useDocs, groupOf, isBinaryMode, type DocInit } from "@store/documents";
import { useExplorer, sliceOf } from "@store/explorer";
import { hostSession, useTerminal, terminalsOf } from "@store/terminal";
import { currentCwd, type TerminalSession } from "@shell/Terminal/sessions";
import { takeSurvivor } from "@shell/Terminal/survivors";
import {
  useProjects,
  EMPTY_WORKSPACE,
  MAX_RESTORE_SHELLS,
  MAX_RESTORE_TABS,
  MAX_EXPANDED,
  type Workspace,
  type TabSnapshot,
} from "@store/projects";

/* ---------- Layout bridge ----------
   Sidebar width/collapse live in a React hook (useSidebarLayout) and
   the status-bar toggle is App-local state, so neither is reachable
   from a plain module. The Shell registers accessors on mount. */

export interface LayoutBridge {
  getWidth: () => number;
  getCollapsed: () => boolean;
  getShowStatus: () => boolean;
  setWidth: (px: number) => void;
  setCollapsed: (v: boolean) => void;
  setShowStatus: (v: boolean) => void;
}

let layout: LayoutBridge | null = null;

export function registerLayoutBridge(bridge: LayoutBridge | null) {
  layout = bridge;
}

/* ---------- Guards ---------- */

let hydrated = false;

/** Projects whose stores have been filled since launch. What the others
    hold is nothing yet, and says nothing about what they had. */
export const filled = new Set<string>();

/** The projects whose saved tabs are being read, each with the restore
    that is reading them. */
export const useRestoring = create<Record<string, symbol>>(() => ({}));

/** True while the saved tabs of `project` are being read. */
export const isRestoring = (project: string) => project in useRestoring.getState();

/** Forget a restore: whatever it still reads goes nowhere. */
export function cancelRestore(project: string) {
  const { [project]: _gone, ...rest } = useRestoring.getState();
  useRestoring.setState(rest, true);
}

export function markHydrated() {
  hydrated = true;
}

/* ---------- Capture ---------- */

/** The live state of `project`, by default the one in front. */
export function captureWorkspace(project = useDocs.getState().project): Workspace {
  const { docs } = useDocs.getState();
  const d = groupOf(useDocs.getState(), project);
  const e = sliceOf(useExplorer.getState(), project);
  const t = terminalsOf(useTerminal.getState(), project);
  const { panel, mobile } = useTerminal.getState();
  const running = (s: TerminalSession) => hostSession(useTerminal.getState(), s);

  // Untitled buffers have no path and cannot be reopened from disk, so
  // they are dropped rather than persisted as empty shells.
  const tabs: TabSnapshot[] = [];
  for (const id of d.order) {
    const doc = docs[id];
    if (!doc?.path) continue;
    tabs.push({
      path: doc.path,
      mode: doc.mode,
      cursor: doc.cursor,
      scrollTop: doc.scrollTop ?? 0,
    });
    if (tabs.length >= MAX_RESTORE_TABS) break;
  }

  const activePath = d.active ? docs[d.active]?.path ?? null : null;
  const activeIndex = activePath ? tabs.findIndex((tb) => tb.path === activePath) : -1;

  const terminalActive = t.sessions.findIndex((s) => s.id === t.activeId);

  return {
    tabs,
    activeIndex: activeIndex >= 0 ? activeIndex : tabs.length ? 0 : -1,
    explorer: {
      root: e?.root ?? null,
      expanded: Array.from(e?.expanded ?? []).slice(0, MAX_EXPANDED),
      showHidden: e?.showHidden ?? false,
      selectedPath: e?.selectedPath ?? null,
    },
    terminal: {
      tabs: t.sessions.slice(0, MAX_RESTORE_SHELLS).map((s) => ({
        cwd: currentCwd(s),
        privilege: s.privilege,
        label: s.label,
        ...(s.name ? { name: s.name } : {}),
        ...(s.remote ? { remote: true } : {}),
        ...(running(s) ? { session: running(s) } : {}),
      })),
      activeIndex: terminalActive >= 0 ? terminalActive : t.sessions.length ? 0 : -1,
      isOpen: t.isOpen,
      nextOrdinal: t.nextOrdinal,
      panel: { ...panel },
      mobile,
    },
    layout: {
      sidebarWidth: layout?.getWidth() ?? EMPTY_WORKSPACE.layout.sidebarWidth,
      sidebarCollapsed: layout?.getCollapsed() ?? EMPTY_WORKSPACE.layout.sidebarCollapsed,
      showStatus: layout?.getShowStatus() ?? EMPTY_WORKSPACE.layout.showStatus,
    },
  };
}

/* ---------- Restore ---------- */

export interface RestoreResult {
  /** Tabs actually opened. */
  opened: number;
  /** Paths that no longer exist on disk. */
  missing: string[];
  /** Names of files whose unsaved text a crash had cut off. */
  recovered: string[];
}

/**
 * Put `project` in front, rebuilt from its snapshot. The tree and the
 * terminals are there at once and the tabs follow when their files have
 * been read, into this project even if another is in front by then.
 * Returns how much came back. Without `withFile` no tab is in front.
 */
export async function restoreWorkspace(
  ws: Workspace,
  project = useDocs.getState().project,
  withFile = true,
): Promise<RestoreResult> {
  const token = Symbol(project);
  useRestoring.setState({ [project]: token });
  try {
    useDocs.getState().enterProject(project);
    useExplorer.getState().enterProject(project, ws.explorer);

    // The renderer has no PTY outside Tauri, so restoring tabs in a
    // browser preview would only paint dead chrome.
    const terminal = useTerminal.getState();
    terminal.enterProject(project);
    if (isTauri && ws.terminal.tabs.length) {
      terminal.restoreTabs(
        ws.terminal.tabs.map((t) => ({ ...t, adopt: takeSurvivor(t.session) })),
        ws.terminal.activeIndex,
        ws.terminal.nextOrdinal,
        ws.terminal.isOpen,
      );
    } else {
      terminal.reset();
    }

    // Reads run in parallel; a rejection means the file is gone. A file
    // that is open already keeps the buffer it has. Image and PDF tabs
    // hold bytes, and video and audio tabs stream from the path.
    // An old snapshot can name a file twice.
    const wanted = [...new Map(ws.tabs.map((t) => [t.path, t])).values()].slice(0, MAX_RESTORE_TABS);
    const reads: PromiseSettledResult<string>[] = [];
    const unread = () => wanted.map((_, i) => i).filter((i) => !reads[i] && !findOpenDoc(wanted[i].path));
    // Again if a file that was open in another project has been closed there.
    for (let next = unread(); next.length > 0; next = unread()) {
      const results = await Promise.allSettled(next.map((i) => readForMode(wanted[i].path, wanted[i].mode)));
      next.forEach((i, n) => { reads[i] = results[n]; });
    }
    if (useRestoring.getState()[project] !== token) return { opened: 0, missing: [], recovered: [] };

    const found: DocInit[] = [];
    const missing: string[] = [];
    wanted.forEach(({ path, mode, cursor, scrollTop }, i) => {
      const read = reads[i];
      if (read?.status === "rejected") missing.push(path);
      else found.push({
        name: path.split(/[\\/]/).pop() || path,
        path,
        mode,
        raw: read?.value,
        binary: isBinaryMode(mode),
        cursor,
        scrollTop,
      });
    });
    const nothing = groupOf(useDocs.getState(), project).active === null;
    const untouched = withFile && nothing;
    useDocs.getState().restoreTabs(project, found, (withFile && ws.tabs[ws.activeIndex]?.path) || null);
    const back = landDrafts(project, untouched);
    // A draft that lands where nothing is in front comes to the front.
    if (!withFile && nothing) useDocs.getState().showHome();
    return {
      opened: found.length,
      missing: missing.filter((path) => !back.some((d) => d.path === path)),
      recovered: back.map((d) => d.name),
    };
  } finally {
    if (useRestoring.getState()[project] === token) cancelRestore(project);
  }
}

/** Panel and sidebar geometry belongs to the window, not to a project,
    so it is put back once, at launch. */
export function restoreLayout(ws: Workspace) {
  useTerminal.getState().setPanelRect(ws.terminal.panel, true);
  useTerminal.getState().setMobile(ws.terminal.mobile);
  layout?.setWidth(ws.layout.sidebarWidth);
  layout?.setCollapsed(ws.layout.sidebarCollapsed);
  layout?.setShowStatus(ws.layout.showStatus);
}

/* ---------- Autosave ---------- */

const DEBOUNCE_MS = 800;
let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * What to save for each open project. One that has not been visited since
 * launch, or whose tabs are still being read, keeps the snapshot it has.
 */
export function openWorkspaces(): Record<string, Workspace> {
  const { openIds } = useProjects.getState();
  return Object.fromEntries(
    openIds.filter((id) => filled.has(id) && !isRestoring(id)).map((id) => [id, captureWorkspace(id)]),
  );
}

function write() {
  timer = null;
  if (!hydrated) return;
  const { get, saveWorkspaces } = useProjects.getState();
  const now = openWorkspaces();
  // Most of what the stores report, a title or a cursor, is not kept.
  for (const id of Object.keys(now)) {
    if (JSON.stringify(now[id]) === JSON.stringify(get(id)?.workspace)) delete now[id];
  }
  if (Object.keys(now).length > 0) saveWorkspaces(now);
}

/* Counted from the first change, not the last. A program that animates its
   terminal's title changes something many times a second, and waiting for
   it to stop left the session unsaved for as long as it ran. */
function schedule() {
  if (!hydrated || timer) return;
  timer = setTimeout(write, DEBOUNCE_MS);
}

/** Write the pending snapshot now. Called before the window closes. */
export function flushWorkspace() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  write();
}

/** Subscribe the cache to the stores. Returns a teardown. */
export function startWorkspaceAutosave(): () => void {
  const unsubs = [
    useDocs.subscribe(schedule),
    useExplorer.subscribe(schedule),
    useTerminal.subscribe(schedule),
  ];
  const onUnload = () => flushWorkspace();
  if (typeof window !== "undefined") window.addEventListener("beforeunload", onUnload);
  return () => {
    for (const u of unsubs) u();
    if (typeof window !== "undefined") window.removeEventListener("beforeunload", onUnload);
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
}

/** Test seam: clear the module guards between cases. */
export function __resetWorkspaceGuards() {
  useRestoring.setState({}, true);
  filled.clear();
  hydrated = false;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}
