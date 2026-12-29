/* ============================================================
   sparkBook · src/editor/MediaPlayer/notesFile.ts
   Where a video's notes are kept: `teaser.notes.md` beside `teaser.mp4`.

   A file that is open in a tab is edited in that tab's buffer, so the
   two never overwrite each other. Otherwise each change is made to the
   file as it is on disk at that moment and written straight away.
   ============================================================ */
import { useCallback, useEffect, useMemo } from "react";
import { create } from "zustand";
import { readFile, writeFile } from "@bridge/commands";
import { inFlight } from "@bridge/inFlight";
import { findOpenDoc } from "@shell/openDocument";
import { basename, useDocs, type OpenDoc } from "@store/documents";
import { stemOf } from "@/content/clips";
import { applyChange, invertChange, parseNotes, type Note, type NoteChange } from "./notes";
import { watchFile } from "./source";
import { sibling } from "./paths";

export function notesPath(mediaPath: string): string {
  return sibling(mediaPath, `${stemOf(basename(mediaPath))}.notes.md`);
}

interface NotesFile {
  /** Text on disk. Null while it is not known. */
  text: string | null;
  error: string | null;
  undo: NoteChange[];
  redo: NoteChange[];
}

const BLANK: NotesFile = { text: null, error: null, undo: [], redo: [] };

const useFiles = create<{ files: Record<string, NotesFile> }>(() => ({ files: {} }));

const fileOf = (path: string) => useFiles.getState().files[path] ?? BLANK;

function patch(path: string, next: Partial<NotesFile>) {
  useFiles.setState((s) => ({ files: { ...s.files, [path]: { ...(s.files[path] ?? BLANK), ...next } } }));
}

const isMissing = (e: unknown) => (e as { kind?: string } | null)?.kind === "NotFound";

/** The file's text, "" when there is no file yet. Rejects when there is
    one that cannot be read: writing then would throw it away. */
const readNotes = (path: string) => readFile(path).catch((e: unknown) => {
  if (isMissing(e)) return "";
  throw e;
});

async function refresh(path: string): Promise<void> {
  try {
    patch(path, { text: await readNotes(path), error: null });
  } catch {
    patch(path, { text: null, error: `${basename(path)} could not be read.` });
  }
}

/** One change at a time, per file: two quick ones would both start from
    the text before the first. */
const writing = new Map<string, Promise<unknown>>();

function fail(body: string) {
  window.dispatchEvent(new CustomEvent("spark:toast:error", { detail: { title: "Note not saved", body } }));
}

/** Make `change`. Resolves to the change that takes it back, or null when
    it could not be made, which the person has then been told. */
function commit(path: string, change: NoteChange): Promise<NoteChange | null> {
  const run = async () => {
    const id = findOpenDoc(path);
    if (id) {
      const doc = useDocs.getState().docs[id];
      const done = applyChange(doc.raw, change);
      if (!done) { fail("The line was changed in the notes file."); return null; }
      useDocs.getState().setRaw(id, done.raw);
      // Unsaved typing in that tab is the person's to save.
      if (!doc.dirty) void useDocs.getState().saveDocument(id);
      return invertChange(change, done.at);
    }
    try {
      const before = await readNotes(path);
      const done = applyChange(before, change);
      if (!done) {
        patch(path, { text: before });
        fail("The line was changed in the notes file.");
        return null;
      }
      await writeFile(path, done.raw);
      patch(path, { text: done.raw, error: null });
      return invertChange(change, done.at);
    } catch (e) {
      const reason = (e as { data?: { message?: string } } | null)?.data?.message;
      fail(`${basename(path)} could not be written.${reason ? ` ${reason}` : ""}`);
      await refresh(path);
      return null;
    }
  };
  // The panel shows the change before the disk has it.
  const known = fileOf(path).text;
  const shown = known != null && !findOpenDoc(path) && applyChange(known, change);
  if (shown) patch(path, { text: shown.raw });
  const turn = inFlight((writing.get(path) ?? Promise.resolve()).then(run));
  writing.set(path, turn);
  void turn.finally(() => { if (writing.get(path) === turn) writing.delete(path); });
  return turn;
}

async function edit(path: string, change: NoteChange): Promise<void> {
  const back = await commit(path, change);
  if (back) patch(path, { undo: [...fileOf(path).undo, back], redo: [] });
}

/** Take the last change back, or make it again. False when there is none. */
function step(path: string, from: "undo" | "redo"): boolean {
  const { [from]: stack } = fileOf(path);
  const change = stack[stack.length - 1];
  if (!change) return false;
  patch(path, { [from]: stack.slice(0, -1) });
  const to = from === "undo" ? "redo" : "undo";
  void commit(path, change).then((back) => { if (back) patch(path, { [to]: [...fileOf(path)[to], back] }); });
  return true;
}

export interface NotesState {
  /** Null while the file is being read, or when it cannot be. */
  notes: Note[] | null;
  /** The file's text, to work a change out from. */
  text: string;
  error: string | null;
  edit: (change: NoteChange) => void;
  undo: () => boolean;
  redo: () => boolean;
}

const byPath = (path: string | null) => (s: { docs: Record<string, OpenDoc> }) =>
  (path ? Object.values(s.docs).find((d) => d.path === path)?.raw ?? null : null);

export function useNotes(path: string | null): NotesState {
  const buffer = useDocs(byPath(path));
  const file = useFiles((s) => (path ? s.files[path] : undefined)) ?? BLANK;
  const inTab = buffer != null;

  useEffect(() => {
    if (!path || inTab) return;
    const read = () => { if (!writing.has(path)) void refresh(path); };
    read();
    return watchFile(path, read).stop;
  }, [path, inTab]);

  const text = buffer ?? file.text;
  const notes = useMemo(() => (text == null ? null : parseNotes(text)), [text]);
  const change = useCallback((c: NoteChange) => { if (path) void edit(path, c); }, [path]);
  const undo = useCallback(() => !!path && step(path, "undo"), [path]);
  const redo = useCallback(() => !!path && step(path, "redo"), [path]);
  return useMemo(
    () => ({ notes, text: text ?? "", error: inTab ? null : file.error, edit: change, undo, redo }),
    [notes, text, inTab, file.error, change, undo, redo],
  );
}
