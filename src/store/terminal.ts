/* ============================================================
   sparkBook · src/store/terminal.ts
   Terminal UI store — panel visibility, the list of open terminal
   sessions, which one is in front, and whether the panel is pinned
   to the mobile viewport.

   The shells themselves live in the Rust host; this store only
   holds what the panel needs to decide which sessions to show and
   what to spawn them with. The transitions are in
   shell/Terminal/sessions.ts, shared with the pop-out window.

   Each open project has its own tabs. The ones in front are at the
   top level of the state and the rest are in `parked`. A view ends
   its shell when it unmounts, so the panel renders the sessions of
   every project and a switch only changes which one is visible.
   ============================================================ */
import { create } from "zustand";
import { LOOSE_ID } from "@store/projectKey";
import { useExplorer } from "@store/explorer";
import { getSettings } from "@store/settings";
import {
  cleanName,
  keptName,
  restarted,
  closeSession as removeSession,
  createSession,
  cycleFrom,
  findByCwd,
  nextActiveAfterClose,
  patchSession,
  takenOver,
  type Takeover,
  type TerminalSession,
} from "@shell/Terminal/sessions";
import type { ShellUse } from "@bridge/console";
import { wasTypedInto, type PtyPrivilege, type PtySessionInfo } from "@bridge/pty";
import type { TerminalStatus } from "@shell/Terminal/TerminalView";

/** Floating panel geometry. Lives here rather than in TerminalDialog's
    local state so it can be captured into the project workspace. */
export interface PanelRect { x: number; y: number; w: number; h: number }

export const DEFAULT_PANEL: PanelRect = { x: 0, y: 0, w: 720, h: 300 };

/** One restored terminal tab: the shell is respawned, not replayed, unless
    it is still running. */
export interface RestoredTab {
  cwd: string;
  privilege: PtyPrivilege;
  label: string;
  /** The name the user gave the tab, if any. */
  name?: string | null;
  /** The name is that of another machine. */
  remote?: boolean;
  /** The live host session to take over. */
  adopt?: string;
}

/** Extras for a tab that is more than a plain shell. */
export interface NewSessionOptions {
  name?: string;
  /** Typed into the shell once it starts. */
  initialInput?: string;
  /** But not again when that is restarted. */
  once?: boolean;
  /** Instead of the one in Settings. */
  privilege?: PtyPrivilege;
  /** `initialInput` goes to another machine, and `name` is its name. */
  remote?: boolean;
  /** Show this live host session, and start no shell. */
  adopt?: Pick<PtySessionInfo, "id" | "privilege">;
}

/** One project's terminal tabs. */
export interface TerminalGroup {
  isOpen: boolean;
  sessions: TerminalSession[];
  activeId: string | null;
  /** Name for the next tab. Never decremented, so names are not reused. */
  nextOrdinal: number;
  /** The shells of these tabs have been started. False for tabs a restore
      put back behind a closed panel: nobody has asked to see them yet. */
  spawned: boolean;
  /** The panel is showing what a workspace restore put back and nobody
      has touched it yet: its surfaces must not take the keyboard off the
      editor at boot. Any user-driven transition ends it. */
  restoredOpen: boolean;
}

interface TerminalState extends TerminalGroup {
  /** The project in front, which the tabs at this level belong to. */
  project: string;
  /** The tabs of every other open project, by project id. */
  parked: Record<string, TerminalGroup>;
  /** Number for the next session id. Shared by all projects and never
      reused: the id keys the view, and two shells must not share one. */
  nextId: number;
  /** Sessions that rang the bell since they were last looked at. */
  bells: ReadonlySet<string>;
  /** What each session's shell is doing, as its view last reported. */
  statuses: Record<string, TerminalStatus>;
  /** Panel pinned to the mobile viewport from Settings → Terminal. */
  mobile: boolean;
  /** Floating panel position and size. */
  panel: PanelRect;
  /** False until the panel has placed itself for the first time. */
  panelPlaced: boolean;

