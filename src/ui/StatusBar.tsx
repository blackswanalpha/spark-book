/* ============================================================
   sparkBook · src/ui/StatusBar.tsx
   Status bar segments: mode, language, encoding, Ln:Col. Whether the
   file is unsaved shows on its tab and in the top bar.

   The mode chip opens a menu of the surfaces this document can be
   shown in. It used to render as a button with no handler, so it
   looked clickable and did nothing.
   ============================================================ */
import "./StatusBar.css";

import type { DocMode } from "@store/documents";
import { DropdownContent, DropdownRoot, DropdownTrigger } from "./Dropdown";

export const MODE_LABELS: Record<DocMode, string> = {
  markdown: "Markdown",
  rich: "Rich text",
  code: "Code",
  html: "HTML preview",
  svg: "SVG editor",
  image: "Image viewer",
  imageedit: "Image editor",
  animation: "Animation",
  social: "Social post",
  storyboard: "Storyboard",
  pdf: "PDF",
  video: "Video",
  audio: "Audio",
};

/** The modes that edit text by line and column. */
const TEXT: ReadonlySet<DocMode> = new Set(["markdown", "code"]);

export function StatusBar({
  mode, language, line, col, modes = [], onModeSelect,
}: {
  mode: DocMode;
  language?: string;
  line: number;
  col: number;
  /** Surfaces the document can switch to, its current one included. */
  modes?: DocMode[];
  onModeSelect?: (mode: DocMode) => void;
}) {
  const chip = (
    <>
      <span className="status__chip">{MODE_LABELS[mode]}</span>
      {language && <span className="status__lang">{language}</span>}
    </>
  );
  const switchable = modes.length > 1 && onModeSelect;

  return (
    <footer className="statusbar" role="contentinfo">
      {switchable ? (
        <DropdownRoot>
          <DropdownTrigger asChild>
            <button
              type="button"
              className="status__seg status__mode"
              aria-label={`Mode: ${MODE_LABELS[mode]}. Switch mode`}
              title="Switch mode"
            >
              {chip}
            </button>
          </DropdownTrigger>
          <DropdownContent
            align="start"
            entries={modes.map((m) => ({
              id: m,
              label: MODE_LABELS[m],
              icon: m === mode ? "check" : `mode-${m}`,
            }))}
            onSelect={(id) => onModeSelect(id as DocMode)}
          />
        </DropdownRoot>
      ) : (
        <span className="status__seg" aria-label={`Mode: ${MODE_LABELS[mode]}`}>
          {chip}
        </span>
      )}
      <span className="status__spacer" />
      {TEXT.has(mode) && (
        <>
          <span className="status__seg">UTF-8</span>
          <span className="status__seg">Ln {line}, Col {col}</span>
        </>
      )}
    </footer>
  );
}
