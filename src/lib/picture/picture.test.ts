import { describe, expect, it } from "vitest";
import { base64ToBytes } from "@lib/binary";
import { cmykToRgb, labToRgb, linearByte } from "./colour";
import { decodePicture, toBmp } from "./decode";
import { readPsd } from "./psd";

const be = (n: number, bytes: number) => Array.from({ length: bytes }, (_, i) => (n / 2 ** (8 * (bytes - 1 - i))) & 255);
const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
/** Two pixels wide and one high. `planes` are its channels, two bytes each. */
function psd({ mode = 3, planes, packed = false, clear = false, resources = [] as number[], palette = [] as number[] }: {
  mode?: number; planes: number[][]; packed?: boolean; clear?: boolean; resources?: number[]; palette?: number[];
}): Uint8Array {
  const layers = clear ? [...be(6, 4), 255, 255, 0, 0, 0, 0] : [];
  const rows = packed ? planes.map(([a, b]) => (a === b ? [255, a] : [1, a, b])) : planes;
  return new Uint8Array([
    ...text("8BPS"), ...be(1, 2), 0, 0, 0, 0, 0, 0, ...be(planes.length, 2), ...be(1, 4), ...be(2, 4), ...be(8, 2), ...be(mode, 2),
    ...be(palette.length, 4), ...palette, ...be(resources.length, 4), ...resources, ...be(layers.length, 4), ...layers,
    ...be(packed ? 1 : 0, 2), ...(packed ? rows.flatMap((r) => be(r.length, 2)) : []), ...rows.flat(),
  ]);
}

const short = (n: number) => [n & 255, n >> 8];
/** A TIFF of one row, plain. A tag's values are shorts, of one kind. */
function tiff(width: number, data: number[], tags: Record<number, number[]>): Uint8Array {
  const all = Object.entries({ 256: [width], 257: [1], 259: [1], 273: [8], 278: [1], 279: [data.length], ...tags }).map(([t, v]) => [+t, v] as const).sort((a, b) => a[0] - b[0]);
  const even = data.length + (data.length % 2);
  const more = 8 + even + 2 + all.length * 12 + 4;
  const far: number[] = [];
  const entries = all.flatMap(([t, v]) => {
    const own = v.flatMap(short);
    const at = more + far.length;
    if (own.length > 4) far.push(...own);
    return [...short(t), ...short(3), ...short(v.length), 0, 0, ...(own.length > 4 ? [...short(at), 0, 0] : [...own, 0, 0].slice(0, 4))];
  });
  return new Uint8Array([73, 73, 42, 0, ...short(8 + even), 0, 0, ...data, ...(data.length % 2 ? [0] : []), ...short(all.length), ...entries, 0, 0, 0, 0, ...far]);
}

describe("a TIFF", () => {
  const read = async (...of: Parameters<typeof tiff>) => [...(await decodePicture(tiff(...of), "tif")).data];
  it("is read in colour and grey, with 8 bits and 16", async () => {
    expect(await read(2, [1, 2, 3, 4, 5, 6], { 258: [8, 8, 8], 262: [2], 277: [3] })).toEqual([1, 2, 3, 255, 4, 5, 6, 255]);
    expect(await read(1, [9, 1, 9, 2, 9, 3], { 258: [16, 16, 16], 262: [2], 277: [3] })).toEqual([1, 2, 3, 255]);
    // White is zero.
    expect(await read(2, [0, 200], { 258: [8], 262: [0], 277: [1] })).toEqual([255, 255, 255, 255, 55, 55, 55, 255]);
  });
  it("tells what is clear from what else it holds", async () => {
    // Grey of 16 bits with its transparency, laid over black.
    expect(await read(2, [0, 50, 0, 100, 0, 7, 0, 255], { 258: [16, 16], 262: [1], 277: [2], 338: [1] })).toEqual([127, 127, 127, 100, 7, 7, 7, 255]);
    // Two that say nothing of themselves, and then what is clear.
    expect(await read(1, [1, 2, 3, 0, 0], { 258: [8, 8, 8, 8, 8], 262: [2], 277: [5], 338: [0, 0] })).toEqual([1, 2, 3, 255]);
    expect(await read(1, [1, 2, 3, 0, 40], { 258: [8, 8, 8, 8, 8], 262: [2], 277: [5], 338: [0, 2] })).toEqual([1, 2, 3, 40]);
  });
  it("says so when it is packed in a way that is not read", async () => {
    const colour = { 258: [8, 8, 8], 262: [2], 277: [3] };
    await expect(read(1, [1, 2, 3], { ...colour, 284: [2] })).rejects.toThrow("This TIFF is packed in a way");
    await expect(read(1, [1, 2, 3], { ...colour, 259: [50000] })).rejects.toThrow("This TIFF is packed in a way");
  });
  it("does not go round when a page is followed by itself", async () => {
    const file = tiff(1, [1, 2], { 258: [8], 262: [1], 277: [1] });
    file.set([10, 0, 0, 0], file.length - 4);
    await expect(decodePicture(file, "tif")).rejects.toThrow("This picture is damaged");
  });
});

