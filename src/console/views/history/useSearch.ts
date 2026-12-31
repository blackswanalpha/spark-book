/* sparkBook · src/console/views/history/useSearch.ts · what was said inside the conversations. */
import { useEffect, useState } from "react";
import { consoleSearch } from "@bridge/console";
import { usePolled } from "../../usePolled";

const PAUSE = 250;

/** Asks once the typing pauses. An answer belongs to the query it was asked
    for, so one that comes late is never shown under another. */
export function useSearch(root: string, query: string) {
  const [settled, setSettled] = useState(query);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(query), PAUSE);
    return () => clearTimeout(timer);
  }, [query]);
  const asks = query.length >= 2;
  const answer = usePolled(asks && settled === query ? `search ${root} ${query}` : null, () => consoleSearch(root, query), 10 * 60_000);
  return { ...answer, asks };
}
