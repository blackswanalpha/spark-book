/* ============================================================
   sparkBook · src/studio/layout.ts
   What the Studio shows beside the stage: the Director panel and its
   width, and which kind of media the library lists. Kept on this
   computer, like the width of the sidebar.
   ============================================================ */
import { create } from "zustand";

export const DIRECTOR_MIN = 300;
export const DIRECTOR_MAX = 560;
export const DIRECTOR_DEFAULT = 360;
const KEY = "spark.studio";

interface Kept { director: boolean; width: number }

const fit = (px: unknown) =>
  typeof px === "number" && Number.isFinite(px) ? Math.round(Math.min(DIRECTOR_MAX, Math.max(DIRECTOR_MIN, px))) : DIRECTOR_DEFAULT;

function read(): Kept {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Kept> | null;
    return { director: kept?.director !== false, width: fit(kept?.width) };
  } catch {
    return { director: true, width: DIRECTOR_DEFAULT };
  }
}

interface StudioLayout extends Kept {
  setDirector: (open: boolean) => void;
  setWidth: (px: number) => void;
}

export const useStudio = create<StudioLayout>((set, get) => {
  const put = (to: Partial<Kept>) => {
    set(to);
    const { director, width } = get();
    try { localStorage.setItem(KEY, JSON.stringify({ director, width })); } catch { /* forgets it, nothing more */ }
  };
  return {
    ...read(),
    setDirector: (director) => put({ director }),
    setWidth: (px) => put({ width: fit(px) }),
  };
});

export const showDirector = () => useStudio.getState().setDirector(true);
export const toggleDirector = () => useStudio.getState().setDirector(!useStudio.getState().director);
