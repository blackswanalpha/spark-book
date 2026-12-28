/* ============================================================
   sparkBook · src/shell/drafts.ts

   Unsaved text does not live in memory alone. A moment after a change,
   every unsaved document is written to a draft, and the draft
   goes when the document is saved or let go. What is left at launch was
   lost by a crash, and comes back in the tab it was in, still unsaved.

   A project fills its tabs when it is first visited, so its drafts wait
   until then.
   ============================================================ */
import { draftRemove, draftSave, draftsLoad } from "@bridge/drafts";
import { groupOf, useDocs, type OpenDoc, type RecoveredDoc } from "@store/documents";
import { newId } from "@ir/ids";

interface Draft extends RecoveredDoc {
  id: string;
  /** The projects that show it. */
  projects: string[];
}

/** Left by the last run, for projects that have not been visited yet. */
let waiting: Draft[] = [];

/** What was last written for each document. No id: it was let go as it is. */
const kept = new Map<string, { id: string | null; raw: string | null; place: string }>();

/** Writes go out one after the other, so a draft cannot outlive its removal. */
let queue: Promise<void> = Promise.resolve();
const enqueue = (job: () => Promise<void>, failed?: () => void) => {
  queue = queue.then(job).catch((e) => {
    console.warn("draft:", e);
    failed?.();
  });
};

const PAUSE = 800;
/** Past this many characters a draft takes long enough to feel while typing. */
const LARGE = 1_000_000;
const LARGE_PAUSE = 5000;

const projectsOf = (id: string): string[] => {
  const s = useDocs.getState();
  return [s.project, ...Object.keys(s.parked)].filter((p) => groupOf(s, p).order.includes(id));
};

function write(doc: OpenDoc) {
  const projects = projectsOf(doc.id);
  const place = [doc.path ?? doc.name, ...projects].join("\n");
  const was = kept.get(doc.id);
  if (was?.raw === doc.raw && (was.place === place || !was.id)) return;
  const id = was?.id ?? `${newId("draft")}-${Date.now().toString(36)}`;
  const now = { id, raw: doc.raw as string | null, place };
  kept.set(doc.id, now);
  const group = groupOf(useDocs.getState(), projects[0] ?? "");
  const draft: Draft = {
    id, projects,
    path: doc.path, name: doc.name, mode: doc.mode, language: doc.language, binary: doc.binary,
    raw: doc.raw, savedRaw: doc.savedRaw, cursor: doc.cursor, scrollTop: doc.scrollTop,
    index: group.order.indexOf(doc.id), active: group.active === doc.id,
  };
  // One that could not be written is written again after the next change.
  enqueue(() => draftSave(id, JSON.stringify(draft)), () => { now.raw = null; });
}

let timer: ReturnType<typeof setTimeout> | undefined;

/** Bring the drafts up to date now. */
export function syncDrafts() {
  clearTimeout(timer);
  timer = undefined;
  const { docs } = useDocs.getState();
  for (const doc of Object.values(docs)) if (unsaved(doc)) write(doc);
  for (const [docId, { id }] of kept) {
    if (docs[docId] && unsaved(docs[docId])) continue;
    kept.delete(docId);
    if (id) enqueue(() => draftRemove(id));
  }
}

const unsaved = (doc: OpenDoc) => doc.dirty && doc.raw !== doc.savedRaw;

function schedule() {
  if (timer) return;
  const dirty = Object.values(useDocs.getState().docs).filter(unsaved);
  if (dirty.length === 0 && kept.size === 0) return;
  timer = setTimeout(syncDrafts, dirty.some((d) => d.raw.length > LARGE) ? LARGE_PAUSE : PAUSE);
}

function parse(text: string): Draft[] {
  try {
    const d = JSON.parse(text) as Draft;
    return typeof d.id === "string" && typeof d.raw === "string" && typeof d.name === "string" && Array.isArray(d.projects)
      ? [d] : [];
  } catch {
    return [];
  }
}

/** Read what the last run left, and keep drafts from here on. */
export async function startDrafts(): Promise<void> {
  waiting = (await draftsLoad().catch(() => [])).flatMap(parse);
  useDocs.subscribe(schedule);
  window.addEventListener("blur", () => { if (timer) syncDrafts(); });
}

/** Drafts whose project is not open go to `project` instead. */
export function claimOrphans(openIds: string[], project: string) {
  waiting = waiting.map((d) => (d.projects.some((p) => openIds.includes(p)) ? d : { ...d, projects: [project] }));
}

/** Put the drafts of `project` back in its tabs. `focus` lets the one that
    was in front come to the front. Gives their documents. */
export function landDrafts(project: string, focus: boolean): OpenDoc[] {
  const mine = waiting.filter((d) => d.projects.includes(project)).sort((a, b) => a.index - b.index);
  waiting = waiting.filter((d) => !mine.includes(d));
  const back = mine.flatMap((draft) => {
    const docId = useDocs.getState().recover(project, { ...draft, active: draft.active && focus });
    const doc = docId ? useDocs.getState().docs[docId] : undefined;
    // It was saved after all.
    if (!doc || !unsaved(doc)) { enqueue(() => draftRemove(draft.id)); return []; }
    kept.set(doc.id, { id: draft.id, raw: null, place: "" });
    return [doc];
  });
  if (back.length > 0) void useDocs.getState().checkDisk(back.map((d) => d.id));
  return back;
}

/** Forget the text that is unsaved now: the user let it go. */
export async function dropDrafts(): Promise<void> {
  syncDrafts();
  const { docs } = useDocs.getState();
  for (const [docId, was] of kept) {
    const { id } = was;
    if (id) enqueue(() => draftRemove(id));
    kept.set(docId, { id: null, raw: docs[docId].raw, place: "" });
  }
  await queue;
}

/** Test seam: as if the app had just been started. */
export function __resetDrafts() {
  clearTimeout(timer);
  timer = undefined;
  waiting = [];
  kept.clear();
}
