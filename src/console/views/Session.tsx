/* sparkBook · src/console/views/Session.tsx */
import { Empty } from "../parts";
import type { Opened } from "../layout";

export function Session({ root, opened }: { root: string; opened: Opened }) {
  return <Empty>{root} {opened.id}</Empty>;
}
