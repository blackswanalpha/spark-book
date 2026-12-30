/* ============================================================
   sparkBook · src/lib/picture/psd.ts
   A Photoshop file as the one picture of all its layers, which Photoshop
   and most other programs store at the end of it.
   ============================================================ */
import { checkSize, cmykToRgb, labToRgb, linearByte, Unreadable, type Pixels } from "./colour";

/** How many of its channels are the colour, by mode. */
const COLOURS: Record<number, number> = { 0: 1, 1: 1, 2: 1, 3: 3, 4: 4, 7: 3, 8: 1, 9: 3 };

/** PackBits: a count of bytes to copy, or of times to repeat the next. */
function unpack(from: Uint8Array, at: number, end: number, to: Uint8Array): void {
  let n = 0;
  while (at < end && n < to.length) {
    const head = (from[at++] << 24) >> 24;
    if (head >= 0) {
      const run = from.subarray(at, Math.min(at + head + 1, end)).subarray(0, to.length - n);
      to.set(run, n);
      n += head + 1;
      at += head + 1;
    } else if (head !== -128) {
      to.fill(from[at++], n, n + 1 - head);
      n += 1 - head;
    }
  }
}

/** How many layers it has, in the block of them that begins at `at`. */
function layersIn(d: DataView, at: number, size: number, big: boolean): number {
  const long = big ? 8 : 4;
  if (size < long + 2) return 0;
  const own = big ? Number(d.getBigUint64(at)) : d.getUint32(at);
  if (own) return d.getInt16(at + long);
  // With 16 bits and more they are in a part of their own, after the masks.
  const end = Math.min(d.byteLength - 16, at + size);
  for (let i = at + long + 4 + d.getUint32(at + long); i < end;) {
    const name = String.fromCharCode(...[4, 5, 6, 7].map((n) => d.getUint8(i + n)));
    if (name === "Lr16" || name === "Lr32") return d.getInt16(i + 8 + long);
    i += 12 + ((d.getUint32(i + 8) + 3) & ~3);
  }
  return 0;
}

export function readPsd(file: Uint8Array): Pixels {
  const d = new DataView(file.buffer, file.byteOffset, file.byteLength);
  // Files over 30,000 pixels a side have longer lengths in some places.
  const big = d.getUint16(4) === 2;
  const channels = d.getUint16(12);
  const height = d.getUint32(14);
  const width = d.getUint32(18);
  const depth = d.getUint16(22);
  const mode = d.getUint16(24);
  const colours = COLOURS[mode];
  if (!colours || channels < colours) throw new Unreadable("This Photoshop file has a colour mode that sparkBook cannot show.");
  checkSize(width, height);

  let at = 26;
  const palette = file.subarray(at + 4, at + 4 + d.getUint32(at));
  at += 4 + palette.length;

  const resources = at + 4 + d.getUint32(at);
  for (at += 4; at + 12 <= resources;) {
    const id = d.getUint16(at + 4);
    // A name comes before the length, both filled up to an even count.
    const head = at + 6 + ((file[at + 6] + 2) & ~1);
    const size = d.getUint32(head);
    // Saved without "Maximize compatibility" it holds a white page instead.
    if (id === 1057 && file[head + 8] === 0) throw new Unreadable("This Photoshop file was saved without a finished picture of its layers.");
    at = head + 4 + ((size + 1) & ~1);
  }
  at = resources;

  const layers = big ? Number(d.getBigUint64(at)) : d.getUint32(at);
  at += big ? 8 : 4;
  // A count below zero says that the channel after the colours is what is clear.
  const clear = channels > colours && layersIn(d, at, layers, big) < 0;
  at += layers;

  const packed = d.getUint16(at);
  at += 2;
  if (packed > 1) throw new Unreadable();
  const wide = depth === 1 ? Math.ceil(width / 8) : (width * depth) / 8;
  const wanted = colours + (clear ? 1 : 0);
  const planes: Uint8Array[] = [];
  const counts = at;
  if (packed) at += channels * height * (big ? 4 : 2);
  const row = new Uint8Array(wide);
  const rowData = new DataView(row.buffer);
  for (let c = 0; c < wanted; c++) {
    const plane = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      if (packed) {
        const i = c * height + y;
        const size = big ? d.getUint32(counts + i * 4) : d.getUint16(counts + i * 2);
        unpack(file, at, at + size, row);
        at += size;
      } else {
        row.set(file.subarray(at, at + wide));
        at += wide;
      }
      const to = y * width;
      if (depth === 8) plane.set(row, to);
      else if (depth === 16) for (let x = 0; x < width; x++) plane[to + x] = row[x * 2];
      else if (depth === 32) for (let x = 0; x < width; x++) plane[to + x] = c < colours ? linearByte(rowData.getFloat32(x * 4)) : rowData.getFloat32(x * 4) * 255;
      else for (let x = 0; x < width; x++) plane[to + x] = (row[x >> 3] >> (7 - (x & 7))) & 1 ? 0 : 255;
    }
    planes.push(plane);
  }

  const data = new Uint8Array(width * height * 4);
  const [a, b, c, k] = planes;
  for (let i = 0, o = 0; o < data.length; i++, o += 4) {
    if (mode === 3 || mode === 7) { data[o] = a[i]; data[o + 1] = b[i]; data[o + 2] = c[i]; }
    // Ink is stored the other way round: 0 is all of it.
    else if (mode === 4) cmykToRgb(255 - a[i], 255 - b[i], 255 - c[i], 255 - k[i], data, o);
    else if (mode === 9) labToRgb(a[i] / 2.55, b[i] - 128, c[i] - 128, data, o);
    else if (mode === 2) { data[o] = palette[a[i]]; data[o + 1] = palette[256 + a[i]]; data[o + 2] = palette[512 + a[i]]; }
    else data[o] = data[o + 1] = data[o + 2] = a[i];
    data[o + 3] = 255;
    if (!clear) continue;
    // The colours were laid over white.
    const seen = planes[colours][i];
    data[o + 3] = seen;
    if (seen && seen < 255) for (let n = o; n < o + 3; n++) data[n] = Math.max(0, 255 - ((255 - data[n]) * 255) / seen);
  }
  return { width, height, data };
}
