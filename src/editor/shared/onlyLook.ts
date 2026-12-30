/* sparkBook · src/editor/shared/onlyLook.ts
   Whether a surface is only looked at, as on the stage of the Studio,
   where agents do the editing. It leaves out its tools then. */
import { createContext } from "react";

export const OnlyLook = createContext(false);
