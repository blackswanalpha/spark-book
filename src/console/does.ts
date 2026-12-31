/* sparkBook · src/console/does.ts · what a row can do, and what the user is told when it fails. */
import { hostErrorMessage } from "@bridge/checkpoint";
import { writeClipboardText } from "@bridge/clipboard";
import { openUrl, revealInOS } from "@bridge/commands";
import { toast } from "@editor/shared/text/toast";
import { openPath } from "@shell/openDocument";
import { nameOf } from "@studio/kinds";
import { makeWay } from "./layout";

export const failed = (title: string) => (e: unknown) => toast("error", title, hostErrorMessage(e));

/** False when it could not be opened. */
export const openFile = (path: string): Promise<boolean> =>
  openPath(path).then(() => { makeWay(); return true; }, (e) => { failed(`Could not open ${nameOf(path)}`)(e); return false; });

export const openPage = (url: string) => void openUrl(url).catch(failed("Could not open the page"));
export const showInFolder = (path: string) => void revealInOS(path).catch(failed("Could not open the file manager"));

const running = new Set<string>();
/** The second half of a double click comes within this time. */
const DOUBLE = 600;

/** Not while it is being done already, and not again right after: a second
    press must not start a second agent. */
export async function once(key: string, run: () => Promise<unknown>, title = "That did not work") {
  if (running.has(key)) return;
  running.add(key);
  await run().catch(failed(title));
  setTimeout(() => running.delete(key), DOUBLE);
}

/** `what` as in "Copied the path". */
export async function copy(text: string, what: string) {
  if (await writeClipboardText(text)) toast("info", `Copied ${what}`, "");
  else toast("error", `Could not copy ${what}`, "The clipboard did not take it.");
}
