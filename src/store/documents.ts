/* ============================================================
   sparkBook · src/store/documents.ts
   Document store. Holds open documents, active doc, dirty,
   per-doc history (undo/redo).  Backed by zustand.

   Several projects are open at once. Documents are shared by all of
   them, one buffer per file, and each project has its own tab group:
   `order` and `active` for the project in front, `parked` for the
   rest. Switching projects swaps groups and touches no document, so
   unsaved text and undo history survive it.
   ============================================================ */
import { create } from "zustand";
import type { Document } from "@ir/types";
import { newId } from "@ir/ids";
import { readFile, readFileBase64, writeFile, writeFileBase64, saveFileDialog, copyPath } from "@bridge/commands";
import { ending, VIEWED_EXTENSIONS } from "@bridge/extensions";
import type { DialogFilter } from "@bridge/commands";
import { LOOSE_ID } from "./projectKey";
import { noteRecent } from "./recents";

export type DocMode =
  | "markdown"
  | "rich"
  | "code"
  | "html"
  | "svg"
  /** Read-only raster image surface: pan, zoom, inspect. */
  | "image"
  /** Layered raster editor over the same bytes as `image`. */
  | "imageedit"
  /** Keyframe timeline over a `.sparkanim` JSON scene. */
  | "animation"
  /** Social post composer over a `.post.md` file. */
  | "social"
  /** Shot list over a `.shots.md` file. */
  | "storyboard"
  /** Paged PDF reader. */
  | "pdf"
  /** Streamed video player. Read-only. */
  | "video"
  /** Streamed audio player. Read-only. */
  | "audio"
  /** 3D model, to look at. */
  | "model"
  /** Word document, to look at. Other office files say here what they are. */
  | "docx";

/** Modes whose `raw` holds base64-encoded bytes rather than UTF-8 text. */
export const BINARY_MODES: readonly DocMode[] = ["image", "imageedit", "pdf", "video", "audio"];

/** Modes that are read straight from disk. Their `raw` is normally empty: a
    two-hour film does not belong in a string. They are never written. */
export const STREAM_MODES: readonly DocMode[] = ["video", "audio", "model", "docx"];

export interface OpenDoc {
  id: string;
  path: string | null;          // null = unsaved buffer
  name: string;
  mode: DocMode;
  language?: string;
  ir: Document;
  /** Raw text for text modes; base64 bytes when `binary` is true. */
  raw: string;
  /** True when `raw` is base64. Set from the mode at open time and kept
      across mode switches (image ⇄ imageedit both hold the same bytes). */
  binary: boolean;
  /** What the file holds as far as we know: `raw` as last read or saved. */
  savedRaw: string;
  /** `raw` differs from `savedRaw`. */
  dirty: boolean;
  /** Another program changed the file while it had unsaved edits here. */
  conflict: boolean;
  cursor: { line: number; col: number };
  /** Scroll offset of the editor surface, in px. Persisted per project
      so a restored tab lands where it was left. */
  scrollTop: number;
}

const VIEWED = ending(...VIEWED_EXTENSIONS);

/** True when documents in `mode` are stored as base64 bytes. */
export function isBinaryMode(mode: DocMode): boolean {
  return BINARY_MODES.includes(mode);
}

/** The text surfaces any text document can be shown in. */
export const TEXT_MODES: readonly DocMode[] = ["markdown", "rich", "code", "html", "svg"];

/** An SVG document: `<svg>` is the first thing in it that is not a prolog. */
const SVG_ROOT = /^\s*(?:<\?xml[^>]*>\s*|<!DOCTYPE[^>]*>\s*|<!--(?:(?!-->)[\s\S])*-->\s*)*<svg[\s>]/i;

/**
 * The modes `doc` can switch to, its current one included, in cycle
 * order. Binary documents only move between surfaces built for their
 * bytes: a PDF used to cycle into the image viewer, because both are
 * "binary". An animation can also be read as its JSON source, and only a
 * document that is an SVG can go to the SVG editor.
 */
