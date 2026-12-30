/* sparkBook · logic.test.ts
   Pure pieces of the media players: clock formatting, key map, peaks,
   tag reading and the remembered state. */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { formatTime, formatRate, formatRemaining, stepRate, snapFps, estimateFps, evenStart, frameIndex } from "./time";
import { keyToAction, repeats } from "./keymap";
import { moveMark } from "./useTransport";
import { computePeaks, decodePeaks, resamplePeaks } from "./peaks";
import { readTags } from "./tags";
import { loadPrefs, savePrefs, loadResume, saveResume, RESUME_LIMIT } from "./prefs";
import { describeMediaError } from "./source";
import { dirOf } from "./paths";

describe("formatTime", () => {
  it("formats minutes and hours", () => {
    expect(formatTime(7)).toBe("0:07");
    expect(formatTime(245)).toBe("4:05");
    expect(formatTime(3723)).toBe("1:02:03");
  });
  it("keeps the hour column when the reference duration has one", () => {
    expect(formatTime(65, 4000)).toBe("0:01:05");
  });
  it("handles unknown and negative values", () => {
    expect(formatTime(NaN)).toBe("--:--");
    expect(formatTime(Infinity)).toBe("--:--");
    expect(formatTime(-5)).toBe("-0:05");
  });
});

describe("the clock at the edges", () => {
  it("never shows sixty seconds, and never rounds up to a second that has not come", () => {
    expect(formatTime(59.999)).toBe("0:59");
    expect(formatTime(60)).toBe("1:00");
    expect(formatTime(3599.9999)).toBe("59:59");
  });
  it("counts down to zero and stops there", () => {
    expect(formatRemaining(58, 60)).toBe("-0:02");
    expect(formatRemaining(60.04, 60)).toBe("-0:00");
  });
});

describe("estimateFps", () => {
  const times = (fps: number, n: number, round = (t: number) => t) => Array.from({ length: n }, (_, i) => round(i / fps));
  const toMs = (t: number) => Math.round(t * 1000) / 1000;
  it("is not fooled by times rounded to a millisecond", () => {
    for (const fps of [24, 25, 30, 50, 60]) expect(estimateFps(times(fps, 40, toMs))).toBe(fps);
    expect(estimateFps(times(30000 / 1001, 40, toMs))).toBe(29.97);
  });
  it("is not fooled by frames that were dropped", () => {
    expect(estimateFps(times(25, 60).filter((_, i) => i % 7 !== 3))).toBe(25);
  });
  it("waits for enough frames", () => {
    expect(estimateFps(times(25, 5))).toBeNull();
  });
});

describe("the frame at a time", () => {
  it("is the one that started last, also when its start was rounded down", () => {
    const starts = Float64Array.of(0, 0.041708, 0.2, 0.241708);
    expect([0, 0.0416, 0.042, 0.1, 0.1994, 0.2, 9].map((t) => frameIndex(starts, t))).toEqual([0, 1, 1, 1, 1, 2, 3]);
  });
  it("is found by the rate alone, to the end of a long film", () => {
    expect(evenStart(10.06, 25)).toBeCloseTo(10.04, 6);
    expect(evenStart(10.04, 25)).toBeCloseTo(10.04, 6);
    // 23.976 as stated is 24000/1001 as filmed.
    const start = (170_000 * 1001) / 24000;
    expect(evenStart(start, 23.976)).toBeCloseTo(start, 6);
    expect(evenStart(start + 0.02, 23.976)).toBeCloseTo(start, 6);
  });
});

describe("moveMark", () => {
  const none = { in: null, out: null };
  it("sets either end", () => {
    expect(moveMark(none, "in", 2)).toEqual({ in: 2, out: null });
    expect(moveMark({ in: 2, out: null }, "out", 5)).toEqual({ in: 2, out: 5 });
  });
  it("drops the other end when they would cross", () => {
    expect(moveMark({ in: 2, out: 5 }, "in", 7)).toEqual({ in: 7, out: null });
    expect(moveMark({ in: 2, out: 5 }, "out", 1)).toEqual({ in: null, out: 1 });
    expect(moveMark({ in: 2, out: 5 }, "out", 2)).toEqual({ in: null, out: 2 });
  });
});

