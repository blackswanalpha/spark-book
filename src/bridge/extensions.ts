/* ============================================================
   sparkBook · src/bridge/extensions.ts
   Which files are what, by the end of their names.
   ============================================================ */

/** Raster image extensions the viewer and the image editor can open. */
export const IMAGE_EXTENSIONS = [
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif",
] as const;

/** What cameras write before it is a picture. */
export const RAW_EXTENSIONS = ["dng", "cr2", "cr3", "nef", "arw", "raf", "orf", "rw2"] as const;

/** Pictures that are only looked at. The editor would write a PNG over them,
    so it does not get them. Few engines show these: `@lib/picture` reads most
    of them, and says so of the rest. */
export const VIEWED_EXTENSIONS = [
  "tif", "tiff", "psd", "psb", "tga", "exr", "hdr", "heic", "heif", "jxl", "jp2", "j2k", "eps", ...RAW_EXTENSIONS,
] as const;

/** Video containers the player opens. The webview's media engine decides
    which codecs inside them actually play; the rest get a clear error
    and an "open in system player" handoff instead of a code view of
    binary bytes. `.ts` and `.mts` are absent on purpose: they are TypeScript here. */
export const VIDEO_EXTENSIONS = [
  "mp4", "m4v", "webm", "ogv", "mov", "mkv", "avi", "wmv", "flv", "3gp", "mpg", "mpeg", "m2ts", "vob", "mxf",
] as const;

/** Audio formats the player opens. Same contract as `VIDEO_EXTENSIONS`. */
export const AUDIO_EXTENSIONS = [
  "mp3", "wav", "ogg", "oga", "opus", "flac", "m4a", "aac", "weba", "aiff", "aif", "wma",
  "m4b", "mka", "mp2", "ac3", "au", "wv", "mid", "midi", "caf",
] as const;

/** 3D models that are not text. */
export const MODEL_EXTENSIONS = ["glb", "stl", "fbx", "ply", "3mf", "usdz", "usdc", "usd", "blend"] as const;

/** 3D models that open as their text in Terminal mode. */
export const MODEL_TEXT_EXTENSIONS = ["gltf", "obj", "dae", "usda", "usd"] as const;

/** Documents that open as pages. Of these only .docx can be drawn. Keynote is
    left out: `.key` is the ending of private keys too. */
export const OFFICE_EXTENSIONS = ["docx", "doc", "odt", "pages", "epub", "pptx", "ppt", "odp", "xlsx", "xls", "ods"] as const;

/** Matches names with one of these endings. */
export const ending = (...of: string[]) => new RegExp(`\\.(${of.join("|")})$`, "i");

/** Some of these are plain text, such as artwork in PostScript, a scene in
    USD, map data, or a table that a website calls an .xls. Those open as text. */
export const MAYBE_TEXT = ending("eps", "ai", "hdr", "usd", "mid", "doc", "xls");
