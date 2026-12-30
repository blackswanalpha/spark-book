/* ============================================================
   sparkBook · src/editor/MediaPlayer/useDesk.ts
   The desk beside the player: notes at a moment, the way between
   them, timecodes to copy, and exports. Both players use it.
   ============================================================ */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { OpenDoc } from "@store/documents";
import { writeClipboardText } from "@bridge/clipboard";
import { OnlyLook } from "../shared/onlyLook";
import { takesText } from "../SvgEditor/undoKeys";
import { formatTimecode, type ExportKind } from "@/content/clips";
import type { MediaAction, MediaKind } from "./keymap";
import { addNote, byTime, dropNote, editNote, notesAsText, parseNotes, type Note } from "./notes";
import { notesPath, useNotes, type NotesState } from "./notesFile";
import type { Mark } from "./parts";
import { loadPrefs, savePrefs } from "./prefs";
import { useViewState } from "./session";
import { runExport, type ExportRequest, type ExportResult } from "./exports";
import type { Transport } from "./useTransport";

/** A note being written: a new one, or `note` being changed. */
export interface Typing {
  note: Note | null;
  time: number;
  /** Playback was stopped for it. */
  resume: boolean;
}

export interface Desk {
  /** Only looked at: there is no desk, and no way to open one. */
  look: boolean;
  open: boolean;
  setOpen: (on: boolean) => void;
  tab: "notes" | "export";
  setTab: (tab: "notes" | "export") => void;
  /** Start of the frame that is playing, to the millisecond. */
  now: () => number;
  copyTime: () => void;

  /** Where the notes are kept. Null for media with no file. */
  file: string | null;
  state: NotesState;
  /** In order of time. */
  notes: readonly Note[];
  marks: readonly Mark[];
  /** When the note is that was written just now. */
  fresh: number | null;
  typing: Typing | null;
  /** Start on a new note, or on a change to `note`. */
  write: (note: Note | null) => void;
  typed: (text: string) => void;
  /** Done typing. `play`: carry on where playback was stopped. */
  finish: (keep: boolean, play: boolean) => void;
  check: (note: Note, done: boolean) => void;
  remove: (note: Note) => void;
  jump: (note: Pick<Note, "time">) => void;
  copyNotes: () => void;

  export: (kind: ExportKind) => void;
  /** What the last export came to, when that has to be shown. */
  result: ExportResult | null;
  dismiss: () => void;
  /** Run a key action of the desk. False when it is not one. */
  run: (a: MediaAction) => boolean;
}

/** While playing, "previous" within this long of a note means the one before. */
const GRACE = 1;
/** Notes hold milliseconds and frames do not start on them. A seek this far
    in is sure to show the frame the note was made on. */
const INTO_FRAME = 0.001;
/** How long a note counts as new. Long enough for its mark to come in. */
const FRESH_MS = 600;

