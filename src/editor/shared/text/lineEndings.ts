/* ============================================================
   sparkBook · src/editor/shared/text/lineEndings.ts

   Files end their lines with "\n", "\r\n" or a mixture. The editors
   only know "\n". These functions carry an edit from the editor's text
   back to the file's, so a line nobody touched keeps the ending it had.
   ============================================================ */
import type { ChangeSet } from "@codemirror/state";

/** `raw` as an editor holds it. */
export function toEditorText(raw: string): string {
  return raw.replace(/\r\n?/g, "\n");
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
  let out = "";
  let at = 0; // offset in raw…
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