  open: () => void;
  close: () => void;
  toggle: () => void;
  /** Open the panel with a session at `cwd`, reusing one already there. */
  openAt: (cwd: string) => void;
  /** Create the first session if the panel opened without one. */
  ensureSession: (cwd: string) => void;
  /** The "+" button: always a new tab, always focused. */
  addSession: (cwd: string, opts?: NewSessionOptions) => void;
  /** Give a tab of the front project that nobody has used a new shell and
      something to run, and show it. */
  takeSession: (id: string, to: Takeover) => void;
  closeSession: (id: string) => void;
  setActiveSession: (id: string) => void;
  /** Focus the next (1) or previous (-1) tab, wrapping. */
  cycleSession: (step: 1 | -1) => void;
  /** Name a tab; a blank name goes back to the directory. */
  renameSession: (id: string, name: string | null) => void;
  /** Record where a shell is now (it reports this as it `cd`s). */
  setSessionCwd: (id: string, cwd: string) => void;
  setPrivilege: (id: string, p: PtyPrivilege) => void;
  restartSession: (id: string) => void;
  setSessionTitle: (id: string, title: string | null) => void;
  setStatus: (id: string, status: TerminalStatus) => void;
  setMobile: (m: boolean) => void;
  setPanelRect: (patch: Partial<PanelRect>, placed?: boolean) => void;
  /** Rebuild the tab list from a persisted workspace. */
  restoreTabs: (tabs: RestoredTab[], activeIndex: number, nextOrdinal: number, isOpen: boolean) => void;
  /** Drop the front project's sessions and close the panel. */
  reset: () => void;
  /** Bring another project's terminals to the front. */
  enterProject: (project: string) => void;
  /** Forget a project's terminals, which ends their shells. */
  dropProject: (project: string) => void;
  /** A shell rang its bell. */
  ring: (id: string) => void;
  /** The user is looking at the visible shell: clear its bell. */
  seen: () => void;
}

const defaultPrivilege = () => getSettings().terminal.defaultPrivilege;

/** A shell that can still take input. */
const isLive = (status: TerminalStatus | undefined) =>
  !status || status.phase === "starting" || status.phase === "running";

const NO_TERMINALS: TerminalGroup = {
  isOpen: false,
  sessions: [],
  activeId: null,
  nextOrdinal: 1,
  spawned: false,
  restoredOpen: false,
};

type Groups = TerminalGroup & Pick<TerminalState, "project" | "parked">;

/** The terminals of `project`, in front or parked. */
export function terminalsOf(s: Groups, project: string): TerminalGroup {
  if (project !== s.project) return s.parked[project] ?? NO_TERMINALS;
  const { isOpen, sessions, activeId, nextOrdinal, spawned, restoredOpen } = s;
  return { isOpen, sessions, activeId, nextOrdinal, spawned, restoredOpen };
}

const idNumber = (s: TerminalSession) => Number(s.id.slice(s.id.lastIndexOf("-") + 1));

/* Creation order, whichever project is in front. The views are siblings
   keyed by id, and one that changes place is moved in the DOM, which
   costs it its focus. */
const inOrder = (groups: TerminalGroup[]) =>
  groups.flatMap((g) => g.sessions).sort((a, b) => idNumber(a) - idNumber(b));

/** Every project's sessions. */
export function allSessions(s: Groups): TerminalSession[] {
  return inOrder([s, ...Object.values(s.parked)]);
}

/** The sessions whose views must be mounted, because their shells run. */
export function mountedSessions(s: Groups): TerminalSession[] {
  return inOrder([s, ...Object.values(s.parked)].filter((g) => g.spawned));
}

/** The host's id of the shell in this tab, while it runs. */
export function hostSession(s: Pick<TerminalState, "statuses">, session: TerminalSession): string | undefined {
  const status = s.statuses[session.id];
  if (status?.phase === "running") return status.id;
  // Its view has not taken it over yet.
  return isLive(status) && session.restartKey === 0 ? session.adopt : undefined;
}

/** Nobody has done anything in this tab: a shell of the user's own on this
    computer that is up, that nothing was typed into, and with no command to
    start with. Such a command is typed a moment after the shell is there.
    `uses` is what the host says about its shells. */
export function isUnused(s: Pick<TerminalState, "statuses">, session: TerminalSession, uses: readonly ShellUse[]): boolean {
  if (session.privilege !== "user" || session.remote || session.initialInput || s.statuses[session.id]?.phase !== "running") return false;
  const use = uses.find((u) => u.id === hostSession(s, session));
  // What was typed just now is not in the answer of the host yet.
  return use !== undefined && !use.used && !use.busy && !wasTypedInto(use.id);
}

/** Drop what is kept per session for every session that is gone, or it
    grows for the life of the window. */
function prune(s: TerminalState, next: Partial<TerminalState>): Partial<TerminalState> {
  const live = new Set(allSessions({ ...s, ...next }).map((x) => x.id));
  const statuses = Object.fromEntries(Object.entries(s.statuses).filter(([id]) => live.has(id)));
  const bells = new Set([...s.bells].filter((id) => live.has(id)));
  return { ...next, statuses, bells };
}

