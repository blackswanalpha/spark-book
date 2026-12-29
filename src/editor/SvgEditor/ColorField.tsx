/* ============================================================
   sparkBook · src/editor/SvgEditor/ColorField.tsx
   A colour as a swatch to pick from and a hex value to type.
   ============================================================ */
import { useState } from "react";
import "./ColorField.css";

export const isHex = (value: string) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);
/** #rgb as #rrggbb, the only form a colour picker takes. */
export const longHex = (hex: string) => (hex.length === 4 ? hex.replace(/[^#]/g, "$&$&") : hex);

export function ColorField({ label, value, onChange }: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
}) {
  // Half a colour is not one, so it stays here until it is.
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <span className="colorfield">
      <input type="color" aria-label={label} title={label} value={longHex(value)} onChange={(e) => onChange(e.target.value)} />
      <input type="text" aria-label={`${label} hex value`} value={draft ?? value} spellCheck={false} maxLength={7}
        onChange={(e) => {
          setDraft(e.target.value);
          if (isHex(e.target.value)) onChange(longHex(e.target.value));
        }}
        onBlur={() => setDraft(null)} />
    </span>
  );
}
