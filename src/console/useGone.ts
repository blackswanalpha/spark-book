/* sparkBook · src/console/useGone.ts · which files are not there any more. */
import { useCallback, useEffect, useState } from "react";
import { stat } from "@bridge/commands";

/** Those of `paths` that are gone, and how to look again. One that cannot be
    looked at is not gone. */
export function useGone(paths: string[]): [ReadonlySet<string>, () => void] {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const key = paths.join("\n");
  const look = useCallback(async () => {
    const missing = await Promise.all(key.split("\n").filter(Boolean).map((p) =>
      stat(p).then(() => [], (e: { kind?: string } | null) => (e?.kind === "NotFound" ? [p] : []))));
    return new Set(missing.flat());
  }, [key]);
  useEffect(() => {
    let left = false;
    const ask = () => void look().then((g) => { if (!left) setGone(g); });
    ask();
    window.addEventListener("focus", ask);
    return () => { left = true; window.removeEventListener("focus", ask); };
  }, [look]);
  return [gone, () => void look().then(setGone)];
}
