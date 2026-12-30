/* ============================================================
   sparkBook · src/studio/NowPlaying.tsx
   In the window's bar while a sound plays on behind another file: what it
   is, pause, and the way back to it.
   ============================================================ */
import { useEffect, useRef } from "react";
import { useDocs } from "@store/documents";
import { Icon } from "@ui/Icon";
import { stemOf } from "@/content/clips";
import { focusBox, focusStage } from "./focus";
import { nameOf } from "./kinds";
import { useFile } from "./library/media";
import { useStill } from "./library/Thumb";
import { putOnStage } from "./library/Tile";
import { putAway, useSound } from "./sound";
import "./NowPlaying.css";

function Bar({ path, el, staged }: { path: string; el: HTMLAudioElement; staged: boolean }) {
  const playing = useSound((s) => s.playing);
  const still = useStill(useFile(path, 0));
  const song = still?.kind === "wave" ? still : null;
  const title = song?.title || stemOf(nameOf(path));
  const line = useRef<HTMLElement>(null);
  useEffect(() => {
    // Four times a second, so past React.
    const move = () => { if (line.current) line.current.style.transform = `scaleX(${el.duration > 0 ? Math.min(1, el.currentTime / el.duration) : 0})`; };
    move();
    el.addEventListener("timeupdate", move);
    return () => el.removeEventListener("timeupdate", move);
  }, [el]);
  return (
    <div className="now" role="group" aria-label={`Sound: ${title}`}>
      <button type="button" className="now__go" title={`Go to ${nameOf(path)}`} aria-label={`Go to ${title}`} onClick={() => putOnStage(path)}>
        <span className="now__art">{song?.cover ? <img src={song.cover} alt="" draggable={false} /> : <Icon name="mode-audio" size={13} />}</span>
        <span className="now__name">{title}</span>
      </button>
      <button type="button" className="now__btn" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : "Play"} onClick={() => { if (playing) el.pause(); else void el.play().catch(() => {}); }}>
        <Icon name={playing ? "pause" : "play"} size={13} weight="fill" />
      </button>
      <button type="button" className="now__btn" aria-label="Stop" title="Stop" onClick={() => { putAway(); if (staged) focusStage(); else focusBox(); }}><Icon name="close" size={12} /></button>
      <i className="now__line" ref={line} aria-hidden />
    </div>
  );
}

/** `front` is the open file in front. */
export function NowPlaying({ front }: { front: string | null }) {
  const { id, el } = useSound();
  const path = useDocs((s) => (id ? s.docs[id]?.path ?? null : null));
  return id && id !== front && path && el ? <Bar key={id} path={path} el={el} staged={front !== null} /> : null;
}
