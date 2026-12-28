/* ============================================================
   sparkBook · src/shell/projectSession.ts

   Which project is in front. Every switch, open and close goes
   through here, so the four stores always change together: tabs, file
   tree, terminals and the projects list.

   A project's stores are filled from its snapshot the first time it
   comes to the front. After that it is live: leaving it parks its
   state and coming back is instant, with unsaved text, undo history
   and running shells as they were.
   ============================================================ */
import { stat } from "@bridge/commands";
import { useDocs } from "@store/documents";
import { useExplorer } from "@store/explorer";
import { useTerminal } from "@store/terminal";
import {
  useProjects, hydrateProjects, projectId, LOOSE_ID, EMPTY_WORKSPACE, type Project,
} from "@store/projects";
import {
  cancelRestore, flushWorkspace, markHydrated, restoreLayout, restoreWorkspace, startWorkspaceAutosave,
} from "@shell/workspace";
import { bootCheckpoint, dropProject as dropRow, flushCheckpoint, seedProjects, startCheckpointMirror } from "@shell/checkpointManager";

/** Projects whose stores have been filled since launch. */
const live = new Set<string>();
/** Bumped by every switch: a slower, older one must not land on top. */
let request = 0;

function toast(kind: "error" | "info", title: string, body?: string) {
  window.dispatchEvent(new CustomEvent(`spark:toast:${kind}`, { detail: { title, body } }));
}

/** The front project's tabs, or whether it has nothing worth keeping. */
function frontIsEmpty(): boolean {
  return useDocs.getState().order.length === 0 && useTerminal.getState().sessions.length === 0;
}

function frontId(): string {
  return useDocs.getState().project;
}

/** Bring a live project's parked state to the front. */
function enter(id: string) {
  useDocs.getState().enterProject(id);
  useExplorer.getState().enterProject(id);
  useTerminal.getState().enterProject(id);
}

async function restore(project: Project) {
  live.add(project.id);
  const { workspace: ws, rootPath } = project;
  // A project opened for the first time has no tree yet: root it at its folder.
  const explorer = ws.explorer.root ? ws.explorer : { ...ws.explorer, root: rootPath };
  const { missing } = await restoreWorkspace({ ...ws, explorer }, project.id);
  if (missing.length === 0) return;
  const one = missing.length === 1;
  toast(
    "info",
    `${missing.length} file${one ? "" : "s"} in ${project.name} ${one ? "is" : "are"} no longer there`,
    one ? missing[0] : undefined,
  );
}

/** Save the project being left. A "No folder" project nobody uses closes itself. */
function leaveFront() {
  const id = frontId();
  if (id === LOOSE_ID && frontIsEmpty()) useProjects.getState().closeProject(LOOSE_ID);
  else flushWorkspace();
}

/**
 * Open the project at `rootPath` (null: files without a folder) and put it
 * in front. Resolves once its tabs are there, false when it did not come
 * to the front: its folder is gone, or a later switch won.
 */
export async function activateProject(rootPath: string | null): Promise<boolean> {
  const mine = ++request;
  const id = projectId(rootPath);
  if (id === frontId() && id === useProjects.getState().activeId) return true;
  if (rootPath && !live.has(id)) {
    // Switching to a folder that was deleted or unmounted would leave the
    // tree spinning on a directory that is not there.
    const there = await stat(rootPath).then((s) => s.isDir, () => false);
    if (mine !== request) return false;
    if (!there) {
      toast("error", "Folder not found", `${rootPath} no longer exists. Remove it from the project list if it is gone for good.`);
      return false;
    }
  }
  leaveFront();
  const project = useProjects.getState().openProject(rootPath);
  if (live.has(id)) enter(id);
  else await restore(project);
  return true;
}

/**
 * Close an open project: keep its snapshot, end its shells and drop its
 * tabs. The caller has already dealt with unsaved files. The project
 * beside it comes to the front if this one was there.
 */
export async function closeProject(id: string): Promise<void> {
  const { openIds } = useProjects.getState();
  if (!openIds.includes(id)) return;
  flushWorkspace();
  cancelRestore(id);
  if (id === frontId()) {
    const others = openIds.filter((x) => x !== id);
    const next = others[Math.min(openIds.indexOf(id), others.length - 1)];
    const project = next ? useProjects.getState().get(next) : null;
    if (project) await activateProject(project.rootPath);
    // Nothing beside it, or a neighbour whose folder is gone.
    if (id === frontId()) {
      request++;
      enter(LOOSE_ID);
    }
  }
  useDocs.getState().dropProject(id);
  useTerminal.getState().dropProject(id);
  useExplorer.getState().dropProject(id);
  useProjects.getState().closeProject(id);
  live.delete(id);
}

/** Close a project if it is open and forget it, on disk too. */
export async function removeProject(id: string): Promise<void> {
  await closeProject(id);
  useProjects.getState().removeProject(id);
  await dropRow(id);
}

/**
 * Files and shells opened with no project in front become the "No folder"
 * project, so they are listed, saved and restored like any other.
 */
function adoptLooseWork() {
  if (useProjects.getState().activeId || frontId() !== LOOSE_ID || frontIsEmpty()) return;
  live.add(LOOSE_ID);
  // Whatever a loose project of an earlier run had open stays closed.
  useProjects.getState().saveWorkspaces({ [LOOSE_ID]: { ...EMPTY_WORKSPACE, tabs: [] } });
  useProjects.getState().openProject(null);
}

/**
 * Launch: read the projects, open the ones that were open and restore the
 * one that was in front. Resolves when its tabs are there.
 */
export async function bootProjects(): Promise<void> {
  await hydrateProjects();
  markHydrated();
  const boot = await bootCheckpoint().catch(() => null);
  if (boot) {
    seedProjects(boot.projects, boot.projectId, boot.openIds);
    startCheckpointMirror(boot.label);
  }
  useDocs.subscribe(adoptLooseWork);
  useTerminal.subscribe(adoptLooseWork);
  startWorkspaceAutosave();
  const project = useProjects.getState().active();
  if (!project) return;
  restoreLayout(project.workspace);
  await restore(project);
}

/** Land every snapshot. The last thing to do before the window goes. */
export async function flushProjects(): Promise<void> {
  flushWorkspace();
  await flushCheckpoint();
}

/** Test seam: forget which projects are live. */
export function __resetProjectSession() {
  live.clear();
  request++;
}
