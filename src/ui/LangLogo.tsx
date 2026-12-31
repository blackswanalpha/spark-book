/* ============================================================
   sparkBook · src/ui/LangLogo.tsx
   Real SVG language logo icons from the VS Code Material Icon
   Theme. Looks up the icon name from our internal `LangId` (file
   extension) and renders the official logo.

   Used by:
     • The code editor's language chip (top-left pill)
     • The file tree in the side bar
     • Any consumer that does `<Icon name="lang-dart" />` —
       the alias `lang-dart` keeps working too (DartIcon).

   Exports:
     • LangLogo — React component (forwardRef)
   ============================================================ */

import { forwardRef, type CSSProperties } from "react";
import { LANG_ICON_NAME } from "./iconNames";
import { LANG_ICONS } from "./langIcons";

interface LangLogoProps {
  langId: string;
  size?: number | string;
  className?: string;
  style?: CSSProperties;
  title?: string;
  opacity?: number;
}

export const LangLogo = forwardRef<HTMLSpanElement, LangLogoProps>(function LangLogo(
  { langId, size = 16, className, style, title, opacity },
  ref,
) {
  const normalized = String(langId ?? "").toLowerCase().trim();
  const svg = (LANG_ICONS[LANG_ICON_NAME[normalized]] ?? LANG_ICONS.file)
    // The svgs have no width/height of their own, they rely on the
    // container. 100% makes a 14px wrapper constrain a 32px viewBox.
    .replace("<svg", '<svg width="100%" height="100%" style="display:block"');

  const cls = ["lang-logo", className].filter(Boolean).join(" ");
  const wrapStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: size,
    height: size,
    lineHeight: 0,
    opacity: opacity ?? 0.95,
    flex: "0 0 auto",
    ...style,
  };

  return (
    <span
      ref={ref}
      className={cls}
      style={wrapStyle}
      title={title ?? normalized}
      aria-hidden={title ? undefined : true}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
});
