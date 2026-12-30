/* ============================================================
   sparkBook · src/shell/ViewSwitch.tsx
   The ways the open file can be shown, side by side in the top bar.
   ============================================================ */
import { Icon } from "@ui/Icon";
import { chosenMark, motion } from "@motion/index";
import { MODE_LABELS } from "@ui/StatusBar";
import { useDocs, viewsOf, type DocMode, type OpenDoc } from "@store/documents";
import "./ViewSwitch.css";

const LABELS: Partial<Record<DocMode, string>> = {
  code: "Source",
  rich: "Rich text",
  html: "Preview",
  svg: "Draw",
  image: "View",
  imageedit: "Edit",
  social: "Compose",
};

export function ViewSwitch({ doc }: { doc: Pick<OpenDoc, "id" | "mode"> }) {
  // One string: which views there are depends on the text, and seldom changes.
  const views = useDocs((s) => (s.docs[doc.id] ? viewsOf(s.docs[doc.id]).join(" ") : "")).split(" ") as DocMode[];
  if (views.length < 2) return null;
  return (
    <div className="views" role="group" aria-label="View">
      {views.map((mode) => {
        const label = LABELS[mode] ?? MODE_LABELS[mode];
        return (
          <button
            key={mode}
            type="button"
            data-opens-file
            aria-pressed={mode === doc.mode}
            title={label}
            onClick={() => useDocs.getState().setMode(doc.id, mode)}
          >
            {mode === doc.mode && <motion.i className="views__mark" {...chosenMark(`view-${doc.id}`)} />}
            <Icon name={`mode-${mode}`} size={14} />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
