/* ============================================================
   sparkBook · src/console/layout.ts
   Whether the console is open, how wide it is and what it shows. Kept on
   this computer, like the width of the sidebar.
   ============================================================ */
import { create } from "zustand";
import { useProjects } from "@store/projects";
import { BORROWERS, giveKeyboard } from "@ui/useFocusReturn";
import type { AgentId } from "../agents/thread";

export const VIEWS = ["now", "history", "artifacts", "changes"] as const;
export type View = (typeof VIEWS)[number];

export const CONSOLE_MIN = 300;
export const CONSOLE_MAX = 640;
export const CONSOLE_DEFAULT = 380;
/** What is left of the editor beside it. */
export const WORK_MIN = 320;
/** From here on there is room for both. Below it the console lies over the editor. */
export const BESIDE = WORK_MIN + CONSOLE_MIN;
const KEY = "spark.console";

/** A session looked at from close by. */
export interface Opened { agent: AgentId; id: string }

interface Kept { open: boolean; width: number; view: View }

const fit = (px: unknown) =>
  typeof px === "number" && Number.isFinite(px) ? Math.round(Math.min(CONSOLE_MAX, Math.max(CONSOLE_MIN, px))) : CONSOLE_DEFAULT;

function read(): Kept {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Kept> | null;
    return { open: kept?.open === true, width: fit(kept?.width), view: VIEWS.find((v) => v === kept?.view) ?? "now" };
  } catch {
    return { open: false, width: CONSOLE_DEFAULT, view: "now" };
  }
}

interface ConsoleLayout extends Kept {
  /** Shown in place of the view, until the user goes back. */
  session: Opened | null;
  setOpen: (open: boolean) => void;
  setWidth: (px: number) => void;
  show: (view: View) => void;
  look: (session: Opened | null) => void;
}

export const useConsole = create<ConsoleLayout>((set, get) => {
  const put = (to: Partial<ConsoleLayout>) => {
    set(to);
    const { open, width, view } = get();
    try { localStorage.setItem(KEY, JSON.stringify({ open, width, view })); } catch { /* forgets it, nothing more */ }
  };
  return {
    ...read(),
    session: null,
    setOpen: (open) => {
      const had = !open && document.activeElement?.closest(".console");
      put({ open });
      if (had) whenLost(() => { if (outside?.isConnected) giveKeyboard(outside); });
    },
    setWidth: (px) => put({ width: fit(px) }),
    show: (view) => put({ open: true, view, session: null }),
    look: (session) => put(session ? { open: true, session } : { session: null }),
  };
});

/** What had the keyboard last beside the console. The top bar has it only to
    open and close things. */
let outside: HTMLElement | null = null;
document.addEventListener("focusin", ({ target }) => {
  if (target instanceof HTMLElement && !target.closest(`.console, .topbar, ${BORROWERS}`)) outside = target;
});

/** Does it when what has the keyboard now goes away and nothing else takes it. */
function whenLost(run: () => void) {
  requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) run(); });
}

/** What was opened from the console must not lie under it. */
export function makeWay() {
  const room = document.querySelector(".crow")?.clientWidth;
  if (room && room < BESIDE && useConsole.getState().open) useConsole.getState().setOpen(false);
}

/* A session belongs to one project, also while the console is closed. */
useProjects.subscribe((now, before) => {
  if (now.activeId !== before.activeId) useConsole.setState({ session: null });
});

/** Takes the keyboard to the field on top. */
export const FOCUS_EVENT = "spark:console:focus";

/** The first time, the console is still being read when it is asked for. */
let wanted = false;

/** The keyboard goes to the field on top, as soon as there is one. */
export function focusConsole() {
  wanted = true;
  // What shows now is drawn on the next frame.
  requestAnimationFrame(giveFocus);
}

/** For a button that goes away with its press. */
export const keepKeyboard = () => whenLost(focusConsole);

/** Called by the console too, once it is there. */
export function giveFocus() {
  if (!wanted || !document.getElementById("console-view")) return;
  wanted = false;
  window.dispatchEvent(new CustomEvent(FOCUS_EVENT));
}

export function toggleConsole() {
  const { open, setOpen } = useConsole.getState();
  setOpen(!open);
  if (open) wanted = false;
  else focusConsole();
}
