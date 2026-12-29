/* ============================================================
   sparkBook · src/editor/ImageEditor/session.ts
   What the raster editor knows about a document that the document
   itself cannot hold: its layers, their history and the selection.

   `doc.raw` is one flat picture, so this lives beside it, by document
   id, and outlasts the surface. A tab or project switch unmounts the
   editor, and coming back must not cost the user their layers. For the
   same reason the hand-over to the document lives here: a background
   tab can be saved too.
   ============================================================ */
import { useDocs } from "@store/documents";
import { imageMime } from "@bridge/commands";
import { save } from "@shell/save";
import { encodeAside, encodeImage, writableMime } from "./output";
import type { ImageDoc, Rect, Step } from "./model";

export interface ImageSession {
  image: ImageDoc;
  activeId: string | null;
  selection: Rect | null;
  past: Step[];
  future: Step[];
  /** The change being made little by little, such as with a slider. All of
      it is one step to undo. */
  run?: string;
  /** In percent, for the types that have one. */
  quality: number;
  /** `doc.raw` as this editor last read or wrote it. Any other value was
      put there by someone else, and these layers no longer apply. */
  raw: string;
  /** The type of `raw`. */
  mime: string;
  /** The layers hold edits that `raw` does not. */
  pending: boolean;
  timer?: number;
  /** Gives up on the file that is being written. */
  stop?: () => void;
}

/** Long enough to sit out a run of strokes. Encoding a large image is slow. */
const SYNC_MS = 450;

const sessions = new Map<string, ImageSession>();

/** The file each picture was read from, or was last written as. A picture is
    never changed, so this stays true of it, and undo gives back that very
    file. Writing it again would take time, and quality from a JPEG. */
const files = new WeakMap<ImageDoc, { raw: string; mime: string; quality: number }>();

/** Tell that `next` looks the same as `image`, as after a layer was renamed. */
export function looksLike(next: ImageDoc, image: ImageDoc) {
  const file = files.get(image);
  if (file) files.set(next, file);
}

/** Forget the timer and the file under way: something newer replaces them. */
function halt(session: ImageSession | undefined) {
  window.clearTimeout(session?.timer);
  session?.stop?.();
  if (session) session.timer = session.stop = undefined;
}

function drop(docId: string) {
  halt(sessions.get(docId));
  sessions.delete(docId);
}

/** The session for `docId`, if its layers still belong to `raw`. */
export function sessionFor(docId: string, raw: string): ImageSession | null {
  const kept = sessions.get(docId);
  return kept?.raw === raw ? kept : null;
}

export function startSession(docId: string, image: ImageDoc, raw: string, fileName: string): ImageSession {
  drop(docId);
  const session: ImageSession = {
    image,
    activeId: image.layers.at(-1)?.id ?? null,
    selection: null,
    past: [],
    future: [],
    quality: 92,
    raw,
    mime: imageMime(fileName),
    pending: false,
  };
  sessions.set(docId, session);
  if (raw) files.set(image, { raw, mime: session.mime, quality: session.quality });
  return session;
}

function setDirty(docId: string, dirty: boolean) {
  useDocs.setState((s) => {
    const cur = s.docs[docId];
    return cur && cur.dirty !== dirty ? { docs: { ...s.docs, [docId]: { ...cur, dirty } } } : s;
  });
}

/** Say there is something to save, before it has been encoded. */
export function markEdited(docId: string) {
  const session = sessions.get(docId);
  if (session) session.pending = true;
  setDirty(docId, true);
}

/** Take `raw` for what the layers of `session` come to. */
function hand(docId: string, session: ImageSession, raw: string, mime: string) {
  files.set(session.image, { raw, mime, quality: session.quality });
  Object.assign(session, { raw, mime, pending: false });
  const savedRaw = useDocs.getState().docs[docId]?.savedRaw;
  useDocs.getState().setRaw(docId, raw);
  // `setRaw` leaves a document alone when it already holds this picture.
  setDirty(docId, raw !== savedRaw);
}

