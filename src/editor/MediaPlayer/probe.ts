/* ============================================================
   sparkBook · src/editor/MediaPlayer/probe.ts
   What is inside a media file, read from its header: codecs, picture
   size, frame rate, whether there is sound.

   The media element says none of this, and says least when it matters
   most: a file it cannot play is "error 4". Reads only the parts of
   the file that hold the answer and never throws. Null means the
   container is not one of the three understood here (MP4 and MOV,
   Matroska and WebM, AVI) or the header was not where it should be.
   ============================================================ */

export interface CodecInfo {
  /** Lowercase id: "h264", "hevc", "prores", "aac", "pcm"… The container's
      own code when it is not a known one. */
  codec: string;
  /** What to call it in a sentence: "ProRes 422 HQ". */
  name: string;
}

export interface VideoInfo extends CodecInfo {
  /** As shown, so a phone clip filmed upright is taller than it is wide. */
  width: number;
  height: number;
  fps: number | null;
  /** Frames may be stored in another order than they are shown in. */
  reorders: boolean;
  /** When each frame starts, in seconds and in order, where the index says. */
  starts?: Float64Array;
}

export interface MediaInfo {
  video: VideoInfo | null;
  audio: CodecInfo | null;
  /** The file was read to its end and the index it needs is not in it. */
  unfinished?: true;
}

/** Bytes `start` to `end` (exclusive) of the file, or fewer at its end. */
export type ReadRange = (start: number, end: number) => Promise<Uint8Array>;

/** Largest index read. Covers a feature-length film. */
const MOOV_LIMIT = 24 << 20;
/** Most frames listed. Nine hours at 120 a second. */
const FRAMES_LIMIT = 4e6;
const HEAD = 1 << 20;

const FOURCC: Record<string, [string, string]> = {
  avc1: ["h264", "H.264"], avc3: ["h264", "H.264"], h264: ["h264", "H.264"], x264: ["h264", "H.264"],
  hvc1: ["hevc", "HEVC (H.265)"], hev1: ["hevc", "HEVC (H.265)"], hevc: ["hevc", "HEVC (H.265)"],
  dvh1: ["hevc", "Dolby Vision HEVC"], dvhe: ["hevc", "Dolby Vision HEVC"],
  av01: ["av1", "AV1"], vp08: ["vp8", "VP8"], vp09: ["vp9", "VP9"], vp80: ["vp8", "VP8"], vp90: ["vp9", "VP9"],
  apch: ["prores", "ProRes 422 HQ"], apcn: ["prores", "ProRes 422"], apcs: ["prores", "ProRes 422 LT"],
  apco: ["prores", "ProRes 422 Proxy"], ap4h: ["prores", "ProRes 4444"], ap4x: ["prores", "ProRes 4444 XQ"],
  avdn: ["dnxhd", "DNxHD"], avdh: ["dnxhd", "DNxHR"], cfhd: ["cfhd", "CineForm"],
  mp4v: ["mpeg4", "MPEG-4 Part 2"], xvid: ["mpeg4", "Xvid"], divx: ["mpeg4", "DivX"], dx50: ["mpeg4", "DivX"], fmp4: ["mpeg4", "MPEG-4 Part 2"],
  jpeg: ["mjpeg", "Motion JPEG"], mjpa: ["mjpeg", "Motion JPEG"], mjpg: ["mjpeg", "Motion JPEG"],
  s263: ["h263", "H.263"], mpg2: ["mpeg2video", "MPEG-2"], mpg1: ["mpeg1video", "MPEG-1"],
  mp4a: ["aac", "AAC"], ".mp3": ["mp3", "MP3"], alac: ["alac", "Apple Lossless"], opus: ["opus", "Opus"], flac: ["flac", "FLAC"],
  "ac-3": ["ac3", "Dolby Digital"], "ec-3": ["eac3", "Dolby Digital Plus"],
  sowt: ["pcm", "PCM"], twos: ["pcm", "PCM"], lpcm: ["pcm", "PCM"], in24: ["pcm", "PCM"], in32: ["pcm", "PCM"], fl32: ["pcm", "PCM"], ipcm: ["pcm", "PCM"],
};

