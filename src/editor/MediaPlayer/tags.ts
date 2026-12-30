/* ============================================================
   sparkBook · src/editor/MediaPlayer/tags.ts
   Title / artist / album / cover art from ID3v2 (MP3, AAC, and the
   chunk that WAV and AIFF keep it in), FLAC metadata blocks, the
   comments of Ogg (Vorbis, Opus) and the item list of MP4 (M4A, M4B).

   Never throws: a damaged tag yields whatever was readable before the
   damage.
   ============================================================ */

import { base64ToBytes } from "@lib/binary";

export interface AudioTags {
  title?: string;
  artist?: string;
  album?: string;
  year?: string;
  picture?: { mime: string; data: Uint8Array };
}

export function readTags(bytes: Uint8Array): AudioTags | null {
  try {
    if (ascii(bytes, 0, 3) === "ID3") return readId3(bytes);
    if (ascii(bytes, 0, 4) === "fLaC") return readFlac(bytes);
    if (ascii(bytes, 0, 4) === "OggS") return readOgg(bytes);
    if (ascii(bytes, 4, 4) === "ftyp") return readMp4(bytes);
    if (ascii(bytes, 0, 4) === "RIFF" || ascii(bytes, 0, 4) === "FORM") return readChunks(bytes);
  } catch {
    /* fall through: no tags is a normal answer */
  }
  return null;
}

/* ---------- ID3v2.2 / 2.3 / 2.4 ---------- */

