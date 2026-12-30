/* ============================================================
   sparkBook · src/ui/FileIcon.tsx
   The icon a file name gets, in the tree, the tabs and every list.
   ============================================================ */
import { Icon } from "@ui/Icon";
import { LangLogo } from "@ui/LangLogo";
import { langIdOf } from "@editor/CodeEditor/languages";
import { AUDIO_EXTENSIONS, ending, IMAGE_EXTENSIONS, MODEL_EXTENSIONS, MODEL_TEXT_EXTENSIONS, OFFICE_EXTENSIONS, VIDEO_EXTENSIONS, VIEWED_EXTENSIONS } from "@bridge/extensions";

/** First match wins, so the double extensions come first. */
const KINDS: [RegExp, string][] = [
  [/\.post\.md$/i, "mode-social"],
  [/\.shots\.md$/i, "mode-storyboard"],
  [/\.(sparkanim|anim\.json)$/i, "mode-animation"],
  [ending(...IMAGE_EXTENSIONS, ...VIEWED_EXTENSIONS, "ai"), "mode-image"],
  [/\.pdf$/i, "mode-pdf"],
  [ending(...MODEL_EXTENSIONS, ...MODEL_TEXT_EXTENSIONS), "mode-model"],
  [/\.(pptx?|odp)$/i, "file-slides"],
  [/\.(xlsx?|ods)$/i, "file-sheet"],
  [ending(...OFFICE_EXTENSIONS), "mode-docx"],
  [ending(...VIDEO_EXTENSIONS), "mode-video"],
  [ending(...AUDIO_EXTENSIONS), "mode-audio"],
];

export function FileIcon({ name, size = 14 }: { name: string; size?: number }) {
  const kind = KINDS.find(([test]) => test.test(name))?.[1];
  if (kind) return <Icon name={kind} size={size} />;
  const lang = langIdOf(name);
  return lang ? <LangLogo langId={lang} size={size} /> : <Icon name="file" size={size} />;
}
