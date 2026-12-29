/* ============================================================
   sparkBook · src/shell/create.ts

   New work in one step. With a project open, the file is written
   straight into the folder its kind lives in and opened, so there is
   no name to invent and no Save As to answer first. Without one it is
   an untitled buffer.
   ============================================================ */
import { createFile, mkdir, stat } from "@bridge/commands";
import { hostErrorMessage } from "@bridge/checkpoint";
import { newPost, postSlug, type PostStatus } from "@/content/post";
import { newStoryboard } from "@/content/shots";
import { emptyScene, serializeScene } from "@editor/AnimationBuilder/model";
import { useDocs, type DocMode } from "@store/documents";
import { useProjects } from "@store/projects";
import { openPath } from "./openDocument";

export type CreateKind = "post" | "storyboard" | "document" | "animation" | "image";

interface Spec {
  id: CreateKind;
  /** After "New ". */
  label: string;
  hint: string;
  icon: string;
  keywords: string[];
  mode: DocMode;
  /** Folder under the project, "" for the project itself. */
  folder: string;
  ending: string;
  text: (title: string, init: Init) => string;
}

/** Where a post starts out: a column of the board, or a day. */
interface Init { status?: PostStatus; date?: string }

export const CREATE: Spec[] = [
  {
    id: "post", label: "post", hint: "Write once, tune it per platform", icon: "mode-social",
    keywords: ["social", "tweet", "x", "linkedin", "instagram", "tiktok", "thread", "caption", "campaign"],
    mode: "social", folder: "posts", ending: ".post.md",
    text: (title, init) => newPost({ title, ...init }),
  },
  {
    id: "storyboard", label: "storyboard", hint: "Script, shots and timings", icon: "mode-storyboard",
    keywords: ["video", "script", "shot list", "voiceover", "film", "reel", "short"],
    mode: "storyboard", folder: "storyboards", ending: ".shots.md",
    text: (title) => newStoryboard({ title }),
  },
  {
    id: "document", label: "document", hint: "Markdown", icon: "mode-markdown",
    keywords: ["markdown", "note", "brief", "readme", "text", "write"],
    mode: "markdown", folder: "", ending: ".md",
    text: (title) => (title ? `# ${title}\n\n` : ""),
  },
  {
    id: "animation", label: "animation", hint: "Keyframes on a timeline", icon: "mode-animation",
    keywords: ["timeline", "keyframe", "motion", "sparkanim", "intro"],
    mode: "animation", folder: "animations", ending: ".sparkanim",
    text: () => serializeScene(emptyScene()),
  },
  {
    id: "image", label: "image", hint: "A blank canvas", icon: "mode-imageedit",
    keywords: ["canvas", "paint", "draw", "png", "thumbnail", "blank"],
    mode: "imageedit", folder: "", ending: ".png",
    text: () => "",
  },
];

/** Names tried before giving up on finding a free one. */
const MAX_TRIES = 50;

const today = (now: Date) => [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");

/** `teaser.py`, `src/app.ts`: something typed that is already a file name. */
export function isFileName(text: string): boolean {
  return /^[^\s\\:*?"<>|]+\.[a-z0-9]{1,10}$/i.test(text.trim()) && !text.trim().startsWith("/") && !text.includes("..");
}

/** Write `text` under the first free name: `name.md`, `name-2.md`, … */
async function writeNew(folder: string, base: string, ending: string, text: string): Promise<string> {
  for (let n = 1; ; n++) {
    const path = `${folder}/${base}${n > 1 ? `-${n}` : ""}${ending}`;
    try {
      await createFile(path, text);
      return path;
    } catch (e) {
      if ((e as { kind?: string } | null)?.kind !== "AlreadyExists" || n >= MAX_TRIES) throw e;
    }
  }
}

const complain = (what: string, e: unknown) => {
  window.dispatchEvent(new CustomEvent("spark:toast:error", { detail: { title: what, body: hostErrorMessage(e) } }));
};

const root = () => useProjects.getState().active()?.rootPath?.replace(/\/$/, "") ?? null;

/** Start a `kind`, called `title` if one was typed. Resolves to the
    document's id, or null when it could not be made (the user is told). */
export async function create(kind: CreateKind, title = "", init: Init = {}, now = new Date()): Promise<string | null> {
  const spec = CREATE.find((c) => c.id === kind)!;
  const name = title.trim();
  const text = spec.text(name, init);
  const project = root();
  // A canvas has no pixels to write until something is drawn on it.
  if (!project || kind === "image") {
    const base = name ? postSlug(name) : "Untitled";
    return useDocs.getState().open({ name: base + spec.ending, mode: spec.mode, raw: text, binary: kind === "image" });
  }
  // Posts sort by day in the folder; everything else goes by its name.
  const base = name ? postSlug(name) : "untitled";
  const folder = spec.folder ? `${project}/${spec.folder}` : project;
  try {
    await stat(project); // see createNamed
    if (spec.folder) await mkdir(folder);
    const path = await writeNew(folder, kind === "post" ? `${init.date?.slice(0, 10) ?? today(now)}-${base}` : base, spec.ending, text);
    return (await openPath(path)).id;
  } catch (e) {
    complain(`Could not create the ${spec.label}`, e);
    return null;
  }
}

/** Make and open an empty file under the project, folders included. */
export async function createNamed(name: string): Promise<string | null> {
  const project = root();
  const rel = name.trim();
  const file = rel.split("/").pop()!;
  if (!project) return useDocs.getState().open({ name: file, raw: "" });
  const path = `${project}/${rel}`;
  try {
    // `mkdir` makes every folder on the way. For a project on a drive that is
    // not connected it would make a new, empty project in its place.
    await stat(project);
    if (file !== rel) await mkdir(path.slice(0, -file.length - 1));
    await createFile(path, "");
    return (await openPath(path)).id;
  } catch (e) {
    complain(`Could not create ${file}`, e);
    return null;
  }
}
