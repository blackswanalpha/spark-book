/* ============================================================
   sparkBook · src/shell/SplashScreen.tsx
   Takes the opening screen away once the last session is back.
   The screen itself is in index.html, so that it moves while the
   app is still being read: the B lands, the spark spins into it
   and turns, and at the end the screen slides off to the right.

   Nothing waits for it. The app under it takes keys and clicks
   from the moment it is ready.
   ============================================================ */
import { useEffect } from "react";

/** Two frames this close together: the window is drawn smoothly. */
const SMOOTH_MS = 50;
/** How long the slide waits for that, once the session has been drawn. */
const WAIT_MS = 600;
/** The screen goes at the end of splash-slide in SplashScreen.css. This is for
    a slide that never ends, as in a window that is not shown. */
const GONE_MS = 2000;

export function SplashScreen({ ready }: { ready: boolean }) {
  useEffect(() => {
    const splash = document.getElementById("splash");
    if (!ready || !splash) return;
    splash.removeAttribute("role");
    splash.setAttribute("aria-hidden", "true");
    splash.dataset.ready = "";
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { splash.remove(); return; }

    let timer = 0;
    let last = 0;
    let drawn = 0;
    // The session that is back is drawn in one long go, and the file in front
    // is opened after it. A slide in the middle of that would be over before
    // the window can show it.
    const next = (now: number) => {
      if (last) {
        drawn ||= now;
        if (now - last < SMOOTH_MS || now - drawn > WAIT_MS) {
          splash.dataset.leaving = "";
          timer = window.setTimeout(() => splash.remove(), GONE_MS);
          return;
        }
      }
      last = now;
      frame = requestAnimationFrame(next);
    };
    let frame = requestAnimationFrame(next);
    // The animations of the B and the letters end here too.
    const ended = (e: Event) => { if (e.target === splash && splash.dataset.leaving !== undefined) splash.remove(); };
    splash.addEventListener("animationend", ended);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); splash.removeEventListener("animationend", ended); };
  }, [ready]);
  return null;
}
