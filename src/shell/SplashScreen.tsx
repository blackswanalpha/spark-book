/* ============================================================
   sparkBook · src/shell/SplashScreen.tsx
   Takes the opening screen away once the last session is back.
   The screen itself is in index.html, so that it moves while the
   app is still being read: the B lands, the spark spins into it
   and turns, and at the end it grows over the window.

   Nothing waits for it. The app under it takes keys and clicks
   from the moment it is ready.
   ============================================================ */
import { useEffect } from "react";

/** As long as splash-out in SplashScreen.css. */
const LEAVE_MS = 520;

export function SplashScreen({ ready }: { ready: boolean }) {
  useEffect(() => {
    const splash = document.getElementById("splash");
    if (!ready || !splash) return;
    splash.removeAttribute("role");
    splash.setAttribute("aria-hidden", "true");
    splash.dataset.ready = "";
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { splash.remove(); return; }

    // The session that is back is drawn in one long go. Leaving starts after
    // it, or it would be over before the window can show any of it.
    let timer = 0;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        splash.dataset.leaving = "";
        timer = window.setTimeout(() => splash.remove(), LEAVE_MS);
      });
    });
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [ready]);
  return null;
}
