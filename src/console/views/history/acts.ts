/* ============================================================
   sparkBook · src/console/views/history/acts.ts
   What can be done with a session from its row and from close by.
   ============================================================ */
import { hostErrorMessage } from "@bridge/checkpoint";
import { writeClipboardText } from "@bridge/clipboard";
import type { SessionCard } from "@bridge/console";
import { quoteArg } from "../../../content/clips";
import { commandFor, goOn, goOnAll, type Way } from "../../launch";
import { keyOf } from "../../model";

const toast = (kind: "error" | "info", title: string, body?: string) =>
  window.dispatchEvent(new CustomEvent(`spark:toast:${kind}`, { detail: { title, body } }));

const running = new Set<string>();

/** Something of launch.ts, which tells the user itself when it fails. Not
    while it is being done already: a second press must not start a second agent. */
export async function once(key: string, run: () => Promise<void>): Promise<void> {
  if (running.has(key)) return;
  running.add(key);
  await run().catch(() => {});
  running.delete(key);
}

export const resume = (card: SessionCard, way: Way) => once(keyOf(card), () => goOn(card, way));
export const resumeAll = (cards: SessionCard[]) => once("all", () => goOnAll(cards));

/** Does it, and tells the user what `failed`. */
export async function attempt(failed: string, run: () => unknown): Promise<void> {
  try {
    await run();
  } catch (e) {
    toast("error", failed, hostErrorMessage(e));
  }
}

export const copy = (text: string, what: string) => attempt(`Could not copy ${what}`, async () => {
  if (!(await writeClipboardText(text))) throw new Error("The clipboard is not available.");
  toast("info", `Copied ${what}`);
});

/** With the way into its folder: an agent resumes a session only from there. */
export const copyCommand = (card: SessionCard) => attempt("Could not copy the command", () => {
  const windows = /^([a-z]:|\\)\\/i.test(card.cwd);
  const into = windows ? `cd ${quoteArg(card.cwd, "powershell")}; ` : `cd ${quoteArg(card.cwd, "posix")} && `;
  return copy(into + commandFor(card, "resume"), "the command");
});
