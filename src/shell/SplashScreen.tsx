/* ============================================================
   sparkBook · src/shell/SplashScreen.tsx
   Covers the window until the last session is back, so nothing
   half restored shows. The B lands, the spark spins into it and
   turns while the session loads. Once it is back the spark grows
   over the window and is gone.

   Loading is never held up for the animation: the app under it
   takes keys and clicks from the moment it is ready.
   ============================================================ */
import { useEffect, useRef, useState } from "react";
import { MARK_B, MARK_SPARK } from "@ui/Logo";
import "./SplashScreen.css";

/** As long as the last movement in SplashScreen.css. */
const LEAVE_MS = 520;
/** A start this short has shown nothing yet, so nothing needs to leave. */
const UNSEEN_MS = 120;

export function SplashScreen({ ready }: { ready: boolean }) {
  const [gone, setGone] = useState(false);
  const since = useRef(performance.now());

  useEffect(() => {
    if (!ready) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (still || performance.now() - since.current < UNSEEN_MS) { setGone(true); return; }
    const t = setTimeout(() => setGone(true), LEAVE_MS);
    return () => clearTimeout(t);
  }, [ready]);

  if (gone) return null;
  return (
    <div
      className="splash"
      data-leaving={ready || undefined}
      {...(ready ? { "aria-hidden": true } : { role: "status", "aria-label": "Opening sparkBook" })}
    >
      {/* The B and the spark are elements of their own, not two paths of one
          picture: only then do they move while the page is busy loading. */}
      <div className="splash__mark" aria-hidden="true">
        <svg className="splash__b" viewBox="0 0 256 256"><path d={MARK_B} /></svg>
        <svg className="splash__spark" viewBox="0 0 256 256"><path d={MARK_SPARK} /></svg>
      </div>
      <div className="splash__name" aria-hidden="true">
        {[..."sparkBook"].map((c, i) => <span key={i} style={{ "--i": i } as React.CSSProperties}>{c}</span>)}
      </div>
    </div>
  );
}