const MATROSKA: Array<[RegExp, string, string]> = [
  [/^V_MPEG4\/ISO\/AVC/, "h264", "H.264"], [/^V_MPEGH\/ISO\/HEVC/, "hevc", "HEVC (H.265)"],
  [/^V_AV1/, "av1", "AV1"], [/^V_VP9/, "vp9", "VP9"], [/^V_VP8/, "vp8", "VP8"],
  [/^V_PRORES/, "prores", "ProRes"], [/^V_FFV1/, "ffv1", "FFV1"], [/^V_MJPEG/, "mjpeg", "Motion JPEG"],
  [/^V_MPEG2/, "mpeg2video", "MPEG-2"], [/^V_MPEG4/, "mpeg4", "MPEG-4 Part 2"],
  [/^A_OPUS/, "opus", "Opus"], [/^A_VORBIS/, "vorbis", "Vorbis"], [/^A_AAC/, "aac", "AAC"],
  [/^A_MPEG\/L3/, "mp3", "MP3"], [/^A_FLAC/, "flac", "FLAC"], [/^A_AC3/, "ac3", "Dolby Digital"],
  [/^A_EAC3/, "eac3", "Dolby Digital Plus"], [/^A_DTS/, "dts", "DTS"], [/^A_TRUEHD/, "truehd", "Dolby TrueHD"], [/^A_PCM/, "pcm", "PCM"],
];

function fromFourcc(code: string): CodecInfo {
  const hit = FOURCC[code.toLowerCase()];
  return hit ? { codec: hit[0], name: hit[1] } : { codec: code.trim().toLowerCase(), name: code.trim() };
}

function fromMatroska(id: string): CodecInfo {
  const hit = MATROSKA.find(([re]) => re.test(id));
  return hit ? { codec: hit[1], name: hit[2] } : { codec: id.toLowerCase(), name: id };
}

/** Bytes with the number and text readers a header needs. */
class Bytes {
  private view: DataView;
  constructor(readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }
  get length() { return this.data.length; }
  u8(at: number) { return this.view.getUint8(at); }
  u16(at: number) { return this.view.getUint16(at); }
  u32(at: number) { return this.view.getUint32(at); }
  u64(at: number) { return this.u32(at) * 2 ** 32 + this.u32(at + 4); }
  text(at: number, n: number) { return String.fromCharCode(...this.data.subarray(at, at + n)); }
  slice(start: number, end: number) { return new Bytes(this.data.subarray(start, end)); }
}

export async function probeMedia(read: ReadRange, size: number): Promise<MediaInfo | null> {
  try {
    const head = new Bytes(await read(0, Math.min(size, 64)));
    if (head.length < 12) return null;
    if (head.u32(0) === 0x1a45dfa3) return readMatroska(new Bytes(await read(0, Math.min(size, HEAD))));
    if (head.text(0, 4) === "RIFF" && head.text(8, 4) === "AVI ") return readAvi(new Bytes(await read(0, Math.min(size, HEAD))));
    if (/^(ftyp|moov|mdat|free|skip|wide|pnot)$/.test(head.text(4, 4))) return await readMp4(read, size);
  } catch {
    /* cut short or damaged: no answer is an answer */
  }
  return null;
}

/* ---------- MP4 and MOV ---------- */

interface Box { type: string; body: Bytes }

function* boxes(b: Bytes): Generator<Box> {
  let at = 0;
  while (at + 8 <= b.length) {
    let head = 8;
    let size = b.u32(at);
    if (size === 1) { size = b.u64(at + 8); head = 16; }
    if (size === 0) size = b.length - at;
    if (size < head) return;
    yield { type: b.text(at + 4, 4), body: b.slice(at + head, Math.min(b.length, at + size)) };
    at += size;
  }
}

function find(b: Bytes, ...path: string[]): Bytes | null {
  let here: Bytes | null = b;
  for (const type of path) {
    let next: Bytes | null = null;
    for (const box of boxes(here)) if (box.type === type) { next = box.body; break; }
    if (!next) return null;
    here = next;
  }
  return here;
}

async function readMp4(read: ReadRange, size: number): Promise<MediaInfo | null> {
  // The index comes first in a file made for the web and last in one
  // straight from a camera, so step over the picture data to find it.
  let at = 0;
  for (let hops = 0; hops < 64 && at + 8 <= size; hops++) {
    const head = new Bytes(await read(at, Math.min(size, at + 16)));
    if (head.length < Math.min(16, size - at)) return null;
    let length = head.u32(0);
    if (length === 1) length = head.u64(8);
    if (length === 0) length = size - at;
    if (length < 8) return null;
    if (head.text(4, 4) === "moov") {
      if (length > MOOV_LIMIT) return null;
      return readMoov(new Bytes(await read(at, at + length)).slice(head.u32(0) === 1 ? 16 : 8, length));
    }
    at += length;
  }
  return at + 8 > size ? { video: null, audio: null, unfinished: true } : null;
}

