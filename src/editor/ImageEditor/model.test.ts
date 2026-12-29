/* ============================================================
   sparkBook · ImageEditor/model.test.ts
   Colour parsing, adjustment serialization and flood fill.
   Canvas-backed helpers are exercised in the app, not here:
   jsdom has no 2D context to draw into.
   ============================================================ */
import { describe, it, expect } from "vitest";
import {
  NEUTRAL_ADJUSTMENTS, adjustPixels, floodFill, isNeutral, parseColor, pixelsIn, remember, toHex,
  type Adjustments, type RGBA, type Step,
} from "./model";

/** jsdom ships no ImageData; floodFill only needs this shape. */
function imageData(width: number, height: number, fill: RGBA): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = fill.r;
    data[i * 4 + 1] = fill.g;
    data[i * 4 + 2] = fill.b;
    data[i * 4 + 3] = fill.a;
  }
  return { data, width, height, colorSpace: "srgb" } as ImageData;
}

function pixelAt(img: ImageData, x: number, y: number): RGBA {
  const i = (y * img.width + x) * 4;
  return { r: img.data[i], g: img.data[i + 1], b: img.data[i + 2], a: img.data[i + 3] };
}

function setPixel(img: ImageData, x: number, y: number, c: RGBA) {
  const i = (y * img.width + x) * 4;
  img.data[i] = c.r; img.data[i + 1] = c.g; img.data[i + 2] = c.b; img.data[i + 3] = c.a;
}

const BLACK: RGBA = { r: 0, g: 0, b: 0, a: 255 };
const RED: RGBA = { r: 255, g: 0, b: 0, a: 255 };
const BLUE: RGBA = { r: 0, g: 0, b: 255, a: 255 };

describe("parseColor", () => {
  it("reads every hex length", () => {
    expect(parseColor("#f00")).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    expect(parseColor("#ff0000")).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    expect(parseColor("#ff000080").a).toBe(128);
    expect(parseColor("#f008").a).toBe(136);
  });

  it("reads rgb() and rgba()", () => {
    expect(parseColor("rgb(1, 2, 3)")).toEqual({ r: 1, g: 2, b: 3, a: 255 });
    expect(parseColor("rgba(1, 2, 3, 0.5)").a).toBe(128);
  });

  it("falls back to opaque black on nonsense", () => {
    expect(parseColor("chartreuse-ish")).toEqual(BLACK);
  });
});

describe("toHex", () => {
  it("pads and clamps", () => {
    expect(toHex({ r: 1, g: 2, b: 3, a: 255 })).toBe("#010203");
    expect(toHex({ r: 999, g: -5, b: 3, a: 255 })).toBe("#ff0003");
  });
});

describe("adjustPixels", () => {
  /** One solid colour after the adjustments. */
  const make = (rgb: number[], a: Partial<Adjustments>) => {
    const px = new Uint8ClampedArray([...rgb, 255]);
    adjustPixels(px, 1, 1, { ...NEUTRAL_ADJUSTMENTS, ...a });
    return Array.from(px.slice(0, 3));
  };

  it("leaves every pixel alone at neutral", () => {
    expect(isNeutral(NEUTRAL_ADJUSTMENTS)).toBe(true);
    expect(make([12, 200, 90], {})).toEqual([12, 200, 90]);
  });

  // What Chrome reads back from a canvas with the same `filter`.
  it.each<[Partial<Adjustments>, number[]]>([
    [{ brightness: 150 }, [255, 120, 60]],
    [{ contrast: 50 }, [163, 103, 83]],
    [{ saturate: 0 }, [103, 103, 103]],
    [{ saturate: 200 }, [255, 57, 0]],
    [{ hueRotate: 90 }, [40, 131, 5]],
    [{ grayscale: 100 }, [103, 103, 103]],
    [{ sepia: 100 }, [148, 131, 102]],
    [{ invert: 100 }, [55, 175, 215]],
    [{ brightness: 200, contrast: 50 }, [191, 143, 103]],
    [{ hueRotate: -60, sepia: 40 }, [188, 97, 138]],
  ])("makes %o of a colour as CSS does", (a, want) => {
    make([200, 80, 40], a).forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThanOrEqual(1));
  });

  it("blurs without dimming what is even, or darkening beside what is clear", () => {
    const even = imageData(12, 12, RED);
    adjustPixels(even.data, 12, 12, { ...NEUTRAL_ADJUSTMENTS, blur: 3 });
    expect([pixelAt(even, 0, 0), pixelAt(even, 6, 6)]).toEqual([RED, RED]);

    const half = imageData(20, 1, { r: 0, g: 0, b: 0, a: 0 });
    for (let x = 0; x < 10; x++) setPixel(half, x, 0, RED);
    adjustPixels(half.data, 20, 1, { ...NEUTRAL_ADJUSTMENTS, blur: 2 });
    expect(pixelAt(half, 0, 0).a).toBe(255);
    expect(pixelAt(half, 19, 0).a).toBe(0);
    const edge = pixelAt(half, 10, 0);
    expect(edge.a).toBeGreaterThan(80);
    expect(edge.a).toBeLessThan(150);
    expect(edge.r).toBeGreaterThan(250);
  });
});

