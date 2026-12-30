/* ============================================================
   sparkBook · src/studio/library/thumbs.ts
   Addresses and small pictures of media, made one at a time.
   ============================================================ */
import { useEffect, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { imageMime, isTauri, mediaAllow, mediaMime, mediaUrl, readFile, readFileBase64 } from "@bridge/commands";
import { ending, VIEWED_EXTENSIONS } from "@bridge/extensions";
import { parseShots, totalSeconds, formatLength } from "@/content/shots";
import { decodePeaks, resamplePeaks } from "@editor/MediaPlayer/peaks";
import { readTags } from "@editor/MediaPlayer/tags";
import { base64ToBytes, base64ToObjectUrl, loadImage } from "@lib/binary";
import { pictureUrl } from "@lib/picture";
import { useRestoring } from "@shell/workspace";
import { kindOf } from "../kinds";

/** Read past the bridge, which has every byte in a string. */
async function bytesOf(path: string, most: number): Promise<Uint8Array> {
  if (!isTauri) return base64ToBytes(await readFileBase64(path));
  await mediaAllow(path);
  const answer = await fetch(convertFileSrc(path), { cache: "no-store" });
  // The list may not know how large it is.
  if (!answer.ok || Number(answer.headers.get("content-length")) > most) { void answer.body?.cancel(); throw new Error(answer.statusText || "too large"); }
  return new Uint8Array(await answer.arrayBuffer());
}

/** Most engines show nothing of these. */
const RARE = ending("avif", ...VIEWED_EXTENSIONS);
export const isRare = (path: string) => RARE.test(path);

/** Where the webview shows `path` from, and false when it cannot be read.
    `version` gets past what it kept. */
export function useMediaUrl(path: string | null, version: number): string | false | null {
  const [at, setAt] = useState<{ path: string; url: string | false } | null>(null);
  useEffect(() => {
    if (!path) return;
    let gone = false;
    let made: string | null = null;
    const picture = kindOf(path) === "image";
    void (async () => {
      let url: string;
      if (isRare(path)) {
        url = made = await pictureUrl(await bytesOf(path, MAX_STILL.image), path);
      } else if (isTauri) {
        // The media server is for what plays. Pictures come by the app's own scheme.
        if (picture) { await mediaAllow(path); url = convertFileSrc(path); } else url = await mediaUrl(path);
        url += `?v=${version}`;
      } else {
        url = made = base64ToObjectUrl(await readFileBase64(path), picture ? imageMime(path) : mediaMime(path));
      }
      if (gone) { if (made) URL.revokeObjectURL(made); return; }
      setAt({ path, url });
    })().catch(() => { if (!gone) setAt({ path, url: false }); });
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [path, version]);
  return at && at.path === path ? at.url : null;
}

/** One page of a PDF on a canvas, and how many there are. */
export async function pdfPage(path: string, page: number, width: number): Promise<{ canvas: HTMLCanvasElement | null; pages: number }> {
  const [pdfjs, { default: worker }] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc ||= worker;
  const files = (dir: string) => new URL(`${import.meta.env.BASE_URL}pdfjs/${dir}/`, document.baseURI).href;
  const task = pdfjs.getDocument({
    data: base64ToBytes(await readFileBase64(path)),
    cMapUrl: files("cmaps"), cMapPacked: true, standardFontDataUrl: files("standard_fonts"), wasmUrl: files("wasm"), iccUrl: files("iccs"),
    // The installed app serves these to its workers only.
    useWorkerFetch: true,
  });
  try {
    const doc = await task.promise;
    if (page > doc.numPages) return { canvas: null, pages: doc.numPages };
    const p = await doc.getPage(page);
    const viewport = p.getViewport({ scale: width / p.getViewport({ scale: 1 }).width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await p.render({ canvas, viewport }).promise;
    return { canvas, pages: doc.numPages };
  } finally {
    void task.destroy();
  }
}

/** What a file looks like, small. */
export type Still =
  | { kind: "picture"; url: string; tall?: boolean }
  | { kind: "wave"; /** None when it could not be decoded. */ bars: number[]; seconds: number; title?: string; cover?: string }
  | { kind: "text"; title: string; text: string }
  | { kind: "word"; pages: HTMLElement };

/** Larger files get an icon: the picture is not worth the wait. */
const MAX_STILL = { image: 320 << 20, model: 80 << 20, pdf: 80 << 20, audio: 64 << 20, word: 8 << 20, text: 1 << 20 };
const MAX_KEPT = 200;
const BARS = 36;
const stills = new Map<string, Promise<Still | null>>();
let turn: Promise<unknown> = Promise.resolve();

const typeOf = (path: string): keyof typeof MAX_STILL | null => {
  const kind = kindOf(path);
  if (/\.(pdf|ai)$/i.test(path)) return "pdf";
  if (kind === "model" || kind === "audio" || kind === "image") return kind;
  if (/\.docx$/i.test(path)) return "word";
  return /\.(md|markdown)$/i.test(path) ? "text" : null;
};

function textStill(path: string, raw: string): Still {
  if (/\.shots\.md$/i.test(path)) {
    const board = parseShots(raw);
    const shots = board.shots.map((s, i) => `${i + 1}. ${s.name}`).join("\n");
    return { kind: "text", title: board.title, text: `${board.shots.length} shots, ${formatLength(totalSeconds(board))}\n${shots}` };
  }
  const lines = raw.replace(/^\uFEFF?---\r?\n[\s\S]*?\n---\s*\n/, "").slice(0, 2000).split(/\r?\n/)
    .map((l) => l.replace(/^\s*(#+|[-*+]|>|\d+\.)\s+/, "").replace(/[*_`]|!?\[([^\]]*)\]\([^)]*\)/g, "$1").trim()).filter(Boolean);
  return { kind: "text", title: lines[0] ?? "", text: lines.slice(1, 14).join("\n") };
}

/** Bytes in a second of sound at the least, so that an hour of speech is not
    unpacked as if it were ten minutes. */
const LEAST = 4000;

/** A picture made small, so that a wall of posters does not fill the memory. */
async function small(url: string, side: number): Promise<{ url: string; tall: boolean }> {
  const img = await loadImage(url);
  const { naturalWidth: w, naturalHeight: h } = img;
  const k = Math.min(1, side / Math.min(w, h), (side * 3) / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  const at = canvas.getContext("2d")!;
  at.imageSmoothingQuality = "high";
  at.drawImage(img, 0, 0, canvas.width, canvas.height);
  img.src = "";
  return { url: canvas.toDataURL("image/png"), tall: h > w };
}
async function smallOf(bytes: Uint8Array, name: string, side: number) {
  const url = await pictureUrl(bytes, name);
  try { return await small(url, side); } finally { URL.revokeObjectURL(url); }
}

async function draw(path: string, type: keyof typeof MAX_STILL): Promise<Still | null> {
  if (type === "model") return { kind: "picture", url: await (await import("../stage/model")).modelStill(path, 320, 200) };
  if (type === "word") return { kind: "word", pages: await (await import("../stage/WordView")).wordPages(path) };
  if (type === "text") return textStill(path, await readFile(path));
  if (type === "audio") {
    const bytes = await bytesOf(path, MAX_STILL.audio);
    const tags = readTags(bytes);
    const cover = tags?.picture && await smallOf(tags.picture.data, `cover.${tags.picture.mime.split("/")[1]}`, 160).catch(() => null);
    const of = { kind: "wave", title: tags?.title, cover: cover?.url } as const;
    const sound = await decodePeaks(bytes, bytes.length / LEAST).catch(() => null);
    return sound ? { ...of, bars: [...resamplePeaks(sound.peaks, BARS)], seconds: sound.duration } : { ...of, bars: [], seconds: 0 };
  }
  if (type === "image") return { kind: "picture", ...await smallOf(await bytesOf(path, MAX_STILL.image), path, 320) };
  const { canvas } = await pdfPage(path, 1, 320);
  return canvas && { kind: "picture", url: canvas.toDataURL("image/png"), tall: canvas.height > canvas.width };
}

/** The next one waits this long for one that is large or stuck, which goes on
    by itself. */
const TURN_MS = 15_000;

/** At a start the files of the last session go first: both are read and drawn
    where the window is. */
const settled = () => new Promise<void>((go) => {
  const back = (s: object) => Object.keys(s).length === 0;
  if (back(useRestoring.getState())) { go(); return; }
  const off = useRestoring.subscribe((s) => { if (back(s)) { off(); go(); } });
});

/** A small picture of a file that is none itself, or null. The same version of
    a file is drawn once. */
export function stillOf(path: string, modified: number, size: number): Promise<Still | null> {
  const key = `${path}|${modified}`;
  const known = stills.get(key);
  if (known) return known;
  const type = typeOf(path);
  if (!type || size > MAX_STILL[type]) return Promise.resolve(null);
  const made = new Promise<Still | null>((done) => {
    turn = turn.then(settled).then(() => {
      const drawn = draw(path, type).catch(() => null);
      void drawn.then(done);
      return Promise.race([drawn, new Promise((go) => setTimeout(go, TURN_MS))]);
    });
  });
  stills.set(key, made);
  if (stills.size > MAX_KEPT) stills.delete(stills.keys().next().value!);
  return made;
}
