/* sparkBook · probe.test.ts
   Headers put together by hand: only the parts the probe looks at. */
import { describe, it, expect } from "vitest";
import { probeMedia } from "./probe";
import { describeMediaError } from "./source";

const text = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const u16 = (n: number) => [n >> 8, n & 255];
const u32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const zeros = (n: number) => new Array<number>(n).fill(0);
const box = (type: string, ...body: number[][]) => { const b = body.flat(); return [...u32(b.length + 8), ...text(type), ...b]; };

async function probe(bytes: number[]) {
  const data = new Uint8Array(bytes);
  const reads: Array<[number, number]> = [];
  const info = await probeMedia(async (a, b) => { reads.push([a, b]); return data.slice(a, b); }, data.length);
  return { info, reads };
}

function track(kind: "vide" | "soun", fourcc: string, { width = 0, height = 0, turned = false, frames = 0, reorders = false } = {}) {
  const matrix = turned ? [...u32(0), ...u32(0x10000)] : [...u32(0x10000), ...u32(0)];
  const entry = kind === "vide" ? [...zeros(24), ...u16(width), ...u16(height), ...zeros(50)] : zeros(28);
  return box("trak",
    box("tkhd", zeros(40), matrix, zeros(36)),
    box("mdia",
      box("mdhd", zeros(12), u32(25000), zeros(8)),
      box("hdlr", zeros(8), text(kind), zeros(12)),
      box("minf", box("stbl",
        box("stsd", zeros(4), u32(1), box(fourcc, entry)),
        box("stts", zeros(4), u32(1), u32(frames), u32(1000)),
        reorders ? box("ctts", zeros(8)) : []))));
}

describe("MP4 and MOV", () => {
  it("names the codecs, size and rate of a file with its index at the end", async () => {
    const { info, reads } = await probe([
      ...box("ftyp", text("qt  "), zeros(8)), ...box("mdat", zeros(5000)),
      ...box("moov", track("vide", "apch", { width: 1920, height: 1080, frames: 100 }), track("soun", "lpcm")),
    ]);
    expect(info).toEqual({
      video: { codec: "prores", name: "ProRes 422 HQ", width: 1920, height: 1080, fps: 25, reorders: false, starts: Float64Array.from({ length: 100 }, (_, i) => i / 25) },
      audio: { codec: "pcm", name: "PCM" },
    });
    // The picture data is stepped over, not read.
    expect(reads.reduce((n, [a, b]) => n + b - a, 0)).toBeLessThan(2000);
  });
  it("lists when each frame starts: of different lengths, stored out of order, and with part of the track left out", async () => {
    const film = (...parts: number[][]) => [...box("ftyp", text("isom"), zeros(8)), ...box("moov", box("mvhd", zeros(12), u32(600), zeros(8)), box("trak",
      box("tkhd", zeros(40), u32(0x10000), u32(0), zeros(36)),
      box("edts", box("elst", zeros(4), u32(parts.length), ...parts.map((part) => [...part.flatMap(u32), ...u32(0x10000)]))),
      box("mdia",
        box("mdhd", zeros(12), u32(1000), zeros(8)),
        box("hdlr", zeros(8), text("vide"), zeros(12)),
        box("minf", box("stbl",
          box("stsd", zeros(4), u32(1), box("avc1", [...zeros(24), ...u16(64), ...u16(64), ...zeros(50)])),
          box("stts", zeros(4), u32(2), u32(3), u32(100), u32(2), u32(250)),
          box("ctts", zeros(4), u32(4), u32(1), u32(200), u32(1), u32(300), u32(1), u32(100), u32(2), u32(200)))))))];
    const starts = async (...parts: number[][]) => {
      const { info } = await probe(film(...parts));
      return info!.video!.starts && [...info!.video!.starts].map((t) => Math.round(t * 1000));
    };
    expect(await starts([500, 200])).toEqual([0, 100, 200, 300, 550]);
    // Half a second of nothing first, by the clock of the whole movie.
    expect(await starts([300, 0xffffffff], [500, 200])).toEqual([500, 600, 700, 800, 1050]);
    // It begins in the middle of the second frame.
    expect(await starts([500, 350])).toEqual([0, 50, 150, 400]);
    expect(await starts([100, 200], [100, 500])).toBeUndefined();
  });
  it("turns the size of a clip filmed upright, and sees frames out of order", async () => {
    const { info } = await probe([...box("ftyp", text("isom"), zeros(8)), ...box("moov", track("vide", "hvc1", { width: 1920, height: 1080, turned: true, frames: 10, reorders: true }))]);
    expect(info).toMatchObject({ video: { name: "HEVC (H.265)", width: 1080, height: 1920, reorders: true }, audio: null });
  });
});

