/* The parts of a shot that are not text: its picture, its handle and its
   menu. */
import { memo, useRef } from "react";
import { Icon } from "@ui/Icon";
import { DropdownContent, DropdownRoot, DropdownTrigger, type DropdownEntry } from "@ui/Dropdown";
import { FramingGuide } from "./FramingGuide";
import { useFrame } from "./frames";
import { guideFor, ratioOf } from "./sizes";
import { useSurface } from "./surface";

/** The picture of a shot, or the framing guide for its size. */
export function Picture({ docPath, frame, size, aspect }: {
  docPath: string | null; frame: string; size: string; aspect: string;
}) {
  const { url, missing, onError } = useFrame(docPath, frame);
  // One that had to be loaded comes in softly. One that is only somewhere
  // else now, after a move or a cut, is there at once.
  const loading = useRef("");
  if (!url) loading.current = frame;
  else if (loading.current !== frame) loading.current = "";
  if (frame && url && !missing) {
    return <img src={url} alt="" className={loading.current === frame ? "is-new" : undefined} draggable={false} decoding="async" onError={onError} />;
  }
  return <FramingGuide kind={guideFor(size)} ratio={ratioOf(aspect)} />;
}

export const Frame = memo(function Frame({ index, frame, size, compact }: {
  index: number; frame: string; size: string; compact?: boolean;
}) {
  const { docPath, aspect, chooseFrame, pasteFrame, openFrame, startReorder } = useSurface();
  const { missing } = useFrame(docPath, frame);
  const usable = frame && !missing;
  const number = index + 1;
  return (
    <div className={`shots__frame ${compact ? "is-compact" : ""}`} style={{ aspectRatio: ratioOf(aspect) }}>
      <button
        type="button"
        className="shots__picture"
        aria-label={usable ? `Open the picture of shot ${number}` : `Choose a picture for shot ${number}`}
        title={usable ? `Open ${frame}` : missing && frame ? `${frame} was not found. Choose another picture.` : "Choose a picture"}
        onPointerDown={(e) => startReorder(e, index)}
        onClick={() => (usable ? openFrame(frame) : chooseFrame(index))}
      >
        <Picture docPath={docPath} frame={frame} size={size} aspect={aspect} />
        {!compact && missing && frame && (
          <span className="shots__missing">{frame} was not found</span>
        )}
      </button>
      {!compact && (
        <div className="shots__tools">
          <button type="button" className="shots__icon" title={usable ? "Replace the picture" : "Choose a picture"}
            aria-label={`${usable ? "Replace the" : "Choose a"} picture for shot ${number}`} onClick={() => chooseFrame(index)}>
            <Icon name="mode-image" size={15} />
          </button>
          <button type="button" className="shots__icon" title="Paste a picture (Ctrl+V)"
            aria-label={`Paste a picture into shot ${number}`} onClick={() => pasteFrame(index)}>
            <Icon name="clipboard" size={15} />
          </button>
        </div>
      )}
    </div>
  );
});

export function Handle({ index }: { index: number }) {
  const { startReorder } = useSurface();
  return (
    <span className="shots__handle" title="Drag to reorder, or press Alt with an arrow key"
      onPointerDown={(e) => startReorder(e, index)}>
      <Icon name="grip" size={14} />
      <span className="shots__number">{index + 1}</span>
    </span>
  );
}

/** Radix gives the keyboard back to the menu's button in a timeout of its
    own. An action that moves it to a shot has to come after that. */
const afterMenu = (run: () => void) => { window.setTimeout(() => window.setTimeout(run)); };

export const ShotMenu = memo(function ShotMenu({ index, count, frame }: { index: number; count: number; frame: string }) {
  const surface = useSurface();
  const entries: DropdownEntry[] = [
    { id: "add", label: "Add shot after", icon: "plus", shortcut: "Ctrl+Enter" },
    { id: "duplicate", label: "Duplicate", icon: "copy", shortcut: "Ctrl+D" },
    { id: "earlier", label: "Move earlier", icon: "arrow-up", shortcut: "Alt+Left", disabled: index === 0 },
    { id: "later", label: "Move later", icon: "arrow-down", shortcut: "Alt+Right", disabled: index === count - 1 },
    { id: "s1", separator: true },
    { id: "choose", label: frame ? "Replace picture" : "Choose picture", icon: "mode-image" },
    { id: "paste", label: "Paste picture", icon: "clipboard", shortcut: "Ctrl+V" },
    ...(frame ? [
      { id: "open", label: "Open picture", icon: "external" },
      { id: "clear", label: "Take picture out", icon: "close" },
    ] : []),
    { id: "s2", separator: true },
    { id: "remove", label: "Remove shot", icon: "trash", shortcut: "Delete", destructive: true },
  ];
  const run: Record<string, () => void> = {
    add: () => surface.addAfter(index),
    duplicate: () => surface.duplicate(index),
    earlier: () => surface.move(index, index - 1),
    later: () => surface.move(index, index + 1),
    choose: () => surface.chooseFrame(index),
    paste: () => surface.pasteFrame(index),
    open: () => surface.openFrame(frame),
    clear: () => surface.patch(index, { frame: "" }),
    remove: () => surface.remove(index),
  };
  return (
    <DropdownRoot modal={false}>
      <DropdownTrigger asChild>
        <button type="button" className="shots__icon shots__more" aria-label={`More for shot ${index + 1}`} title="More">
          <Icon name="more" size={16} />
        </button>
      </DropdownTrigger>
      <DropdownContent align="end" entries={entries} onSelect={(id) => afterMenu(run[id])} />
    </DropdownRoot>
  );
});