describe("a Photoshop file", () => {
  it("is read plain and packed", () => {
    const planes = [[10, 200], [20, 20], [30, 220]];
    const want = { width: 2, height: 1, data: new Uint8Array([10, 20, 30, 255, 200, 20, 220, 255]) };
    expect(readPsd(psd({ planes }))).toEqual(want);
    expect(readPsd(psd({ planes, packed: true }))).toEqual(want);
  });
  it("keeps what is clear, without the white under it", () => {
    // Half of black over white is stored as grey.
    const { data } = readPsd(psd({ planes: [[128, 9], [128, 9], [128, 9], [127, 0]], clear: true }));
    expect([...data.subarray(0, 4)]).toEqual([0, 0, 0, 127]);
    expect(data[7]).toBe(0);
    // A fourth channel without that is a selection someone saved.
    expect(readPsd(psd({ planes: [[1, 1], [2, 2], [3, 3], [0, 0]] })).data[3]).toBe(255);
  });
  it("finds its layers where 16 bits keep them", () => {
    const layers = [...be(0, 4), ...be(0, 4), ...text("8BIMLr16"), ...be(4, 4), 255, 255, 0, 0, ...new Array(16).fill(0)];
    const planes = [[128, 9], [128, 9], [128, 9], [127, 0]];
    const plainly = psd({ planes });
    const at = plainly.length - 2 - 8 - 4;
    const file = new Uint8Array([...plainly.subarray(0, at), ...be(layers.length, 4), ...layers, ...plainly.subarray(at + 4)]);
    expect([readPsd(plainly).data[3], readPsd(file).data[3]]).toEqual([255, 127]);
  });
  it("reads ink, grey and a palette", () => {
    const ink = readPsd(psd({ mode: 4, planes: [[255, 255], [255, 255], [255, 255], [255, 0]] })).data;
    expect([...ink.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
    expect(Math.max(...ink.subarray(4, 7))).toBeLessThan(60);
    expect([...readPsd(psd({ mode: 1, planes: [[7, 9]] })).data]).toEqual([7, 7, 7, 255, 9, 9, 9, 255]);
    const palette = [...Array(768).keys()].map((i) => (i % 256) ^ (i >> 8));
    expect([...readPsd(psd({ mode: 2, planes: [[4, 5]], palette })).data.subarray(0, 4)]).toEqual([4, 5, 6, 255]);
  });
  it("does not ask for the memory of a size that is no picture", () => {
    const file = psd({ planes: [[1, 1], [1, 1], [1, 1]] });
    new DataView(file.buffer).setUint32(14, 3e9);
    expect(() => readPsd(file)).toThrow("too many to show");
  });
  it("says so when the picture of all layers was left out", () => {
    const resources = [...text("8BIM"), ...be(1057, 2), 0, 0, ...be(5, 4), 0, 0, 0, 1, 0, 0];
    expect(() => readPsd(psd({ planes: [[1, 1], [1, 1], [1, 1]], resources }))).toThrow("without a finished picture of its layers");
  });
});

describe("other pictures", () => {
  it("reads all of a TIFF whose even colour packs very small", async () => {
    // 200 x 200 of one colour, and the last pixel of another. Written by Pillow.
    const file = "SUkqALoAAAB4nO3CMQ0AAAwDIP8C66BvPUzGHghrpqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq6t8DBm6VIHic7cIhDQAACAAwj0bTvxANsHSgBuLfd3pVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV1ccj6wAsrVIrCgAAAQMAAQAAAMgAAAABAQMAAQAAAMgAAAACAQMAAwAAADgBAAADAQMAAQAAAAgAAAAGAQMAAQAAAAIAAAARAQQAAgAAAEYBAAAVAQMAAQAAAAMAAAAWAQMAAQAAAG0AAAAXAQQAAgAAAD4BAAAcAQMAAQAAAAEAAAAAAAAACAAIAAgAXAAAAFYAAAAIAAAAZAAAAA==";
    const { width, height, data } = await decodePicture(base64ToBytes(file), "tif");
    expect([width, height]).toEqual([200, 200]);
    const at = (i: number) => [...data.subarray(i * 4, i * 4 + 4)];
    expect([0, 100, 20_000, 39_998].map(at)).toEqual(Array(4).fill([237, 228, 213, 255]));
    expect(at(39_999)).toEqual([10, 20, 30, 255]);
  });
  it("shows light as a screen does", async () => {
    // One pixel of a half, which a screen shows as 188.
    const file = new Uint8Array([...text("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 1\n"), 128, 128, 128, 128]);
    expect([...(await decodePicture(file, "hdr")).data]).toEqual([188, 188, 188, 255]);
  });
  it("looks at the size before it makes room for it", async () => {
    await expect(decodePicture(new Uint8Array(text("#?RADIANCE\n\n-Y 60000 +X 60000\n")), "hdr")).rejects.toThrow("too many to show");
    const tga = new Uint8Array(18); tga[2] = 2; tga.set([255, 255, 255, 255], 12);
    await expect(decodePicture(tga, "tga")).rejects.toThrow("too many to show");
  });
  it("names what it cannot show", async () => {
    await expect(decodePicture(new Uint8Array(32), "heic")).rejects.toThrow("sparkBook cannot show HEIC photos.");
    await expect(decodePicture(new Uint8Array(32), "png")).rejects.toThrow("This picture is damaged");
    // A TIFF by its first bytes.
    await expect(decodePicture(new Uint8Array([73, 73, 42, 0, 8, 0, 0, 0]), "nef")).rejects.toThrow("camera raw photos");
  });
  it("hands the pixels over as they are, from the top", () => {
    const file = toBmp({ width: 2, height: 1, data: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]) });
    const d = new DataView(file.buffer);
    expect([d.getUint32(2, true), d.getUint32(10, true), d.getInt32(18, true), d.getInt32(22, true)]).toEqual([130, 122, 2, -1]);
    expect([...file.subarray(122)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

describe("colour", () => {
  const of = (put: (to: Uint8Array) => void) => { const to = new Uint8Array(3); put(to); return [...to]; };
  it("knows its ends", () => {
    expect([linearByte(0), linearByte(1), linearByte(9), linearByte(NaN)]).toEqual([0, 255, 255, 0]);
    expect(of((to) => cmykToRgb(0, 0, 0, 0, to, 0))).toEqual([255, 255, 255]);
    const [r, g, b] = of((to) => cmykToRgb(0, 255, 255, 0, to, 0));
    expect(r).toBeGreaterThan(200); expect(Math.max(g, b)).toBeLessThan(70);
    for (const v of of((to) => labToRgb(100, 0, 0, to, 0))) expect(v).toBeGreaterThan(252);
    expect(of((to) => labToRgb(0, 0, 0, to, 0))).toEqual([0, 0, 0]);
  });
});
