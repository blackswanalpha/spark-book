/* ============================================================
   sparkBook · src/shell/DocSurface.tsx
   The surface of an open file, by its mode.
   ============================================================ */
import { Suspense, lazy, memo, useState, type ComponentType } from "react";
import { CodeEditor } from "@editor/CodeEditor";
import { MarkdownEditor } from "@editor/MarkdownEditor";
import { HtmlPreview } from "@editor/HtmlPreview";
import { SvgEditor } from "@editor/SvgEditor";
import { SurfaceBoundary } from "@shell/SurfaceBoundary";
import type { DocMode, OpenDoc } from "@store/documents";

/* The heavier surfaces are code-split: pdf.js alone is larger than the
   rest of the renderer, and a markdown session should never pay for it. */
const ImageViewer = lazy(() => import("@editor/ImageViewer").then((m) => ({ default: m.ImageViewer })));
const ImageEditor = lazy(() => import("@editor/ImageEditor").then((m) => ({ default: m.ImageEditor })));
const AnimationBuilder = lazy(() => import("@editor/AnimationBuilder").then((m) => ({ default: m.AnimationBuilder })));
const PdfReader = lazy(() => import("@editor/PdfReader").then((m) => ({ default: m.PdfReader })));
const MediaPlayer = lazy(() => import("@editor/MediaPlayer").then((m) => ({ default: m.MediaPlayer })));
const SocialComposer = lazy(() => import("@editor/SocialComposer").then((m) => ({ default: m.SocialComposer })));
const Storyboard = lazy(() => import("@editor/Storyboard").then((m) => ({ default: m.Storyboard })));
const readRich = () => import("@editor/RichEditor").then((m) => ({ default: m.RichEditor }));
const RichEditor = lazy(readRich);
const ModelSurface = lazy(() => import("@studio/stage/ModelView").then((m) => ({ default: m.ModelSurface })));
const WordSurface = lazy(() => import("@studio/stage/WordView").then((m) => ({ default: m.WordSurface })));

const SURFACES: Record<DocMode, ComponentType<{ docId: string }>> = {
  markdown: MarkdownEditor,
  rich: RichEditor,
  code: CodeEditor,
  html: HtmlPreview,
  svg: SvgEditor,
  image: ImageViewer,
  imageedit: ImageEditor,
  animation: AnimationBuilder,
  pdf: PdfReader,
  video: MediaPlayer,
  audio: MediaPlayer,
  social: SocialComposer,
  storyboard: Storyboard,
  model: ModelSurface,
  docx: WordSurface,
};

/** Reads the rich text editor before it is asked for. After that a file goes
    from Markdown to rich text at once: `lazy` says "Opening…" for a moment
    even when it has the code, and a key typed then is lost. */
export const readAhead = () => readRich().then((m) => { SURFACES.rich = m.default; }, () => {});

/** `mode` shows it another way than its tab says. Needs a `key` of file and
    mode: the surface is the same one for as long as it is shown, whatever is
    read meanwhile. */
export const DocSurface = memo(function DocSurface({ doc, mode = doc.mode }: { doc: Pick<OpenDoc, "id" | "name" | "mode">; mode?: DocMode }) {
  const [Surface] = useState(() => SURFACES[mode]);
  return (
    <SurfaceBoundary doc={doc}>
      <Suspense fallback={<div className="app__surface-loading">Opening {doc.name}…</div>}>
        <Surface docId={doc.id} />
      </Suspense>
    </SurfaceBoundary>
  );
});
