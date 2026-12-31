/* ============================================================
   sparkBook · src/console/views/artifacts/items.ts
   What came of the work in a project, in one list: files that sessions
   changed, the project's media, published pages and pull requests.
   ============================================================ */
import type { LiveAgent, MadeLink, PullLink, SessionCard, TouchedFile } from "@bridge/console";
import type { Media } from "@bridge/library";
import { inside } from "@studio/director/words";
import { nameOf } from "@studio/kinds";
import { keyOf } from "../../model";
import { onlyAtWork } from "./atWork";

/** What a session's transcript says it made. */
export interface Found { files: TouchedFile[]; links: MadeLink[]; pulls: PullLink[] }

export type Kind = "file" | "media" | "page" | "pull";
export const KINDS: { id: Kind; label: string }[] = [
  { id: "file", label: "Files" },
  { id: "media", label: "Media" },
  { id: "page", label: "Pages" },
  { id: "pull", label: "Pull requests" },
];

interface Thing {
  /** Its path or its address. Nothing is in the list twice. */
  id: string;
  name: string;
  /** Epoch ms. */
  t: number;
  session: SessionCard | null;
}
export interface FileItem extends Thing {
  kind: "file";
  /** As the project's media have it. Null when it is none of them. */
  media: Media | null;
  /** The session's own edit tools wrote it. Otherwise the session was only
      the one that was at work then. */
  edited: boolean;
}
export interface LinkItem extends Thing { kind: "page" | "pull"; /** Site or repository. */ where: string }
export type Item = FileItem | LinkItem;

/** A picture that a session drew as SVG is a changed file and media. */
export const isOf = (item: Item, kind: Kind) =>
  item.kind !== "file" ? item.kind === kind : kind === "file" ? item.edited : kind === "media" && item.media !== null;

/** The list of sessions often has only the latest one of each. */
export const pullsOf = (session: SessionCard, found: ReadonlyMap<string, Found>): PullLink[] =>
  [...session.pulls, ...(found.get(keyOf(session))?.pulls ?? [])];

/** Where agents put what they need only while they work. */
const SCRATCH = /^(\/private)?\/(tmp|var\/folders)\/|[\\/]AppData[\\/]Local[\\/]Temp[\\/]/i;

/** The latest first. `cards` have to be in that order too, since a thing
    goes to the session that had its hands on it last. */
export function itemsOf(root: string, cards: readonly SessionCard[], live: readonly LiveAgent[], found: ReadonlyMap<string, Found>, media: readonly Media[]): Item[] {
  const items = new Map<string, Item>();
  const add = (item: Item) => { if (!items.has(item.id)) items.set(item.id, item); };
  const known = new Map(media.map((m) => [m.path, m]));
  for (const session of cards) {
    const { files = [], links = [] } = found.get(keyOf(session)) ?? {};
    for (const { path } of files) {
      if (SCRATCH.test(path) && !SCRATCH.test(`${root}/`)) continue;
      const m = known.get(path) ?? null;
      // A transcript does not say when. A file that was written while the
      // session ran does, and one that was written later was by someone else.
      const t = m && m.modified >= session.started && m.modified < session.updated ? m.modified : session.updated;
      add({ kind: "file", id: path, name: nameOf(path), t, session, media: m, edited: true });
    }
    for (const { url, title } of links) {
      const address = url.replace(/^https?:\/\//, "");
      add({ kind: "page", id: url, name: title ?? address, t: session.updated, session, where: address.split("/")[0] });
    }
    for (const { url, number, repo } of pullsOf(session, found)) {
      add({ kind: "pull", id: url, name: `Pull request #${number}`, t: session.updated, session, where: repo });
    }
  }
  for (const m of media) {
    if (!items.has(m.path)) add({ kind: "file", id: m.path, name: nameOf(m.path), t: m.modified, session: onlyAtWork(cards, live, m.modified), media: m, edited: false });
  }
  return [...items.values()].sort((a, b) => b.t - a.t);
}

/** Every word of `query` is in its name, or in where it is. */
export function matches(item: Item, query: string, root: string): boolean {
  const text = `${item.name} ${inside(item.id, root)}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => text.includes(word));
}
