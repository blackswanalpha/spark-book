/* ============================================================
   sparkBook · src/shell/SplashScreen.tsx
   Covers the window until the last session is back, so nothing
   half restored shows. It lasts exactly that long, and the mark
   only appears when it is long enough to wonder.
   ============================================================ */
import "./SplashScreen.css";

export function SplashScreen({ ready }: { ready: boolean }) {
  if (ready) return null;
  return (
    <div className="splash" role="status" aria-label="Opening sparkBook">
      <img src="/spark-mark.svg" alt="" width={48} height={48} />
    </div>
  );
}
