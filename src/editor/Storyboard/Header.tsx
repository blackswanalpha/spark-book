/* Title, format, target length, and what can be done with the whole. */
import { memo, useContext, useId } from "react";
import { chosenMark, motion } from "@motion/index";
import { Button } from "@ui/Button";
import { DropdownContent, DropdownRoot, DropdownTrigger } from "@ui/Dropdown";
import { Icon } from "@ui/Icon";
import { parseSeconds, parseShots, patchBoard, type Storyboard } from "@/content/shots";
import { OnlyLook } from "../shared/onlyLook";
import { exportEntries, type ExportId } from "./exports";
import { ratioOf } from "./sizes";
import { lengthText, LineInput, useSurface, type Source } from "./surface";

export type View = "board" | "list";

const ASPECTS = [
  { value: "9:16", use: "Reels, TikTok, Shorts" },
  { value: "1:1", use: "Square feed post" },
  { value: "4:5", use: "Portrait feed post" },
  { value: "16:9", use: "YouTube, screens" },
];

const TITLE: Source = {
  read: (raw) => parseShots(raw).title,
  write: (raw, title) => patchBoard(raw, { title }),
};
const TARGET: Source = {
  read: (raw) => lengthText(parseShots(raw).target),
  write: (raw, text) => {
    const target = parseSeconds(text);
    return target !== null || !text.trim() ? patchBoard(raw, { target }) : raw;
  },
};

/** The outline of a format, all of them with the same area. */
function AspectIcon({ aspect }: { aspect: string }) {
  const ratio = ratioOf(aspect);
  const w = Math.sqrt(100 * ratio);
  const h = 100 / w;
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <rect x={8 - w / 2} y={8 - h / 2} width={w} height={h} rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

export const Header = memo(function Header({ board, fallbackTitle, view, onView, onPlay, onPrompt, onExport, onAdd }: {
  board: Storyboard; fallbackTitle: string; view: View; onView: (view: View) => void;
  onPlay: () => void; onPrompt: () => void; onExport: (id: ExportId) => void; onAdd: () => void;
}) {
  const look = useContext(OnlyLook);
  const { edit } = useSurface();
  const { aspect, target } = board;
  const id = useId();
  return (
    <header className="shots__head">
      <div className="shots__about">
        <LineInput
          className="shots__title"
          value={board.title}
          placeholder={fallbackTitle}
          aria-label="Title"
          data-board="title"
          source={TITLE}
        />
        <DropdownRoot modal={false}>
          <DropdownTrigger asChild>
            <button type="button" className="shots__pick" aria-label={`Format ${aspect}`} title="Format of the video">
              <AspectIcon aspect={aspect} />
              {aspect}
              <Icon name="chevron-down" size={12} />
            </button>
          </DropdownTrigger>
          <DropdownContent
            entries={ASPECTS.map(({ value, use }) => ({
              id: value, label: value, shortcut: use, icon: value === aspect ? "check" : "none",
            }))}
            onSelect={(value) => edit((raw) => patchBoard(raw, { aspect: value }))}
          />
        </DropdownRoot>
        <label className="shots__target" title="How long the video should be">
          Target
          <LineInput
            className="shots__length"
            delay={null}
            inputMode="decimal"
            data-board="target"
            value={lengthText(target)}
            placeholder="None"
            onFocus={(e) => e.target.select()}
            source={TARGET}
          />
        </label>
      </div>
      <div className="shots__actions">
        <div className="shots__views" role="group" aria-label="View">
          {([["board", "Board", "grid"], ["list", "List", "list-ul"]] as const).map(([value, label, icon]) => (
            <button key={value} type="button" aria-pressed={view === value} aria-label={label} title={label} onClick={() => onView(value)}>
              {view === value && <motion.i className="shots__chosen" {...chosenMark(id)} />}
              <Icon name={icon} size={15} />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <Button variant="ghost" icon="play" aria-label="Play" title="Play the storyboard from this shot" onClick={onPlay}>Play</Button>
        <Button variant="ghost" icon="teleprompter" aria-label="Teleprompter" title="Read the voiceover from a teleprompter" onClick={onPrompt}>Teleprompter</Button>
        <DropdownRoot modal={false}>
          <DropdownTrigger asChild>
            <Button variant="ghost" icon="export" aria-label="Export" title="Copy or save the voiceover and the shot list">Export</Button>
          </DropdownTrigger>
          <DropdownContent align="end" entries={exportEntries(board)} onSelect={(id) => onExport(id as ExportId)} />
        </DropdownRoot>
        {board.shots.length > 0 && !look && (
          <Button variant="primary" icon="plus" title="Add a shot after this one (Ctrl+Enter)" onClick={onAdd}>Add shot</Button>
        )}
      </div>
    </header>
  );
});