function readId3(bytes: Uint8Array): AudioTags | null {
  const ver = bytes[3];
  if (ver < 2 || ver > 4) return null;
  const flags = bytes[5];
  const size = synchsafe(bytes, 6);
  let body = bytes.subarray(10, Math.min(bytes.length, 10 + size));
  // v2.2/2.3 apply unsynchronisation to the whole tag.
  if (flags & 0x80 && ver < 4) body = deunsync(body);
  let pos = 0;
  if (flags & 0x40 && ver >= 3) {
    pos = ver === 3 ? be32(body, 0) + 4 : synchsafe(body, 0);
  }

  const tags: AudioTags = {};
  const idLen = ver === 2 ? 3 : 4;
  const headLen = ver === 2 ? 6 : 10;
  let bestPictureType = -1;

  while (pos + headLen <= body.length) {
    const id = ascii(body, pos, idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break; // padding or garbage
    const frameSize = ver === 2 ? be24(body, pos + 3) : ver === 3 ? be32(body, pos + 4) : synchsafe(body, pos + 4);
    const formatFlags = ver === 4 ? body[pos + 9] : 0;
    let data = body.subarray(pos + headLen, Math.min(body.length, pos + headLen + frameSize));
    pos += headLen + frameSize;
    if (frameSize <= 0) continue;
    if (formatFlags & 0x02) data = deunsync(data);      // per-frame unsync (v2.4)
    if (formatFlags & 0x01) data = data.subarray(4);    // data length indicator

    switch (id) {
      case "TIT2": case "TT2": tags.title ??= decodeText(data); break;
      case "TPE1": case "TP1": tags.artist ??= decodeText(data); break;
      case "TALB": case "TAL": tags.album ??= decodeText(data); break;
      case "TYER": case "TYE": case "TDRC": tags.year ??= decodeText(data).slice(0, 4); break;
      case "APIC": case "PIC": {
        const pic = readApic(data, id === "PIC");
        // Prefer the front cover (type 3); otherwise keep the first picture.
        if (pic && (bestPictureType < 0 || (pic.type === 3 && bestPictureType !== 3))) {
          tags.picture = { mime: pic.mime, data: pic.data };
          bestPictureType = pic.type;
        }
        break;
      }
    }
  }
  return clean(tags);
}

function readApic(d: Uint8Array, v22: boolean): { mime: string; type: number; data: Uint8Array } | null {
  const enc = d[0];
  let pos = 1;
  let mime: string;
  if (v22) {
    const fmt = ascii(d, 1, 3).toUpperCase();
    mime = fmt === "PNG" ? "image/png" : "image/jpeg";
    pos = 4;
  } else {
    const end = d.indexOf(0, pos);
    if (end < 0) return null;
    mime = ascii(d, pos, end - pos) || "image/jpeg";
    if (!mime.includes("/")) mime = `image/${mime.toLowerCase() === "jpg" ? "jpeg" : mime.toLowerCase()}`;
    pos = end + 1;
  }
  const type = d[pos];
  pos = skipTerminated(d, pos + 1, enc);
  if (pos >= d.length) return null;
  return { mime, type, data: d.subarray(pos) };
}

/** Index just past a string terminator in encoding `enc`. */
function skipTerminated(d: Uint8Array, from: number, enc: number): number {
  if (enc === 1 || enc === 2) {
    for (let i = from; i + 1 < d.length; i += 2) if (d[i] === 0 && d[i + 1] === 0) return i + 2;
    return d.length;
  }
  const end = d.indexOf(0, from);
  return end < 0 ? d.length : end + 1;
}

function decodeText(d: Uint8Array): string {
  const enc = d[0];
  let body = d.subarray(1);
  let label = "latin1";
  if (enc === 1) {
    if (body[0] === 0xfe && body[1] === 0xff) { label = "utf-16be"; body = body.subarray(2); }
    else if (body[0] === 0xff && body[1] === 0xfe) { label = "utf-16le"; body = body.subarray(2); }
    else label = "utf-16le";
  } else if (enc === 2) label = "utf-16be";
  else if (enc === 3) label = "utf-8";
  const text = new TextDecoder(label).decode(body);
  // v2.4 separates multiple values with NUL.
  return text.split("\u0000").map((s) => s.trim()).filter(Boolean).join(", ");
}

function deunsync(d: Uint8Array): Uint8Array {
  const out = new Uint8Array(d.length);
  let n = 0;
  for (let i = 0; i < d.length; i++) {
    out[n++] = d[i];
    if (d[i] === 0xff && d[i + 1] === 0x00) i++;
  }
  return out.subarray(0, n);
}

/* ---------- FLAC ---------- */

function readFlac(bytes: Uint8Array): AudioTags | null {
  const tags: AudioTags = {};
  let pos = 4;
  for (;;) {
    if (pos + 4 > bytes.length) break;
    const head = bytes[pos];
    const type = head & 0x7f;
    const len = be24(bytes, pos + 1);
    const block = bytes.subarray(pos + 4, Math.min(bytes.length, pos + 4 + len));
    if (type === 4) readVorbisComment(block, tags);
    else if (type === 6 && !tags.picture) tags.picture = readFlacPicture(block) ?? undefined;
    pos += 4 + len;
    if (head & 0x80) break; // last-metadata-block flag
  }
  return clean(tags);
}

function readVorbisComment(b: Uint8Array, tags: AudioTags) {
  const utf8 = new TextDecoder("utf-8");
  let pos = 4 + le32(b, 0); // skip vendor string
  const count = le32(b, pos);
  pos += 4;
  for (let i = 0; i < count && pos + 4 <= b.length; i++) {
    const len = le32(b, pos);
    const entry = utf8.decode(b.subarray(pos + 4, pos + 4 + len));
    pos += 4 + len;
    const eq = entry.indexOf("=");
    if (eq < 0) continue;
    const key = entry.slice(0, eq).toUpperCase();
    const value = entry.slice(eq + 1).trim();
    if (!value) continue;
    if (key === "TITLE") tags.title ??= value;
    else if (key === "ARTIST") tags.artist ??= value;
    else if (key === "ALBUM") tags.album ??= value;
    else if (key === "DATE") tags.year ??= value.slice(0, 4);
    // The block of a FLAC file, as text.
    else if (key === "METADATA_BLOCK_PICTURE") {
      try { tags.picture ??= readFlacPicture(base64ToBytes(value)) ?? undefined; } catch { /* the words are still good */ }
    }
  }
}

function readFlacPicture(b: Uint8Array): AudioTags["picture"] | null {
  let pos = 4; // picture type
  const mimeLen = be32(b, pos); pos += 4;
  const mime = ascii(b, pos, mimeLen) || "image/jpeg"; pos += mimeLen;
  const descLen = be32(b, pos); pos += 4 + descLen;
  pos += 16; // width, height, depth, colours
  const dataLen = be32(b, pos); pos += 4;
  if (pos + dataLen > b.length) return null;
  return { mime, data: b.subarray(pos, pos + dataLen) };
}

/* ---------- Ogg ---------- */

/** Largest comment read: a cover is in it as text. */
const OGG_LIMIT = 16 << 20;

function readOgg(bytes: Uint8Array): AudioTags | null {
  // The second packet of the first stream is the comment. It can go on over
  // many pages.
  const stream = le32(bytes, 14);
  const parts: Uint8Array[] = [];
  let packet = 0;
  let size = 0;
  for (let pos = 0; ascii(bytes, pos, 4) === "OggS" && packet < 2 && size < OGG_LIMIT;) {
    const count = bytes[pos + 26];
    let at = pos + 27 + count;
    const ours = le32(bytes, pos + 14) === stream;
    for (let i = 0; i < count; i++) {
      const len = bytes[pos + 27 + i];
      if (ours && packet === 1) { parts.push(bytes.subarray(at, at + len)); size += len; }
      at += len;
      // A full part goes on in the next one.
      if (ours && len < 255) packet++;
    }
    pos = at;
  }
  const whole = new Uint8Array(size);
  let n = 0;
  for (const p of parts) { whole.set(p, n); n += p.length; }
  const head = ascii(whole, 0, 8) === "OpusTags" ? 8 : ascii(whole, 1, 6) === "vorbis" ? 7 : 0;
  if (!head) return null;
  const tags: AudioTags = {};
  readVorbisComment(whole.subarray(head), tags);
  return clean(tags);
}

/* ---------- MP4 ---------- */

/** The first `name` in a box, without its head. */
function box(b: Uint8Array, name: string, from = 0): Uint8Array | null {
  for (let pos = from; pos + 8 <= b.length;) {
    let size = be32(b, pos);
    let head = 8;
    // The length can be too large for its place, or reach to the end.
    if (size === 1) { size = be32(b, pos + 8) * 2 ** 32 + be32(b, pos + 12); head = 16; }
    if (size === 0) size = b.length - pos;
    if (size < head) return null;
    if (ascii(b, pos + 4, 4) === name) return b.subarray(pos + head, Math.min(b.length, pos + size));
    pos += size;
  }
  return null;
}

function readMp4(bytes: Uint8Array): AudioTags | null {
  const moov = box(bytes, "moov");
  const meta = moov && box(box(moov, "udta") ?? moov, "meta");
  const list = meta && (box(meta, "ilst", 4) ?? box(meta, "ilst"));
  if (!list) return null;
  const tags: AudioTags = {};
  const of = (name: string) => { const item = box(list, name); return item && box(item, "data"); };
  const text = (name: string) => { const d = of(name); return d ? new TextDecoder().decode(d.subarray(8)).trim() || undefined : undefined; };
  tags.title = text("\xa9nam");
  tags.artist = text("\xa9ART") ?? text("aART");
  tags.album = text("\xa9alb");
  tags.year = text("\xa9day")?.slice(0, 4);
  const cover = of("covr");
  if (cover) tags.picture = { mime: be32(cover, 0) === 14 ? "image/png" : "image/jpeg", data: cover.subarray(8) };
  return clean(tags);
}

/* ---------- WAV and AIFF ---------- */

const INFO: Record<string, "title" | "artist" | "album" | "year"> = { INAM: "title", IART: "artist", IPRD: "album", ICRD: "year" };

function readChunks(bytes: Uint8Array): AudioTags | null {
  const len = ascii(bytes, 0, 4) === "RIFF" ? le32 : be32;
  const tags: AudioTags = {};
  for (let pos = 12; pos + 8 <= bytes.length;) {
    const id = ascii(bytes, pos, 4);
    const body = bytes.subarray(pos + 8, Math.min(bytes.length, pos + 8 + len(bytes, pos + 4)));
    if (/^id3 $/i.test(id)) return readId3(body);
    if (id === "LIST" && ascii(body, 0, 4) === "INFO") {
      for (let at = 4; at + 8 <= body.length;) {
        const size = le32(body, at + 4);
        const key = INFO[ascii(body, at, 4)];
        if (key) tags[key] ??= new TextDecoder().decode(body.subarray(at + 8, at + 8 + size)).replace(/\0.*$/s, "").trim() || undefined;
        at += 8 + size + (size & 1);
      }
      tags.year = tags.year?.slice(0, 4);
    }
    pos += 8 + len(bytes, pos + 4) + (len(bytes, pos + 4) & 1);
  }
  return clean(tags);
}

/* ---------- byte helpers ---------- */

function ascii(b: Uint8Array, at: number, n: number): string {
  let s = "";
  for (let i = at; i < at + n && i < b.length; i++) s += String.fromCharCode(b[i]);
  return s;
}
function synchsafe(b: Uint8Array, at: number): number {
  return ((b[at] & 0x7f) << 21) | ((b[at + 1] & 0x7f) << 14) | ((b[at + 2] & 0x7f) << 7) | (b[at + 3] & 0x7f);
}
function be24(b: Uint8Array, at: number): number {
  return (b[at] << 16) | (b[at + 1] << 8) | b[at + 2];
}
function be32(b: Uint8Array, at: number): number {
  return ((b[at] << 24) >>> 0) + ((b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]);
}
function le32(b: Uint8Array, at: number): number {
  return ((b[at + 3] << 24) >>> 0) + ((b[at + 2] << 16) | (b[at + 1] << 8) | b[at]);
}

function clean(t: AudioTags): AudioTags | null {
  return t.title || t.artist || t.album || t.year || t.picture ? t : null;
}
