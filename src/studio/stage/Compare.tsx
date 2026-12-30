/* ============================================================
   sparkBook · src/studio/stage/Compare.tsx
   A file as it is and as it was. Pictures and films lie over each other
   with a line to drag between them; anything else stands side by side.
   ============================================================ */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Take } from "@bridge/library";
import { Button } from "@ui/Button";
import { hostErrorMessage } from "@bridge/checkpoint";
import { focusBox } from "../focus";
import { kindOf, nameOf } from "../kinds";
import { pdfPage, useMediaUrl } from "../library/thumbs";
import { clock, goBackTo, useTakes } from "../takes";
import { readFile } from "@bridge/commands";
import { Prose } from "../director/Prose";
import { ModelView } from "./ModelView";
import { useVersion } from "./version";
import { WordView } from "./WordView";

function Unread({ why, onRetry }: { why?: string; onRetry: () => void }) {
  return (
    <div className="compare__none" role="alert">
      <p>{why ?? "One of the two versions could not be read."}</p>
      <Button size="sm" variant="secondary" onClick={onRetry}>Try again</Button>
    </div>
  );
}

function Wipe({ now, was, film, name, onError }: { now: string; was: string; film: boolean; name: string; onError: () => void }) {
  const [at, setAt] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const films = useRef<(HTMLVideoElement | null)[]>([]);
  const [playing, setPlaying] = useState(false);
  const runs = useRef(false);
  runs.current = playing;
  // WebKitGTK can paint a film that has not run yet as plain green.
  const wake = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const v = e.currentTarget;
    v.play().then(() => { if (!runs.current) v.pause(); }, () => {});
  };
  const move = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    setAt(Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)));
  };
  const step = (by: number) => setAt((v) => Math.min(100, Math.max(0, v + by)));
  const play = useCallback(() => {
    const [a, b] = films.current;
    if (!a || !b) return;
    if (playing) { a.pause(); b.pause(); } else { b.currentTime = Math.min(a.currentTime, b.duration || 0); void a.play().catch(() => {}); void b.play().catch(() => {}); }
    setPlaying(!playing);
  }, [playing]);
  const show = (src: string, i: number, clip?: string) => (film
    ? <video key={src} ref={(el) => { films.current[i] = el; }} src={src} muted loop playsInline preload="auto" onLoadedData={wake} onError={onError} style={{ clipPath: clip }} />
    : <img key={src} src={src} alt={i ? `${name} before` : `${name} now`} draggable={false} onError={onError} style={{ clipPath: clip }} />);
  return (
    <>
      <div
        className="wipe" ref={box}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); move(e); }}
        onPointerMove={(e) => { if (e.buttons & 1) move(e); }}
      >
        {show(now, 0)}
        {show(was, 1, `inset(0 ${100 - at}% 0 0)`)}
        <span className="wipe__tag">Before</span>
        <span className="wipe__tag">Now</span>
        <button
          type="button" className="wipe__line" style={{ left: `${at}%` }}
          role="slider" aria-label="Line between before and now" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(at)}
          onKeyDown={(e) => { if (e.key === "ArrowLeft") step(-5); else if (e.key === "ArrowRight") step(5); else return; e.preventDefault(); }}
        />
      </div>
      {film && <div className="compare__head"><Button size="sm" variant="secondary" icon={playing ? "pause" : "play"} onClick={play}>{playing ? "Pause both" : "Play both"}</Button></div>}
    </>
  );
}

function PdfSide({ path, page, version, onCount }: { path: string; page: number; version: number; onCount: (n: number) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let gone = false;
    setError(null);
    pdfPage(path, page, 1000).then(({ canvas, pages }) => {
      if (gone) return;
      onCount(pages);
      host.current?.replaceChildren(...(canvas ? [canvas] : []));
    }, (e) => { if (!gone) setError(hostErrorMessage(e)); });
    return () => { gone = true; };
  }, [path, page, version, onCount, turn]);
  return error !== null ? <Unread why={error} onRetry={() => setTurn(turn + 1)} /> : <div className="compare__media" ref={host} />;
}

