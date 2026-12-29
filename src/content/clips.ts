/* ============================================================
   sparkBook · src/content/clips.ts
   Timecodes, and the ffmpeg command behind every export of the video
   desk. Pure: names in, one command line out.

   Commands run in the folder the video is in and name their files as
   `./name`. That keeps a leading dash from being read as an option and
   a colon from being read as a protocol, and keeps the line short: a
   terminal that is still starting holds about 4000 characters.
   ============================================================ */

/* ---------- Timecodes ---------- */

const two = (n: number) => String(n).padStart(2, "0");

/** `00:12.480`, `01:02:03.450`. Rounded to the millisecond before it is
    split up, so 59.9996 is one minute and not sixty seconds. */
export function formatTimecode(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor(ms / 60_000) % 60;
  const s = Math.floor(ms / 1000) % 60;
  return `${h ? `${two(h)}:` : ""}${two(m)}:${two(s)}.${String(ms % 1000).padStart(3, "0")}`;
}

/** Seconds from `1:02:03.45`, `2:03`, `12.5` or `12,5`. Null for anything else. */
export function parseTimecode(text: string): number | null {
  const m = /^(?:(?:(\d+):)?(\d{1,2}):)?(\d+)(?:[.,](\d+))?$/.exec(text.trim());
  if (!m) return null;
  const [, h = "0", min, s, frac = "0"] = m;
  if (min !== undefined && (Number(s) > 59 || (m[1] !== undefined && Number(min) > 59))) return null;
  return Number(h) * 3600 + Number(min ?? 0) * 60 + Number(`${s}.${frac}`);
}

/** Seconds as ffmpeg reads them: `12.48`. */
const seconds = (t: number) => String(Number(t.toFixed(3)));

/* ---------- Quoting ---------- */

/** What the terminal tab reads. `cmd` is Windows' own prompt, which cannot
    quote safely, so it is only ever asked to start PowerShell. */
export type Shell = "posix" | "powershell" | "cmd";

/** Characters no shell gives a meaning to, wherever they stand. */
const PLAIN = /^[A-Za-z0-9_./][A-Za-z0-9_./:=+-]*$/;
const OPTION = /^-[A-Za-z][A-Za-z0-9_:]*$/;

/**
 * One argument, quoted. POSIX: single quotes, with `'` and `\` standing
 * outside them, which bash, zsh, dash and fish all read the same way.
 * PowerShell: single quotes, doubled; it takes the curly ones for quotes too.
 */
