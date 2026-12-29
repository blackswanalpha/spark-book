/* ============================================================
   sparkBook · src/editor/MediaPlayer/notes.ts
   Timecoded notes as Markdown task lines:

     - [ ] 00:12.480 Colour is too warm here

   Pure. An edit is a small replacement of whole lines, found again by
   their text when it is applied. The file is also edited by hand and
   by other programs, so a line number alone would hit the wrong line.
   Everything that is not a note stays as it is, byte for byte.
   ============================================================ */
import { formatTimecode, parseTimecode } from "@/content/clips";

export interface Note {
  /** Line in the file, from 0. */
  line: number;
  /** The line as written. */
  source: string;
  time: number;
  done: boolean;
  text: string;
}

/** Lines `from`, at or near line `at`, become `to`. */
export interface NoteChange {
  at: number;
  from: string[];
  to: string[];
}

const NOTE = /^(\s*[-*+]\s+\[)([ xX])(\]\s+)(\d[\d:.,]*)(?:\s+(.*?))?\s*$/;
const FENCE = /^\s*(```|~~~)/;

interface Line { text: string; eol: string }

function splitLines(raw: string): Line[] {
  const lines = [...raw.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g)].map((m) => ({ text: m[1], eol: m[2] }));
  // The match at the very end is the empty string after the last line.
  lines.pop();
  return lines;
}

const joinLines = (lines: Line[]) => lines.map((l) => l.text + l.eol).join("");

/** Notes in the order they are written in. */
export function parseNotes(raw: string): Note[] {
  const notes: Note[] = [];
  let fence: string | null = null;
  splitLines(raw).forEach(({ text: source }, line) => {
    const mark = FENCE.exec(source)?.[1];
    if (mark && (!fence || fence === mark)) { fence = fence ? null : mark; return; }
    if (fence) return;
    const m = NOTE.exec(source);
    const time = m && parseTimecode(m[4]);
    if (m && time != null) notes.push({ line, source, time, done: m[2] !== " ", text: m[5] ?? "" });
  });
  return notes;
}

/** What was typed, as it can stand on one line. */
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

export function addNote(raw: string, time: number, text: string): NoteChange {
  const line = `- [ ] ${formatTimecode(time)} ${oneLine(text)}`;
  const notes = parseNotes(raw);
  const before = notes.filter((n) => n.time <= time).pop();
  if (before) return { at: before.line + 1, from: [], to: [line] };
  if (notes.length) return { at: notes[0].line, from: [], to: [line] };
  const lines = splitLines(raw);
  const last = lines[lines.length - 1];
  return { at: lines.length, from: [], to: last && last.text.trim() ? ["", line] : [line] };
}

export function editNote(note: Note, patch: { text?: string; done?: boolean }): NoteChange {
  const m = NOTE.exec(note.source)!;
  const box = patch.done === undefined || patch.done === note.done ? m[2] : patch.done ? "x" : " ";
  const text = patch.text === undefined ? note.text : oneLine(patch.text);
  return { at: note.line, from: [note.source], to: [`${m[1]}${box}${m[3]}${m[4]}${text && ` ${text}`}`] };
}

export function dropNote(note: Note): NoteChange {
  return { at: note.line, from: [note.source], to: [] };
}

/** The change that takes `change` back, once it was made at line `at`. */
export function invertChange(change: NoteChange, at: number): NoteChange {
  return { at, from: change.to, to: change.from };
}

/** Where `from` stands in the file: at `at`, or the nearest copy of it. */
function locate(lines: Line[], { at, from }: NoteChange): number | null {
  if (!from.length) return Math.max(0, Math.min(at, lines.length));
  let best: number | null = null;
  for (let i = 0; i + from.length <= lines.length; i++) {
    if (from.every((text, k) => lines[i + k].text === text) && (best == null || Math.abs(i - at) < Math.abs(best - at))) best = i;
  }
  return best;
}

/** The text with `change` made and the line it was made at, or null when
    the lines it is about are no longer there. */
export function applyChange(raw: string, change: NoteChange): { raw: string; at: number } | null {
  const lines = splitLines(raw);
  const at = locate(lines, change);
  if (at == null) return null;
  const eol = lines.find((l) => l.eol)?.eol ?? "\n";
  const after = at + change.from.length;
  const atEnd = after === lines.length;
  // A file that does not end in a line break keeps not ending in one.
  const open = atEnd && lines.length > 0 && lines[lines.length - 1].eol === "";
  const put = change.to.map((text) => ({ text, eol }));
  const next = [...lines.slice(0, at), ...put, ...lines.slice(after)];
  if (open && next.length) {
    if (at > 0) next[at - 1] = { ...next[at - 1], eol: next[at - 1].eol || eol };
    next[next.length - 1] = { ...next[next.length - 1], eol: "" };
  }
  return { raw: joinLines(next), at };
}

/** For an email or a chat: one note a line, in order of time. */
export function notesAsText(notes: readonly Note[]): string {
  return byTime(notes).map((n) => `${formatTimecode(n.time)} ${n.text}${n.done ? " (done)" : ""}`).join("\n");
}

export function byTime(notes: readonly Note[]): Note[] {
  return [...notes].sort((a, b) => a.time - b.time || a.line - b.line);
}
