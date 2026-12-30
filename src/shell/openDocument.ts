/* ============================================================
   sparkBook · src/shell/openDocument.ts
   One way to turn a path into an open tab.

   Text and binary documents are read through different host
   commands (`read_file` vs `read_file_base64`), and every call
   site that forgot the difference opened a PNG as mojibake. This
   module owns the choice so the callers only pass a path.
   ============================================================ */
import { readFile, readFileBase64, pickMode, stat } from "@bridge/commands";
import { MAYBE_TEXT } from "@bridge/extensions";
import { useDocs, isBinaryMode, isStreamMode, basename, type DocMode } from "@store/documents";
import { noteRecent } from "@store/recents";

export interface OpenPathResult {
  id: string;
  mode: ReturnType<typeof pickMode>;
}

/**
 * The `raw` a document in `mode` starts with. Video and audio are not read
 * at all: the player streams them from the path, and a multi-gigabyte
 * base64 string would stall the webview. A stat still runs so a missing
 * file rejects here, like every other mode.
 *
 * The mode alone says how, and not the name: a text that came back as base64
 * could be saved that way.
 */
export async function readForMode(path: string, mode: DocMode): Promise<string> {
  if (isStreamMode(mode)) {
    await stat(path);
    return "";
  }
  return isBinaryMode(mode) ? readFileBase64(path) : readFile(path);
}

/** The document already open for `path` in any project, if there is one. */
export function findOpenDoc(path: string): string | null {
  return Object.values(useDocs.getState().docs).find((d) => d.path === path)?.id ?? null;
}

/**
 * Read `path` with the right host command for its type and open it as a
 * tab. Throws whatever the host threw so callers can surface the reason.
 *
 * A file that is already open is focused, not opened again: two tabs of
 * one file hold two independent buffers, and saving either one silently
 * overwrote whatever had been typed into the other.
 */
export function openPath(path: string): Promise<OpenPathResult> {
  return openInTab(path);
}

/** What is in a file that may be text by its name, or null when it is not. */
async function textIn(path: string): Promise<string | null> {
  const text = await readFile(path).catch(() => null);
  // A PDF and a Radiance picture can have nothing in them but plain letters.
  return text === null || text.includes("\0") || /^(%PDF-|#\?)/.test(text) ? null : text;
}

/** `cursor` places the caret in a tab that is new. */
async function openInTab(path: string, cursor?: { line: number; col: number }): Promise<OpenPathResult> {
  const { project, docs, setActive, open } = useDocs.getState();
  const existing = findOpenDoc(path);
  if (existing) {
    setActive(existing);
    return { id: existing, mode: docs[existing].mode as ReturnType<typeof pickMode> };
  }
  const text = MAYBE_TEXT.test(path) ? await textIn(path) : null;
  const mode = text === null ? pickMode(path) : "code";
  const raw = text ?? await readForMode(path, mode);
  // The tab belongs to the project it was asked for in, even if the user
  // has switched to another one while the file was being read.
  const id = open(
    { name: basename(path) || path, path, mode, raw, binary: isBinaryMode(mode), cursor },
    project,
  );
  await noteRecent(path);
  return { id, mode };
}

/**
 * Open `path` with the caret on `line` (1-based), scrolled into view —
 * where Quick Open's `file:42` and a Find in Files hit land. An open tab
 * is focused and asked to move; a new one starts at the line.
 */
export async function openPathAt(path: string, line?: number, col = 1): Promise<OpenPathResult> {
  if (!line) return openPath(path);
  const result = await openInTab(path, { line, col });
  // The editor for a new tab mounts on the next frame and restores the
  // caret itself; this also scrolls it to the middle of the view.
  requestAnimationFrame(() =>
    requestAnimationFrame(() =>
      window.dispatchEvent(new CustomEvent("spark:editor:reveal", { detail: { id: result.id, line, col } })),
    ),
  );
  return result;
}

/** Open the tab closed last in this project, where it was. */
export async function reopenClosedTab(): Promise<boolean> {
  const tab = useDocs.getState().takeClosed();
  if (!tab) return false;
  const { project, path, mode, cursor, scrollTop } = tab;
  const raw = await readForMode(path, mode);
  useDocs.getState().open(
    { name: basename(path) || path, path, mode, raw, binary: isBinaryMode(mode), cursor, scrollTop },
    project,
  );
  return true;
}
