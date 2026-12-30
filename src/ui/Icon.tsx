/* ============================================================
   sparkBook · src/ui/Icon.tsx
   Icon component that draws the Phosphor icons in iconPaths.ts.
   All previous lucide-react + first-party core SVGs are now
   replaced by Phosphor icons. Legacy names are preserved via
   an alias map so existing `name="..."` usages keep working.
   Unknown names fall through to a Phosphor PascalCase lookup
   (kebab-case → PascalCase) for direct Phosphor usage.
   Icons inherit `currentColor` and respect the active theme.
   ============================================================ */
import { forwardRef, type SVGProps } from "react";
import { DartIcon } from "./DartIcon";
import { ICON_PATHS } from "./iconPaths";

type PhosphorName = keyof typeof ICON_PATHS.regular;

/** Legacy → Phosphor (or custom) icon */
const ALIAS: Record<string, PhosphorName | "DartIcon"> = {
  alert: "Warning",
  bold: "TextB",
  check: "Check",
  "chevron-down": "CaretDown",
  "chevron-right": "CaretRight",
  close: "X",
  code: "Code",
  command: "Command",
  divider: "Minus",
  dot: "Dot",
  "file-code": "FileCode",
  "lang-dart": "DartIcon",
  file: "File",
  folder: "Folder",
  h1: "TextHOne",
  h2: "TextHTwo",
  h3: "TextHThree",
  italic: "TextItalic",
  link: "Link",
  "list-ol": "ListNumbers",
  "list-ul": "ListBullets",
  maximize: "CornersOut",
  minimize: "Minus",
  "mode-code": "Code",
  "mode-markdown": "MarkdownLogo",
  "mode-rich": "TextT",
  "mode-html": "Browser",
  "mode-svg": "FileCode",
  open: "FolderOpen",
  plus: "Plus",
  quote: "Quotes",
  redo: "ArrowUUpRight",
  refresh: "ArrowClockwise",
  "arrow-up": "ArrowUp",
  "arrow-down": "ArrowDown",
  menu: "List",
  "arrow-left": "ArrowLeft",
  "arrow-right": "ArrowRight",
  "eye": "Eye",
  "eye-closed": "EyeClosed",
  "eye-slash": "EyeSlash",
  "file-plus": "FilePlus",
  "folder-plus": "FolderPlus",
  restore: "CornersIn",
  save: "FloppyDisk",
  search: "MagnifyingGlass",
  settings: "Gear",
  "sidebar-toggle": "Sidebar",
  undo: "ArrowUUpLeft",
  scissors: "Scissors",
  copy: "Copy",
  clipboard: "Clipboard",
  pencil: "PencilSimple",
  terminal: "Terminal",
  external: "ArrowSquareOut",
  trash: "Trash",
  "arrows-clockwise": "ArrowsClockwise",
  mobile: "DeviceMobile",
  desktop: "Monitor",
  palette: "Palette",
  typography: "TextAa",
  sliders: "SlidersHorizontal",
  reset: "ArrowCounterClockwise",

  /* Binary + timeline surfaces */
  "mode-image": "Image",
  "mode-imageedit": "PaintBrush",
  "mode-animation": "FilmStrip",
  "mode-pdf": "FilePdf",
  "mode-video": "VideoCamera",
  "mode-audio": "MusicNotes",
  "mode-social": "Megaphone",
  "mode-storyboard": "FilmSlate",
  "mode-model": "Cube",
  "mode-docx": "FileDoc",
  "file-slides": "FilePpt",
  "file-sheet": "FileXls",
  point: "Crosshair",
  agents: "ChatsCircle",

  /* Social platforms */
  "platform-x": "XLogo",
  "platform-linkedin": "LinkedinLogo",
  "platform-instagram": "InstagramLogo",
  "platform-threads": "ThreadsLogo",
  "platform-bluesky": "Butterfly",
  "platform-tiktok": "TiktokLogo",
  "platform-youtube": "YoutubeLogo",
  "platform-facebook": "FacebookLogo",

  /* Planning, video and shell */
  calendar: "CalendarBlank",
  board: "Kanban",
  timer: "Timer",
  send: "PaperPlaneTilt",
  microphone: "Microphone",
  camera: "Camera",
  gif: "Gif",
  teleprompter: "Presentation",
  bell: "Bell",
  script: "Scroll",
  checklist: "ListChecks",
  done: "CheckCircle",
  grip: "DotsSixVertical",
  download: "DownloadSimple",
  "chevron-up-down": "CaretUpDown",
  history: "ClockCounterClockwise",
  sun: "Sun",
  moon: "Moon",

  /* Image-editor tools */
  "tool-move": "ArrowsOutCardinal",
  "tool-select": "Selection",
  "tool-brush": "PaintBrush",
  "tool-eraser": "Eraser",
  "tool-bucket": "PaintBucket",
  "tool-rect": "Square",
  "tool-ellipse": "Circle",
  "tool-line": "LineSegment",
  "tool-text": "Textbox",
  "tool-eyedropper": "Eyedropper",
  "tool-crop": "Crop",
  "tool-wand": "MagicWand",
  "tool-cursor": "Cursor",

  /* Transport + timeline */
  play: "Play",
  pause: "Pause",
  "skip-back": "SkipBack",
  "skip-forward": "SkipForward",
  keyframe: "Diamond",
  loop: "Repeat",
  layers: "Stack",
  grid: "GridFour",
  export: "Export",
  lock: "Lock",
  unlock: "LockOpen",
  brightness: "Sun",
  saturation: "Drop",
  "flip-h": "FlipHorizontal",
  "flip-v": "FlipVertical",
  "chevron-left": "CaretLeft",
  "chevron-up": "CaretUp",
  /* Explorer toolbar */
  more: "DotsThree",
  "collapse-all": "ArrowsInLineVertical",
  "copy-path": "ClipboardText",
  home: "House",
  pin: "PushPin",
  unpin: "PushPinSlash",
  projects: "Folders",
  "git-branch": "GitBranch",
  clone: "CloudArrowDown",
  "app-window": "AppWindow",

  info: "Info",

  /* Text editors */
  "code-block": "CodeBlock",
  comment: "ChatText",
  format: "BracketsCurly",
  "go-to-line": "Hash",
  split: "SquareSplitHorizontal",
  text: "Paragraph",
  wrap: "ArrowElbowDownLeft",
};