export function switchableModes(doc: Pick<OpenDoc, "mode" | "binary" | "raw" | "name">): DocMode[] {
  if (isStreamMode(doc.mode) || doc.mode === "pdf") return [doc.mode];
  if (doc.binary) return VIEWED.test(doc.name) ? ["image"] : ["image", "imageedit"];
  if (doc.mode === "animation" || /\.(sparkanim|anim\.json)$/i.test(doc.name)) return ["animation", "code"];
  // Rich text is left out: it does not keep front matter.
  if (/\.post\.md$/i.test(doc.name)) return ["social", "markdown", "code"];
  if (/\.shots\.md$/i.test(doc.name)) return ["storyboard", "markdown", "code"];
  return TEXT_MODES.filter((m) => m !== "svg" || doc.mode === "svg" || SVG_ROOT.test(doc.raw));
}

/** The surfaces made for what the document holds. A text file can be put in
    others by command, but offering rich text for source code helps nobody. */
export function viewsOf(doc: Pick<OpenDoc, "mode" | "binary" | "raw" | "name">): DocMode[] {
  const fits = switchableModes(doc);
  const kind = /\.(md|markdown|mdx|mdown)$/i.test(doc.name) ? ["markdown", "rich", "social", "storyboard"]
    : /\.html?$/i.test(doc.name) ? ["html"]
    : /\.svg$/i.test(doc.name) ? ["svg"]
    : doc.binary || fits.includes("animation") ? fits
    : [];
  return fits.filter((m) => m === "code" || m === doc.mode || kind.includes(m));
}

/** True when documents in `mode` stream from their path and are read-only. */
export function isStreamMode(mode: DocMode): boolean {
  return STREAM_MODES.includes(mode);
}

/**
 * Return the basename of a path. Accepts both POSIX ("/") and Windows ("\\")
 * separators.  Trailing separators are ignored, so "a/b/" yields "b".
 * Empty input returns "".
 */
export function basename(path: string): string {
  if (!path) return "";
  const trimmed = path.replace(/[\\/]+$/, "");
  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return idx < 0 ? trimmed : trimmed.slice(idx + 1);
}

export type SaveResult =
  | { ok: true; path: string }
  /** `conflict`: another program changed the file, so nothing was written. */
  | { ok: false; reason: "no-active-doc" | "no-path" | "cancelled" | "conflict" | "error"; error?: unknown };

/** One project's tabs. */
export interface TabGroup {
  order: string[];
  active: string | null;
}

/** A closed tab, with what it takes to open it where it was. */
export interface ClosedTab extends Pick<OpenDoc, "mode" | "cursor" | "scrollTop"> {
  project: string;
  path: string;
}
const MAX_CLOSED = 30;

interface State extends TabGroup {
  /** Every open document, whichever projects show it. */
  docs: Record<string, OpenDoc>;
  /** The project in front: the one `order` and `active` belong to. */
  project: string;
  /** The tabs of every other open project, by project id. */
  parked: Record<string, TabGroup>;
  /** Tabs closed since launch, oldest first. */
  closed: ClosedTab[];
  history: Record<string, { past: Snapshot[]; future: Snapshot[]; run?: Run }>;
}
interface Snapshot { ir: Document; raw: string }

/** The changes that the last undo step may still take in. */
interface Run { name: string; at: number }
/** A pause this long ends a run. */
const RUN_PAUSE = 1000;

/** Characters one document's undo history may hold. A step is a whole copy. */
const HISTORY_ROOM = 20_000_000;

/** `past` with `doc` as it stands, less the oldest steps that do not fit. */
function remember(past: Snapshot[], doc: Snapshot): Snapshot[] {
  const steps = [...past, { ir: doc.ir, raw: doc.raw }].slice(-100);
  let room = HISTORY_ROOM;
  let from = steps.length - 1;
  room -= steps[from].raw.length;
  while (from > 0 && steps[from - 1].raw.length <= room) room -= steps[--from].raw.length;
  return steps.slice(from);
}

/** What `open` needs to know about a document. */
export type DocInit = Partial<OpenDoc> & { name: string };