export function useDesk({ doc, kind, el, t, frame, root, fullscreen, request }: {
  doc: OpenDoc;
  kind: MediaKind;
  el: HTMLMediaElement | null;
  t: Transport;
  /** Start of the frame on screen. */
  frame: () => number;
  root: RefObject<HTMLElement>;
  fullscreen: boolean;
  request: ExportRequest;
}): Desk {
  const { id, path, name } = doc;
  const { flash, pause, play, seek } = t;

  /* ---------- Open or closed ---------- */
  const [preferred, setPreferred] = useState(() => loadPrefs().desk[kind]);
  // Fullscreen is for watching, so there it starts closed every time.
  const [inFullscreen, setInFullscreen] = useState(false);
  useEffect(() => { if (!fullscreen) setInFullscreen(false); }, [fullscreen]);
  const look = useContext(OnlyLook);
  const open = !look && (fullscreen ? inFullscreen : preferred);
  const setOpen = useCallback((on: boolean) => {
    if (fullscreen) { setInFullscreen(on); return; }
    setPreferred(on);
    savePrefs({ desk: { ...loadPrefs().desk, [kind]: on } });
  }, [fullscreen, kind]);
  const [tab, setTab] = useViewState(id, "deskTab", "notes");

  // Down, never up: ffmpeg starts at the first frame at or after In.
  const now = useCallback(() => Math.floor(frame() * 1000 + 1e-3) / 1000, [frame]);

  const copyTime = useCallback(() => {
    const code = `${name} ${formatTimecode(now())}`;
    void writeClipboardText(code).then((ok) => flash(ok ? `Copied ${code}` : "The clipboard is not available", "copy"));
  }, [name, now, flash]);

  /* ---------- Notes ---------- */
  const file = path && notesPath(path);
  const state = useNotes(file);
  const notes = useMemo(() => byTime(state.notes ?? []), [state.notes]);
  const [fresh, setFresh] = useState<number | null>(null);
  useEffect(() => {
    if (fresh == null) return;
    const timer = window.setTimeout(() => setFresh(null), FRESH_MS);
    return () => window.clearTimeout(timer);
  }, [fresh]);
  const marks = useMemo(() => notes.map(({ time, text, done }) => ({ time, text, done, fresh: time === fresh })), [notes, fresh]);

  const [typing, setTyping] = useState<Typing | null>(null);
  // Beside the state, because a flush and an unmount cannot wait for a render.
  const live = useRef<Typing | null>(null);
  const text = useRef("");
  const latest = useRef(state);
  latest.current = state;

  const save = useCallback(() => {
    const was = live.current;
    if (!was) return;
    const words = text.current.trim();
    const change = was.note
      ? words === was.note.text ? null : words ? editNote(was.note, { text: words }) : dropNote(was.note)
      : words ? addNote(latest.current.text, was.time, words) : null;
    if (!change) return;
    latest.current.edit(change);
    // Typing may go on after a flush. It is that line from here on.
    const [line] = change.to.slice(-1);
    const [note] = line ? parseNotes(line) : [];
    live.current = { ...was, note: note ? { ...note, line: change.at + change.to.length - 1 } : null };
    if (!was.note && note) setFresh(note.time);
  }, []);

  const finish = useCallback((keep: boolean, resume: boolean) => {
    const was = live.current;
    if (!was) return;
    if (keep) save();
    live.current = null;
    setTyping(null);
    if (resume && was.resume) play();
  }, [save, play]);

  const write = useCallback((note: Note | null) => {
    if (!latest.current.notes) return;
    finish(true, false);
    const next = { note, time: note?.time ?? now(), resume: !!el && !el.paused && !el.ended };
    pause();
    text.current = note?.text ?? "";
    live.current = next;
    setTyping(next);
    setTab("notes");
    setOpen(true);
  }, [el, now, pause, finish, setTab, setOpen]);

  useEffect(() => {
    const onFlush = (e: Event) => {
      const only = (e as CustomEvent<{ id?: string } | null>).detail?.id;
      if (!only || only === id) save();
    };
    window.addEventListener("spark:surface:flush", onFlush);
    return () => {
      window.removeEventListener("spark:surface:flush", onFlush);
      save();
      live.current = null;
    };
  }, [id, save]);

  const jump = useCallback((note: Pick<Note, "time">) => seek(note.time + INTO_FRAME), [seek]);

  const go = useCallback((dir: 1 | -1) => {
    const at = now();
    const next = dir > 0
      ? notes.find((n) => n.time > at + INTO_FRAME)
      : [...notes].reverse().find((n) => n.time < at - (el && !el.paused ? GRACE : INTO_FRAME));
    if (!next) { flash(dir > 0 ? "No later note" : "No earlier note"); return; }
    jump(next);
    flash(next.text || formatTimecode(next.time));
  }, [el, notes, now, jump, flash]);

  const copyNotes = useCallback(() => {
    void writeClipboardText(notesAsText(notes)).then((ok) => flash(
      ok ? `Copied ${notes.length} ${notes.length === 1 ? "note" : "notes"}` : "The clipboard is not available", "copy"));
  }, [notes, flash]);

  /* ---------- Undo ---------- */
  const back = useCallback((way: "undo" | "redo") => {
    if (latest.current[way]()) flash(way === "undo" ? "Note change undone" : "Note change made again", way);
  }, [flash]);
  useEffect(() => {
    // On the window: the row that was just deleted took the focus with it.
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) return;
      const key = e.key.toLowerCase();
      const way = key === "z" ? (e.shiftKey ? "redo" : "undo") : key === "y" && !e.shiftKey ? "redo" : null;
      const ours = e.target === document.body || root.current?.contains(e.target as Node);
      // In Studio a song plays on out of sight.
      if (!way || !ours || takesText(e.target) || root.current?.closest("[hidden]")) return;
      e.preventDefault();
      back(way);
    };
    const onUndo = (e: Event) => { if ((e as CustomEvent<{ docId?: string }>).detail?.docId === id) back("undo"); };
    const onRedo = (e: Event) => { if ((e as CustomEvent<{ docId?: string }>).detail?.docId === id) back("redo"); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("spark:surface:undo", onUndo);
    window.addEventListener("spark:surface:redo", onRedo);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("spark:surface:undo", onUndo);
      window.removeEventListener("spark:surface:redo", onRedo);
    };
  }, [id, root, back]);

  /* ---------- Exports ---------- */
  const [result, setResult] = useState<ExportResult | null>(null);
  const start = useCallback((what: ExportKind) => {
    if (!path) return;
    void runExport(what, path, { ...request, frame: now() }).then((r) => {
      setResult(r.state === "running" ? null : r);
      if (r.state === "shown") { setTab("export"); setOpen(true); }
      if (r.state === "refused") flash(r.reason, "warning");
    });
  }, [path, request, now, flash, setTab, setOpen]);

  const run = useCallback((a: MediaAction): boolean => {
    if (look) return false;
    switch (a.type) {
      case "addNote":
        if (!file) { flash("Save the file first. Notes are kept beside it."); return true; }
        if (!latest.current.notes) { flash(latest.current.error ?? "The notes are still being read."); return true; }
        write(null);
        return true;
      case "goNote": go(a.dir); return true;
      case "copyTime": copyTime(); return true;
      case "saveFrame": start("frame"); return true;
      case "desk": setOpen(!open); return true;
      default: return false;
    }
  }, [look, file, flash, write, go, copyTime, start, setOpen, open]);

  return useMemo(() => ({
    look, open, setOpen, tab, setTab, now, copyTime, file, state, notes, marks, fresh, typing, write, finish, jump, copyNotes,
    typed: (words: string) => { text.current = words; },
    check: (note: Note, done: boolean) => state.edit(editNote(note, { done })),
    remove: (note: Note) => state.edit(dropNote(note)),
    export: start, result, dismiss: () => setResult(null), run,
  }), [look, open, setOpen, tab, setTab, now, copyTime, file, state, notes, marks, fresh, typing, write, finish, jump, copyNotes, start, result, run]);
}
