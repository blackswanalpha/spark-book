/* sparkBook · clips.test.ts
   The commands are also run for real, on small clips, outside the unit
   suite. What is pinned here is what those runs settled. */
import { describe, it, expect } from "vitest";
import {
  commandLine, cropBox, filterPath, formatTimecode, freeName, parseTimecode, planExport, rangeProblem, quoteArg, GIF_LIMIT, MAX_COMMAND,
  type ExportInput, type ExportKind, type ExportPlan,
} from "./clips";

const input = (patch: Partial<ExportInput> = {}): ExportInput => ({
  media: "video", name: "teaser.mp4", duration: 60, width: 1920, height: 1080,
  codecs: { video: "h264", audio: "aac", reorders: true },
  range: { in: 2, out: 5.48 }, frame: 12.48, framing: "crop", cropAt: 0.5, subtitles: null, taken: [], ...patch,
});
const plan = (kind: ExportKind, patch?: Partial<ExportInput>): ExportPlan => {
  const p = planExport(kind, input(patch));
  if ("unavailable" in p) throw new Error(p.unavailable);
  return p;
};
const refusal = (kind: ExportKind, patch?: Partial<ExportInput>) => {
  const p = planExport(kind, input(patch));
  return "unavailable" in p ? p.unavailable : null;
};
/** The value after `flag`. */
const after = (p: ExportPlan, flag: string) => p.args[p.args.indexOf(flag) + 1];

/** What a POSIX shell makes of one quoted word. */
const unquote = (s: string) => s.replace(/'([^']*)'|\\(.)|([^'\\]+)/g, (_, quoted, escaped, bare) => quoted ?? escaped ?? bare);

describe("timecodes", () => {
  it("writes minutes, and hours when there are any", () => {
    expect(formatTimecode(12.48)).toBe("00:12.480");
    expect(formatTimecode(0)).toBe("00:00.000");
    expect(formatTimecode(3723.45)).toBe("01:02:03.450");
  });
  it("carries a rounded second into the minute", () => {
    expect(formatTimecode(59.999)).toBe("00:59.999");
    expect(formatTimecode(59.9996)).toBe("01:00.000");
    expect(formatTimecode(3599.9999)).toBe("01:00:00.000");
  });
  it("reads what it writes, and what people type", () => {
    for (const t of [0, 1.001, 12.48, 59.999, 754.3, 3723.45]) expect(parseTimecode(formatTimecode(t))).toBeCloseTo(t, 6);
    expect(parseTimecode("2:03")).toBe(123);
    expect(parseTimecode(" 12,5 ")).toBe(12.5);
    expect(parseTimecode("90")).toBe(90);
    for (const no of ["", "abc", "1:75", "1:2:3:4", "-3", "1:75:00"]) expect(parseTimecode(no)).toBeNull();
  });
});

describe("quoteArg", () => {
  it("leaves plain words alone", () => {
    for (const plain of ["ffmpeg", "-c:v", "./teaser-cut.mp4", "0:v:0", "12.48", "+faststart".slice(1)]) expect(quoteArg(plain, "posix")).toBe(plain);
  });
  it("gives a POSIX shell back exactly what went in", () => {
    for (const name of ["it's.mp4", "a b.mp4", "$HOME `id` $(id).mp4", 'say "hi".mp4', "back\\slash.mp4", "!!.mp4", "0:a?", "[v]", "", "ü 🎬.mp4", "'", "\\'"]) {
      expect(unquote(quoteArg(name, "posix"))).toBe(name);
    }
    expect(quoteArg("$(id)", "posix")).toBe("'$(id)'");
    expect(quoteArg("it's", "posix")).toBe("'it'\\''s'");
  });
  it("doubles every quote PowerShell knows, the curly ones too", () => {
    expect(quoteArg("it's", "powershell")).toBe("'it''s'");
    expect(quoteArg("it\u2019s $env:X", "powershell")).toBe("'it\u2019\u2019s $env:X'");
  });
});

describe("filterPath", () => {
  it("escapes for the option and again for the chain", () => {
    expect(filterPath("a:b.srt")).toBe("./a\\\\:b.srt");
    expect(filterPath("it's [final], v2.srt")).toBe("./it\\\\\\'s \\[final\\]\\, v2.srt");
  });
  it("turns a Windows path round", () => {
    expect(filterPath("C:\\Clips\\a.srt")).toBe("C\\\\:/Clips/a.srt");
  });
  it("keeps an absolute path absolute", () => {
    expect(filterPath("/clips/a.srt")).toBe("/clips/a.srt");
  });
});