/** Patch one session, whichever project it belongs to. Returns the state
    itself when nothing changed. */
function patchAny(s: TerminalState, id: string, patch: Partial<TerminalSession>): Partial<TerminalState> {
  const front = patchSession(s.sessions, id, patch);
  if (front !== s.sessions) return { sessions: front };
  for (const [project, group] of Object.entries(s.parked)) {
    const sessions = patchSession(group.sessions, id, patch);
    if (sessions !== group.sessions) return { parked: { ...s.parked, [project]: { ...group, sessions } } };
  }
  return s;
}

/** A new tab at the end of the front project's list, focused. */
function appended(s: TerminalState, cwd: string, extra?: Partial<TerminalSession>): Partial<TerminalState> {
  const session = {
    ...createSession(cwd, defaultPrivilege(), s.nextOrdinal, s.nextId),
    ...extra,
  };
  return {
    sessions: [...s.sessions, session],
    activeId: session.id,
    nextOrdinal: s.nextOrdinal + 1,
    nextId: s.nextId + 1,
    // Whatever adds a tab shows it or runs a command in it.
    spawned: true,
  };
}

export const useTerminal = create<TerminalState>((set) => ({
  ...NO_TERMINALS,
  project: LOOSE_ID,
  parked: {},
  nextId: 1,
  statuses: {},
  bells: new Set<string>(),
  mobile: false,
  panel: { ...DEFAULT_PANEL },
  panelPlaced: false,

  // Opening does not spawn anything: the panel derives the cwd from the
  // explorer and calls ensureSession once it has one.
  open: () => set({ isOpen: true, spawned: true, restoredOpen: false }),
  close: () => set({ isOpen: false, restoredOpen: false }),
  toggle: () => set((s) => ({ isOpen: !s.isOpen, spawned: true, restoredOpen: false })),

  openAt: (cwd) =>
    set((s) => {
      // Clicking "Open in Terminal" on the same folder twice should land
      // you back in that shell, not stack duplicate tabs — unless that
      // shell has exited, which is not a terminal to land in.
      const existing = findByCwd(
        s.sessions.filter((x) => isLive(s.statuses[x.id])),
        cwd,
      );
      return {
        ...(existing ? { activeId: existing.id, spawned: true } : appended(s, cwd)),
        isOpen: true,
        restoredOpen: false,
      };
    }),

  // Idempotent, so the panel's mount effect running twice under React's
  // StrictMode double-invoke cannot open two shells.
  ensureSession: (cwd) =>
    set((s) => {
      if (s.sessions.length > 0) {
        return s.activeId ? {} : { activeId: s.sessions[0].id };
      }
      return appended(s, cwd);
    }),

  addSession: (cwd, opts) =>
    set((s) => ({
      ...appended(s, cwd, {
        name: cleanName(opts?.name),
        initialInput: opts?.initialInput,
        ...(opts?.once && { once: true }),
        ...(opts?.privilege && { privilege: opts.privilege }),
        ...(opts?.remote && { remote: true }),
        ...(opts?.adopt && { adopt: opts.adopt.id, privilege: opts.adopt.privilege }),
      }),
      restoredOpen: false,
    })),

  // The changed key ends the old shell and mounts a view that starts the
  // new one. Until that has reported, no running shell is known, or the old
  // one would still be found by its id.
  takeSession: (id, to) =>
    set((s) => ({
      sessions: s.sessions.map((x) => (x.id === id ? takenOver(x, to) : x)),
      statuses: { ...s.statuses, [id]: { phase: "starting" } },
      activeId: id,
      isOpen: true,
      spawned: true,
      restoredOpen: false,
    })),

  closeSession: (id) =>
    set((s) => {
      const activeId = nextActiveAfterClose(s.sessions, id, s.activeId);
      const sessions = removeSession(s.sessions, id);
      // The last tab closing closes the panel: an empty terminal panel is
      // just chrome around nothing.
      return prune(s, {
        sessions,
        activeId,
        isOpen: s.isOpen && sessions.length > 0,
        spawned: s.spawned && sessions.length > 0,
        restoredOpen: false,
      });
    }),

  setActiveSession: (id) => set({ activeId: id, restoredOpen: false }),

  cycleSession: (step) =>
    set((s) => {
      const next = cycleFrom(s.sessions, s.activeId, step);
      return next === s.activeId ? {} : { activeId: next, isOpen: true, spawned: true, restoredOpen: false };
    }),

  renameSession: (id, name) =>
    set((s) => ({ sessions: patchSession(s.sessions, id, { name: cleanName(name) }) })),

  // Both arrive with every frame. Returning the state itself for a no-op
  // is what keeps zustand from notifying: a fresh `{}` counts as a change,
  // and would restart the workspace autosave's debounce on every frame.
  setSessionCwd: (id, cwd) => set((s) => patchAny(s, id, { liveCwd: cwd })),

  // Privilege is per session and keyed by the view, so flipping it
  // respawns that one shell and leaves the other tabs alone. A task's
  // command is dropped: re-running a build as root would leave root-owned
  // files in the project.
  setPrivilege: (id, privilege) =>
    set((s) => ({
      sessions: patchSession(s.sessions, id, { privilege, initialInput: undefined }),
      restoredOpen: false,
    })),

  restartSession: (id) =>
    set((s) => ({
      sessions: s.sessions.map((x) =>
        x.id === id ? restarted(x) : x,
      ),
      restoredOpen: false,
    })),

  setSessionTitle: (id, title) => set((s) => patchAny(s, id, { title })),

  setStatus: (id, status) =>
    set((s) => {
      // Only for a session that still has a tab; a view tearing down after
      // its tab closed must not resurrect an entry.
      if (!allSessions(s).some((x) => x.id === id) || s.statuses[id] === status) return s;
      return { statuses: { ...s.statuses, [id]: status } };
    }),

  setMobile: (mobile) => set({ mobile }),

  setPanelRect: (patch, placed) =>
    set((s) => ({
      panel: { ...s.panel, ...patch },
      panelPlaced: placed ?? s.panelPlaced,
    })),

  // Restore builds sessions directly rather than through addSession,
  // which hard-codes the *default* privilege and cannot reproduce a
  // saved one. Every tab starts at restartKey 0 with a fresh shell:
  // scrollback is not persisted, only where the shell was rooted.
  restoreTabs: (tabs, activeIndex, nextOrdinal, isOpen) =>
    set((s) => {
      const sessions = tabs.map((t, i) => ({
        ...createSession(t.cwd, t.privilege, i + 1, s.nextId + i),
        label: t.label,
        ...keptName(t),
        adopt: t.adopt,
      }));
      const idx = activeIndex >= 0 && activeIndex < sessions.length ? activeIndex : 0;
      const shown = isOpen && sessions.length > 0;
      return prune(s, {
        sessions,
        activeId: sessions.length ? sessions[idx].id : null,
        nextOrdinal: Math.max(nextOrdinal, sessions.length + 1),
        nextId: s.nextId + sessions.length,
        isOpen: shown,
        // A shell that runs already needs its view, or nothing would end it
        // when its tab is closed.
        spawned: shown || sessions.some((x) => x.adopt),
        restoredOpen: shown,
      });
    }),

  reset: () => set((s) => prune(s, NO_TERMINALS)),

  enterProject: (project) =>
    set((s) => {
      if (project === s.project) return s;
      const { [project]: entering = NO_TERMINALS, ...rest } = s.parked;
      return { project, ...entering, parked: { ...rest, [s.project]: terminalsOf(s, s.project) } };
    }),

  dropProject: (project) =>
    set((s) => {
      if (project === s.project) return prune(s, NO_TERMINALS);
      const { [project]: _gone, ...parked } = s.parked;
      return prune(s, { parked });
    }),

  ring: (id) =>
    set((s) => {
      // The tab in front of a focused window needs no badge.
      const visible = s.isOpen && s.activeId === id && document.hasFocus();
      return visible || s.bells.has(id) ? s : { bells: new Set(s.bells).add(id) };
    }),

  seen: () =>
    set((s) => {
      if (!s.isOpen || !s.activeId || !s.bells.has(s.activeId)) return s;
      const bells = new Set(s.bells);
      bells.delete(s.activeId);
      return { bells };
    }),
}));

/** Imperative entry point for non-React callers (context menu, bubble menu). */
export function openTerminalAt(cwd: string) {
  // Keep the explorer selection in sync so the panel's cwd derivation and
  // the tree agree about where "here" is.
  try {
    useExplorer.getState().setSelected(cwd);
  } catch {
    /* explorer not mounted */
  }
  useTerminal.getState().openAt(cwd);
}

export function closeTerminal() {
  useTerminal.getState().close();
}

/** The session the panel's actions apply to, if any. */
export function activeSession(): TerminalSession | null {
  const { sessions, activeId } = useTerminal.getState();
  return sessions.find((s) => s.id === activeId) ?? null;
}
