/* ============================================================
   sparkBook · src/studio/kinds.ts
   The kinds of media the Studio knows by a file's name, how each is
   shown on the stage, and what one can ask an agent to do with it.
   ============================================================ */
import type { DocMode, OpenDoc } from "@store/documents";

export type Kind = "video" | "image" | "model" | "document" | "audio" | "board";

export const KINDS: { id: Kind; label: string; icon: string; test: RegExp }[] = [
  { id: "video", label: "Video", icon: "mode-video", test: /\.(mp4|m4v|mov|webm|mkv|avi|ogv|wmv|flv|3gp|mpe?g)$/i },
  { id: "image", label: "Images", icon: "mode-image", test: /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i },
  { id: "model", label: "3D", icon: "mode-model", test: /\.(glb|gltf|obj|stl|fbx|ply)$/i },
  // Before documents: these are Markdown by their last ending.
  { id: "board", label: "Boards", icon: "mode-storyboard", test: /\.(shots\.md|post\.md|sparkanim|anim\.json)$/i },
  { id: "document", label: "Documents", icon: "mode-docx", test: /\.(pdf|docx|md|markdown|html?)$/i },
  { id: "audio", label: "Audio", icon: "mode-audio", test: /\.(mp3|wav|flac|ogg|oga|opus|m4a|aac|aiff?|wma|weba)$/i },
];

export const kindOf = (path: string): Kind | null => KINDS.find((k) => k.test.test(path))?.id ?? null;
export const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** What the stage shows a document as. An agent does the editing, so what has
    a view and an editor shows as the view. */
export function stageMode(doc: Pick<OpenDoc, "mode" | "name">): DocMode {
  if (doc.mode === "imageedit") return "image";
  return doc.mode === "code" && kindOf(doc.name) === "model" ? "model" : doc.mode;
}

/** Made with the tools an agent finds on most computers. Two of a kind are
    without and with a part that was pointed at. */
const ASK: Record<Kind, (string | [string, string])[]> = {
  video: [["Cut this down to fifteen seconds", "Cut this down to the marked part"], "Make a 9:16 version for phones", "Add captions from what is said", "Warm up the colours and lift the shadows"],
  image: ["Cut out the background", "Make a 16:9 and a 1:1 version", "Warm up the light", "Add a title in the empty space"],
  model: ["Render a turntable video of this", ["Give the metal parts a brushed finish", "Give the marked part a brushed metal finish"], "Halve the number of triangles", "Render four stills from different angles"],
  document: ["Tighten the wording and keep the meaning", "Fix spelling and grammar", "Make a one-page summary as a PDF", "Turn this into a storyboard"],
  audio: ["Take out the silences", "Even out the loudness for a podcast", "Write down what is said, with times", "Fade it in and out"],
  board: ["Add three shots that build tension", "Write the voiceover for every shot", "Draw a frame for each shot", "Cut it to thirty seconds"],
};
const FRESH = [
  "Build a 3D model of a desk lamp in Blender and render a turntable",
  "Write a one-page brief as a Word document",
  "Make a ten second title card video",
  "Write a storyboard for a thirty second product film",
];

export const asksFor = (path: string | null, marked = false): string[] => {
  const kind = path ? kindOf(path) : null;
  return kind ? ASK[kind].map((a) => (typeof a === "string" ? a : a[marked ? 1 : 0])) : FRESH;
};