/** Unsaved text that a crash left behind, and where its tab was. */
export type RecoveredDoc = Pick<OpenDoc, "path" | "name" | "mode" | "language" | "binary" | "raw" | "savedRaw" | "cursor" | "scrollTop"> & {
  index: number;
  active: boolean;
};

interface Actions {
  /** Open a document in a tab and focus it, in the project in front or
      in `project`. A path that is already open gives that document. */
  open: (init: DocInit, project?: string) => string;
  /** Put a project's saved tabs back in front of any it has gained since
      the restore began. A tab the user opened meanwhile keeps focus. With
      no `activePath` none of them is in front. */
  restoreTabs: (project: string, tabs: DocInit[], activePath: string | null) => void;
  /** Put unsaved text back into `project`, as a change that can be undone.
      Text its file has moved on from is a conflict, and a document that
      has other unsaved text by now keeps it: the older goes in a tab of
      its own. Gives the document. */
  recover: (project: string, draft: RecoveredDoc) => string;
  /** Close a tab of the project in front. The document goes with its last tab. */
  close: (id: string) => void;
  /** Take back the tab closed last in the project in front. */
  takeClosed: () => ClosedTab | undefined;
  /** Focus a document in the project in front, giving it a tab if it has none. */
  setActive: (id: string) => void;
  /** Show the project's own page, over its tabs. */
  showHome: () => void;
  /** Move a tab of the project in front to another place in the strip. */
  moveTab: (id: string, to: number) => void;
  /** Bring another project's tabs to the front. */
  enterProject: (project: string) => void;
  /** Forget a project's tabs, and the documents only it was showing. */
  dropProject: (project: string) => void;
  setMode: (id: string, mode: DocMode) => void;
  /** Change the text, as one undo step. Changes in a row with the same `run`,
      each soon after the last, are one step in all: a number being typed, a
      colour being dragged, an arrow key held down. */
  setRaw:  (id: string, raw: string, run?: string) => void;
  setIr:   (id: string, ir: Document) => void;
  setCursor: (id: string, c: { line: number; col: number }) => void;
  setScroll: (id: string, scrollTop: number) => void;
  markClean: (id: string) => void;
  undo: (id: string) => void;
  redo: (id: string) => void;
  setName: (id: string, name: string) => void;
  setPath: (id: string, path: string) => void;
  /** Write a document to its file. Refuses when another program has
      changed the file since it was read, unless told to `overwrite`. */
  saveDocument: (id: string, opts?: { overwrite?: boolean }) => Promise<SaveResult>;
  /** Replace the text with what the file holds. Rejects if it cannot be read. */
  revert: (id: string) => Promise<void>;
  /** Compare documents with their files: take in a change to one with no
      unsaved edits, and flag it as a conflict on one that has some. */
  checkDisk: (ids: string[]) => Promise<void>;
  saveDocumentAs: (
    id: string,
    /** `name` is suggested in place of the document's own. */
    opts?: { name?: string; filters?: DialogFilter[] }
  ) => Promise<SaveResult>;
  /** Save every unsaved document, or the unsaved ones among `ids`. */
  saveAllDirty: (ids?: string[]) => Promise<{
    saved: string[];
    cancelled: boolean;
    errors: Array<{ id: string; error: unknown }>;
  }>;
}

const NO_TABS: TabGroup = { order: [], active: null };

type Tabs = Pick<State, "order" | "active" | "project" | "parked">;

/** The tabs of `project`, in front or parked. */
export function groupOf(s: Tabs, project: string): TabGroup {
  return project === s.project ? { order: s.order, active: s.active } : s.parked[project] ?? NO_TABS;
}

/** The state change that gives `project` the tabs in `group`. */
function withGroup(s: Tabs, project: string, group: TabGroup): Partial<State> {
  return project === s.project ? group : { parked: { ...s.parked, [project]: group } };
}

function withTab(group: TabGroup, id: string): TabGroup {
  return { order: group.order.includes(id) ? group.order : [...group.order, id], active: id };
}

/** Ids shown by any project other than `project`. */
function shownElsewhere(s: Tabs, project: string): Set<string> {
  const groups = [...Object.entries(s.parked), [s.project, s] as const];
  return new Set(groups.flatMap(([id, g]) => (id === project ? [] : g.order)));
}

