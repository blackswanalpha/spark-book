/* ============================================================
   sparkBook · src/studio/marks.ts

   What the user points at, for the agent: a file, a moment, an area, a
   part. Marks go with the next message as plain lines under it, so that
   any agent can read them and the user sees exactly what was said.
   ============================================================ */
import { create } from "zustand";

export interface Mark {
  id: string;
  path: string;
  /** On the chip, after the name of the file. */
  label: string;
  /** In the message, after the path. */
  say: string;
  /** A stretch of time or a part of a model, and not a spot or an area. */
  part?: true;
}

interface Marks {
  marks: Mark[];
  /** The file on the stage goes along by itself, unless it is this one. */
  without: string | null;
  pointing: boolean;
  add: (mark: Omit<Mark, "id">) => void;
  drop: (id: string) => void;
  leaveOut: (path: string | null) => void;
  setPointing: (on: boolean) => void;
  /** These went with a message. What was pointed at since stays. */
  sent: (marks: Mark[]) => void;
}

let made = 0;
export const useMarks = create<Marks>((set) => ({
  marks: [],
  without: null,
  pointing: false,
  add: (mark) => set((s) => ({
    marks: s.marks.some((m) => m.path === mark.path && m.say === mark.say) ? s.marks : [...s.marks, { ...mark, id: `mark-${++made}` }],
    pointing: false,
  })),
  drop: (id) => set((s) => ({ marks: s.marks.filter((m) => m.id !== id) })),
  leaveOut: (without) => set({ without }),
  setPointing: (pointing) => set({ pointing }),
  sent: (gone) => set((s) => ({ marks: s.marks.filter((m) => !gone.includes(m)) })),
}));

/* ---------- In words ---------- */

/** `1:02.4`. To the hundredth: a frame is longer than that. */
export function stamp(seconds: number): string {
  const s = Math.max(0, Math.round(seconds * 100) / 100);
  const m = Math.floor(s / 60);
  const rest = String(Math.round((s - m * 60) * 100) / 100);
  const [whole, part] = rest.split(".");
  return `${m}:${whole.padStart(2, "0")}${part ? `.${part}` : ""}`;
}

export interface Area { x: number; y: number; w: number; h: number }

/** An area given in shares of a picture that is `width` by `height`. */
export function sayArea(a: Area, width: number, height: number): string {
  const px = (v: number, of: number) => Math.round(Math.min(1, Math.max(0, v)) * of);
  return `the area ${px(a.w, width)} x ${px(a.h, height)} px whose top left corner is at ${px(a.x, width)}, ${px(a.y, height)} (the picture is ${width} x ${height})`;
}

const HEAD = "Look at:";

const inside = (path: string, root: string) => {
  const base = root.replace(/[\\/]$/, "");
  return path.startsWith(`${base}/`) || path.startsWith(`${base}\\`) ? path.slice(base.length + 1) : path;
};

/** The message with what it is about. `stage` is the file in front. */
export function withMarks(text: string, root: string, stage: string | null, marks: Mark[]): string {
  const lines = marks.map((m) => `- ${inside(m.path, root)}, ${m.say}`);
  if (stage && !marks.some((m) => m.path === stage)) lines.unshift(`- ${inside(stage, root)}`);
  return lines.length ? `${text.trim()}\n\n${HEAD}\n${lines.join("\n")}` : text.trim();
}

/** The two halves of such a message again, to show them apart. */
export function splitMarks(said: string): { text: string; about: string[] } {
  const at = said.lastIndexOf(`\n\n${HEAD}\n- `);
  if (at < 0) return { text: said, about: [] };
  const lines = said.slice(at + HEAD.length + 3).split("\n");
  if (!lines.every((l) => l.startsWith("- "))) return { text: said, about: [] };
  return { text: said.slice(0, at), about: lines.map((l) => l.slice(2)) };
}
