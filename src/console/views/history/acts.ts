/* ============================================================
   sparkBook · src/console/views/history/acts.ts
   What can be done with a session from its row and from close by.
   ============================================================ */
import type { SessionCard } from "@bridge/console";
import { quoteArg } from "../../../content/clips";
import { copy, failed, once } from "../../does";
import { commandFor, goOn, goOnAll, type Way } from "../../launch";
import { keyOf } from "../../model";

export const resume = (card: SessionCard, way: Way) => once(keyOf(card), () => goOn(card, way));
export const resumeAll = (cards: SessionCard[]) => once("all", () => goOnAll(cards));

/** With the way into its folder: an agent resumes a session only from there. */
export async function copyCommand(card: SessionCard) {
  const windows = /^([a-z]:|\\)\\/i.test(card.cwd);
  const into = windows ? `cd ${quoteArg(card.cwd, "powershell")}; ` : `cd ${quoteArg(card.cwd, "posix")} && `;
  try {
    await copy(into + commandFor(card, "resume"), "the command");
  } catch (e) {
    failed("Could not copy the command")(e);
  }
}