function TextSide({ path, version }: { path: string; version: number }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let gone = false;
    readFile(path).then((t) => { if (!gone) { setText(t); setError(null); } }, (e) => { if (!gone) setError(hostErrorMessage(e)); });
    return () => { gone = true; };
  }, [path, version, turn]);
  if (error !== null) return <Unread why={error} onRetry={() => setTurn(turn + 1)} />;
  return <div className="compare__text" tabIndex={0}>{text !== null && <Prose text={text} root="" />}</div>;
}

interface SideProps { path: string; page: number; version: number; onCount: (n: number) => void; /** This is that version of it. */ was?: { of: string; take: Take } }
function Side({ path, page, version, onCount, was }: SideProps) {
  const kind = kindOf(path);
  const url = useMediaUrl(kind === "audio" ? path : null, version);
  if (kind === "model") return <ModelView path={path} quiet version={was} />;
  if (/\.docx$/i.test(path)) return <WordView path={path} />;
  if (/\.(pdf|ai)$/i.test(path)) return <PdfSide path={path} page={page} version={version} onCount={onCount} />;
  if (kind === "audio") return <div className="compare__media">{url ? <audio controls src={url} /> : url === false && <p className="compare__none" role="alert">This version could not be read.</p>}</div>;
  if (/\.(md|markdown)$/i.test(path)) return <TextSide path={path} version={version} />;
  return <p className="compare__none">This kind of file cannot be shown side by side. You can still go back to this version.</p>;
}

export function Compare({ path, take }: { path: string; take: Take }) {
  const kind = kindOf(path);
  const over = kind === "image" || kind === "video";
  const version = useVersion(path);
  /** Goes up with "Try again", which has to get past what the engine kept. */
  const [turn, setTurn] = useState(0);
  const [broken, setBroken] = useState(false);
  const now = useMediaUrl(over ? path : null, version + turn / 1000);
  const was = useMediaUrl(over ? take.path : null, turn);
  useEffect(() => setBroken(false), [now, was]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const count = useCallback((n: number) => setPages((p) => Math.max(p, n)), []);
  const [busy, setBusy] = useState(false);
  const close = useCallback(() => { useTakes.getState().close(); focusBox(); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector(".dd-menu, [role=dialog][data-state=open]")) return;
      e.preventDefault();
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);
  /** The very file, once it was read. */
  const itself = useMemo(() => ({ of: path, take }), [path, take]);
  return (
    <div className="compare">
      <div className="compare__head">
        <p><strong>{nameOf(path)}</strong> now, and at {clock(take.at)}</p>
        {pages > 1 && (
          <>
            <Button size="sm" variant="ghost" icon="chevron-left" aria-label="Page before" disabled={page <= 1} onClick={() => setPage(page - 1)} />
            <span>{page} / {pages}</span>
            <Button size="sm" variant="ghost" icon="chevron-right" aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)} />
          </>
        )}
        <Button size="sm" variant="secondary" icon="undo" disabled={busy} onClick={() => { setBusy(true); void goBackTo(path, take).finally(() => { setBusy(false); focusBox(); }); }}>Go back to {clock(take.at)}</Button>
        <Button size="sm" variant="primary" icon="check" title="Keep the current version (Esc)" onClick={close}>Keep the current version</Button>
      </div>
      {over ? (
        now === false || was === false || broken ? <Unread onRetry={() => setTurn(turn + 1)} />
          : now && was ? <Wipe now={now} was={was} film={kind === "video"} name={nameOf(path)} onError={() => setBroken(true)} />
          : <p className="compare__none" role="status">Opening both versions…</p>
      ) : (
        <div className="compare__two">
          <figure><figcaption>Before</figcaption><Side path={take.path} page={page} version={0} onCount={count} was={itself} /></figure>
          <figure><figcaption>Now</figcaption><Side path={path} page={page} version={version} onCount={count} /></figure>
        </div>
      )}
    </div>
  );
}
