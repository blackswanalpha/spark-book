/* ============================================================
   sparkBook · src/ui/StatusBar.tsx
   Facts about the text being edited: where the cursor is, and how
   long the piece is when it is prose. Surfaces without a cursor have
   their own footers, so nothing shows for them.
   ============================================================ */
import { memo, useEffect, useRef, useState } from "react";
import type { DocMode, OpenDoc } from "@store/documents";
import "./StatusBar.css";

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
  model: "3D model",
  docx: "Word document",
};

/** The modes that edit text by line and column. */
const LINES: ReadonlySet<DocMode> = new Set(["markdown", "code"]);
const PROSE = /\.(md|markdown|mdx|txt)$/i;

/** Words in prose, without its front matter. */
export function countWords(text: string): number {
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
  return body.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’-]*/gu)?.length ?? 0;
}

/** Characters that are counted at once, in a millisecond or two. */
const SHORT = 50_000;

function Words({ text }: { text: string }) {
  const [words, setWords] = useState(() => countWords(text));
  const counted = useRef(text);
  useEffect(() => {
    if (counted.current === text) return;
    const count = () => {
      counted.current = text;
      setWords(countWords(text));
    };
    if (text.length <= SHORT) return count();
    // A long manuscript takes longer than a key may, so it waits for a pause.
    const timer = setTimeout(count, 300);
    return () => clearTimeout(timer);
  }, [text]);
  if (words === 0) return null;
  return (
    <span className="status__seg">
      {words.toLocaleString()} {words === 1 ? "word" : "words"}
      {words >= 200 && `, ${Math.round(words / 200)} min read`}
    </span>
  );
}

export const StatusBar = memo(function StatusBar({ doc }: { doc: OpenDoc }) {
  const lines = LINES.has(doc.mode);
  if (!lines && doc.mode !== "rich") return null;
  return (
    <footer className="statusbar" role="contentinfo">
      {PROSE.test(doc.name) && <Words text={doc.raw} />}
      <span className="status__spacer" />
      {lines && <span className="status__seg">Ln {doc.cursor.line}, Col {doc.cursor.col}</span>}
    </footer>
  );
});