describe("rates", () => {
  it("steps through the list and clamps at the ends", () => {
    expect(stepRate(1, 1)).toBe(1.25);
    expect(stepRate(1, -1)).toBe(0.75);
    expect(stepRate(4, 1)).toBe(4);
    expect(stepRate(0.25, -1)).toBe(0.25);
    expect(stepRate(1.1, 1)).toBe(1.25);
  });
  it("formats", () => {
    expect(formatRate(1)).toBe("1×");
    expect(formatRate(0.25)).toBe("0.25×");
  });
  it("snaps measured frame rates", () => {
    expect(snapFps(29.8)).toBe(29.97);
    expect(snapFps(24.2)).toBe(24);
    expect(snapFps(12)).toBe(12);
  });
});

describe("keyToAction", () => {
  it("maps the playback keys", () => {
    expect(keyToAction({ key: " " }, "video")).toEqual({ type: "toggle" });
    expect(keyToAction({ key: "K" }, "video")).toEqual({ type: "toggle" });
    expect(keyToAction({ key: "ArrowRight" }, "video")).toEqual({ type: "seekBy", seconds: 5 });
    expect(keyToAction({ key: "ArrowLeft", shiftKey: true }, "video")).toEqual({ type: "seekBy", seconds: -1 });
    expect(keyToAction({ key: "j" }, "video")).toEqual({ type: "shuttle", dir: -1 });
    expect(keyToAction({ key: "l" }, "audio")).toEqual({ type: "shuttle", dir: 1 });
    expect(keyToAction({ key: "7" }, "video")).toEqual({ type: "seekFraction", fraction: 0.7 });
    expect(keyToAction({ key: ">" }, "video")).toEqual({ type: "rate", dir: 1 });
  });
  it("leaves app shortcuts alone", () => {
    expect(keyToAction({ key: "s", ctrlKey: true }, "video")).toBeNull();
    expect(keyToAction({ key: "k", metaKey: true }, "video")).toBeNull();
    expect(keyToAction({ key: "ArrowLeft", altKey: true }, "video")).toBeNull();
  });
  it("takes the brackets from AltGr, where many keyboards have them", () => {
    expect(keyToAction({ key: "[", ctrlKey: true, altKey: true }, "video")).toEqual({ type: "goNote", dir: -1 });
    expect(keyToAction({ key: "]" }, "audio")).toEqual({ type: "goNote", dir: 1 });
  });
  it("repeats movement and nothing else", () => {
    const held = (key: string) => repeats(keyToAction({ key }, "video")!);
    expect([".", "ArrowRight", "ArrowUp", "]"].every(held)).toBe(true);
    expect([" ", "n", "i", "s", "l", "f", "m"].some(held)).toBe(false);
  });
  it("gives audio no picture controls", () => {
    expect(keyToAction({ key: "f" }, "audio")).toBeNull();
    expect(keyToAction({ key: "v" }, "audio")).toBeNull();
    expect(keyToAction({ key: "s" }, "audio")).toBeNull();
    expect(keyToAction({ key: "." }, "audio")).toBeNull();
    expect(keyToAction({ key: "f" }, "video")).toEqual({ type: "fullscreen" });
  });
});

describe("peaks", () => {
  it("keeps min and max per bucket across channels", () => {
    const l = new Float32Array([0.1, -0.5, 0.2, 0.9]);
    const r = new Float32Array([-0.8, 0.3, 0.0, 0.1]);
    const p = computePeaks([l, r], 2);
    expect(Array.from(p)).toEqual([expect.closeTo(-0.8), expect.closeTo(0.3), 0, expect.closeTo(0.9)]);
  });
  it("resamples by keeping extremes", () => {
    const p = new Float32Array([-0.1, 0.1, -0.9, 0.2, -0.3, 0.8, 0, 0]);
    expect(Array.from(resamplePeaks(p, 2))).toEqual([expect.closeTo(-0.9), expect.closeTo(0.2), expect.closeTo(-0.3), expect.closeTo(0.8)]);
  });
  it("returns the input when asked for more pairs than it has", () => {
    const p = new Float32Array([0, 1]);
    expect(resamplePeaks(p, 10)).toBe(p);
  });
});

