/* ============================================================
   sparkBook · src/editor/MediaPlayer/keymap.ts
   Keyboard → player action. Pure, so the whole map is testable.

   J K L, I O X and [ ] are where an editing suite has them, , . < >
   0-9 M F P where YouTube has them, V and Z where mpv has them.
   Anything with Ctrl, Cmd or Alt is left alone: those belong to the app.
   ============================================================ */

export type MediaKind = "video" | "audio";

export type MediaAction =
  | { type: "toggle" }
  | { type: "shuttle"; dir: 1 | -1 }
  | { type: "seekBy"; seconds: number }
  | { type: "seekFraction"; fraction: number }
  | { type: "seekEdge"; edge: "start" | "end" }
  | { type: "volumeBy"; delta: number }
  | { type: "mute" }
  | { type: "rate"; dir: 1 | -1 }
  | { type: "loop" }
  | { type: "mark"; edge: "in" | "out" }
  | { type: "clearRange" }
  | { type: "frame"; dir: 1 | -1 }
  | { type: "fullscreen" }
  | { type: "escape" }
  | { type: "pip" }
  | { type: "captions" }
  | { type: "subDelay"; ms: number }
  | { type: "stats" }
  | { type: "addNote" }
  | { type: "goNote"; dir: 1 | -1 }
  | { type: "copyTime" }
  | { type: "saveFrame" }
  | { type: "desk" }
  | { type: "help" };

export interface KeyLike {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

const VIDEO_ONLY = new Set<MediaAction["type"]>([
  "frame", "fullscreen", "pip", "captions", "subDelay", "stats", "saveFrame",
]);

/** Actions a held key repeats. A held Space must not flicker, and a held
    N must not leave a row of notes. */
const REPEATS = new Set<MediaAction["type"]>(["seekBy", "volumeBy", "rate", "frame", "subDelay", "goNote"]);

export const repeats = (a: MediaAction): boolean => REPEATS.has(a.type);

export function keyToAction(e: KeyLike, kind: MediaKind): MediaAction | null {
  // Many keyboards have the brackets on AltGr, which Windows reports as
  // Ctrl and Alt together.
  const altGr = e.ctrlKey && e.altKey && (e.key === "[" || e.key === "]");
  if ((e.ctrlKey || e.metaKey || e.altKey) && !altGr) return null;
  const a = map(e);
  if (!a) return null;
  if (kind === "audio" && VIDEO_ONLY.has(a.type)) return null;
  return a;
}

function map(e: KeyLike): MediaAction | null {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (/^[0-9]$/.test(key)) return { type: "seekFraction", fraction: Number(key) / 10 };
  switch (key) {
    case " ":
    case "k": return { type: "toggle" };
    case "j": return { type: "shuttle", dir: -1 };
    case "l": return { type: "shuttle", dir: 1 };
    case "ArrowLeft":  return { type: "seekBy", seconds: e.shiftKey ? -1 : -5 };
    case "ArrowRight": return { type: "seekBy", seconds: e.shiftKey ? 1 : 5 };
    case "ArrowUp":   return { type: "volumeBy", delta: 0.05 };
    case "ArrowDown": return { type: "volumeBy", delta: -0.05 };
    case "m": return { type: "mute" };
    case "Home": return { type: "seekEdge", edge: "start" };
    case "End":  return { type: "seekEdge", edge: "end" };
    case ",": return { type: "frame", dir: -1 };
    case ".": return { type: "frame", dir: 1 };
    case "<": return { type: "rate", dir: -1 };
    case ">": return { type: "rate", dir: 1 };
    case "r": return { type: "loop" };
    case "i": return { type: "mark", edge: "in" };
    case "o": return { type: "mark", edge: "out" };
    case "x": return { type: "clearRange" };
    case "n": return { type: "addNote" };
    case "[": return { type: "goNote", dir: -1 };
    case "]": return { type: "goNote", dir: 1 };
    case "c": return { type: "copyTime" };
    case "s": return { type: "saveFrame" };
    case "d": return { type: "desk" };
    case "f": return { type: "fullscreen" };
    case "Escape": return { type: "escape" };
    case "p": return { type: "pip" };
    case "v": return { type: "captions" };
    case "z": return { type: "subDelay", ms: e.shiftKey ? 100 : -100 };
    case "t": return { type: "stats" };
    case "?": return { type: "help" };
    default: return null;
  }
}

/** Rows for the shortcut sheet, grouped as they are shown. */
export const SHORTCUTS: Array<{ group: string; kind?: MediaKind; rows: Array<[string, string]> }> = [
  {
    group: "Playback",
    rows: [
      ["Space / K", "Play or pause"],
      ["J / L", "Play backwards / forwards. Press again for 2×, 4×, 8×"],
      ["← / →", "Back / forward 5 s (Shift: 1 s)"],
      ["0 – 9", "Jump to 0 – 90 %"],
      ["Home / End", "Start / end"],
      ["< / >", "Slower / faster"],
      ["R", "Loop the range, or the whole file"],
      ["↑ / ↓", "Volume up / down"],
      ["M", "Mute"],
    ],
  },
  {
    group: "Notes and range",
    rows: [
      ["N", "Note at this moment"],
      ["[ / ]", "Previous / next note"],
      ["I / O", "Set In / Out"],
      ["X", "Clear In and Out"],
      ["C", "Copy timecode"],
      ["D", "Notes and export panel"],
    ],
  },
  {
    group: "Picture",
    kind: "video",
    rows: [
      [", / .", "Previous / next frame"],
      ["S", "Save this frame"],
      ["F", "Fullscreen"],
      ["P", "Picture in picture"],
      ["V", "Subtitles on / off"],
      ["Z / Shift+Z", "Subtitles 100 ms earlier / later"],
      ["T", "Stats"],
    ],
  },
  { group: "Help", rows: [["?", "This list"]] },
];