describe("pixelsIn", () => {
  const doc = { width: 100, height: 80, layers: [] };
  it("keeps only what is in the picture, from any corner", () => {
    expect(pixelsIn(doc, { x: 40, y: 30, w: -60, h: -50 })).toEqual({ x: 0, y: 0, w: 40, h: 30 });
    expect(pixelsIn(doc, { x: 90, y: 70, w: 50, h: 50 })).toEqual({ x: 90, y: 70, w: 10, h: 10 });
    expect(pixelsIn(doc, { x: 10.4, y: 10.6, w: 5, h: 5 })).toEqual({ x: 10, y: 11, w: 5, h: 5 });
  });
  it("is nothing beside it", () => {
    expect(pixelsIn(doc, { x: 120, y: 10, w: 20, h: 20 })).toBeNull();
    expect(pixelsIn(doc, { x: 5, y: 5, w: 0, h: 20 })).toBeNull();
  });
});

describe("remember", () => {
  const canvas = (side: number) => ({ width: side, height: side }) as HTMLCanvasElement;
  const step = (...canvases: HTMLCanvasElement[]): Step => ({
    activeId: null, image: { width: 1, height: 1, layers: canvases.map((c) => ({ canvas: c }) as never) },
  });
  const all = (steps: Step[]) => steps.reduce(remember, []);

  it("keeps 24 steps of a small picture", () => {
    expect(all(Array.from({ length: 30 }, () => step(canvas(1000))))).toHaveLength(24);
  });
  it("keeps fewer of a large one, but always one", () => {
    expect(all(Array.from({ length: 10 }, () => step(canvas(5000))))).toHaveLength(4);
    expect(all([step(canvas(20000)), step(canvas(20000))])).toHaveLength(1);
  });
  it("counts a layer that did not change once", () => {
    const still = canvas(5000);
    expect(all(Array.from({ length: 10 }, () => step(still, canvas(100))))).toHaveLength(10);
  });
});

describe("floodFill", () => {
  it("fills a uniform region and reports the change", () => {
    const img = imageData(4, 4, BLACK);
    expect(floodFill(img, 0, 0, RED, 0)).toBe(true);
    expect(pixelAt(img, 3, 3)).toEqual(RED);
  });

  it("stops at a colour boundary", () => {
    const img = imageData(5, 1, BLACK);
    setPixel(img, 2, 0, BLUE);
    floodFill(img, 0, 0, RED, 0);
    expect(pixelAt(img, 1, 0)).toEqual(RED);
    expect(pixelAt(img, 2, 0)).toEqual(BLUE);
    expect(pixelAt(img, 3, 0)).toEqual(BLACK);
  });

  it("crosses a boundary once tolerance allows it", () => {
    const img = imageData(3, 1, BLACK);
    setPixel(img, 1, 0, { r: 10, g: 10, b: 10, a: 255 });
    floodFill(img, 0, 0, RED, 20);
    expect(pixelAt(img, 2, 0)).toEqual(RED);
  });

  it("reports no change when the region already has the fill colour", () => {
    const img = imageData(3, 3, RED);
    expect(floodFill(img, 1, 1, RED, 0)).toBe(false);
  });

  it("ignores a start point outside the bitmap", () => {
    const img = imageData(2, 2, BLACK);
    expect(floodFill(img, -1, 0, RED, 0)).toBe(false);
    expect(floodFill(img, 0, 5, RED, 0)).toBe(false);
    expect(pixelAt(img, 0, 0)).toEqual(BLACK);
  });

  it("reaches around a barrier rather than through it", () => {
    // A wall down the middle with a gap on the bottom row.
    const img = imageData(3, 3, BLACK);
    setPixel(img, 1, 0, BLUE);
    setPixel(img, 1, 1, BLUE);
    floodFill(img, 0, 0, RED, 0);
    expect(pixelAt(img, 2, 0)).toEqual(RED);   // via the gap at (1,2)
    expect(pixelAt(img, 1, 0)).toEqual(BLUE);
  });
});
