/* ============================================================
   sparkBook · src/shell/checkpointManager.ts

   One window's half of the checkpoint.

   Boot claims the previous run's window list and hands back the
   projects those windows were showing. There is one window now, so a
   list written by a build that had several opens as several projects.
   From then on a debounced mirror keeps the host's copy of every open
   project and of this window's row up to date.

   Three things this module is careful about, because a checkpoint
   that gets them wrong is worse than no checkpoint at all:

     · claim-once — `bootCheckpoint` is latched on a module promise, so
       StrictMode's double mount, or two callers racing, still produce
       exactly one claim.

     · no writes after teardown — every scheduled write checks the
       generation it was scheduled in. A tick that was already queued
       when the window tore down finds a bumped generation and returns
       without touching the host.

     · nothing outlives the window — teardown clears the timer, drops
       every store subscription and removes every listener it added.
       There is no other state to release: geometry is read from the
       webview synchronously rather than through a Tauri listener, so
       there is no async unlisten to lose.
   ============================================================ */
import {
  checkpointClaimRestore,
  checkpointLoad,
  checkpointRemoveProject,
  checkpointSaveProject,
  checkpointSaveWindow,
  currentWindowLabel,
  type SaveAck,
} from "@bridge/checkpoint";
import type { Geometry, ProjectRecord } from "@store/checkpoint";
import { useProjects, SCHEMA_VERSION, byPinThenRecency, type Project, type Workspace } from "@store/projects";
import { openWorkspaces } from "@shell/workspace";

/** Matches the workspace autosave, so the two settle in one beat. */
export const CHECKPOINT_DEBOUNCE_MS = 800;

/* ---------- Module state ----------
   All of it is per window: a webview is its own JS realm, so "module
   scope" here means "this window", not "this app". */

let bootPromise: Promise<CheckpointBoot> | null = null;
let revision = 0;
/** Bumped by every teardown. A tick from an older generation is a no-op. */
let generation = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let live: LiveState | null = null;

interface LiveState {
  generation: number;
  label: string;
  /** Last window row written, so an unchanged row is not rewritten. */
  lastWindowKey: string;
  /** Last row written for each project, serialized. */
  lastProjectKeys: Map<string, string>;
  unsubs: Array<() => void>;
  onUnload: () => void;
}

const nextRev = () => ++revision;

/* ---------- Boot ---------- */

export interface CheckpointBoot {
  /** This window's Tauri label — the row it owns. */
  label: string;
  /** The project to put in front, or null to fall through. */
  projectId: string | null;
  /** Every project the last run had open, whatever window it was in. */
  openIds: string[];
  /** Project rows the host knows about, newest first. */
  projects: Project[];
}

function toProject(rec: ProjectRecord): Project {
  return {
    id: rec.id,
    rootPath: rec.rootPath,
    name: rec.name,
    lastOpened: rec.lastOpened,
    pinned: rec.pinned === true,
    workspace: rec.workspace,
  };
}

/** Geometry straight from the webview. No listener, so nothing to unlisten. */
export function readGeometry(): Geometry | null {
  if (typeof window === "undefined") return null;
  const w = window.outerWidth || window.innerWidth || 0;
  const h = window.outerHeight || window.innerHeight || 0;
  if (w < 1 || h < 1) return null;
  return {
    x: window.screenX || 0,
    y: window.screenY || 0,
    w,
    h,
    maximized: false,
  };
}

async function runBoot(label: string): Promise<CheckpointBoot> {
  const cp = await checkpointLoad();
  const projects = cp.projects.map(toProject);

  const plan = (await checkpointClaimRestore()) ?? [];
  const openIds = plan.flatMap((w) => (w.projectId ? [w.projectId] : []));
  const projectId = plan[0]?.projectId ?? null;

  await checkpointSaveWindow({
    label,
    projectId,
    geometry: readGeometry(),
    rev: nextRev(),
  });

  return { label, projectId, openIds, projects };
}

/**
 * Claim the restore plan and report what this window should show.
 * Latched: every caller in this window shares one run.
 */
export function bootCheckpoint(label = currentWindowLabel()): Promise<CheckpointBoot> {
  if (!bootPromise) bootPromise = runBoot(label);
  return bootPromise;
}

/**
 * Fold the host's project rows into the projects store. The checkpoint
 * wins over the local copy unless that one is newer. The mirror lands one debounce
 * after the local save, so a quit that skips the flush (a crash, a
 * logout's SIGTERM) left the checkpoint a step behind, and boot restored
 * the older workspace over the newer one.
 */
export function seedProjects(rows: Project[], activeId: string | null, openIds: string[] = []) {
  const s = useProjects.getState();
  const byId = new Map<string, Project>();
  for (const p of s.projects) byId.set(p.id, p);
  for (const p of rows) {
    const local = byId.get(p.id);
    if (!local || p.lastOpened >= local.lastOpened) byId.set(p.id, p);
  }
  useProjects.setState({
    version: SCHEMA_VERSION,
    projects: [...byId.values()].sort(byPinThenRecency),
    activeId: activeId && byId.has(activeId) ? activeId : s.activeId,
    openIds: [...new Set([...s.openIds, ...openIds])].filter((id) => byId.has(id)),
  });
}

