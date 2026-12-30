/* ============================================================
   sparkBook · src/studio/library/Thumb.tsx
   A file as a picture of itself. Read only once it is in sight.
   ============================================================ */
import { memo, useEffect, useRef, useState } from "react";
import type { Media } from "@bridge/library";
import { FileIcon } from "@ui/FileIcon";
import { formatLength } from "@/content/shots";
import { kindOf, nameOf } from "../kinds";
import { stillOf, useMediaUrl, type Still } from "./thumbs";
import "./Thumb.css";

function useInSight() {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === "undefined") return;
    const eye = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { rootMargin: "160px" });
    eye.observe(ref.current);
    return () => eye.disconnect();
  }, []);
  return { ref, seen };
}

function Film({ url, over }: { url: string; over: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [length, setLength] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  // Where it is to stop, while it goes there.
  const stop = useRef<number | null>(null);
  // The first frame is often black. WebKitGTK paints about every second frame
  // that a film is only moved to as plain green, and none that it played up to.
  const rest = () => {
    const v = video.current;
    if (!v || !Number.isFinite(v.duration)) return;
    const from = Math.min(1, v.duration / 4);
    stop.current = from + Math.min(0.1, v.duration / 4);
    v.currentTime = from;
  };
  const arrive = () => { stop.current = null; setReady(true); };
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (over) { arrive(); void v.play().catch(() => {}); } else { v.pause(); rest(); }
  }, [over]);
  return (
    <>
      <video
        ref={video} src={url} muted loop playsInline preload="metadata" tabIndex={-1} style={ready ? undefined : { opacity: 0 }}
        onLoadedMetadata={(e) => { if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration); if (!over) rest(); }}
        onSeeked={(e) => { if (stop.current !== null) e.currentTarget.play().catch(arrive); }}
        onTimeUpdate={(e) => { if (stop.current !== null && e.currentTarget.currentTime >= stop.current) { e.currentTarget.pause(); arrive(); } }}
      />
      {length !== null && <time>{formatLength(Math.round(length))}</time>}
    </>
  );
}

/** The first page of a Word document, from the top of its text. */
function WordPage({ pages }: { pages: HTMLElement }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current!;
    // It is on screen in several places, and one element cannot be.
    const copy = pages.cloneNode(true) as HTMLElement;
    el.replaceChildren(copy);
    const page = copy.querySelector("section");
    if (!page) return;
    const { paddingLeft, paddingTop, width } = getComputedStyle(page);
    const text = parseFloat(width) - 2 * parseFloat(paddingLeft);
    const k = el.offsetWidth / (text * 1.15);
    copy.style.transform = `scale(${k}) translate(${text * 0.075 - parseFloat(paddingLeft)}px, ${text * 0.06 - parseFloat(paddingTop)}px)`;
  }, [pages]);
  return <span className="thumb__word" ref={ref} />;
}

function Drawn({ file }: { file: Media }) {
  const [still, setStill] = useState<Still | null>(null);
  useEffect(() => {
    let gone = false;
    void stillOf(file.path, file.modified, file.size).then((s) => { if (!gone) setStill(s); });
    return () => { gone = true; };
  }, [file.path, file.modified, file.size]);
  if (!still) return <FileIcon name={nameOf(file.path)} size={22} />;
  if (still.kind === "picture") return <img src={still.url} alt="" draggable={false} data-kind={kindOf(file.path)} />;
  if (still.kind === "word") return <WordPage pages={still.pages} />;
  if (still.kind === "text") return <span className="thumb__text"><b>{still.title}</b>{still.text}</span>;
  const top = Math.max(...still.bars, 0.01);
  return (
    <>
      <svg className="thumb__wave" viewBox={`0 0 ${still.bars.length * 3} 60`} preserveAspectRatio="none">
        {still.bars.map((b, i) => { const h = Math.max(2, (b / top) * 56); return <rect key={i} x={i * 3 + 0.5} y={30 - h / 2} width={2} height={h} />; })}
      </svg>
      <time>{formatLength(Math.round(still.seconds))}</time>
    </>
  );
}

/** `over` plays a film. */
export const Thumb = memo(function Thumb({ file, over = false }: { file: Media; over?: boolean }) {
  const { ref, seen } = useInSight();
  const kind = kindOf(file.path);
  const moving = kind === "video";
  const url = useMediaUrl(seen && (moving || kind === "image") ? file.path : null, file.modified);
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);
  return (
    <span className="thumb" ref={ref} aria-hidden>
      {!seen || broken ? <FileIcon name={nameOf(file.path)} size={22} />
        : moving ? url && <Film url={url} over={over} />
        : kind === "image" ? url && <img src={url} alt="" decoding="async" draggable={false} onError={() => setBroken(true)} />
        : <Drawn file={file} />}
    </span>
  );
});
