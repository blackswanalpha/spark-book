/* ============================================================
   sparkBook · src/lib/picture/decode.ts
   Reads pictures that web engines do not. Runs in a worker, because a
   poster for print takes seconds.
   ============================================================ */
import { DataUtils } from "three";
import type { Ifd } from "three/examples/jsm/libs/utif.module.js";
import { RAW_EXTENSIONS } from "@bridge/extensions";
import { checkSize, cmykToRgb, linearByte, Unreadable, type Pixels } from "./colour";
import { readPsd } from "./psd";

const tag = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

/** Its first pages. The next one can be itself, and the reader would go round. */
function endsTiff(file: ArrayBuffer): boolean {
  const d = new DataView(file);
  const le = d.getUint8(0) === 0x49;
  const seen = new Set<number>();
  for (let at = d.getUint32(4, le); at; at = d.getUint32(at + 2 + d.getUint16(at, le) * 12, le)) {
    if (seen.has(at) || seen.size > 4000) return false;
    seen.add(at);
  }
  return true;
}

/** Ways to pack a TIFF that the reader knows: plain, the two of fax, LZW, JPEG,
    Deflate by both its numbers, and PackBits. */
const PACKED = [1, 3, 4, 5, 7, 8, 32773, 32946];

async function tiff(file: ArrayBuffer): Promise<Pixels> {
  const [{ default: UTIF }, { inflateSync }] = await Promise.all([
    import("three/examples/jsm/libs/utif.module.js"), import("three/examples/jsm/libs/fflate.module.js"),
  ]);
  // Its own stops short where much came from little, such as an even sky.
  UTIF._inflateRaw = (packed) => inflateSync(packed);
  if (!endsTiff(file)) throw new Unreadable();
  // The small one beside it is for lists of files.
  const area = (p: Ifd) => (p.t256?.[0] ?? 0) * (p.t257?.[0] ?? 0);
  const page = UTIF.decode(file).sort((a, b) => area(b) - area(a))[0];
  if (!page || !area(page)) throw new Unreadable();
  checkSize(page.t256![0], page.t257![0]);
  const samples = page.t277?.[0] ?? 1;
  const bits = page.t258?.[0] ?? 1;
  const colour = page.t262?.[0] ?? 1;
  // Colours one after the other for the whole picture, and packings of its own.
  if ((samples > 1 && page.t284?.[0] === 2) || !PACKED.includes(page.t259?.[0] ?? 1)) throw new Unreadable("This TIFF is packed in a way that sparkBook cannot read.");
  UTIF.decodeImage(file, page);
  const { width, height, data: raw } = page;
  if (!raw?.length) throw new Unreadable();
  // Two colours, a palette, floats and the colours of video are left to it.
  if (![0, 1, 2, 5].includes(colour) || (bits !== 8 && bits !== 16) || (page.t339?.[0] ?? 1) !== 1) return { width, height, data: UTIF.toRGBA8(page) };

  const data = new Uint8Array(width * height * 4);
  const colours = colour === 2 ? 3 : colour === 5 ? 4 : 1;
  // A further channel is what is clear only if it says so: 1 is with the
  // colours laid over black already, and 2 without.
  const kinds = page.t338 ?? [];
  const extra = kinds.findIndex((k) => k === 1 || k === 2);
  const clear = extra >= 0 && colours + extra < samples ? colours + extra : -1;
  // Of 16 bits the second byte is the larger part.
  const deep = bits / 8;
  for (let i = deep - 1, o = 0; o < data.length; i += samples * deep, o += 4) {
    if (colour === 5) cmykToRgb(raw[i], raw[i + deep], raw[i + 2 * deep], raw[i + 3 * deep], data, o);
    else if (colour === 2) { data[o] = raw[i]; data[o + 1] = raw[i + deep]; data[o + 2] = raw[i + 2 * deep]; }
    else data[o] = data[o + 1] = data[o + 2] = colour === 0 ? 255 - raw[i] : raw[i];
    const seen = clear < 0 ? 255 : raw[i + clear * deep];
    data[o + 3] = seen;
    if (clear >= 0 && kinds[extra] === 1 && seen && seen < 255) for (let n = o; n < o + 3; n++) data[n] = Math.min(255, (data[n] * 255) / seen);
  }
  return { width, height, data };
}

/** The size that a file says it has, before anything is made for it. */
function claimed(b: Uint8Array, kind: "tga" | "hdr" | "exr" | "avif"): [number, number] {
  // Not found where it should be, it is for the reader to say what is wrong.
  const unknown: [number, number] = [1, 1];
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (kind === "tga") return [d.getUint16(12, true), d.getUint16(14, true)];
  const head = new TextDecoder("latin1").decode(b.subarray(0, 65536));
  if (kind === "hdr") {
    const m = /[-+]([XY]) (\d+) [-+][XY] (\d+)\n/.exec(head);
    return m ? [+m[2], +m[3]] : unknown;
  }
  const at = head.indexOf(kind === "exr" ? "dataWindow\0box2i\0" : "ispe");
  if (at < 0 || at + 40 > b.length) return unknown;
  if (kind === "avif") return [d.getUint32(at + 8), d.getUint32(at + 12)];
  const [x0, y0, x1, y1] = [0, 4, 8, 12].map((n) => d.getInt32(at + 21 + n, true));
  return [x1 - x0 + 1, y1 - y0 + 1];
}

