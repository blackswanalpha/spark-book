/* ============================================================
   sparkBook · src/editor/MediaPlayer/CropGuide.tsx
   The part of the picture an upright or square export keeps, drawn
   over the video and dragged into place.
   ============================================================ */
import { useRef } from "react";
import { ASPECTS, cropBox, type AspectId } from "@/content/clips";

/** One arrow press, as a share of the way. With Shift ten times that. */
const NUDGE = 0.01;

export function CropGuide({ aspect, at, width, height, stage, fill, onAt, onTap }: {
  aspect: AspectId;
  /** 0 to 1 along the side that is cut. */
  at: number;
  /** The picture, in its own pixels. */
  width: number;
  height: number;
  stage: { width: number; height: number };
  fill: boolean;
  onAt: (at: number) => void;
  /** A click that moved nothing: the picture is under there. */
  onTap: () => void;
}) {
  const grab = useRef<{ from: number; at: number; moved: boolean } | null>(null);
  const box = cropBox(width, height, aspect, at);
  const scale = (fill ? Math.max : Math.min)(stage.width / width, stage.height / height);
  if (!box.axis || !(scale > 0)) return null;
  const across = box.axis === "x";
  const room = (across ? width - box.width : height - box.height) * scale;
  const set = (next: number) => onAt(Math.max(0, Math.min(1, next)));
  const pointer = (e: React.PointerEvent) => (across ? e.clientX : e.clientY);
  const percent = Math.round(at * 100);

  return (
    <div className="mp-crop">
      <div
        className={`mp-crop__box ${across ? "" : "is-upright"}`}
        role="slider"
        tabIndex={0}
        aria-label={`Crop position, ${ASPECTS[aspect].label}`}
        aria-orientation={across ? "horizontal" : "vertical"}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent}% from the ${across ? "left" : "top"}`}
        style={{
          left: (stage.width - width * scale) / 2 + box.x * scale,
          top: (stage.height - height * scale) / 2 + box.y * scale,
          width: box.width * scale,
          height: box.height * scale,
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          grab.current = { from: pointer(e), at, moved: false };
        }}
        onPointerMove={(e) => {
          const g = grab.current;
          if (!g) return;
          const by = pointer(e) - g.from;
          if (!g.moved && Math.abs(by) < 3) return;
          g.moved = true;
          set(g.at + by / room);
        }}
        onPointerUp={() => {
          if (grab.current && !grab.current.moved) onTap();
          grab.current = null;
        }}
        onPointerCancel={() => { grab.current = null; }}
        onKeyDown={(e) => {
          const by = e.shiftKey ? NUDGE * 10 : NUDGE;
          const next = e.key === "ArrowLeft" || e.key === "ArrowUp" ? at - by
            : e.key === "ArrowRight" || e.key === "ArrowDown" ? at + by
            : e.key === "Home" ? 0 : e.key === "End" ? 1 : null;
          if (next == null) return;
          e.preventDefault();
          set(next);
        }}
      />
    </div>
  );
}
