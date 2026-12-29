/* ============================================================
   sparkBook · src/shell/projects/homeDir.ts
   The user's home folder, asked for once. Null in a plain browser and
   until the host has answered.
   ============================================================ */
import { useEffect, useState } from "react";
import { homeDir } from "@tauri-apps/api/path";
import { isTauri } from "@bridge/commands";
import { tildify } from "./model";

let known: string | null = null;
let asked: Promise<string | null> | null = null;

export function getHomeDir(): Promise<string | null> {
  asked ??= isTauri ? homeDir().then((h) => (known = h), () => null) : Promise.resolve(null);
  return asked;
}

/** Shortens a path in the home folder to `~/…`. */
export function useShortPath(): (path: string) => string {
  const [home, setHome] = useState(known);
  useEffect(() => {
    if (home) return;
    let on = true;
    void getHomeDir().then((h) => { if (on) setHome(h); });
    return () => { on = false; };
  }, [home]);
  return (path) => tildify(path, home);
}
