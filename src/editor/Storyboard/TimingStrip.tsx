/* The whole video as a strip: each shot as wide as it is long. */
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { formatLength, type Shot } from "@/content/shots";
import { useSurface } from "./surface";

export interface LengthPreview { index: number; seconds: number }

interface Drag { index: number; x: number; from: number; pxPerSecond: number; span: number; seconds: number }

/** Pixels around the place it was taken where an edge is not being pulled. */
const SLACK = 3;

const tenth = (n: number) => Math.max(0.1, Math.round(n * 10) / 10);

export function TimingStrip({ shots, target, selected, onGo, onPreview, onResize }: {
  /** With the length that is being dragged already in them. */
  shots: Shot[];
  target: number | null;
  selected: number;
  onGo: (index: number) => void;
  onPreview: (preview: LengthPreview | null) => void;
  onResize: (index: number, seconds: number) => void;
}) {
  const { select } = useSurface();
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [frozen, setFrozen] = useState<number | null>(null);

  const total = shots.reduce((n, s) => n + s.seconds, 0);
  const over = target !== null && total > target + 0.05 ? total - target : 0;
  // The strip keeps its scale under a drag, or the edge would run from the pointer.
  const span = frozen ?? (Math.max(total, target ?? 0) || 1);
  const estimated = shots.some((s) => s.duration === null && s.seconds > 0);

  const stop = (keep: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setFrozen(null);
    onPreview(null);
    if (keep && d.seconds !== d.from) onResize(d.index, d.seconds);
    // A press that did not pull is a click, and an edge can be most of a short shot.
    else if (keep) onGo(d.index);
  };
  const cancel = useRef(stop);
  cancel.current = stop;

  useEffect(() => {
    if (frozen === null) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      cancel.current(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [frozen]);

  const onDown = (e: PointerEvent<HTMLElement>, index: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const width = trackRef.current?.getBoundingClientRect().width || 1;
    const from = shots[index].seconds;
    drag.current = { index, x: e.clientX, from, seconds: from, span, pxPerSecond: width / span };
    setFrozen(span);
    select(index);
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const by = e.clientX - d.x;
    const seconds = Math.abs(by) < SLACK ? d.from : tenth(d.from + by / d.pxPerSecond);
    if (seconds === d.seconds) return;
    d.seconds = seconds;
    onPreview({ index: d.index, seconds });
  };
  const onEdgeKey = (e: KeyboardEvent, index: number) => {
    const by = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
    if (!by || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    onResize(index, tenth(shots[index].seconds + by * (e.shiftKey ? 1 : 0.1)));
  };

  return (
    <div className="shots-strip">
      <div ref={trackRef} className="shots-strip__track" style={{ "--count": shots.length } as CSSProperties} data-dragging={frozen !== null || undefined}
        role="group" aria-label="Length of each shot">
        {shots.map((shot, i) => {
          const length = shot.seconds ? formatLength(shot.seconds) : "no length";
          const edge = {
            role: "slider",
            "aria-label": `End of shot ${i + 1}`,
            "aria-valuemin": 0,
            "aria-valuenow": shot.seconds,
            "aria-valuetext": length,
          };
          return (
            <div key={i} className="shots-strip__shot" style={{ width: `${(shot.seconds / span) * 100}%` }}
              data-selected={i === selected || undefined} data-estimated={shot.duration === null || undefined}>
              <button
                type="button"
                data-segment={i}
                tabIndex={i === selected ? 0 : -1}
                aria-label={`Go to shot ${i + 1}${shot.name ? `, ${shot.name}` : ""}, ${length}`}
                title={`${i + 1}. ${shot.name || "No name"}, ${shot.duration === null && shot.seconds ? "about " : ""}${length}`}
                onClick={() => onGo(i)}
              >
                <span className="shots-strip__number">{i + 1}</span>
                <span className="shots-strip__name">{drag.current?.index === i ? length : shot.name}</span>
              </button>
              <span
                {...edge}
                className="shots-strip__edge"
                tabIndex={i === selected ? 0 : -1}
                title="Drag to change the length. With the keyboard, use the arrow keys."
                onPointerDown={(e) => onDown(e, i)}
                onPointerMove={onMove}
                onPointerUp={() => stop(true)}
                onPointerCancel={() => stop(false)}
                onKeyDown={(e) => onEdgeKey(e, i)}
              />
            </div>
          );
        })}
        {target !== null && over > 0 && (
          <span className="shots-strip__over" style={{ left: `${(target / span) * 100}%` }} aria-hidden="true" />
        )}
      </div>
      <p className="shots-strip__total">
        <strong>{estimated && "about "}{formatLength(total)}</strong>
        {target !== null && <span className="shots-strip__of"> of {formatLength(target)}</span>}
        {target !== null && total > 0 && Math.abs(total - target) >= 0.05 && (
          <span className="shots-strip__left" data-over={over > 0 || undefined}>
            {over > 0 ? `${formatLength(tenth(over))} over` : `${formatLength(tenth(target - total))} left`}
          </span>
        )}
      </p>
    </div>
  );
}