function readMoov(moov: Bytes): MediaInfo {
  const info: MediaInfo = { video: null, audio: null };
  const clock = scaleOf(find(moov, "mvhd"));
  for (const { type, body } of boxes(moov)) {
    if (type !== "trak") continue;
    const kind = find(body, "mdia", "hdlr")?.text(8, 4);
    const stbl = find(body, "mdia", "minf", "stbl");
    const stsd = stbl && find(stbl, "stsd");
    const entry = stsd && [...boxes(stsd.slice(8, stsd.length))][0];
    if (!entry) continue;
    if (kind === "soun" && !info.audio) info.audio = fromFourcc(entry.type);
    if (kind === "vide" && !info.video) {
      const wide = entry.body.u16(24);
      const tall = entry.body.u16(26);
      const upright = turned(find(body, "tkhd"));
      info.video = {
        ...fromFourcc(entry.type),
        width: upright ? tall : wide,
        height: upright ? wide : tall,
        fps: rateOf(find(body, "mdia", "mdhd"), find(stbl!, "stts")),
        reorders: find(stbl!, "ctts") !== null,
      };
      const starts = startsOf(body, stbl!, clock);
      if (starts) info.video.starts = starts;
    }
  }
  return info;
}

/** The track is shown turned by a quarter: its matrix has no a and d. */
function turned(tkhd: Bytes | null): boolean {
  if (!tkhd) return false;
  const matrix = tkhd.u8(0) === 1 ? 52 : 40;
  return tkhd.u32(matrix) === 0 && tkhd.u32(matrix + 4) !== 0;
}

/** Ticks a second of a movie's or a track's own clock. */
const scaleOf = (head: Bytes | null) => (head ? head.u32(head.u8(0) === 1 ? 20 : 12) : 0);

/** Null when the index does not list the frames, or puts them together from
    several parts of the track. */
function startsOf(trak: Bytes, stbl: Bytes, clock: number): Float64Array | null {
  const scale = scaleOf(find(trak, "mdia", "mdhd"));
  const stts = find(stbl, "stts");
  const ctts = find(stbl, "ctts");
  const elst = find(trak, "edts", "elst");
  if (!scale || !stts) return null;
  let frames = 0;
  for (let at = 8; at + 8 <= stts.length; at += 8) frames += stts.u32(at);
  if (!frames || frames > FRAMES_LIMIT) return null;

  // An empty part comes before the film, the other says where it begins.
  let first = 0;
  let parts = 0;
  if (elst) {
    const long = elst.u8(0) === 1;
    for (let at = 8; at + (long ? 20 : 12) <= elst.length; at += long ? 20 : 12) {
      const from = (long ? elst.u32(at + 12) : elst.u32(at + 4)) | 0;
      if (from !== -1) { first += (long ? elst.u64(at + 8) : from) / scale; parts++; }
      else if (clock) first -= (long ? elst.u64(at) : elst.u32(at)) / clock;
    }
    if (parts > 1) return null;
  }

  const starts = new Float64Array(frames);
  let n = 0;
  let ticks = 0;
  for (let at = 8; at + 8 <= stts.length; at += 8) {
    const long = stts.u32(at + 4);
    for (let i = stts.u32(at); i > 0; i--) { starts[n++] = ticks; ticks += long; }
  }
  n = 0;
  for (let at = 8; ctts && at + 8 <= ctts.length; at += 8) {
    const later = ctts.u32(at + 4) | 0;
    for (let i = ctts.u32(at); i > 0 && n < frames; i--) starts[n++] += later;
  }
  for (let i = 0; i < frames; i++) starts[i] = starts[i] / scale - first;
  starts.sort();
  // Of what is over before the film begins only the last can still be up.
  let skip = 0;
  while (skip + 1 < frames && starts[skip + 1] <= 1e-6) skip++;
  if (starts[skip] < 0) starts[skip] = 0;
  return starts.subarray(skip);
}

function rateOf(mdhd: Bytes | null, stts: Bytes | null): number | null {
  if (!mdhd || !stts) return null;
  const scale = scaleOf(mdhd);
  let frames = 0;
  let ticks = 0;
  for (let i = 0; i < stts.u32(4) && 16 + i * 8 <= stts.length; i++) {
    const count = stts.u32(8 + i * 8);
    frames += count;
    ticks += count * stts.u32(12 + i * 8);
  }
  return ticks > 0 ? round3((frames * scale) / ticks) : null;
}

/* ---------- Matroska and WebM ---------- */

/** An EBML number. `raw` keeps the length marker, as element ids do. */
function vint(b: Bytes, at: number, raw: boolean): { value: number; next: number } | null {
  if (at >= b.length) return null;
  const first = b.u8(at);
  const length = Math.clz32(first) - 23;
  if (length > 8 || at + length > b.length) return null;
  let value = raw ? first : first & (0xff >> length);
  // All ones means "not known yet": a live recording never went back to
  // fill in the size, so the element runs to the end of what there is.
  let open = !raw && value === (0xff >> length);
  for (let i = 1; i < length; i++) {
    const byte = b.u8(at + i);
    open = open && byte === 0xff;
    value = value * 256 + byte;
  }
  return { value: open ? Infinity : value, next: at + length };
}

