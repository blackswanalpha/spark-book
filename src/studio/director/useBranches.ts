/* sparkBook · src/studio/director/useBranches.ts · the git branch each folder is on. */
import { useEffect, useState } from "react";

/** Read when the folders change and when the window comes back to the front. */
export function useBranches(roots: string[], read: (roots: string[]) => Promise<(string | null)[]>) {
  const key = roots.join("\n");
  const [branches, setBranches] = useState<Record<string, string | null>>({});
  useEffect(() => {
    if (!key) return;
    const all = key.split("\n");
    let gone = false;
    const again = () => read(all).then((found) => {
      if (!gone) setBranches(Object.fromEntries(all.map((r, i) => [r, found[i] ?? null])));
    }, () => {});
    void again();
    window.addEventListener("focus", again);
    return () => { gone = true; window.removeEventListener("focus", again); };
  }, [key, read]);
  return branches;
}
