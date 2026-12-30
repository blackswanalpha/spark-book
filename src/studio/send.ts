/* ============================================================
   sparkBook · src/studio/send.ts
   What happens between "send" and the agent. The files that a message is
   about are saved, because an agent reads the disk, and a version of each is
   kept, because it may write over them.
   ============================================================ */
import { flushSurfaces, useDocs } from "@store/documents";
import { useThreads } from "@store/threads";
import { hostErrorMessage } from "@bridge/checkpoint";
import { mediaList, type Media } from "@bridge/library";
import { nameOf } from "./kinds";
import { splitMarks, useMarks, withMarks } from "./marks";
import { keepAll } from "./takes";

/** The file on the stage that goes along with a message, if one does. */
export function stagedFile(): string | null {
  const { docs, active } = useDocs.getState();
  const path = active ? docs[active]?.path ?? null : null;
  return path === useMarks.getState().without ? null : path;
}

/** An agent can change what no message named. So the newest media are kept
    too, as far as that takes no time to speak of. */
const NEWEST = { files: 40, bytes: 256 << 20 };

/** Media that the text names, and the newest. */
export function mayChange(text: string, media: Media[]): string[] {
  const said = text.toLowerCase();
  let left = NEWEST.bytes;
  const newest = media.slice(0, NEWEST.files).filter((m) => m.size <= left && (left -= m.size, true));
  return [...new Set([...media.filter((m) => said.includes(nameOf(m.path).toLowerCase())), ...newest].map((m) => m.path))];
}

async function save(path: string): Promise<void> {
  const open = () => Object.values(useDocs.getState().docs).find((d) => d.path === path);
  const doc = open();
  if (!doc) return;
  flushSurfaces(doc.id);
  if (!open()?.dirty) return;
  // The save itself writes over what is on the disk.
  await keepAll([path], true);
  const saved = await useDocs.getState().saveDocument(doc.id);
  if (!saved.ok) {
    throw new Error(saved.reason === "conflict"
      ? `${nameOf(path)} was changed by another program while it had unsaved edits here. Choose which to keep first.`
      : `${nameOf(path)} has unsaved edits that could not be saved${saved.reason === "error" ? `: ${hostErrorMessage(saved.error)}` : "."}`);
  }
}

/** Save and keep `files`, and what else `text` may lead to. Rejects when that
    is not possible: the agent would work on an old version, or over the only
    copy. */
async function ready(files: string[], text: string, root: string): Promise<void> {
  for (const path of files) await save(path);
  const failed = await keepAll(files, true);
  // An agent that is at work already may be writing one of them.
  const working = useThreads.getState().threads.some((t) => t.root === root && t.stand === "working");
  const why = [...failed].find(([, e]) => e !== null);
  if (why && !working) {
    throw new Error(`No version of ${nameOf(why[0])} could be kept to go back to. ${hostErrorMessage(why[1])} Take the file off the message to send it without one.`);
  }
  const also = mayChange(text, await mediaList(root).catch(() => [])).filter((p) => !files.includes(p));
  await keepAll(also, true);
  if (failed.size) {
    window.dispatchEvent(new CustomEvent("spark:toast:info", {
      detail: {
        title: `No earlier version was kept of ${[...failed.keys()].map(nameOf).join(", ")}`,
        body: why ? hostErrorMessage(why[1]) : "It is over 2 GB, or the versions already take up all their room. Ask for the result under a new name to keep both.",
      },
    }));
  }
}

/** The message as the agent gets it. */
export async function prepare(text: string, root: string): Promise<string> {
  const { marks, sent } = useMarks.getState();
  const stage = stagedFile();
  await ready([...new Set([...(stage ? [stage] : []), ...marks.map((m) => m.path)])], text, root);
  sent(marks);
  return withMarks(text, root, stage, marks);
}

/** A message that was sent before, as it was. */
export async function prepareAgain(said: string, root: string): Promise<string> {
  const base = root.replace(/[\\/]$/, "");
  const files = splitMarks(said).about.map((l) => l.split(", ")[0]).map((f) => (/^(\/|[a-z]:)/i.test(f) ? f : `${base}/${f}`));
  await ready([...new Set(files)], said, root);
  return said;
}