/** Light in halves of a float, as its bytes for a screen. */
let bytes: Uint8Array | null = null;
function fromLight({ width, height, data: light, up }: { width: number; height: number; data: Uint16Array; up: boolean }): Pixels {
  bytes ??= Uint8Array.from({ length: 65536 }, (_, half) => linearByte(DataUtils.fromHalfFloat(half) || 0));
  const parts = light.length / (width * height);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    let from = (up ? height - 1 - y : y) * width * parts;
    for (let o = y * width * 4, end = o + width * 4; o < end; o += 4, from += parts) {
      data[o] = bytes[light[from]];
      data[o + 1] = parts > 2 ? bytes[light[from + 1]] : data[o];
      data[o + 2] = parts > 2 ? bytes[light[from + 2]] : data[o];
      data[o + 3] = parts === 4 ? Math.min(255, Math.max(0, DataUtils.fromHalfFloat(light[from + 3]) * 255)) : 255;
    }
  }
  return { width, height, data };
}

async function avif(file: ArrayBuffer): Promise<Pixels> {
  const [{ default: decode, init }, { default: at }] = await Promise.all([
    import("@jsquash/avif/decode.js"),
    import("@jsquash/avif/codec/dec/avif_dec.wasm?url"),
  ]);
  const code = await WebAssembly.compile(await (await fetch(at)).arrayBuffer());
  await (init as (code: WebAssembly.Module) => Promise<void>)(code);
  const seen = await decode(file);
  if (!seen) throw new Unreadable();
  return { width: seen.width, height: seen.height, data: new Uint8Array(seen.data.buffer) };
}

/** What cannot be read here, by what the user knows it as. */
const NOT_READ: [RegExp, string][] = [
  [/^hei[cf]$/, "HEIC photos"], [/^jxl$/, "JPEG XL pictures"], [/^(jp2|j2k)$/, "JPEG 2000 pictures"], [/^eps$/, "EPS artwork"],
  [new RegExp(`^(${RAW_EXTENSIONS.join("|")})$`), "camera raw photos"],
];

function notRead(ending: string): Error {
  const what = NOT_READ.find(([test]) => test.test(ending))?.[1];
  return new Unreadable(what && `sparkBook cannot show ${what}.`);
}

/** `ending` is that of its name, for formats that do not say what they are. */
export async function decodePicture(from: Uint8Array, ending: string): Promise<Pixels> {
  const file = from.buffer.slice(from.byteOffset, from.byteOffset + from.byteLength) as ArrayBuffer;
  const head = tag(from, 0, 4);
  // Some of them are a TIFF, with a small picture and the raw light.
  if ((RAW_EXTENSIONS as readonly string[]).includes(ending)) throw notRead(ending);
  if (head === "8BPS") return readPsd(from);
  if (/^(II\*\0|MM\0\*)$/.test(head)) return tiff(file);
  if (tag(from, 4, 4) === "ftyp" && /avi[fs]/.test(tag(from, 8, 24))) { checkSize(...claimed(from, "avif")); return avif(file); }
  if (head === "\x76\x2f\x31\x01") {
    checkSize(...claimed(from, "exr"));
    const { EXRLoader } = await import("three/examples/jsm/loaders/EXRLoader.js");
    return fromLight({ ...(new EXRLoader().parse(file) as { width: number; height: number; data: Uint16Array }), up: true });
  }
  if (head.startsWith("#?")) {
    checkSize(...claimed(from, "hdr"));
    const { HDRLoader } = await import("three/examples/jsm/loaders/HDRLoader.js");
    return fromLight({ ...(new HDRLoader().parse(file) as { width: number; height: number; data: Uint16Array }), up: false });
  }
  if (ending === "tga") {
    checkSize(...claimed(from, "tga"));
    const { TGALoader } = await import("three/examples/jsm/loaders/TGALoader.js");
    const { width, height, data } = new TGALoader().parse(file) as Pixels;
    return { width, height, data };
  }
  throw notRead(ending);
}

/** The pixels as a file that every engine shows without unpacking anything. */
export function toBmp({ width, height, data }: Pixels): Uint8Array {
  const HEAD = 122;
  const file = new Uint8Array(HEAD + data.length);
  const d = new DataView(file.buffer);
  const put = (at: number, v: number) => d.setUint32(at, v, true);
  file.set([0x42, 0x4d]);
  put(2, file.length);
  put(10, HEAD);
  put(14, 108);
  put(18, width);
  // Below zero it starts at the top.
  d.setInt32(22, -height, true);
  d.setUint16(26, 1, true);
  d.setUint16(28, 32, true);
  // The place of each colour is given, in the order they are in already.
  put(30, 3);
  put(34, data.length);
  put(54, 0xff);
  put(58, 0xff00);
  put(62, 0xff0000);
  put(66, 0xff000000);
  put(70, 0x73524742);
  file.set(data, HEAD);
  return file;
}