describe("WebM", () => {
  const el = (id: number[], ...body: number[][]) => { const b = body.flat(); return [...id, 0x40 | (b.length >> 8), b.length & 255, ...b]; };
  it("reads tracks out of a live recording that never states its size", async () => {
    const { info } = await probe([
      ...el([0x1a, 0x45, 0xdf, 0xa3], text("webm"), zeros(8)),
      0x18, 0x53, 0x80, 0x67, 0x01, ...new Array<number>(7).fill(0xff),
      ...el([0x16, 0x54, 0xae, 0x6b],
        el([0xae], el([0x83], [1]), el([0x86], text("V_VP9")), el([0x23, 0xe3, 0x83], u32(16_666_667)), el([0xe0], el([0xb0], u16(1280)), el([0xba], u16(720)))),
        el([0xae], el([0x83], [2]), el([0x86], text("A_OPUS")))),
    ]);
    expect(info).toMatchObject({ video: { codec: "vp9", width: 1280, height: 720, fps: 60, reorders: false }, audio: { name: "Opus" } });
  });
});

describe("anything else", () => {
  it("is no answer, not an error", async () => {
    for (const bytes of [[], text("not a video at all, just text"), [...u32(8), ...text("moov")], [...u32(0xffffffff), ...text("moov"), ...zeros(20)], [0x1a, 0x45, 0xdf, 0xa3, ...zeros(20)]]) {
      const { info } = await probe(bytes);
      expect(info?.video ?? null).toBeNull();
    }
  });
});

it("an error about a file names what is inside it", () => {
  const video = { codec: "prores", name: "ProRes 422 HQ", width: 1920, height: 1080, fps: 25, reorders: false };
  expect(describeMediaError(4, "/x/a.mov", { video, audio: { codec: "pcm", name: "PCM" } }).detail)
    .toMatch(/^The picture is ProRes 422 HQ and the sound is PCM\. /);
  expect(describeMediaError(4, "/x/a.mov", { video: null, audio: { codec: "ac3", name: "Dolby Digital" } }).detail).toMatch(/^The sound is Dolby Digital\. /);
});

it("a file that can be decoded and still fails is not blamed on its codec", () => {
  const video = { codec: "h264", name: "H.264", width: 1920, height: 1080, fps: 25, reorders: false };
  const { detail } = describeMediaError(4, "/x/a.mp4", { video, audio: null }, { decodes: true, streamed: false, size: 10 });
  expect(detail).toBe("The picture is H.264, which can be played here, so the file itself is probably damaged or incomplete.");
});

describe("a file that is not all there", () => {
  const start = box("ftyp", text("isom"), zeros(8));

  it("is told from one that was not understood or not read", async () => {
    // What ffmpeg has on disk until it writes the index at the very end.
    const written = [...start, ...u32(0), ...text("mdat"), ...zeros(900)];
    expect((await probe(written)).info).toEqual({ video: null, audio: null, unfinished: true });
    expect((await probe([...start, ...box("mdat", zeros(900))])).info?.unfinished).toBe(true);
    expect((await probe([...start, ...box("moov", track("vide", "zzzz"))])).info?.unfinished).toBeUndefined();
    expect((await probe(zeros(200))).info).toBeNull();
    expect(await probeMedia(async () => { throw new Error("refused"); }, 900)).toBeNull();
    // An answer that stops short is a reading problem and not the file's.
    const file = new Uint8Array(written);
    expect(await probeMedia(async (a, b) => (a < 16 ? file.slice(a, b) : new Uint8Array(0)), file.length)).toBeNull();
  });

  it("is the only one called incomplete", () => {
    expect(describeMediaError(4, "/x/a.mp4", { video: null, audio: null, unfinished: true }).title).toBe("This MP4 file is incomplete.");
    expect(describeMediaError(4, "/x/a.mp4", null).title).toBe("This MP4 file cannot be played here.");
  });
});