/** What there is to commit, and as what type. `mime` is null for one that
    cannot be written, and `raw` is there when no writing is needed. */
function due(docId: string): { session: ImageSession; mime: string | null; raw?: string } | null {
  const doc = useDocs.getState().docs[docId];
  const session = doc && sessionFor(docId, doc.raw);
  if (!session) return null;
  const name = doc.path ?? doc.name;
  const mime = writableMime(name);
  const file = files.get(session.image);
  const same = file && file.mime === (mime ?? imageMime(name)) && file.quality === session.quality;
  return { session, mime, raw: same ? file.raw : undefined };
}

/** Put the flattened layers into the document, as the type its name says.
    Edits that cannot be written stay `pending`. */
export function commitEdits(docId: string) {
  const now = due(docId);
  if (!now) return;
  const { session, mime, raw } = now;
  halt(session);
  if (raw !== undefined) { hand(docId, session, raw, files.get(session.image)!.mime); return; }
  if (!mime) return;
  try {
    hand(docId, session, encodeImage(session.image, mime, session.quality / 100), mime);
  } catch {
    /* The canvas is over the size the webview can encode. The layers are
       still intact, so keep editing. */
  }
}

/** Commit without holding up the page, unless something is changed first. */
function commitAside(docId: string) {
  const now = due(docId);
  const { session, mime, raw } = now ?? {};
  const job = session && mime && raw === undefined ? encodeAside(session.image, mime, session.quality / 100) : null;
  if (!session || !mime || !job) { commitEdits(docId); return; }
  halt(session);
  session.stop = job.stop;
  void job.done.then((written) => {
    // Halted: this is no longer what is due.
    if (session.stop !== job.stop) return;
    session.stop = undefined;
    if (written === null) commitEdits(docId);
    else hand(docId, session, written, mime);
  });
}

/** Commit once the user pauses. */
export function queueCommit(docId: string) {
  markEdited(docId);
  const session = sessions.get(docId);
  if (!session) return;
  halt(session);
  session.timer = window.setTimeout(() => commitAside(docId), SYNC_MS);
}

/** Commit now, if anything is waiting to be. */
export function flushEdits(docId: string) {
  const doc = useDocs.getState().docs[docId];
  const session = doc && sessionFor(docId, doc.raw);
  if (!session) return;
  // Unsaved edits encoded under the old name are not in the file's type.
  if (doc.dirty && session.mime !== writableMime(doc.path ?? doc.name)) session.pending = true;
  if (session.pending) commitEdits(docId);
}

/* The store sends this before every save and every check for unsaved work.
   Cancelling it says that `raw` still lacks what is on screen, so writing
   it would not save the document. */
window.addEventListener("spark:surface:flush", (e) => {
  const { id } = (e as CustomEvent<{ id?: string }>).detail ?? {};
  for (const [docId, session] of sessions) {
    if (id !== undefined && id !== docId) continue;
    flushEdits(docId);
    if (session.pending) e.preventDefault();
  }
});

useDocs.subscribe((s, prev) => {
  for (const [docId, session] of sessions) {
    const doc = s.docs[docId];
    const was = prev.docs[docId];
    if (!doc) { drop(docId); continue; }
    if (!was || doc === was || doc.raw !== session.raw) continue;
    // Only Save As changes both at once. A rename sets the path first, and
    // is no reason to write to the file.
    if (doc.path !== was.path && doc.name !== was.name) {
      const mime = writableMime(doc.name);
      if (mime && (session.pending || session.mime !== mime)) {
        // The copy just got bytes of the old type.
        commitEdits(docId);
        void save(docId);
        continue;
      }
    }
    // Clean without the edits being written means they were reverted. They
    // were never in `raw`, so it does not change, and the surface goes by this.
    if (session.pending && !doc.dirty && was.dirty) drop(docId);
  }
});
