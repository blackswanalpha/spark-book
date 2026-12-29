/* The storyboard as a film: every picture for as long as its shot, with
   the voiceover as a caption. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Button } from "@ui/Button";
import { cuesOf, formatLength, startTimes, totalSeconds, type Storyboard } from "@/content/shots";
import { keepKeys, ownsSpace, useClock } from "./clock";
import { Picture } from "./ShotParts";
import { ratioOf } from "./sizes";

export function Animatic({ board, docPath, from, onLeave }: {
  board: Storyboard; docPath: string | null; from: number; onLeave: (shot: number) => void;
}) {
  const { shots } = board;
  const starts = useMemo(() => startTimes(shots), [shots]);
  const cues = useMemo(() => cuesOf(board), [board]);
  const total = totalSeconds(board);

  // A shot without a length at the end would start where the film stops.
  const time = useRef(starts[from] < total ? starts[from] : 0);
  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);

  /** What is on screen at a time. Shots without a length never are. */
  const at = useCallback((t: number) => {
    let shot = 0;
    shots.forEach((s, i) => { if (s.seconds > 0 && starts[i] <= t) shot = i; });
    return { shot, cue: cues.findIndex((c) => t >= c.start && (t < c.end || c.end === total)) };
  }, [shots, starts, cues, total]);

  const [now, setNow] = useState(() => at(time.current));
  const seek = useCallback((t: number) => {
    time.current = Math.max(0, Math.min(total, t));
    barRef.current?.style.setProperty("--at", String(total ? time.current / total : 0));
    barRef.current?.setAttribute("aria-valuenow", time.current.toFixed(1));
    if (clockRef.current) clockRef.current.textContent = formatLength(Math.floor(time.current * 10) / 10);
    const next = at(time.current);
    setNow((was) => (was.shot === next.shot && was.cue === next.cue ? was : next));
  }, [at, total]);

  const { playing, setPlaying } = useClock((dt) => {
    seek(time.current + dt);
    return time.current < total;
  });
  const toggle = () => {
    if (!playing && time.current >= total) seek(0);
    setPlaying(!playing && total > 0);
  };

  useLayoutEffect(() => { seek(time.current); }, [seek]);
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
    setPlaying(total > 0);
    // Only on opening: an edit from the terminal must not start it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const step = (by: 1 | -1) => {
    // Back goes to the start of this shot first, as players do.
    const timed = starts.filter((_, i) => shots[i].seconds > 0);
    const target = by > 0
      ? timed.find((s) => s > time.current + 0.01) ?? total
      : [...timed].reverse().find((s) => s < time.current - 0.4) ?? 0;
    seek(target);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    switch (e.key) {
      case " ": if (ownsSpace(e.target)) return; toggle(); break;
      case "Escape": onLeave(now.shot); break;
      case "ArrowLeft": step(-1); break;
      case "ArrowRight": step(1); break;
      case "Home": seek(0); break;
      case "End": seek(total); break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  const scrub = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    seek(((e.clientX - box.left) / (box.width || 1)) * total);
  };

  const shot = shots[now.shot];
  const next = shots.slice(now.shot + 1).find((s) => s.seconds > 0);

  return (
    <div ref={rootRef} className="shots-play" tabIndex={-1} role="region" aria-label="Animatic" onKeyDown={onKeyDown}>
      {total > 0 && shot ? (
        <div className="shots-play__stage">
          <div className="shots-play__frame" style={{ "--ratio": ratioOf(board.aspect) } as React.CSSProperties} onClick={toggle}>
            <Picture docPath={docPath} frame={shot.frame} size={shot.size} aspect={board.aspect} />
            {/* Loaded ahead, so the cut does not wait for it. */}
            {next?.frame && <div hidden><Picture docPath={docPath} frame={next.frame} size={next.size} aspect={board.aspect} /></div>}
            {now.cue >= 0 && <p key={now.cue} className="shots-play__caption">{cues[now.cue].text}</p>}
          </div>
        </div>
      ) : (
        <p className="shots-play__empty">Nothing to play yet. Give a shot a length, or write its voiceover.</p>
      )}
      <div className="shots-bar" onMouseDown={keepKeys(rootRef)}>
        <Button variant="icon" icon={playing ? "pause" : "play"} aria-label={playing ? "Pause" : "Play"} title="Space"
          disabled={total === 0} onClick={toggle} />
        <span className="shots-bar__time">
          <span ref={clockRef} /> of {formatLength(total)}
        </span>
        <div
          ref={barRef}
          className="shots-bar__scrub"
          role="slider"
          tabIndex={0}
          aria-label="Position"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={0}
          aria-valuetext={shot ? `Shot ${now.shot + 1}${shot.name ? `, ${shot.name}` : ""}` : undefined}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            setPlaying(false);
            scrub(e);
          }}
          onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture?.(e.pointerId)) scrub(e); }}
        >
          {starts.slice(1).map((s, i) => (
            <span key={i} className="shots-bar__cut" style={{ left: `${total ? (s / total) * 100 : 0}%` }} />
          ))}
        </div>
        <span className="shots-bar__shot">{shot && `${now.shot + 1}. ${shot.name || "No name"}`}</span>
        <Button variant="icon" icon="close" aria-label="Leave the animatic" title="Leave (Esc)" onClick={() => onLeave(now.shot)} />
      </div>
    </div>
  );
}