export type LegacyIconName = keyof typeof ALIAS;
export type IconName = LegacyIconName | string;

type IconProps = Omit<SVGProps<SVGSVGElement>, "weight"> & {
  name: string;
  size?: number | string;
  /** Only the icons in PHOSPHOR_WEIGHTS have another one than regular. */
  weight?: keyof typeof ICON_PATHS;
  color?: string;
};

function kebabToPascal(kebab: string): string {
  return kebab
    .split("-")
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join("");
}

/** Renders a Phosphor icon. Falls back to an empty 24×24 SVG if unresolved. */
export const Icon = forwardRef<SVGSVGElement, IconProps>(function Icon(
  { name, size = 18, weight = "regular", color = "currentColor", className, ...rest },
  ref,
) {
  const px = Number(size) || 18;
  const cls = ["icon", className].filter(Boolean).join(" ");
  // A legacy alias, or the Phosphor name itself (kebab-case → PascalCase)
  const key = ALIAS[name] ?? kebabToPascal(name);
  if (key === "DartIcon") return <DartIcon size={px} className={cls} />;

  const paths: Partial<Record<string, string>> = ICON_PATHS[weight];
  const d = paths[key] ?? ICON_PATHS.regular[key as PhosphorName];
  if (d) {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" width={px} height={px} fill={color} viewBox="0 0 256 256" className={cls} aria-hidden>
        <path d={d} />
      </svg>
    );
  }

  // Fallback: empty 24×24 so layout doesn't break for unknown names
  return (
    <svg
      ref={ref}
      className={cls}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      {...rest}
    />
  );
});

export const ICON_SET = {
  legacy: Object.keys(ALIAS),
  phosphor: Object.keys(ICON_PATHS.regular),
  custom: ["DartIcon"],
} as const;