/* ---------- Tag fixtures ---------- */

function synchsafe(n: number) {
  return [(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f];
}
function be32(n: number) {
  return [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}
function le32(n: number) {
  return [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
}
const enc = (s: string) => Array.from(new TextEncoder().encode(s));
const latin1 = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

function id3v23(frames: Array<[string, number[]]>): Uint8Array {
  const body: number[] = [];
  for (const [id, data] of frames) body.push(...latin1(id), ...be32(data.length), 0, 0, ...data);
  body.push(0, 0, 0, 0); // padding
  return new Uint8Array([...latin1("ID3"), 3, 0, 0, ...synchsafe(body.length), ...body]);
}

describe("readTags", () => {
  it("reads ID3v2.3 text frames in each encoding and prefers the front cover", () => {
    const utf16 = [1, 0xff, 0xfe, ...Array.from("Artïst", (c) => [c.charCodeAt(0), 0]).flat()];
    const bytes = id3v23([
      ["TIT2", [3, ...enc("Tïtle")]],
      ["TPE1", utf16],
      ["TALB", [0, ...latin1("Album")]],
      ["TYER", [0, ...latin1("1999")]],
      ["APIC", [0, ...latin1("image/png"), 0, 0, ...latin1("back"), 0, 1, 2]],
      ["APIC", [0, ...latin1("image/jpeg"), 0, 3, 0, 9, 9, 9]],
    ]);
    const tags = readTags(bytes)!;
    expect(tags.title).toBe("Tïtle");
    expect(tags.artist).toBe("Artïst");
    expect(tags.album).toBe("Album");
    expect(tags.year).toBe("1999");
    expect(tags.picture?.mime).toBe("image/jpeg");
    expect(Array.from(tags.picture!.data)).toEqual([9, 9, 9]);
  });

  it("reads FLAC Vorbis comments and the picture block", () => {
    const vendor = enc("ref");
    const comments = ["TITLE=Song", "ARTIST=Band", "ALBUM=Record", "DATE=2021-05-01"].map(enc);
    const vc = [...le32(vendor.length), ...vendor, ...le32(comments.length), ...comments.flatMap((c) => [...le32(c.length), ...c])];
    const mime = latin1("image/png");
    const pic = [...be32(3), ...be32(mime.length), ...mime, ...be32(0), ...be32(1), ...be32(1), ...be32(24), ...be32(0), ...be32(2), 7, 7];
    const block = (type: number, data: number[], last = false) =>
      [(last ? 0x80 : 0) | type, (data.length >> 16) & 0xff, (data.length >> 8) & 0xff, data.length & 0xff, ...data];
    const streaminfo = new Array(34).fill(0);
    const bytes = new Uint8Array([...latin1("fLaC"), ...block(0, streaminfo), ...block(4, vc), ...block(6, pic, true)]);
    const tags = readTags(bytes)!;
    expect(tags).toMatchObject({ title: "Song", artist: "Band", album: "Record", year: "2021" });
    expect(tags.picture?.mime).toBe("image/png");
    expect(Array.from(tags.picture!.data)).toEqual([7, 7]);
  });

  it("reads the item list of an M4A, wherever the sound is", () => {
    const box = (name: string, ...data: number[]) => [...be32(data.length + 8), ...latin1(name), ...data];
    const item = (name: string, type: number, data: number[]) => box(name, ...box("data", ...be32(type), ...be32(0), ...data));
    const list = box("ilst", ...item("\xa9nam", 1, enc("Nächt")), ...item("\xa9ART", 1, enc("Lumen")), ...item("\xa9day", 1, enc("2026-03-14")), ...item("covr", 14, [1, 2, 3]));
    const bytes = new Uint8Array([
      ...box("ftyp", ...latin1("M4A ")), ...box("mdat", 9, 9, 9), ...box("moov", ...box("mvhd", 0), ...box("udta", ...box("meta", 0, 0, 0, 0, ...box("hdlr", 0), ...list))),
    ]);
    const tags = readTags(bytes)!;
    expect(tags).toMatchObject({ title: "Nächt", artist: "Lumen", year: "2026", picture: { mime: "image/png" } });
    expect(Array.from(tags.picture!.data)).toEqual([1, 2, 3]);
  });

  it("reads Ogg comments that go on over pages, with the cover in them", () => {
    const mime = latin1("image/png");
    const pic = [...be32(3), ...be32(mime.length), ...mime, ...be32(0), ...be32(1), ...be32(1), ...be32(24), ...be32(0), ...be32(600), ...new Array(600).fill(7)];
    const comments = ["TITLE=Song", `METADATA_BLOCK_PICTURE=${btoa(String.fromCharCode(...pic))}`].map(enc);
    const packet = [...latin1("OpusTags"), ...le32(1), 65, ...le32(comments.length), ...comments.flatMap((c) => [...le32(c.length), ...c])];
    const page = (parts: number[], data: number[]) => [...latin1("OggS"), 0, 0, ...new Array(8).fill(0), ...le32(5), ...le32(0), ...le32(0), parts.length, ...parts, ...data];
    const first = 255 * 2;
    const rest = packet.length - first;
    const bytes = new Uint8Array([
      ...page([8], latin1("OpusHead")), ...page([255, 255], packet.slice(0, first)),
      ...page([...new Array(Math.floor(rest / 255)).fill(255), rest % 255], packet.slice(first)),
    ]);
    const tags = readTags(bytes)!;
    expect(tags.title).toBe("Song");
    expect(tags.picture!.data).toHaveLength(600);
  });

  it("keeps the words when the cover is damaged", () => {
    const comments = ["TITLE=Song", "METADATA_BLOCK_PICTURE=not base64!", "ARTIST=Band"].map(enc);
    const vc = [...le32(1), 65, ...le32(comments.length), ...comments.flatMap((c) => [...le32(c.length), ...c])];
    const tags = readTags(new Uint8Array([...latin1("fLaC"), 0x84, 0, 0, vc.length, ...vc]))!;
    expect(tags).toMatchObject({ title: "Song", artist: "Band" });
    expect(tags.picture).toBeUndefined();
  });

  it("reads WAV and AIFF, with ID3 or the list of the format", () => {
    const id3 = [...id3v23([["TIT2", [3, ...enc("Tagged")]]])];
    const aiff = new Uint8Array([...latin1("FORM"), ...be32(0), ...latin1("AIFF"), ...latin1("SSND"), ...be32(3), 1, 2, 3, 0, ...latin1("ID3 "), ...be32(id3.length), ...id3]);
    expect(readTags(aiff)?.title).toBe("Tagged");
    const info = [...latin1("INFO"), ...latin1("INAM"), ...le32(5), ...latin1("Wave"), 0, 0, ...latin1("IART"), ...le32(2), ...latin1("Me")];
    const wav = new Uint8Array([...latin1("RIFF"), ...le32(0), ...latin1("WAVE"), ...latin1("LIST"), ...le32(info.length), ...info]);
    expect(readTags(wav)).toMatchObject({ title: "Wave", artist: "Me" });
  });

  it("returns null for untagged or truncated input instead of throwing", () => {
    for (const head of ["OggS", "RIFF", "FORM"]) expect(readTags(new Uint8Array([...latin1(head), 1, 2, 3]))).toBeNull();
    expect(readTags(new Uint8Array([0, 0, 0, 8, ...latin1("ftyp"), 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
    expect(readTags(new Uint8Array([0xff, 0xfb, 0x90, 0x00]))).toBeNull();
    const truncated = id3v23([["TIT2", [3, ...enc("Cut")]]]).subarray(0, 14);
    expect(() => readTags(truncated)).not.toThrow();
  });
});

describe("prefs", () => {
  beforeEach(() => localStorage.clear());

  it("round-trips volume and rejects out-of-range values", () => {
    savePrefs({ volume: 0.4, muted: true });
    expect(loadPrefs()).toMatchObject({ volume: 0.4, muted: true });
    localStorage.setItem("spark.media.prefs", JSON.stringify({ volume: 7 }));
    expect(loadPrefs().volume).toBe(1);
    localStorage.setItem("spark.media.prefs", "{not json");
    expect(loadPrefs().volume).toBe(1);
  });

  it("remembers a mid-file position and forgets it at either end", () => {
    saveResume("/a.mp4", 120, 600);
    expect(loadResume("/a.mp4", 600)).toBe(120);
    saveResume("/a.mp4", 598, 600);
    expect(loadResume("/a.mp4", 600)).toBeNull();
    saveResume("/a.mp4", 2, 600);
    expect(loadResume("/a.mp4", 600)).toBeNull();
  });

  it("caps how many files it remembers", () => {
    for (let i = 0; i < RESUME_LIMIT + 5; i++) saveResume(`/f${i}.mp4`, 60, 600);
    const map = JSON.parse(localStorage.getItem("spark.media.resume")!);
    expect(Object.keys(map)).toHaveLength(RESUME_LIMIT);
  });
});

describe("describeMediaError", () => {
  it("names the format when the engine cannot play it", () => {
    expect(describeMediaError(4, "/x/clip.mkv").title).toBe("This MKV file cannot be played here.");
    // An agent is asked for a copy only where another format would help.
    expect([1, 2, 3, 4].map((c) => !!describeMediaError(c, "/x/clip.mkv").format)).toEqual([false, false, true, true]);
    expect(describeMediaError(4, "/x/clip.mov", { unfinished: true } as never).format).toBeUndefined();
    expect(describeMediaError(2, "/x/clip.mp4").title).toMatch(/could not be read/);
  });
});

describe("dirOf", () => {
  it("handles POSIX, root and Windows paths", () => {
    expect(dirOf("/a/b/c.mp4")).toBe("/a/b");
    expect(dirOf("/c.mp4")).toBe("/");
    expect(dirOf("C:\\Videos\\c.mp4")).toBe("C:\\Videos");
    expect(dirOf("C:\\c.mp4")).toBe("C:\\");
  });
});

describe("decodePeaks", () => {
  const engine = (answers: ("ok" | "never" | "no")[]) => {
    const asked = vi.fn((_: ArrayBuffer, good: (b: object) => void, bad: (e: Error) => void) => {
      const how = answers.shift();
      if (how === "ok") good({ numberOfChannels: 1, duration: 2, getChannelData: () => new Float32Array([0, 1, -1, 0]) });
      if (how === "no") bad(new Error("Decoding failed"));
    });
    vi.stubGlobal("OfflineAudioContext", class { decodeAudioData = asked; });
    return asked;
  };
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("asks once more when the engine does not answer, and then gives up", async () => {
    const asked = engine(["never", "ok"]);
    const made = decodePeaks(new Uint8Array(8), 2);
    await vi.advanceTimersByTimeAsync(11_000);
    expect((await made).duration).toBe(2);
    expect(asked).toHaveBeenCalledTimes(2);
    engine(["never", "never"]);
    const none = expect(decodePeaks(new Uint8Array(8), 2)).rejects.toThrow("did not answer");
    await vi.advanceTimersByTimeAsync(22_000);
    await none;
  });
  it("does not ask again for what cannot be decoded", async () => {
    const asked = engine(["no"]);
    await expect(decodePeaks(new Uint8Array(8), 2)).rejects.toThrow("Decoding failed");
    expect(asked).toHaveBeenCalledTimes(1);
  });
});