/** The documents that would go if `project` were closed. */
export function docsOnlyIn(s: Tabs & Pick<State, "docs">, project: string): OpenDoc[] {
  const elsewhere = shownElsewhere(s, project);
  return groupOf(s, project).order.filter((id) => !elsewhere.has(id)).map((id) => s.docs[id]);
}

function without<T>(map: Record<string, T>, ids: Iterable<string>): Record<string, T> {
  const next = { ...map };
  for (const id of ids) delete next[id];
  return next;
}

/** Editors hand over text a moment after it is typed. Make them do it now,
    before anything asks what is unsaved. They answer synchronously. */
export function flushSurfaces(id?: string): boolean {
  return window.dispatchEvent(new CustomEvent("spark:surface:flush", { cancelable: true, detail: { id } }));
}

const readDisk = (doc: OpenDoc) => (doc.binary ? readFileBase64 : readFile)(doc.path as string);

/** Saves begun and ended per document, so odd means one is under way. A
    disk check that overlaps a save has read a file that no longer counts. */
const writes = new Map<string, number>();
const countWrite = (id: string) => writes.set(id, (writes.get(id) ?? 0) + 1);

/** The last save of each document that has one under way. */
const saving = new Map<string, Promise<unknown>>();
/** The last rename or move of files. */
let moving: Promise<unknown> = Promise.resolve();

/** Run `write`, which saves `id`, after whatever began before it: a save of
    the same document would look like another program's change, and a file
    on the move would be written where it no longer is. */
async function inTurn<T>(id: string, write: () => Promise<T>): Promise<T> {
  const before = [saving.get(id), moving];
  const run = Promise.all(before).then(write);
  const over = run.catch(() => {});
  saving.set(id, over);
  try {
    return await run;
  } finally {
    if (saving.get(id) === over) saving.delete(id);
  }
}

/** `path` after what is at `from` went to `to`, or null if it is not under it. */
function movedPath(path: string | null, from: string, to: string): string | null {
  if (path === from) return to;
  return path?.startsWith(from) && /[\\/]/.test(path[from.length]) ? to + path.slice(from.length) : null;
}

/** Move files with `move`, once no save is under way, and point every open
    and closed tab at or under `from` to its new place. */
export function moveFiles(from: string, to: string, move: () => Promise<unknown>): Promise<void> {
  const run = Promise.all([...saving.values(), moving]).then(move).then(() => useDocs.setState((s) => {
    const docs = { ...s.docs };
    for (const doc of Object.values(s.docs)) {
      const path = movedPath(doc.path, from, to);
      if (path) docs[doc.id] = { ...doc, path, name: basename(path) };
    }
    return { docs, closed: s.closed.map((t) => ({ ...t, path: movedPath(t.path, from, to) ?? t.path })) };
  }));
  moving = run.catch(() => {});
  return run;
}

/** Why the file of a document could not be read: there is none, what it
    holds is no longer text we can show, or something else. */
function whyUnread(error: unknown): "gone" | "unreadable" | "other" {
  const kind = (error as { kind?: string } | null)?.kind;
  if (kind === "NotFound") return "gone";
  return kind === "NotUtf8" || kind === "InvalidPath" ? "unreadable" : "other";
}

function createDoc(init: DocInit): OpenDoc {
  const raw = init.raw ?? "";
  return {
    id: newId("doc"),
    path: init.path ?? null,
    name: init.name,
    mode: init.mode ?? "markdown",
    language: init.language,
    ir: init.ir ?? { version: 1, blocks: [] },
    raw,
    binary: init.binary ?? isBinaryMode(init.mode ?? "markdown"),
    savedRaw: raw,
    dirty: false,
    conflict: false,
    cursor: init.cursor ?? { line: 1, col: 1 },
    scrollTop: init.scrollTop ?? 0,
  };
}

function findByPath(docs: Record<string, OpenDoc>, path: string | null | undefined): OpenDoc | undefined {
  return path ? Object.values(docs).find((d) => d.path === path) : undefined;
}