export function quoteArg(arg: string, shell: Exclude<Shell, "cmd">): string {
  if (PLAIN.test(arg) || OPTION.test(arg)) return arg;
  if (shell === "powershell") return `'${arg.replace(/['\u2018-\u201b]/g, "$&$&")}'`;
  return arg.split(/(['\\])/).map((part) => (part === "'" || part === "\\" ? `\\${part}` : part && `'${part}'`)).join("") || "''";
}

/** A key press in a name would act on the terminal it is typed into. */
// eslint-disable-next-line no-control-regex
const UNTYPEABLE = /[\u0000-\u001f\u007f-\u009f]/;

/**
 * A path inside an ffmpeg filter: escaped once for the filter's own
 * option list and once more for the chain the filter stands in.
 */
export function filterPath(path: string): string {
  const slashed = /^([A-Za-z]:|\\)\\/.test(path) ? path.replace(/\\/g, "/") : path;
  const located = /^(\/|[A-Za-z]:\/)/.test(slashed) ? slashed : `./${slashed}`;
  return located.replace(/[\\':]/g, "\\$&").replace(/[\\'[\],;]/g, "\\$&");
}

/* ---------- Framing ---------- */

export type AspectId = "9x16" | "1x1" | "4x5";
export type Framing = "crop" | "fit";

export const ASPECTS: Record<AspectId, { label: string; name: string; width: number; height: number }> = {
  "9x16": { label: "9:16", name: "Vertical", width: 1080, height: 1920 },
  "1x1": { label: "1:1", name: "Square", width: 1080, height: 1080 },
  "4x5": { label: "4:5", name: "Portrait", width: 1080, height: 1350 },
};

export interface CropBox {
  x: number; y: number; width: number; height: number;
  /** The side something is cut from, or null when the shape already fits. */
  axis: "x" | "y" | null;
}

/** The largest box of shape `aspect` in a `width` by `height` picture,
    `at` of the way (0 to 1) along the side that is cut. */
export function cropBox(width: number, height: number, aspect: AspectId, at = 0.5): CropBox {
  const shape = ASPECTS[aspect].width / ASPECTS[aspect].height;
  const w = Math.min(width, Math.round(height * shape));
  const h = Math.min(height, Math.round(width / shape));
  const place = Math.max(0, Math.min(1, at));
  return {
    width: w,
    height: h,
    x: Math.round((width - w) * place),
    y: Math.round((height - h) * place),
    axis: w < width ? "x" : h < height ? "y" : null,
  };
}

/* ---------- Names ---------- */

/** Most file systems stop at 255 bytes. */
const MAX_NAME = 240;
const byteLength = (s: string) => new TextEncoder().encode(s).length;

export function stemOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? name : name.slice(0, dot);
}

/** `stem-tail.ext`, or the first of `stem-tail-2.ext`, `-3` … not in
    `taken`. Upper and lower case count as the same, as on macOS and Windows. */
export function freeName(stem: string, tail: string, ext: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  for (let n = 1; ; n++) {
    const end = `${tail && `-${tail}`}${n > 1 ? `-${n}` : ""}.${ext}`;
    const chars = [...stem];
    while (byteLength(chars.join("") + end) > MAX_NAME) chars.pop();
    const name = chars.join("") + end;
    if (!used.has(name.toLowerCase())) return name;
  }
}

/* ---------- Exports ---------- */

export type ExportKind = "cut" | AspectId | "gif" | "social" | "audio" | "captions" | "frame" | "mp3";

export interface ExportInput {
  media: "video" | "audio";
  /** Name of the file, without its folder. */
  name: string;
  /** Length in seconds, when known. */
  duration: number | null;
  /** The picture as shown, when known. */
  width: number | null;
  height: number | null;
  /** Codecs, when the header could be read: "h264", "prores", "aac"…
      `audio: null` is a file known to be silent. `reorders`: frames are
      stored in another order than they are shown in (B-frames). */
  codecs: { video: string | null; audio: string | null; reorders?: boolean } | null;
  range: { in: number | null; out: number | null };
  /** Start of the frame on screen. */
  frame: number;
  framing: Framing;
  cropAt: number;
  subtitles: {
    /** From the video's folder, or absolute. */
    path: string;
    /** Seconds the subtitles are shown late. */
    delay: number;
    /** Set when the file is not in Unicode. */
    charset?: string;
  } | null;
  /** Names already in the folder, or already promised to another export. */
  taken: Iterable<string>;
  /** The same for the `frames` folder. */
  takenFrames?: Iterable<string>;
}

export interface ExportPlan {
  /** Name for the terminal tab. */
  title: string;
  /** What is made, from the video's folder: `teaser-cut.mp4`. */
  output: string;
  /** What happens to the picture and sound, in one short line. */
  how: string;
  /** A folder the output needs. */
  folder?: string;
  args: string[];
}

export type Planned = ExportPlan | { unavailable: string };

/** Every frame stands on its own in these, so a copy can start at any. */
const INTRA = new Set(["prores", "dnxhd", "mjpeg", "cfhd"]);

/**
 * Whether the range can be copied without moving either end. A copy can
 * only start at a frame that needs no earlier one, which is certain for
 * the first. It ends where the file stops being read, and with frames
 * stored out of order that is up to two frames late with a gap before.
 */
function copiesExactly(codecs: ExportInput["codecs"], start: number): boolean {
  if (!codecs?.video) return false;
  return INTRA.has(codecs.video) || (start === 0 && codecs.reorders === false);
}

const H264 = ["-c:v", "libx264", "-preset", "medium", "-pix_fmt", "yuv420p"];
const AAC = ["-c:a", "aac", "-b:a", "192k"];
const WEB = ["-movflags", "+faststart"];
const PICTURE_AND_SOUND = ["-map", "0:v:0", "-map", "0:a?"];

/** Containers a codec can be copied into, by codec. */
const AUDIO_HOME: Record<string, string> = { aac: "m4a", alac: "m4a", mp3: "mp3", opus: "opus", vorbis: "ogg", flac: "flac" };

/** How a cut sound file is written, by the extension it came with. */
const SOUND: Record<string, { ext: string; args: string[]; name: string; lossless?: boolean }> = {
  wav: { ext: "wav", args: ["-c:a", "pcm_s24le"], name: "WAV", lossless: true },
  aif: { ext: "wav", args: ["-c:a", "pcm_s24le"], name: "WAV", lossless: true },
  aiff: { ext: "wav", args: ["-c:a", "pcm_s24le"], name: "WAV", lossless: true },
  flac: { ext: "flac", args: ["-c:a", "flac"], name: "FLAC", lossless: true },
  mp3: { ext: "mp3", args: ["-c:a", "libmp3lame", "-b:a", "320k"], name: "MP3" },
  ogg: { ext: "opus", args: ["-c:a", "libopus", "-b:a", "192k"], name: "Opus" },
  oga: { ext: "opus", args: ["-c:a", "libopus", "-b:a", "192k"], name: "Opus" },
  opus: { ext: "opus", args: ["-c:a", "libopus", "-b:a", "192k"], name: "Opus" },
  weba: { ext: "opus", args: ["-c:a", "libopus", "-b:a", "192k"], name: "Opus" },
};
const SOUND_ELSE = { ext: "m4a", args: ["-c:a", "aac", "-b:a", "256k"], name: "AAC", lossless: false };

const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);

/** Why nothing lies between In and Out, or null when something does. */
export function rangeProblem(range: ExportInput["range"], duration: number | null): string | null {
  if (range.in == null && range.out == null) return null;
  const end = range.out ?? duration;
  if (end == null || end - (range.in ?? 0) >= 0.001) return null;
  return range.out == null ? "In is at the end of the file. Set it earlier." : "Out has to come after In.";
}

export function planExport(kind: ExportKind, input: ExportInput): Planned {
  const { name, duration, range, codecs, media } = input;
  if (UNTYPEABLE.test(name)) return { unavailable: "The file name contains a control character. Rename the file first." };

  const start = range.in ?? 0;
  const ranged = range.in != null || range.out != null;
  // The frame on screen is no part of the range.
  const problem = kind === "frame" ? null : rangeProblem(range, duration);
  if (problem) return { unavailable: problem };
  const length = ranged ? (range.out == null ? null : range.out - start) : null;
  const seek = start > 0 ? ["-ss", seconds(start)] : [];
  const source = [...seek, "-i", `./${name}`, ...(length == null ? [] : ["-t", seconds(length)])];
  const part = ranged ? "the range" : "the whole file";

  const stem = stemOf(name);
  const ext = name.slice(stem.length + 1).toLowerCase();
  const named = (title: string, output: string, how: string, args: string[], folder?: string): ExportPlan =>
    ({ title: `${title} ${name}`, output: folder ? `${folder}/${output}` : output, how, folder, args: [...args, `./${folder ? `${folder}/` : ""}${output}`] });

  const { width, height } = input;
  const size = width && height ? { width, height } : null;
  /** H.264 takes even sizes only. */
  const evened = !size ? ["-vf", "crop=trunc(iw/2)*2:trunc(ih/2)*2"]
    : size.width % 2 || size.height % 2 ? ["-vf", `crop=${even(size.width)}:${even(size.height)}:0:0`] : [];

  switch (kind) {
    case "cut": {
      if (!ranged) return { unavailable: "Set In or Out first." };
      if (media === "audio") {
        const sound = SOUND[ext] ?? SOUND_ELSE;
        return named("Cut", freeName(stem, "cut", sound.ext, input.taken),
          sound.lossless ? `Exact, ${sound.name} without loss` : `Exact, writes ${sound.name} again`,
          [...source, "-map", "0:a:0", ...sound.args]);
      }
      if (copiesExactly(codecs, start)) {
        return named("Cut", freeName(stem, "cut", ext || "mp4", input.taken), "Exact copy, no quality lost",
          [...source, ...PICTURE_AND_SOUND, "-c", "copy"]);
      }
      return named("Cut", freeName(stem, "cut", "mp4", input.taken), "Re-encodes to H.264 so both ends are exact",
        [...source, ...PICTURE_AND_SOUND, ...evened, ...H264, "-crf", "18", ...AAC, ...WEB]);
    }

    case "9x16": case "1x1": case "4x5": {
      if (!size) return { unavailable: "The size of the picture is not known." };
      const { name: shape, width: w, height: h } = ASPECTS[kind];
      const box = cropBox(size.width, size.height, kind, input.cropAt);
      const crop = `scale=${size.width}:${size.height},crop=${box.width}:${box.height}:${box.x}:${box.y},scale=${w}:${h}:flags=lanczos,setsar=1`;
      const fit = "split[back][front];"
        + `[back]scale=${w / 4}:${even(h / 4)}:force_original_aspect_ratio=increase,crop=${w / 4}:${even(h / 4)},gblur=sigma=12,scale=${w}:${h}[blur];`
        + `[front]scale=${w}:${h}:force_original_aspect_ratio=decrease[sharp];`
        + "[blur][sharp]overlay=(W-w)/2:(H-h)/2,setsar=1";
      const cropped = input.framing === "crop" || !box.axis;
      return named(shape, freeName(stem, kind, "mp4", input.taken),
        `${w} × ${h}, ${cropped ? "cropped" : "blurred bars"}, ${part}`,
        [...source, ...PICTURE_AND_SOUND, "-vf", cropped ? crop : fit, ...H264, "-crf", "20", ...AAC, ...WEB]);
    }

    case "gif": {
      const lasts = length ?? (duration == null ? null : duration - start);
      if (lasts != null && lasts > GIF_LIMIT) {
        return { unavailable: `A GIF can be ${GIF_LIMIT} seconds at most. Set In and Out closer together.` };
      }
      const wide = size ? even(Math.min(480, size.width)) : 480;
      return named("GIF of", freeName(stem, ranged ? "cut" : "", "gif", input.taken), `${wide} px wide, 12 frames a second, ${part}`,
        [...source, "-map", "0:v:0", "-vf", `fps=12,scale=${wide}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3`, "-loop", "0"]);
    }

    case "social": {
      const scale = size ? Math.min(1, 1080 / Math.min(size.width, size.height), 1920 / Math.max(size.width, size.height)) : 1;
      const fitted = scale < 1 && size
        ? ["-vf", `scale=${even(size.width * scale)}:${even(size.height * scale)}:flags=lanczos,setsar=1`] : evened;
      return named("Compress", freeName(stem, "social", "mp4", input.taken),
        `H.264 at ${scale < 1 && size ? `${even(size.width * scale)} × ${even(size.height * scale)}` : "its own size"}, 8 Mbit/s at most, ${part}`,
        [...source, ...PICTURE_AND_SOUND, ...fitted, ...H264, "-crf", "23", "-maxrate", "8M", "-bufsize", "16M", "-c:a", "aac", "-b:a", "128k", ...WEB]);
    }

    case "audio": {
      if (codecs && !codecs.audio) return { unavailable: "This video has no sound." };
      const home = AUDIO_HOME[codecs?.audio ?? ""];
      if (home && !ranged) {
        return named("Sound of", freeName(stem, "audio", home, input.taken), `Exact copy as ${home.toUpperCase()}, the whole file`,
          [...source, "-map", "0:a:0", "-c", "copy"]);
      }
      const wav = codecs?.audio === "pcm";
      return named("Sound of", freeName(stem, "audio", wav ? "wav" : "m4a", input.taken),
        wav ? `WAV without loss, ${part}` : `AAC at 256 kbit/s, ${part}`,
        [...source, "-map", "0:a:0", ...(wav ? ["-c:a", "pcm_s24le"] : ["-c:a", "aac", "-b:a", "256k"])]);
    }

    case "mp3":
      return named("MP3 of", freeName(stem, ranged ? "cut" : "", "mp3", input.taken), `192 kbit/s, ${part}`,
        [...source, "-map", "0:a:0", "-c:a", "libmp3lame", "-b:a", "192k"]);

    case "captions": {
      const { subtitles } = input;
      if (!subtitles) return { unavailable: "Turn on a subtitle file first." };
      if (UNTYPEABLE.test(subtitles.path)) return { unavailable: "The subtitle file's name contains a control character. Rename it first." };
      // The clock starts at zero at In. Set it to the time in the subtitle
      // file while they are drawn, then back.
      const shift = Number((start - subtitles.delay).toFixed(3));
      const burn = `subtitles=${filterPath(subtitles.path)}${subtitles.charset ? `:charenc=${subtitles.charset}` : ""}`;
      const drawn = shift === 0 ? burn : `setpts=PTS${signed(shift)}/TB,${burn},setpts=PTS${signed(-shift)}/TB`;
      const shape = evened.length ? `${evened[1]},` : "";
      return named("Captions on", freeName(stem, "captions", "mp4", input.taken), `Drawn into the picture, H.264, ${part}`,
        [...source, ...PICTURE_AND_SOUND, "-vf", shape + drawn, ...H264, "-crf", "18", ...AAC, ...WEB]);
    }

    case "frame": {
      const at = formatTimecode(input.frame);
      return named("Frame of", freeName(stem, at.replace(/[:.]/g, "-"), "png", input.takenFrames ?? []), `PNG at full size, ${at}`,
        // `-update 1` takes the name as it is. Without it a % in a name
        // starts a numbering pattern.
        [...(input.frame > 0 ? ["-ss", seconds(input.frame)] : []), "-i", `./${name}`, "-map", "0:v:0", "-frames:v", "1", "-update", "1"], "frames");
    }
  }
}

/** Past this a GIF is tens of megabytes and no site takes it. */
export const GIF_LIMIT = 30;

const signed = (n: number) => (n < 0 ? String(n) : `+${n}`);

/* ---------- The command line ---------- */

export type Platform = "linux" | "mac" | "windows";

const INSTALL: Record<Platform, string> = {
  linux: "ffmpeg is not installed, and exports need it. Install it with: sudo apt install ffmpeg (Debian, Ubuntu), sudo dnf install ffmpeg (Fedora) or sudo pacman -S ffmpeg (Arch). Then export again.",
  mac: "ffmpeg is not installed, and exports need it. Install it with: brew install ffmpeg. Then export again.",
  windows: "ffmpeg is not installed, and exports need it. Install it with: winget install Gyan.FFmpeg. Then open a new terminal and export again.",
};

/** What a terminal takes before its shell has started reading, less a margin. */
export const MAX_COMMAND = 4000;

/**
 * The line to type. `-n` refuses to write over a file, whatever has
 * happened in the folder since the name was chosen.
 *
 * POSIX: "not there, and say so, or else run it". The message must not
 * show when ffmpeg is there and fails, which `there && run || say` would do.
 */
export function commandLine(plan: ExportPlan, shell: Shell, platform: Platform): string {
  const args = ["-hide_banner", "-n", ...plan.args];
  if (shell === "posix") {
    const run = ["ffmpeg", ...args.map((a) => quoteArg(a, "posix"))].join(" ");
    const folder = plan.folder ? `mkdir -p ./${plan.folder} && ` : "";
    return `${folder}! command -v ffmpeg >/dev/null 2>&1 && echo ${quoteArg(INSTALL[platform], "posix")} || ${run}`;
  }
  const run = ["ffmpeg", ...args.map((a) => quoteArg(a, "powershell"))].join(" ");
  const folder = plan.folder ? `New-Item -ItemType Directory -Force ./${plan.folder} | Out-Null; ` : "";
  const script = `if (Get-Command ffmpeg -ErrorAction SilentlyContinue) { ${folder}${run} } else { Write-Host ${quoteArg(INSTALL[platform], "powershell")} }`;
  if (shell === "powershell") return script;
  // Encoded, so that nothing in a file name means anything to cmd.
  const shown = `Write-Host ${quoteArg(run, "powershell")}; ${script}`;
  return `powershell -NoProfile -EncodedCommand ${utf16Base64(shown)}`;
}

function utf16Base64(text: string): string {
  let bytes = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    bytes += String.fromCharCode(code & 0xff, code >> 8);
  }
  return btoa(bytes);
}