function* elements(b: Bytes): Generator<{ id: number; body: Bytes }> {
  let at = 0;
  for (;;) {
    const id = vint(b, at, true);
    const size = id && vint(b, id.next, false);
    if (!size) return;
    const end = Math.min(b.length, size.next + size.value);
    yield { id: id!.value, body: b.slice(size.next, end) };
    at = end;
  }
}

const uint = (b: Bytes) => b.data.reduce((n, byte) => n * 256 + byte, 0);

function readMatroska(file: Bytes): MediaInfo | null {
  for (const segment of elements(file)) {
    if (segment.id !== 0x18538067) continue;
    for (const tracks of elements(segment.body)) {
      if (tracks.id !== 0x1654ae6b) continue;
      const info: MediaInfo = { video: null, audio: null };
      for (const track of elements(tracks.body)) {
        if (track.id !== 0xae) continue;
        const f = new Map([...elements(track.body)].map((e) => [e.id, e.body]));
        const type = f.get(0x83);
        const codec = fromMatroska(f.get(0x86) ? f.get(0x86)!.text(0, f.get(0x86)!.length).replace(/\0+$/, "") : "?");
        if (type && uint(type) === 2) info.audio ??= codec;
        if (type && uint(type) === 1 && !info.video) {
          const picture = new Map([...elements(f.get(0xe0) ?? new Bytes(new Uint8Array()))].map((e) => [e.id, e.body]));
          const frame = f.get(0x23e383);
          info.video = {
            ...codec,
            width: picture.has(0xb0) ? uint(picture.get(0xb0)!) : 0,
            height: picture.has(0xba) ? uint(picture.get(0xba)!) : 0,
            fps: frame && uint(frame) > 0 ? round3(1e9 / uint(frame)) : null,
            // The header does not say, but these three never do.
            reorders: !/^(vp8|vp9|av1)$/.test(codec.codec),
          };
        }
      }
      return info;
    }
  }
  return null;
}

/* ---------- AVI ---------- */

function readAvi(b: Bytes): MediaInfo | null {
  const info: MediaInfo = { video: null, audio: null };
  const le32 = (at: number) => b.u8(at) + b.u8(at + 1) * 256 + b.u8(at + 2) * 65536 + b.u8(at + 3) * 16777216;
  for (let at = 12; at + 64 <= b.length; ) {
    const id = b.text(at, 4);
    if (id === "LIST") { if (b.text(at + 8, 4) === "movi") break; at += 12; continue; }
    if (id === "strh") {
      const kind = b.text(at + 8, 4);
      if (kind === "vids" && !info.video) {
        const scale = le32(at + 28);
        info.video = { ...fromFourcc(b.text(at + 12, 4)), width: 0, height: 0, fps: scale ? round3(le32(at + 32) / scale) : null, reorders: true };
      }
      if (kind === "auds") info.audio ??= { codec: "unknown", name: "an unknown format" };
    }
    if (id === "strf" && info.video && !info.video.width) {
      info.video.width = le32(at + 12);
      info.video.height = Math.abs(le32(at + 16) | 0);
    }
    const size = le32(at + 4);
    at += 8 + size + (size % 2);
  }
  return info.video || info.audio ? info : null;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/* ---------- Reading by URL ---------- */

/**
 * Reads ranges of what a player URL points at. Null when the source does
 * not answer with ranges: asking again for whole gigabytes to read a few
 * hundred bytes is not worth any answer.
 */
export async function rangeReader(url: string): Promise<{ read: ReadRange; size: number } | null> {
  if (url.startsWith("blob:")) {
    const blob = await (await fetch(url)).blob();
    return { size: blob.size, read: async (a, b) => new Uint8Array(await blob.slice(a, b).arrayBuffer()) };
  }
  const ask = async (a: number, b: number) => {
    const res = await fetch(url, { headers: { Range: `bytes=${a}-${b - 1}` } });
    const total = /\/(\d+)$/.exec(res.headers.get("content-range") ?? "");
    if (res.status !== 206 || !total) { void res.body?.cancel(); return null; }
    return { bytes: new Uint8Array(await res.arrayBuffer()), size: Number(total[1]) };
  };
  const first = await ask(0, 64);
  if (!first) return null;
  return {
    size: first.size,
    // The host sends at most about a megabyte per request.
    read: async (start, end) => {
      const out = new Uint8Array(Math.max(0, Math.min(end, first.size) - start));
      let have = 0;
      while (have < out.length) {
        const part = await ask(start + have, start + out.length);
        if (!part?.bytes.length) return out.subarray(0, have);
        out.set(part.bytes.subarray(0, out.length - have), have);
        have += part.bytes.length;
      }
      return out;
    },
  };
}

export async function probeUrl(url: string): Promise<MediaInfo | null> {
  try {
    const source = await rangeReader(url);
    return source && await probeMedia(source.read, source.size);
  } catch {
    return null;
  }
}
