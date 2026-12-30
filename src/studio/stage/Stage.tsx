/* ============================================================
   sparkBook · src/studio/stage/Stage.tsx
   What the user and the agents look at together: the file in front, or
   two versions of it side by side.
   ============================================================ */
import { Suspense, lazy, memo, useEffect, useState, type Ref } from "react";
import { ConflictBanner } from "@shell/ConflictBanner";
import { DocSurface } from "@shell/DocSurface";
import { Preview } from "@editor/MarkdownEditor/Preview";
import { followLink } from "@editor/shared/text/followLink";
import { OnlyLook } from "@editor/shared/onlyLook";
import type { OpenDoc } from "@store/documents";
import { focusBox } from "../focus";
import { stageMode } from "../kinds";
import { useMarks } from "../marks";
import { useTakes } from "../takes";
import { PointLayer } from "./PointLayer";
import { wayToPoint } from "./point";
import "./Stage.css";

const Compare = lazy(() => import("./Compare").then((m) => ({ default: m.Compare })));

/** A drawing as a picture. Its editor is in Terminal mode. */
function Drawing({ doc }: { doc: OpenDoc }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([doc.raw], { type: "image/svg+xml" }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [doc.raw]);
  return <div className="svgv" tabIndex={0} data-takes-keys>{url && <img src={url} alt={doc.name} draggable={false} />}</div>;
}

/** Nothing on the page is changed by hand. */
const nothing = () => false;
/** A text as its page. */
function Page({ doc }: { doc: OpenDoc }) {
  const follow = (e: React.MouseEvent<HTMLDivElement>) => followLink(e, doc.path);
  return (
    <div className="pagev" tabIndex={0} data-takes-keys onClick={follow} onAuxClick={follow}>
      <Preview docId={doc.id} raw={doc.raw} docPath={doc.path} onTick={nothing} onUndo={nothing} />
    </div>
  );
}

export const Stage = memo(function Stage({ doc, surfaceRef }: { doc: OpenDoc; surfaceRef: Ref<HTMLDivElement> }) {
  const mode = stageMode(doc);
  const pointing = useMarks((s) => s.pointing);
  const comparing = useTakes((s) => (s.comparing && s.comparing.path === doc.path ? s.comparing : null));
  useEffect(() => () => useMarks.getState().setPointing(false), [doc.id]);
  useEffect(() => {
    if (!pointing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector(".dd-menu")) return;
      e.preventDefault();
      e.stopPropagation();
      useMarks.getState().setPointing(false);
      focusBox();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [pointing]);
  // Going to another file ends the comparison.
  useEffect(() => () => { if (useTakes.getState().comparing?.path === doc.path) useTakes.getState().close(); }, [doc.id]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="stage" aria-label="Stage">
      {doc.conflict && <ConflictBanner doc={doc} />}
      {comparing ? (
        <Suspense fallback={<p className="compare__none">Opening both versions…</p>}><Compare key={comparing.take.id} path={comparing.path} take={comparing.take} /></Suspense>
      ) : (
        <div key={doc.id + mode} className="app__surface" ref={surfaceRef}>
          <OnlyLook.Provider value>
            {mode === "svg" ? <Drawing doc={doc} /> : mode === "markdown" || mode === "rich" ? <Page doc={doc} /> : <DocSurface doc={doc} mode={mode} />}
          </OnlyLook.Provider>
          {pointing && wayToPoint(doc) === "layer" && <PointLayer doc={doc} />}
        </div>
      )}
    </section>
  );
});
