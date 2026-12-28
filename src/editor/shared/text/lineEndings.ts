/* ============================================================
   sparkBook · src/editor/shared/text/lineEndings.ts

   Files end their lines with "\n", "\r\n" or a mixture, and may start
   with a byte order mark. The editors only know "\n", and would let the
   user type in front of the mark. These functions carry an edit from the
   editor's text back to the file's, which keeps both.
   ============================================================ */
import type { ChangeSet } from "@codemirror/state";

/** The byte order mark `raw` starts with, or "". */
export const bomOf = (raw: string): string => (raw.startsWith("\uFEFF") ? "\uFEFF" : "");

/** `raw` as an editor holds it. */
export function toEditorText(raw: string): string {
  return raw.slice(bomOf(raw).length).replace(/\r\n?/g, "\n");
}

/** The line break `raw` starts out using, or null when it is one line. */
export function lineBreakOf(raw: string): string | null {
  return /\r\n?|\n/.exec(raw)?.[0] ?? null;
}

/**
 * `raw` after `changes`, which are in terms of `toEditorText(raw)`. Text
 * outside the changes is copied byte for byte. New lines end in `eol`.
 */
export function applyToRaw(raw: string, changes: ChangeSet, eol: string): string {
  let out = bomOf(raw);
  let at = out.length; // offset in raw…
  let pos = 0; // …and the same place in the editor's text
  const pairs = raw.includes("\r\n");
  const advance = (to: number) => {
    if (pairs) for (; pos < to; pos++) at += raw.startsWith("\r\n", at) ? 2 : 1;
    else at += to - pos;
    pos = to;
  };
  const append = (text: string) => {
    // Deleting what stood between a lone "\r" and a "\n" would fuse them
    // into one line break where the editor still has two.
    out += out.endsWith("\r") && text.startsWith("\n") ? `\n${text}` : text;
  };
  changes.iterChanges((from, to, _fromNew, _toNew, inserted) => {
    const start = at;
    advance(from);
    append(raw.slice(start, at));
    append(inserted.sliceString(0, inserted.length, eol));
    advance(to);
  });
  append(raw.slice(at));
  return out;
}
