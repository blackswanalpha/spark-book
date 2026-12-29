/* ============================================================
   sparkBook · src/editor/SocialComposer/MediaRow.tsx
   The files a post goes out with, in order.
   ============================================================ */
import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { arrive, glide } from "@motion/index";
import { Button } from "@ui/Button";
import { DropdownContent, DropdownRoot, DropdownTrigger, type DropdownEntry } from "@ui/Dropdown";
import { Icon } from "@ui/Icon";
import { mediaKind, pathOnDisk, useMediaSource } from "./media";

export interface Size { width: number; height: number }

interface Props {
  /** The post's file, which the paths are relative to. */
  post: string | null;
  media: string[];
  onChange: (media: string[]) => void;
  onAdd: () => void;
  onOpen: (path: string) => void;
  onSize: (path: string, size: Size) => void;
  dropping: boolean;
}

function moved<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function MediaRow({ post, media, onChange, onAdd, onOpen, onSize, dropping }: Props) {
  const row = useRef<HTMLUListElement>(null);
  const focus = useRef<number | null>(null);

  // The menu gives focus back to its button before the row has its new
  // order, so follow the file, not the place.
  useEffect(() => {
    if (focus.current === null) return;
    const at = focus.current;
    focus.current = null;
    const id = requestAnimationFrame(() => {
      const thumbs = row.current?.querySelectorAll<HTMLElement>(".soc-thumb");
      thumbs?.[Math.min(at, thumbs.length - 1)]?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [media]);

  const change = (next: string[]) => {
    const files = [...(row.current?.children ?? [])] as HTMLElement[];
    glide(files, () => flushSync(() => onChange(next)));
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= media.length) return;
    focus.current = to;
    change(moved(media, from, to));
  };
  const remove = (at: number) => {
    focus.current = at;
    change(media.filter((_, i) => i !== at));
  };

  return (
    <div className="soc-media" data-dropping={dropping || undefined}>
      {media.length > 0 && (
        <ul className="soc-media__row" ref={row} aria-label="Media">
          {media.map((path, i) => (
            <li key={`${path}:${media.indexOf(path) === i ? 0 : i}`} ref={arrive}>
              <Thumb
                path={path}
                file={pathOnDisk(post, path)}
                place={i}
                count={media.length}
                onMove={(to) => move(i, to)}
                onRemove={() => remove(i)}
                onOpen={() => onOpen(path)}
                onSize={onSize}
              />
            </li>
          ))}
        </ul>
      )}
      <Button variant="ghost" icon="plus" onClick={onAdd}>{media.length ? "Add more" : "Add pictures or video"}</Button>
      <span className="soc-media__hint">{dropping ? "Drop to add it to the post" : media.length ? "" : "or drop them here"}</span>
    </div>
  );
}

interface ThumbProps {
  path: string;
  file: string | null;
  place: number;
  count: number;
  onMove: (to: number) => void;
  onRemove: () => void;
  onOpen: () => void;
  onSize: Props["onSize"];
}

function Thumb({ path, file, place, count, onMove, onRemove, onOpen, onSize }: ThumbProps) {
  const { url, failed, onError } = useMediaSource(file);
  const kind = mediaKind(path);
  const name = path.split(/[\\/]/).pop() ?? path;

  const entries: DropdownEntry[] = [
    { id: "open", label: "Open", icon: "external", disabled: !file },
    ...(count > 1 ? [
      { id: "earlier", label: "Move earlier", icon: "arrow-left", shortcut: "Alt+Left", disabled: place === 0 },
      { id: "later", label: "Move later", icon: "arrow-right", shortcut: "Alt+Right", disabled: place === count - 1 },
    ] : []),
    { id: "line", separator: true },
    { id: "remove", label: "Remove from post", icon: "trash", shortcut: "Del", destructive: true },
  ];
  const act: Record<string, () => void> = {
    open: onOpen, earlier: () => onMove(place - 1), later: () => onMove(place + 1), remove: onRemove,
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const key = e.altKey && e.key === "ArrowLeft" ? "earlier"
      : e.altKey && e.key === "ArrowRight" ? "later"
        : e.key === "Delete" || e.key === "Backspace" ? "remove" : null;
    if (!key) return;
    e.preventDefault();
    act[key]();
  };

  return (
    <DropdownRoot>
      <DropdownTrigger asChild>
        <button type="button" className="soc-thumb" title={path} data-failed={failed || undefined} onKeyDown={onKeyDown}
          aria-label={`${name}, ${place + 1} of ${count}${failed ? ", could not be shown" : ""}`}>
          {failed || !kind ? <Icon name="alert" size={16} />
            : !url ? null
              : kind === "image"
                ? <img src={url} alt="" draggable={false} onError={onError}
                    onLoad={(e) => onSize(path, { width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} />
                : <>
                    <video src={url} muted playsInline preload="metadata" onError={onError}
                      onLoadedMetadata={(e) => onSize(path, { width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight })} />
                    <span className="soc-thumb__kind"><Icon name="play" size={12} weight="fill" /></span>
                  </>}
        </button>
      </DropdownTrigger>
      <DropdownContent entries={entries} onSelect={(id) => act[id]()} />
    </DropdownRoot>
  );
}
