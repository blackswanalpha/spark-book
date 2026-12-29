/* ============================================================
   sparkBook · src/ui/Logo.tsx
   The mark: the capital B of the name, with a spark for its
   counter. It takes the colour of the text around it, and the
   spark is a real hole. The app icons are the same drawing in
   white on a blue tile (src-tauri/icons, public/spark-mark.svg).
   ============================================================ */

/** The B and the spark share one 256 grid. The B fills 44–212 by 20–236. */
export const MARK_B =
  "M58 20H142A56 56 0 0 1 175.57 120.82A60 60 0 0 1 152 236H58A14 14 0 0 1 44 222V34A14 14 0 0 1 58 20Z";
export const MARK_SPARK =
  "M114 70Q118 124 168 128Q118 132 114 186Q110 132 60 128Q110 124 114 70Z";
/** Wider in the arms, or it closes up below 32 pixels. */
const SPARK_SMALL =
  "M114 60Q125 117 172 128Q125 139 114 196Q103 139 56 128Q103 117 114 60Z";

export function Logo({ height }: { height: number }) {
  return (
    <svg className="logo" viewBox="44 20 168 216" height={height} width={(height * 168) / 216} aria-hidden="true">
      <path fill="currentColor" fillRule="evenodd" d={MARK_B + (height <= 32 ? SPARK_SMALL : MARK_SPARK)} />
    </svg>
  );
}
