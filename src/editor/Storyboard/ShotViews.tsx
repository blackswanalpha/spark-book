/* A shot on the board, and a shot in the list. */
import { memo } from "react";
import { Icon } from "@ui/Icon";
import { formatLength, type Shot } from "@/content/shots";
import { ShotLength, ShotMove, ShotSize, ShotText } from "./fields";
import { Frame, Handle, ShotMenu } from "./ShotParts";

export interface ShotProps {
  shot: Shot;
  index: number;
  count: number;
  selected: boolean;
  /** A file is being held over it. */
  dropping: boolean;
  /** Length while its edge is being dragged. */
  preview?: number;
}

function label({ shot, index }: ShotProps): string {
  const length = shot.seconds ? `${shot.duration === null ? "about " : ""}${formatLength(shot.seconds)}` : "no length";
  return [`Shot ${index + 1}`, shot.name, shot.size, length].filter(Boolean).join(", ");
}

const frameProps = (p: ShotProps) => ({
  role: "listitem",
  tabIndex: p.selected ? 0 : -1,
  "data-shot": p.index,
  "aria-label": label(p),
  "aria-current": p.selected || undefined,
  "data-takes-keys": p.selected || undefined,
  "data-over": p.dropping || undefined,
});

export const BoardShot = memo(function BoardShot(props: ShotProps) {
  const { shot, index, count, preview } = props;
  return (
    <article {...frameProps(props)} className="shot-card">
      <Frame index={index} frame={shot.frame} size={shot.size} />
      <div className="shot-card__text">
        <div className="shot-card__row">
          <Handle index={index} />
          <ShotText index={index} field="name" value={shot.name} className="shots__name" />
          <ShotMenu index={index} count={count} frame={shot.frame} />
        </div>
        <div className="shot-card__row">
          <ShotSize index={index} value={shot.size} />
          <ShotMove index={index} value={shot.move} />
          <ShotLength index={index} shot={shot} preview={preview} />
        </div>
        <ShotText index={index} field="action" value={shot.action} />
        <div className="shot-card__voice">
          <Icon name="microphone" size={14} />
          <ShotText index={index} field="voice" value={shot.voice} />
        </div>
        <div className="shot-card__sound">
          <Icon name="mode-audio" size={14} />
          <ShotText index={index} field="sound" value={shot.sound} />
        </div>
        <Extra shot={shot} />
      </div>
    </article>
  );
});

export const ListShot = memo(function ListShot(props: ShotProps) {
  const { shot, index, count, preview } = props;
  return (
    <div {...frameProps(props)} className="shot-row">
      <Handle index={index} />
      <Frame index={index} frame={shot.frame} size={shot.size} compact />
      <ShotText index={index} field="name" value={shot.name} className="shots__name" />
      <ShotSize index={index} value={shot.size} />
      <ShotMove index={index} value={shot.move} />
      <ShotLength index={index} shot={shot} preview={preview} />
      <ShotText index={index} field="action" value={shot.action} className="shot-row__action" />
      <ShotText index={index} field="voice" value={shot.voice} className="shot-row__voice" />
      <ShotMenu index={index} count={count} frame={shot.frame} />
    </div>
  );
});

/** Fields of the file this surface has no control for, as they are. */
function Extra({ shot }: { shot: Shot }) {
  if (!shot.extra.length) return null;
  return (
    <ul className="shot-card__extra">
      {shot.extra.map(({ key, value }, i) => <li key={i}>{key ? `${key}: ${value}` : value}</li>)}
    </ul>
  );
}
