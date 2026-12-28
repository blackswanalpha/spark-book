/* ============================================================
   sparkBook · src/editor/MediaPlayer/session.ts
   How each open file was being watched: place, speed, loop, In and
   Out, subtitles, panel. The player unmounts whenever its tab is not
   in front, so none of this can live in the component.

   Kept by document id, in memory. Where a long film was left is also
   in prefs.ts, by path, for the next launch.
   ============================================================ */
import { useCallback, useState } from "react";
import { useDocs } from "@store/documents";
import type { AspectId, Framing } from "@/content/clips";
import type { SubtitleTrack } from "./subtitles";

/** In and Out points, in seconds. */
export interface MediaRange { in: number | null; out: number | null }
export const NO_RANGE: MediaRange = { in: null, out: null };

export interface ViewState {
  time: number;
  rate: number;
  loop: boolean;
  range: MediaRange;
  /** Path of the subtitle file on show, null for off. Missing: the user
      has not chosen, so the one beside the video is used. */
  subtitle: string | null | undefined;
  subtitleDelay: number;
  /** Subtitle files loaded from elsewhere on disk. */
  loaded: SubtitleTrack[];
  remaining: boolean;
  fill: boolean;
  deskTab: "notes" | "export";
  /** The shape whose crop is drawn over the picture. */
  guide: AspectId | null;
  framing: Framing;
  /** Where the crop sits along the side that is cut, 0 to 1. */
  cropAt: number;
}

const views = new Map<string, Partial<ViewState>>();

export function recall(docId: string): Partial<ViewState> {
  return views.get(docId) ?? {};
}

export function remember(docId: string, patch: Partial<ViewState>): void {
  if (!views.has(docId)) {
    const { docs } = useDocs.getState();
    for (const id of [...views.keys()]) if (!docs[id]) views.delete(id);
  }
  views.set(docId, { ...recall(docId), ...patch });
}

/** `useState` for a value that must still be there when the tab comes back. */
export function useViewState<K extends keyof ViewState>(
  docId: string, key: K, initial: ViewState[K],
): [ViewState[K], (next: ViewState[K]) => void] {
  const [value, setValue] = useState<ViewState[K]>(() => {
    const known = recall(docId);
    return key in known ? known[key] as ViewState[K] : initial;
  });
  const set = useCallback((next: ViewState[K]) => {
    remember(docId, { [key]: next } as Partial<ViewState>);
    setValue(next);
  }, [docId, key]);
  return [value, set];
}
