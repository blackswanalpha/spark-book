/* ============================================================
   sparkBook · src/shell/DocSurface.tsx
   The surface of an open file, by its mode.
   ============================================================ */
import { Suspense, lazy, memo, type ComponentType } from "react";
import { CodeEditor } from "@editor/CodeEditor";
import { MarkdownEditor } from "@editor/MarkdownEditor";
import { RichEditor } from "@editor/RichEditor";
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

/** `mode` shows it another way than its tab says. */
export const DocSurface = memo(function DocSurface({ doc, mode = doc.mode }: { doc: OpenDoc; mode?: DocMode }) {
  const Surface = SURFACES[mode];
  return (
    <SurfaceBoundary doc={doc}>
      <Suspense fallback={<div className="app__surface-loading">Opening {doc.name}…</div>}>
        <Surface docId={doc.id} />
      </Suspense>
    </SurfaceBoundary>
  );
});