/* ---------- Mirror ---------- */

function windowKey(projectId: string | null, g: Geometry | null): string {
  return `${projectId ?? ""}|${g ? `${g.x},${g.y},${g.w},${g.h}` : ""}`;
}

function rowOf(p: Project, workspace: Workspace) {
  return {
    id: p.id,
    rootPath: p.rootPath,
    name: p.name,
    lastOpened: p.lastOpened || Date.now(),
    writer: live?.label ?? currentWindowLabel(),
    pinned: p.pinned === true,
    workspace,
  };
}

async function writeNow(gen: number): Promise<void> {
  // The window this tick belongs to is gone: nothing true is left to write.
  if (gen !== generation || !live || live.generation !== gen) return;

  // Everything is read before the first await. A project switch during one
  // would otherwise save the new project's tabs under the old one's name.
  // The live stores rather than the projects cache: its own debounce may
  // not have landed yet.
  const { projects, openIds, activeId } = useProjects.getState();
  const now = openWorkspaces();
  const rows = projects
    .filter((p) => openIds.includes(p.id))
    .map((p) => rowOf(p, now[p.id] ?? p.workspace));

  const geometry = readGeometry();
  const key = windowKey(activeId, geometry);
  if (key !== live.lastWindowKey) {
    live.lastWindowKey = key;
    const ack = await checkpointSaveWindow({ label: live.label, projectId: activeId, geometry, rev: nextRev() });
    if (gen !== generation || !live) return;
    if (!settled(ack)) live.lastWindowKey = "";
  }

  for (const row of rows) {
    const rowKey = JSON.stringify([row.rootPath, row.workspace]);
    if (live.lastProjectKeys.get(row.id) === rowKey) continue;
    live.lastProjectKeys.set(row.id, rowKey);
    const ack = await checkpointSaveProject({ ...row, rev: nextRev() });
    if (gen !== generation || !live) return;
    if (!settled(ack)) live.lastProjectKeys.delete(row.id);
  }
}

/**
 * Whether the host is done with this row. An accepted write is settled,
 * and so is one it will never take — a workspace past the byte ceiling
 * will not fit on the next tick either, and retrying it every keystroke
 * would be a busy loop. Anything else is worth sending again.
 */
function settled(ack: SaveAck): boolean {
  return ack.accepted || ack.reason === "too-large";
}

function schedule() {
  // From the first change, as the autosave it follows (workspace.ts).
  if (!live || timer) return;
  const gen = live.generation;
  timer = setTimeout(() => {
    timer = null;
    void writeNow(gen);
  }, CHECKPOINT_DEBOUNCE_MS);
}

/** Write the pending mirror now. Safe to call after teardown — it no-ops. */
export function flushCheckpoint(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!live) return Promise.resolve();
  return writeNow(live.generation);
}

/**
 * Mirror this window into the checkpoint until the returned teardown
 * runs. Starting twice tears the first one down first, so a hot reload
 * cannot leave two mirrors on one window.
 */
export function startCheckpointMirror(label = currentWindowLabel()): () => void {
  stopCheckpointMirror();
  const gen = ++generation;

  const state: LiveState = {
    generation: gen,
    label,
    lastWindowKey: "",
    lastProjectKeys: new Map(),
    unsubs: [],
    onUnload: () => {
      // Last chance before the webview is torn down. The host keeps the
      // row (the app is quitting, not the window), so what matters here
      // is that the final workspace lands.
      void flushCheckpoint();
    },
  };
  live = state;

  state.unsubs.push(useProjects.subscribe(schedule));
  if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", state.onUnload);
    state.unsubs.push(() => window.removeEventListener("beforeunload", state.onUnload));
  }

  return () => {
    if (live !== state) return; // already replaced; the replacement owns teardown
    stopCheckpointMirror();
  };
}

/** Drop the mirror: timer, subscriptions and listeners all go. */
export function stopCheckpointMirror() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  const state = live;
  live = null;
  generation++;
  if (!state) return;
  for (const off of state.unsubs.splice(0)) {
    try {
      off();
    } catch {
      /* a listener that will not detach must not block the rest */
    }
  }
}

/**
 * Write one project row now.
 *
 * The mirror only follows open projects, so a rename from the switcher —
 * which can name any project — would sit in the local cache and be undone
 * by the next launch without this.
 */
export function mirrorProject(project: Project): Promise<unknown> {
  return checkpointSaveProject({ ...rowOf(project, project.workspace), rev: nextRev() }).catch(() => undefined);
}

/** Drop a project row. Removing it from the switcher has to mean this. */
export function dropProject(id: string): Promise<unknown> {
  return checkpointRemoveProject(id).catch(() => undefined);
}

/** Test seam: forget the boot latch and every mirror. */
export function __resetCheckpointManager() {
  stopCheckpointMirror();
  bootPromise = null;
  revision = 0;
}
