/* ============================================================
   sparkBook · src/console/views/history/place.ts
   Where the user is in the history of a project. It outlives the list,
   which is gone while one session is looked at.
   ============================================================ */
import { create } from "zustand";
import { keepKeyboard, useConsole } from "../../layout";
import { NO_MARKS, type Filters, type Marks } from "./find";

/** As many sessions as are drawn at first, and as come with each scroll. */
export const PAGE = 60;
/** In a search the hits inside conversations stand below the sessions. */
export const FIRST_FOUND = 12;

export interface Place extends Filters {
  query: string;
  /** The row that Enter acts on. By name: the list moves with every session that goes on. */
  chosen: string | null;
  marks: Marks;
  /** How many sessions are drawn. */
  most: number;
}
const START: Place = { query: "", agent: null, branch: null, pulls: false, chosen: null, marks: NO_MARKS, most: PAGE };

const usePlaces = create<Record<string, Place>>(() => ({}));

export const usePlace = (root: string) => usePlaces((s) => s[root] ?? START);
export const placeOf = (root: string) => usePlaces.getState()[root] ?? START;
export const change = (root: string, to: Partial<Place>) => usePlaces.setState({ [root]: { ...placeOf(root), ...to } });
/** Another search or filter is another list. */
export const narrow = (root: string, to: Partial<Filters & { query: string }>) => {
  const { query } = { ...placeOf(root), ...to };
  scrolls.delete(root);
  change(root, { ...to, chosen: null, most: query.trim() ? FIRST_FOUND : PAGE });
};

/** Not in the store: nothing is drawn after it. */
export const scrolls = new Map<string, number>();

let returning = false;
/** Out of a session, to where it was opened from. */
export function goBack() {
  const { view, look } = useConsole.getState();
  returning = view === "history";
  look(null);
  // The other views know their row themselves, if there was one.
  if (!returning) keepKeyboard();
}
/** Whether the list has to take the keyboard back. Says so once. */
export function takesKeysBack(): boolean {
  const was = returning;
  returning = false;
  return was;
}