describe("cropBox", () => {
  it("cuts the sides of a wide picture and slides along them", () => {
    expect(cropBox(1920, 1080, "9x16")).toEqual({ x: 656, y: 0, width: 608, height: 1080, axis: "x" });
    expect(cropBox(1920, 1080, "9x16", 0).x).toBe(0);
    expect(cropBox(1920, 1080, "9x16", 1).x).toBe(1920 - 608);
  });
  it("cuts top and bottom of a tall one", () => {
    expect(cropBox(1080, 1920, "1x1", 0)).toEqual({ x: 0, y: 0, width: 1080, height: 1080, axis: "y" });
  });
  it("cuts nothing when the shape already fits", () => {
    expect(cropBox(1080, 1920, "9x16", 0.9)).toMatchObject({ x: 0, y: 0, width: 1080, height: 1920, axis: null });
  });
});

describe("freeName", () => {
  it("counts on until the name is free, whatever its case", () => {
    expect(freeName("teaser", "cut", "mp4", [])).toBe("teaser-cut.mp4");
    expect(freeName("teaser", "cut", "mp4", ["Teaser-Cut.MP4", "teaser-cut-2.mp4"])).toBe("teaser-cut-3.mp4");
    expect(freeName("teaser", "", "gif", ["teaser.gif"])).toBe("teaser-2.gif");
  });
  it("shortens a name that would not fit on the disk, without splitting a character", () => {
    const name = freeName("🎬".repeat(80), "captions", "mp4", []);
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(240);
    expect(name).toMatch(/^(🎬)+-captions\.mp4$/u);
  });
});

describe("planExport", () => {
  it("cuts by start and length, not start and end", () => {
    const p = plan("cut");
    expect(p.args.slice(0, 6)).toEqual(["-ss", "2", "-i", "./teaser.mp4", "-t", "3.48"]);
    expect(p.output).toBe("teaser-cut.mp4");
    expect(p.title).toBe("Cut teaser.mp4");
  });
  it("copies when both ends stay exact, and says so", () => {
    const prores = plan("cut", { name: "a.mov", codecs: { video: "prores", audio: "pcm", reorders: false } });
    expect(after(prores, "-c")).toBe("copy");
    expect(prores.output).toBe("a-cut.mov");
    expect(prores.how).toMatch(/copy/);
    const fromStart = plan("cut", { name: "a.webm", range: { in: null, out: 3 }, codecs: { video: "vp9", audio: "opus", reorders: false } });
    expect(after(fromStart, "-c")).toBe("copy");
  });
  it("re-encodes everything else", () => {
    for (const patch of [
      {},
      { range: { in: null, out: 3 } },
      { codecs: null, range: { in: null, out: 3 } },
      { codecs: { video: "vp9", audio: "opus", reorders: false } },
    ] satisfies Partial<ExportInput>[]) {
      const p = plan("cut", patch);
      expect(p.args).toContain("libx264");
      expect(p.how).toMatch(/Re-encodes/);
    }
  });
  it("takes an open range to the end of the file", () => {
    expect(plan("cut", { range: { in: 50, out: null } }).args).not.toContain("-t");
    expect(plan("cut", { range: { in: null, out: 4 } }).args.slice(0, 4)).toEqual(["-i", "./teaser.mp4", "-t", "4"]);
  });
  it("says why it cannot", () => {
    expect(refusal("cut", { range: { in: null, out: null } })).toMatch(/In or Out/);
    expect(refusal("audio", { codecs: { video: "h264", audio: null } })).toMatch(/no sound/);
    expect(refusal("captions")).toMatch(/subtitle/);
    expect(refusal("9x16", { width: null, height: null })).toMatch(/size/);
    expect(refusal("gif", { range: { in: 0, out: GIF_LIMIT + 1 } })).toMatch(/at most/);
    expect(refusal("gif", { range: { in: null, out: null }, duration: 5 })).toBeNull();
    expect(refusal("cut", { name: "a\u0003rm -rf x.mp4" })).toMatch(/control character/);
  });
  it("crops where the box was put and fills the platform's size", () => {
    expect(after(plan("9x16", { cropAt: 0 }), "-vf")).toBe("scale=1920:1080,crop=608:1080:0:0,scale=1080:1920:flags=lanczos,setsar=1");
    expect(after(plan("9x16", { framing: "fit" }), "-vf")).toContain("gblur");
    expect(after(plan("9x16", { framing: "fit", width: 1080, height: 1920 }), "-vf")).not.toContain("gblur");
  });
  it("only ever makes a picture smaller for social", () => {
    expect(plan("social").args).not.toContain("-vf");
    expect(after(plan("social", { width: 3840, height: 2160 }), "-vf")).toContain("scale=1920:1080");
    expect(after(plan("social", { width: 2160, height: 3840 }), "-vf")).toContain("scale=1080:1920");
  });
  it("gives H.264 an even size", () => {
    expect(after(plan("cut", { width: 641, height: 361 }), "-vf")).toBe("crop=640:360:0:0");
  });
  it("shifts subtitles by In and by the delay they are shown with", () => {
    const at = (start: number | null, delay: number) => after(plan("captions", { range: { in: start, out: 9 }, subtitles: { path: "a.srt", delay } }), "-vf");
    expect(at(2, 0)).toBe("setpts=PTS+2/TB,subtitles=./a.srt,setpts=PTS-2/TB");
    expect(at(2, 0.5)).toBe("setpts=PTS+1.5/TB,subtitles=./a.srt,setpts=PTS-1.5/TB");
    expect(at(null, 0.5)).toBe("setpts=PTS-0.5/TB,subtitles=./a.srt,setpts=PTS+0.5/TB");
    expect(at(null, 0)).toBe("subtitles=./a.srt");
  });
  it("saves the frame under its time, in frames/", () => {
    const p = plan("frame", { takenFrames: ["teaser-00-12-480.png"] });
    expect(p.output).toBe("frames/teaser-00-12-480-2.png");
    expect(p.folder).toBe("frames");
    expect(p.args).toContain("-update");
  });
  it("writes sound files back in their own kind", () => {
    const sound = (name: string) => plan("cut", { media: "audio", name, codecs: null }).output;
    expect([sound("a.wav"), sound("a.mp3"), sound("a.flac"), sound("a.ogg"), sound("a.wma")])
      .toEqual(["a-cut.wav", "a-cut.mp3", "a-cut.flac", "a-cut.opus", "a-cut.m4a"]);
  });
});

