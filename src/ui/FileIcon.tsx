/* ============================================================
   sparkBook · src/ui/FileIcon.tsx
   The icon a file name gets, in the tree, the tabs and every list.
   ============================================================ */
import { Icon } from "@ui/Icon";
import { LangLogo } from "@ui/LangLogo";
import { langIdOf } from "@editor/CodeEditor/languages";

/** First match wins, so the double extensions come first. */
const KINDS: [RegExp, string][] = [
  [/\.post\.md$/i, "mode-social"],
  [/\.shots\.md$/i, "mode-storyboard"],
  [/\.(sparkanim|anim\.json)$/i, "mode-animation"],
  [/\.(png|jpe?g|gif|webp|bmp|ico|avif)$/i, "mode-image"],
  [/\.pdf$/i, "mode-pdf"],
  [/\.(glb|gltf|obj|stl|fbx|ply)$/i, "mode-model"],
  [/\.docx$/i, "mode-docx"],
  [/\.(mp4|m4v|mov|webm|mkv|avi|ogv)$/i, "mode-video"],
  [/\.(mp3|wav|flac|ogg|oga|opus|m4a|aac|aiff?|wma)$/i, "mode-audio"],
];

export function FileIcon({ name, size = 14 }: { name: string; size?: number }) {
  const kind = KINDS.find(([test]) => test.test(name))?.[1];
  if (kind) return <Icon name={kind} size={size} />;
  const lang = langIdOf(name);
  return lang ? <LangLogo langId={lang} size={size} /> : <Icon name="file" size={size} />;
}
