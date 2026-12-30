/* sparkBook · src/editor/shared/onlyLook.ts
   Whether a surface is only looked at, as on the stage of the Studio,
   where agents do the editing. It leaves out its tools then. */
import { createContext } from "react";

export const OnlyLook = createContext(false);

/** Asks an agent for a copy of the file in a form that can be shown, such as
    "a PNG". Null where there is no agent at hand. */
export const AskFor = createContext<((what: string) => void) | null>(null);
