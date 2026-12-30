/* ============================================================
   sparkBook · src/studio/stage/Stage.tsx
   What the user and the agents look at together: the file in front, or
   two versions of it side by side.
   ============================================================ */
import { Suspense, lazy, memo, useCallback, useEffect, useRef, useState, type Ref } from "react";
import { ConflictBanner } from "@shell/ConflictBanner";
import { DocSurface } from "@shell/DocSurface";
import { Preview } from "@editor/MarkdownEditor/Preview";
import { followLink } from "@editor/shared/text/followLink";
import { AskForButton } from "@editor/shared/AskFor";
import { AskFor, OnlyLook } from "@editor/shared/onlyLook";
import { useDocs, type OpenDoc } from "@store/documents";
import { askAgent } from "../ask";
import { focusBox, focusStage } from "../focus";
import { nameOf, stageMode } from "../kinds";
import { useMarks } from "../marks";
import { hear, inFront, putAway, silent, useSound } from "../sound";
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

/** PostScript, which opens as text. */
function Artwork() {
  return <div className="stage__none" role="alert" tabIndex={0} data-takes-keys><p>sparkBook cannot show EPS artwork.</p><AskForButton what="a PNG" /></div>;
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

/** With nothing in front it is out of sight, and there only for a sound that
    plays on. */
export const Stage = memo(function Stage({ doc, surfaceRef }: { doc: OpenDoc | null; surfaceRef: Ref<HTMLDivElement> }) {
  const mode = doc && stageMode(doc);
  const id = doc?.id ?? null;
  const pointing = useMarks((s) => s.pointing);
  const comparing = useTakes((s) => (s.comparing && s.comparing.path === doc?.path ? s.comparing : null));
  const kept = useSound((s) => s.id);
  const sound = useDocs((s) => s.docs[(mode === "audio" ? id : kept) ?? ""]) ?? null;
  const pane = useRef<HTMLElement>(null);
  // It does not follow into Terminal mode.
  useEffect(() => { const deaf = hear(pane.current!); return () => { deaf(); putAway(); }; }, []);
  useEffect(() => inFront(id), [id, sound === null]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (comparing && id) silent(id); }, [comparing, id]);
  // Its player was there all along, so it does not take the keys by itself.
  useEffect(() => { if (mode === "audio") focusStage(); }, [mode, id]);
  const path = doc?.path;
  // By its name: another file may be on the stage when the message goes.
  const ask = useCallback((what: string) => askAgent(`Make ${what} of ${path ? nameOf(path) : "this file"} and keep the original.`), [path]);
  useEffect(() => () => useMarks.getState().setPointing(false), [id]);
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
  useEffect(() => () => { if (doc && useTakes.getState().comparing?.path === doc.path) useTakes.getState().close(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="stage" aria-label="Stage" ref={pane} hidden={!doc}>
      <OnlyLook.Provider value>
        <AskFor.Provider value={ask}>
          {doc?.conflict && <ConflictBanner doc={doc} />}
          {comparing && <Suspense fallback={<p className="compare__none">Opening both versions…</p>}><Compare key={comparing.take.id} path={comparing.path} take={comparing.take} /></Suspense>}
          {doc && mode && mode !== "audio" && !comparing && (
            <div key={doc.id + mode} className="app__surface" ref={surfaceRef}>
              {mode === "image" && !doc.binary ? <Artwork />
                : mode === "svg" ? <Drawing doc={doc} /> : mode === "markdown" || mode === "rich" ? <Page doc={doc} /> : <DocSurface doc={doc} mode={mode} />}
              {pointing && wayToPoint(doc) === "layer" && <PointLayer doc={doc} />}
            </div>
          )}
          {/* One place for both, so that it plays on while it goes out of sight and comes back. */}
          {sound && !(comparing && sound.id === id) && (
            <div key={`sound ${sound.id}`} className="app__surface" data-sound hidden={sound.id !== id} ref={sound.id === id ? surfaceRef : undefined}>
              <DocSurface doc={sound} mode="audio" />
            </div>
          )}
        </AskFor.Provider>
      </OnlyLook.Provider>
    </section>
  );
});