describe("a range that holds nothing", () => {
  it("stops every export but the frame on screen", () => {
    const empty = { range: { in: null, out: 0 } };
    expect(planExport("cut", input(empty))).toEqual({ unavailable: "Out has to come after In." });
    expect(planExport("gif", input(empty))).toEqual({ unavailable: "Out has to come after In." });
    expect(plan("frame", { ...empty, frame: 1 }).output).toMatch(/^frames\//);
  });

  it("is told apart from a range that is only not set", () => {
    expect(rangeProblem({ in: null, out: null }, 60)).toBeNull();
    expect(rangeProblem({ in: 2, out: 5 }, 60)).toBeNull();
    expect(rangeProblem({ in: 2, out: null }, null)).toBeNull();
    expect(rangeProblem({ in: null, out: 0 }, 60)).toBe("Out has to come after In.");
    expect(rangeProblem({ in: 60, out: null }, 60)).toBe("In is at the end of the file. Set it earlier.");
  });
});

describe("commandLine", () => {
  it("never overwrites, and tells a missing ffmpeg from a failing one", () => {
    const line = commandLine(plan("cut"), "posix", "linux");
    expect(line).toMatch(/^! command -v ffmpeg >\/dev\/null 2>&1 && echo '.*apt install ffmpeg.*' \|\| ffmpeg -hide_banner -n -ss 2 -i \.\/teaser\.mp4 /);
    expect(line).toContain("'0:a?'");
  });
  it("keeps a name from being an option", () => {
    expect(commandLine(plan("cut", { name: "-y.mp4" }), "posix", "linux")).toContain("-i ./-y.mp4");
  });
  it("makes the folder a frame goes in", () => {
    expect(commandLine(plan("frame"), "posix", "linux")).toMatch(/^mkdir -p \.\/frames && ! command/);
    expect(commandLine(plan("frame"), "powershell", "windows")).toContain("New-Item -ItemType Directory -Force ./frames");
  });
  it("speaks PowerShell, and through cmd without cmd reading any of it", () => {
    const p = plan("cut", { name: "100% & it's.mp4" });
    const ps = commandLine(p, "powershell", "windows");
    expect(ps).toContain("-i './100% & it''s.mp4'");
    expect(ps).toContain("winget install Gyan.FFmpeg");
    const cmd = commandLine(p, "cmd", "windows");
    expect(cmd).toMatch(/^powershell -NoProfile -EncodedCommand [A-Za-z0-9+/=]+$/);
    const bytes = Uint8Array.from(atob(cmd.split(" ").pop()!), (c) => c.charCodeAt(0));
    expect(new TextDecoder("utf-16le").decode(bytes)).toContain(ps);
  });
  it("fits in a terminal that has not started reading, whatever the name", () => {
    for (const kind of ["cut", "9x16", "gif", "captions", "frame"] as const) {
      const p = plan(kind, { name: `${"'".repeat(250)}.mp4`, framing: "fit", subtitles: { path: `${"'".repeat(250)}.srt`, delay: 1 } });
      expect(commandLine(p, "posix", "linux").length).toBeLessThan(MAX_COMMAND);
    }
  });
});