export const useDocs = create<State & Actions>((set, get) => {
/** The file now holds `text`. The document is clean if it still says that. */
const settle = (id: string, text: string) => set((s) => {
  const doc = s.docs[id];
  if (!doc) return s;
  return { docs: { ...s.docs, [id]: { ...doc, savedRaw: text, dirty: doc.raw !== text, conflict: false } } };
});

const flagConflict = (id: string) => set((s) => (
  s.docs[id] ? { docs: { ...s.docs, [id]: { ...s.docs[id], conflict: true } } } : s
));

/** The document goes on at `path`, after Save As in `project`. Another
    project that shows it keeps the file it was, as last saved. */
const relocate = (id: string, path: string, project: string) => set((s) => {
  const doc = s.docs[id];
  if (!doc) return s;
  const docs = { ...s.docs, [id]: { ...doc, path, name: basename(path) } };
  if (!doc.path || doc.path === path || !shownElsewhere(s, project).has(id)) return { docs };
  const rest = { ...doc, id: newId("doc"), raw: doc.savedRaw, dirty: false, conflict: false };
  const swap = (from: string, g: TabGroup): TabGroup => (from === project ? g : {
    order: g.order.map((x) => (x === id ? rest.id : x)),
    active: g.active === id ? rest.id : g.active,
  });
  return {
    docs: { ...docs, [rest.id]: rest },
    history: { ...s.history, [rest.id]: { past: [], future: [] } },
    ...swap(s.project, { order: s.order, active: s.active }),
    parked: Object.fromEntries(Object.entries(s.parked).map(([key, g]) => [key, swap(key, g)])),
  };
});

/** Take the file's text into the document. The text it replaces can be undone to. */
const adopt = (id: string, text: string) => {
  get().setRaw(id, text);
  settle(id, text);
};

return {
  docs: {}, order: [], active: null,
  project: LOOSE_ID, parked: {}, closed: [],
  history: {},

  open: (init, project) => {
    const s = get();
    const target = project ?? s.project;
    // Two tabs of one file would hold two buffers, and saving either
    // would overwrite the other. Checked here, where the tab is made, so
    // no caller can race past it while reading the file.
    const known = findByPath(s.docs, init.path);
    const doc = known ?? createDoc(init);
    set({
      ...(known ? {} : {
        docs: { ...s.docs, [doc.id]: doc },
        history: { ...s.history, [doc.id]: { past: [], future: [] } },
      }),
      ...withGroup(s, target, withTab(groupOf(s, target), doc.id)),
    });
    return doc.id;
  },

  restoreTabs: (project, tabs, activePath) => set((s) => {
    const docs = { ...s.docs };
    const history = { ...s.history };
    const restored: string[] = [];
    let active: string | null = null;
    for (const init of tabs) {
      const known = findByPath(docs, init.path);
      const doc = known ?? createDoc(init);
      if (!known) {
        docs[doc.id] = doc;
        history[doc.id] = { past: [], future: [] };
      }
      if (!restored.includes(doc.id)) restored.push(doc.id);
      if (doc.path === activePath) active = doc.id;
    }
    const now = groupOf(s, project);
    return {
      docs,
      history,
      ...withGroup(s, project, {
        order: [...restored, ...now.order.filter((id) => !restored.includes(id))],
        active: now.active ?? (activePath === null ? null : active ?? restored[0] ?? null),
      }),
    };
  }),

  recover: (project, { index, active, ...draft }) => {
    const s = get();
    const open = findByPath(s.docs, draft.path);
    const apart = open !== undefined && open.dirty && open.raw !== draft.raw;
    const base = open && !apart ? open : createDoc({
      ...draft,
      raw: apart ? "" : draft.savedRaw,
      ...(apart && { path: null, name: draft.name.replace(/(\.[^.]*)?$/, " (recovered)$1") }),
    });
    const savedRaw = apart ? "" : draft.savedRaw;
    // The file says what the draft does: it was saved after all.
    const doc: OpenDoc = base.savedRaw === draft.raw || base.raw === draft.raw ? base : {
      ...base, raw: draft.raw, savedRaw, dirty: draft.raw !== savedRaw, conflict: base.savedRaw !== savedRaw,
    };
    const past = s.history[doc.id]?.past ?? [];
    const group = groupOf(s, project);
    const order = group.order.includes(doc.id) ? group.order : [...group.order.slice(0, index), doc.id, ...group.order.slice(index)];
    set({
      docs: { ...s.docs, [doc.id]: doc },
      history: { ...s.history, [doc.id]: { past: doc === base ? past : remember(past, base), future: [] } },
      ...withGroup(s, project, { order, active: active ? doc.id : group.active ?? doc.id }),
    });
    return doc.id;
  },

  close: (id) => set((s) => {
    if (!s.docs[id]) return s;
    const closedIndex = s.order.indexOf(id);
    const order = s.order.filter((x) => x !== id);
    // Focus the neighbour, the way every tabbed editor does. Jumping to
    // the last tab loses the user's place when they close a middle tab.
    const active =
      s.active === id ? (order[Math.min(closedIndex, order.length - 1)] ?? null) : s.active;
    const { path, mode, cursor, scrollTop } = s.docs[id];
    const closed = path ? [...s.closed, { project: s.project, path, mode, cursor, scrollTop }].slice(-MAX_CLOSED) : s.closed;
    if (shownElsewhere(s, s.project).has(id)) return { order, active, closed };
    return { docs: without(s.docs, [id]), history: without(s.history, [id]), order, active, closed };
  }),

  takeClosed: () => {
    const { closed, project } = get();
    const last = closed.filter((t) => t.project === project).pop();
    if (last) set({ closed: closed.filter((t) => t !== last) });
    return last;
  },

  setActive: (id) => set((s) => (s.docs[id] ? withTab(s, id) : s)),

  showHome: () => set({ active: null }),

  moveTab: (id, to) => set((s) => {
    if (!s.order.includes(id)) return s;
    const order = s.order.filter((x) => x !== id);
    order.splice(Math.max(0, to), 0, id);
    return { order };
  }),

  enterProject: (project) => set((s) => {
    if (project === s.project) return s;
    return {
      project,
      ...groupOf(s, project),
      parked: without({ ...s.parked, [s.project]: { order: s.order, active: s.active } }, [project]),
    };
  }),

  dropProject: (project) => set((s) => {
    const gone = docsOnlyIn(s, project).map((d) => d.id);
    return {
      docs: without(s.docs, gone),
      history: without(s.history, gone),
      ...(project === s.project ? NO_TABS : { parked: without(s.parked, [project]) }),
    };
  }),

  /* Switching between a binary and a text mode would reinterpret base64
     bytes as source text (and back), so the two families are kept apart.
     image ⇄ imageedit and every text-mode pair stay free. A streamed
     document usually holds no bytes at all, so it cannot become an image
     or a PDF either. */
  setMode: (id, mode) => set((s) => {
    const doc = s.docs[id];
    if (!doc || doc.mode === mode) return s;
    if (!switchableModes(doc).includes(mode)) return s;
    return { docs: { ...s.docs, [id]: { ...doc, mode } } };
  }),

  setRaw: (id, raw, run) => {
    const before = get().docs[id];
    if (!before || before.raw === raw) return;
    set((s) => {
      // Re-check inside the updater: the doc can be closed between the
      // read above and this commit (an editor's debounced onChange racing
      // a tab close).
      const current = s.docs[id];
      if (!current) return s;
      const was = s.history[id] ?? { past: [], future: [] };
      const goesOn = run !== undefined && was.run?.name === run && Date.now() - was.run.at < RUN_PAUSE;
      return {
        docs: { ...s.docs, [id]: { ...current, raw, dirty: raw !== current.savedRaw } },
        history: {
          ...s.history,
          [id]: {
            past: goesOn ? was.past : remember(was.past, current),
            future: [],
            ...(run !== undefined && { run: { name: run, at: Date.now() } }),
          },
        },
      };
    });
  },

  setIr: (id, ir) => {
    if (!get().docs[id]) return;
    set((s) => {
      const current = s.docs[id];
      if (!current) return s;
      const past = s.history[id]?.past ?? [];
      return {
        docs: { ...s.docs, [id]: { ...current, ir, dirty: true } },
        history: {
          ...s.history,
          [id]: { past: remember(past, current), future: [] },
        },
      };
    });
  },

  setCursor: (id, c) => set((s) => (
    s.docs[id] ? { docs: { ...s.docs, [id]: { ...s.docs[id], cursor: c } } } : s
  )),

  // Scroll is not part of the undo snapshot and never marks the doc
  // dirty: it is view state, restored on the next launch.
  setScroll: (id, scrollTop) => set((s) => {
    const doc = s.docs[id];
    if (!doc || doc.scrollTop === scrollTop) return s;
    return { docs: { ...s.docs, [id]: { ...doc, scrollTop } } };
  }),

  markClean: (id) => settle(id, get().docs[id]?.raw ?? ""),

  undo: (id) => set((s) => {
    const h = s.history[id];
    if (!h || !h.past.length) return s;
    const prev = h.past[h.past.length - 1];
    const cur = s.docs[id];
    return {
      docs: { ...s.docs, [id]: { ...cur, ir: prev.ir, raw: prev.raw, dirty: prev.raw !== cur.savedRaw } },
      history: { ...s.history, [id]: { past: h.past.slice(0, -1), future: [{ ir: cur.ir, raw: cur.raw }, ...h.future] } },
    };
  }),

  redo: (id) => set((s) => {
    const h = s.history[id];
    if (!h || !h.future.length) return s;
    const next = h.future[0];
    const cur = s.docs[id];
    return {
      docs: { ...s.docs, [id]: { ...cur, ir: next.ir, raw: next.raw, dirty: next.raw !== cur.savedRaw } },
      history: { ...s.history, [id]: { past: [...h.past, { ir: cur.ir, raw: cur.raw }], future: h.future.slice(1) } },
    };
  }),

  setName: (id, name) => set((s) => (
    s.docs[id] ? { docs: { ...s.docs, [id]: { ...s.docs[id], name } } } : s
  )),
  setPath: (id, path) => set((s) => (
    s.docs[id] ? { docs: { ...s.docs, [id]: { ...s.docs[id], path } } } : s
  )),

  saveDocument: (id, opts) => inTurn(id, async () => {
    const complete = flushSurfaces(id);
    const doc = get().docs[id];
    if (!doc) return { ok: false, reason: "no-active-doc" };
    if (doc.path == null) return { ok: false, reason: "no-path" };
    const path = doc.path;
    if (!complete) {
      return { ok: false, reason: "error", error: new Error(`${basename(path)} is a type that cannot hold these edits. Use Save As to keep them in another type.`) };
    }
    // The file on disk is the whole document and `raw` is usually empty:
    // writing it would truncate the media file to zero bytes.
    if (isStreamMode(doc.mode)) return { ok: true, path };
    const written = doc.raw;
    countWrite(id);
    try {
      if (!opts?.overwrite) {
        const onDisk = await readDisk(doc).catch((e) => {
          const why = whyUnread(e);
          if (why === "other") throw e;
          return why === "gone" ? written : null;
        });
        if (onDisk !== written && onDisk !== doc.savedRaw) {
          flagConflict(id);
          return { ok: false, reason: "conflict" };
        }
      }
      await (doc.binary ? writeFileBase64(path, written) : writeFile(path, written));
      settle(id, written);
      await noteRecent(path);
      return { ok: true, path };
    } catch (error) {
      return { ok: false, reason: "error", error };
    } finally {
      countWrite(id);
    }
  }),

  revert: async (id) => {
    const doc = get().docs[id];
    if (!doc?.path || isStreamMode(doc.mode)) return;
    adopt(id, await readDisk(doc));
  },

  checkDisk: async (ids) => {
    await Promise.all(ids.map(async (id) => {
      const doc = get().docs[id];
      const saves = writes.get(id) ?? 0;
      if (!doc?.path || isStreamMode(doc.mode) || saves % 2) return;
      let onDisk: string;
      try {
        onDisk = await readDisk(doc);
      } catch (e) {
        // Deleted: the text stays here, and saving puts the file back.
        if (whyUnread(e) === "unreadable" && get().docs[id]?.path === doc.path) flagConflict(id);
        return;
      }
      const complete = flushSurfaces(id);
      const now = get().docs[id];
      if (!now || now.path !== doc.path || (writes.get(id) ?? 0) !== saves) return;
      if (onDisk === now.savedRaw || onDisk === now.raw) {
        if (now.conflict || onDisk !== now.savedRaw) settle(id, onDisk);
        if (!complete) set((s) => ({ docs: { ...s.docs, [id]: { ...s.docs[id], dirty: true } } }));
      } else if (now.dirty) {
        set((s) => ({ docs: { ...s.docs, [id]: { ...now, conflict: true } } }));
      } else {
        adopt(id, onDisk);
      }
    }));
  },

  saveDocumentAs: async (id, opts) => {
    const { docs, project } = get();
    const doc = docs[id];
    if (!doc) return { ok: false, reason: "no-active-doc" };
    // Beside the file, or in the project's folder if it was never saved.
    const name = opts?.name ?? doc.name;
    const folder = doc.path ? doc.path.slice(0, -basename(doc.path).length) : project === LOOSE_ID ? "" : `${project.replace(/\/$/, "")}/`;
    const path = await saveFileDialog({
      defaultPath: folder + name,
      filters: opts?.filters,
    });
    if (path == null || path === "") return { ok: false, reason: "cancelled" };
    if (findByPath(get().docs, path) && path !== doc.path) {
      return { ok: false, reason: "error", error: new Error(`${basename(path)} is open in another tab. Close that tab first, or pick another name.`) };
    }
    flushSurfaces(id);
    // A streamed document has no buffer to write, so Save As is a copy.
    if (isStreamMode(doc.mode)) {
      if (doc.path == null) return { ok: false, reason: "no-path" };
      try {
        if (path !== doc.path) await copyPath(doc.path, path);
        relocate(id, path, project);
        await noteRecent(path);
        return { ok: true, path };
      } catch (error) {
        // The host copy never overwrites, even when the dialog asked.
        const exists = (error as { kind?: string } | null)?.kind === "AlreadyExists";
        return {
          ok: false, reason: "error",
          error: exists ? new Error("A file already exists there. Save the copy under a new name.") : error,
        };
      }
    }
    // Read the buffer *after* the dialog resolves: the user may have kept
    // typing while it was open, and `doc` above is a pre-dialog snapshot.
    return inTurn(id, async () => {
      const written = get().docs[id]?.raw ?? doc.raw;
      countWrite(id);
      try {
        await (doc.binary ? writeFileBase64(path, written) : writeFile(path, written));
        relocate(id, path, project);
        settle(id, written);
        await noteRecent(path);
        return { ok: true, path };
      } catch (error) {
        return { ok: false, reason: "error", error };
      } finally {
        countWrite(id);
      }
    });
  },

  saveAllDirty: async (ids) => {
    const saved: string[] = [];
    const errors: Array<{ id: string; error: unknown }> = [];
    let cancelled = false;
    const dirtyIds = Object.values(get().docs)
      .filter((d) => d.dirty && (!ids || ids.includes(d.id)))
      .map((d) => d.id);
    for (const id of dirtyIds) {
      if (cancelled) break;
      let result = await get().saveDocument(id);
      if (!result.ok && result.reason === "no-path") {
        result = await get().saveDocumentAs(id);
      }
      if (result.ok) {
        saved.push(result.path);
      } else if (result.reason === "cancelled") {
        cancelled = true;
      } else if (result.reason === "conflict") {
        errors.push({ id, error: new Error(`${get().docs[id]?.name} was changed by another program. Open it to choose which version to keep.`) });
      } else if (result.reason === "error") {
        errors.push({ id, error: result.error });
      }
    }
    return { saved, cancelled, errors };
  },
};
});

/* helpers */
export const activeDoc = () => {
  const s = useDocs.getState();
  return s.active ? s.docs[s.active] : null;
};
