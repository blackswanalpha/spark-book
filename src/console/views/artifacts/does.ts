/* sparkBook · src/console/views/artifacts/does.ts · what a row can do, and what the user is told when it fails. */
import { hostErrorMessage } from "@bridge/checkpoint";
import { writeClipboardText } from "@bridge/clipboard";
import { openUrl, revealInOS } from "@bridge/commands";
import { toast } from "@editor/shared/text/toast";
import { openPath } from "@shell/openDocument";
import { nameOf } from "@studio/kinds";

export const failed = (title: string) => (e: unknown) => toast("error", title, hostErrorMessage(e));

/** False when it could not be opened. */
export const openFile = (path: string): Promise<boolean> =>
  openPath(path).then(() => true, (e) => { failed(`Could not open ${nameOf(path)}`)(e); return false; });

export const openPage = (url: string) => void openUrl(url).catch(failed("Could not open the page"));
export const showInFolder = (path: string) => void revealInOS(path).catch(failed("Could not open the file manager"));

const running = new Set<string>();

/** Not while it is being done already: a second press must not start a
    second agent. */
export async function once(key: string, title: string, run: () => Promise<unknown>) {
  if (running.has(key)) return;
  running.add(key);
  await run().catch(failed(title));
  running.delete(key);
}

export async function copy(what: "path" | "address" | "hash", text: string) {
  if (await writeClipboardText(text)) toast("info", `Copied the ${what}`, text);
  else toast("error", `Could not copy the ${what}`, "The clipboard did not take it.");
}
