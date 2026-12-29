/* Getting a storyboard out: to the clipboard, and into files next to it. */
import { writeClipboardText } from "@bridge/clipboard";
import { saveFileDialog, writeFile } from "@bridge/commands";
import { describeError } from "@store/explorer";
import { basename } from "@store/documents";
import { toCsv, toSrt, toVoiceover, type Storyboard } from "@/content/shots";
import type { DropdownEntry } from "@ui/Dropdown";
import { createNew } from "./frames";

export function toast(kind: "success" | "error" | "info", title: string, body?: string): void {
  window.dispatchEvent(new CustomEvent(`spark:toast:${kind}`, { detail: { title, body } }));
}

export type ExportId = "copy-voice" | "copy-csv" | "save-srt" | "save-csv";

export function exportEntries(board: Storyboard): DropdownEntry[] {
  const silent = !board.shots.some((s) => s.voice);
  const empty = board.shots.length === 0;
  const why = silent ? "No voiceover yet" : undefined;
  const none = empty ? "No shots yet" : undefined;
  return [
    { id: "copy-voice", label: "Copy voiceover", icon: "copy", disabled: silent, shortcut: why },
    { id: "copy-csv", label: "Copy shot list as CSV", icon: "copy", disabled: empty, shortcut: none },
    { id: "files", separator: true },
    { id: "save-srt", label: "Save subtitles (.srt)", icon: "download", disabled: silent, shortcut: why },
    { id: "save-csv", label: "Save shot list (.csv)", icon: "download", disabled: empty, shortcut: none },
  ];
}

export async function runExport(id: ExportId, board: Storyboard, doc: { name: string; path: string | null }): Promise<void> {
  try {
    if (id === "copy-voice" || id === "copy-csv") {
      const voice = id === "copy-voice";
      const copied = await writeClipboardText(voice ? toVoiceover(board) : toCsv(board));
      if (copied) toast("success", voice ? "Voiceover copied" : "Shot list copied");
      else toast("error", "Could not copy", "The clipboard did not take the text.");
      return;
    }
    const path = id === "save-srt" ? await save(doc, "srt", toSrt(board)) : await save(doc, "csv", toCsv(board));
    if (path) toast("success", `Saved ${basename(path)}`, path);
  } catch (e) {
    toast("error", "Could not save the file", describeError(e));
  }
}

/** Next to the storyboard, or where the user says when it has no place yet. */
async function save({ name, path }: { name: string; path: string | null }, ext: string, text: string): Promise<string | null> {
  const stem = basename(path ?? name).replace(/(\.shots)?\.md$/i, "") || "storyboard";
  if (path) return createNew(path.replace(/[\\/][^\\/]*$/, "") || "/", stem, ext, text);
  const chosen = await saveFileDialog({ defaultPath: `${stem}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
  if (chosen) await writeFile(chosen, text);
  return chosen;
}
