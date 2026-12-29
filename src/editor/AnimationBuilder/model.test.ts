/* ============================================================
   sparkBook · AnimationBuilder/model.test.ts
   Sampling, keyframe editing and round-tripping.
   ============================================================ */
import { describe, it, expect } from "vitest";
import {
  createLayer, ease, emptyScene, exportHtml, layerKeyTimes, mixColor, moveKeyframe, parseScene,
  removeKeyframe, sampleLayer, sampleProp, serializeScene, setEasing,
  isDrawn, leftOut, setKeyframe, snapToFrame, sortedTrack, writeScene,
  type AnimLayer, type AnimScene,
} from "./model";

function layer(tracks: AnimLayer["tracks"] = {}): AnimLayer {
  return {
    id: "l1",
    name: "L",
    kind: "rect",
    visible: true,
    locked: false,
    base: { x: 10, y: 20, width: 100, height: 50, rotation: 0, scale: 1, opacity: 1, fill: "#000000" },
    style: {
      stroke: "#00000000", strokeWidth: 0, radius: 8, text: "",
      fontSize: 48, fontFamily: "Inter", fontWeight: 600, src: "",
    },
    tracks,
    unreadable: [],
  };
}

describe("ease", () => {
  it("pins both ends for every curve", () => {
    for (const kind of ["linear", "easeIn", "easeOut", "easeInOut", "backOut", "bounceOut"] as const) {
      expect(ease(kind, 0)).toBeCloseTo(0, 5);
      expect(ease(kind, 1)).toBeCloseTo(1, 5);
    }
  });

  it("clamps input outside 0..1", () => {
    expect(ease("linear", -3)).toBe(0);
    expect(ease("linear", 4)).toBe(1);
  });

  it("holds the start value across a stepped segment", () => {
    expect(ease("step", 0.99)).toBe(0);
  });
});

describe("sampleProp", () => {
  it("falls back to the base value with no track", () => {
    expect(sampleProp(layer(), "x", 500)).toBe(10);
  });

  it("interpolates linearly between two keyframes", () => {
    const l = layer({ x: [{ t: 0, value: 0, easing: "linear" }, { t: 1000, value: 100, easing: "linear" }] });
    expect(sampleProp(l, "x", 500)).toBeCloseTo(50);
  });

  it("clamps before the first and after the last keyframe", () => {
    const l = layer({ x: [{ t: 200, value: 5, easing: "linear" }, { t: 800, value: 9, easing: "linear" }] });
    expect(sampleProp(l, "x", 0)).toBe(5);
    expect(sampleProp(l, "x", 99999)).toBe(9);
  });

  it("picks the segment its easing belongs to", () => {
    const l = layer({
      x: [
        { t: 0, value: 0, easing: "step" },
        { t: 100, value: 50, easing: "linear" },
        { t: 200, value: 100, easing: "linear" },
      ],
    });
    // Stepped first segment holds 0 right up to the next key…
    expect(sampleProp(l, "x", 99)).toBe(0);
    // …and the linear second segment interpolates normally.
    expect(sampleProp(l, "x", 150)).toBeCloseTo(75);
  });

  it("blends colour keyframes", () => {
    const l = layer({
      fill: [
        { t: 0, value: "#000000", easing: "linear" },
        { t: 100, value: "#ffffff", easing: "linear" },
      ],
    });
    expect(sampleProp(l, "fill", 50)).toBe("#808080");
  });

  it("tolerates unsorted keyframes", () => {
    const l = layer({ x: [{ t: 1000, value: 100, easing: "linear" }, { t: 0, value: 0, easing: "linear" }] });
    expect(sampleProp(l, "x", 500)).toBeCloseTo(50);
  });
});

describe("sampleLayer", () => {
  it("clamps opacity and defaults a missing scale to 1", () => {
    const l = layer({ opacity: [{ t: 0, value: 5, easing: "linear" }] });
    const s = sampleLayer(l, 0);
    expect(s.opacity).toBe(1);
    expect(s.scale).toBe(1);
  });
});

describe("mixColor", () => {
  it("handles short hex and alpha", () => {
    expect(mixColor("#000", "#fff", 1)).toBe("#ffffff");
    expect(mixColor("#00000000", "#00000000", 0.5)).toBe("#00000000");
  });

  it("leaves a colour that is not hex to the webview", () => {
    expect(mixColor("red", "#0000ff", 0.25)).toBe("color-mix(in srgb, #0000ff 25%, red)");
    // An easing can overshoot, and a share cannot.
    expect(mixColor("red", "blue", 1.1)).toBe("color-mix(in srgb, blue 100%, red)");
  });
});

describe("keyframe editing", () => {
  it("adds, replaces and removes at a time", () => {
    let l = layer();
    l = setKeyframe(l, "x", 100, 42);
    expect(l.tracks.x).toHaveLength(1);
    l = setKeyframe(l, "x", 100, 43);
    expect(l.tracks.x).toHaveLength(1);
    expect(l.tracks.x?.[0].value).toBe(43);
    l = removeKeyframe(l, "x", 100);
    expect(l.tracks.x).toBeUndefined();
  });

  it("takes the place of a key it is dropped on", () => {
    const three = [0, 100, 200].reduce((l, t) => setKeyframe(l, "x", t, t + 1), layer());
    expect(moveKeyframe(three, "x", 0, 100).tracks.x?.map((k) => [k.t, k.value])).toEqual([[100, 1], [200, 201]]);
    // With no key to move there, none is taken away.
    expect(moveKeyframe(three, "x", 50, 100).tracks.x).toHaveLength(3);
  });

  it("keeps the track sorted when a key moves past a neighbour", () => {
    let l = layer({
      x: [{ t: 0, value: 0, easing: "linear" }, { t: 100, value: 1, easing: "linear" }],
    });
    l = moveKeyframe(l, "x", 0, 500);
    expect(l.tracks.x?.map((k) => k.t)).toEqual([100, 500]);
  });

  it("never moves a keyframe before zero", () => {
    let l = layer({ x: [{ t: 100, value: 1, easing: "linear" }] });
    l = moveKeyframe(l, "x", 100, -50);
    expect(l.tracks.x?.[0].t).toBe(0);
  });

  it("changes easing on one keyframe only", () => {
    let l = layer({
      x: [{ t: 0, value: 0, easing: "linear" }, { t: 100, value: 1, easing: "linear" }],
    });
    l = setEasing(l, "x", 100, "bounceOut");
    expect(l.tracks.x?.[0].easing).toBe("linear");
    expect(l.tracks.x?.[1].easing).toBe("bounceOut");
  });

  it("reports every distinct key time across tracks", () => {
    const l = layer({
      x: [{ t: 0, value: 0, easing: "linear" }, { t: 300, value: 1, easing: "linear" }],
      opacity: [{ t: 300, value: 0, easing: "linear" }, { t: 900, value: 1, easing: "linear" }],
    });
    expect(layerKeyTimes(l)).toEqual([0, 300, 900]);
  });

  it("does not mutate the layer it is given", () => {
    const l = layer({ x: [{ t: 0, value: 0, easing: "linear" }] });
    const before = JSON.stringify(l);
    setKeyframe(l, "x", 500, 9);
    removeKeyframe(l, "x", 0);
    expect(JSON.stringify(l)).toBe(before);
  });
});

describe("snapToFrame", () => {
  it("rounds to the nearest frame boundary", () => {
    expect(snapToFrame(33, 60)).toBeCloseTo(33.333, 2);
    expect(snapToFrame(0, 60)).toBe(0);
    expect(snapToFrame(100, 10)).toBe(100);
  });
});

describe("sortedTrack", () => {
  it("returns a new array", () => {
    const track = [{ t: 5, value: 1, easing: "linear" as const }];
    expect(sortedTrack(track)).not.toBe(track);
  });
});

describe("parseScene / serializeScene", () => {
  it("round-trips a scene", () => {
    const text = serializeScene(emptyScene());
    expect(serializeScene(parseScene(text)!)).toBe(text);
  });

  it("starts an empty file from the starter scene", () => {
    expect(parseScene("")?.layers.length).toBeGreaterThan(0);
    expect(parseScene(" \n")?.layers.length).toBeGreaterThan(0);
  });

  it("gives no scene for text that does not hold one", () => {
    for (const raw of ["{not json", "[]", "42", "null", "\"text\""]) expect(parseScene(raw)).toBeNull();
  });

  it("repairs out-of-range and missing fields", () => {
    const parsed = parseScene(JSON.stringify({
      width: -10,
      duration: 5,
      fps: 9999,
      layers: [{ base: { opacity: 7 }, tracks: { x: "not an array" } }],
    }))!;
    expect(parsed.width).toBeGreaterThan(0);
    expect(parsed.duration).toBeGreaterThanOrEqual(100);
    expect(parsed.fps).toBeLessThanOrEqual(120);
    expect(parsed.layers[0].kind).toBe("rect");
    expect(parsed.layers[0].base.opacity).toBe(1);
    expect(parsed.layers[0].tracks.x).toBeUndefined();
  });

  it("drops keyframes with no usable time", () => {
    const parsed = parseScene(JSON.stringify({
      layers: [{ tracks: { x: [{ t: "soon", value: 1 }] } }],
    }))!;
    expect(parsed.layers[0].tracks.x).toBeUndefined();
  });
});

describe("the scene a new file starts with", () => {
  it("has its box in full view at the start, and moves it", () => {
    const scene = emptyScene();
    const [box] = scene.layers;
    const first = sampleLayer(box, 0), last = sampleLayer(box, scene.duration);
    expect(first.opacity).toBe(1);
    expect(first.x).toBeGreaterThanOrEqual(0);
    expect(first.x + first.width).toBeLessThanOrEqual(scene.width);
    expect(last.x).not.toBe(first.x);
  });
});

/* A scene with a stranger at every level, written in several ways. */
const DATA = {
  title: "t", duration: 3000, audio: { src: 'a "b" \\' },
  layers: [
    { name: "One", mask: [1, 2], base: { x: 1, skew: 2 }, tracks: {
      x: [{ t: 0, value: 1, easing: "spring(1)", tag: "in" }, { t: "soon", value: 9 }, { t: 400, value: 2 }, { t: 900, value: 3 }],
      glow: [{ t: 0, value: 1 }],
    } },
    { id: "p", kind: "path", d: "M0 0" },
    { id: "e", kind: "ellipse", style: {}, tracks: {} },
  ],
};
const spaced = (v: unknown): string => (
  Array.isArray(v) ? `[ ${v.map(spaced).join(", ")} ]`
    : v && typeof v === "object" ? `{ ${Object.entries(v).map(([k, x]) => `"${k}": ${spaced(x)}`).join(", ")} }`
      : JSON.stringify(v)).replace(/\{ {2}\}/g, "{}");
const LAYOUTS: Array<[string, string, (string | number)?]> = [
  ["two spaces", `${JSON.stringify(DATA, null, 2)}\n`, 2],
  ["tabs", JSON.stringify(DATA, null, "\t"), "\t"],
  ["Windows line ends", JSON.stringify(DATA, null, 4).replace(/\n/g, "\r\n"), 4],
  ["no spaces at all", JSON.stringify(DATA)],
  ["one line", spaced(DATA)],
  ["a line for each layer", `{ "title": "t", "duration": 3000, "audio": ${JSON.stringify(DATA.audio)}, "layers": [\n${DATA.layers.map((l) => `  ${spaced(l)}`).join(",\n")}\n] }`],
];
const on = (i: number, fn: (l: AnimLayer) => AnimLayer) => (s: AnimScene): AnimScene => ({ ...s, layers: s.layers.map((l, n) => (n === i ? fn(l) : l)) });
const EDITS: Array<[string, (s: AnimScene) => AnimScene]> = [
  ["nothing", (s) => s],
  ["the stage", (s) => ({ ...s, width: 10, background: "#000000" })],
  ["a base value there is, and one there is not", on(0, (l) => ({ ...l, base: { ...l.base, x: 5, scale: 2 } }))],
  ["a style in a layer without any", on(0, (l) => ({ ...l, style: { ...l.style, radius: 1 } }))],
  ["a key between two", on(0, (l) => setKeyframe(l, "x", 600, 7))],
  ["a key before the first", on(1, (l) => setKeyframe(setKeyframe(l, "y", 500, 1), "y", 100, 2))],
  ["a first track", on(2, (l) => setKeyframe(l, "opacity", 0, 0.5))],
  ["a key moved past its neighbours", on(0, (l) => moveKeyframe(l, "x", 0, 950))],
  ["a key taken away", on(0, (l) => removeKeyframe(l, "x", 400))],
  ["every key taken away", on(0, (l) => [0, 400, 900].reduce((x, t) => removeKeyframe(x, "x", t), l))],
  ["layers turned round", (s) => ({ ...s, layers: [...s.layers].reverse() })],
  ["a copy, and the first one gone", (s) => ({ ...s, layers: [s.layers[1], s.layers[2], { ...s.layers[1], id: "q" }] })],
  ["a new layer among the others", (s) => ({ ...s, layers: [s.layers[0], { ...emptyScene().layers[0], id: "n" }, ...s.layers.slice(1)] })],
  ["all layers gone", (s) => ({ ...s, layers: [] })],
];

describe.each(LAYOUTS)("writeScene in a file with %s", (_, raw, indent) => {
  /** The view, less what goes by a layer's place: where it is in the file,
      and the id and name it is given when the file has none. */
  const seen = (s: AnimScene) => JSON.stringify(s, (k, v) => (
    k === "at" || (k === "id" && /^l\d$/.test(v)) || (k === "name" && /^Layer \d$/.test(v)) ? undefined : v));
  /** Everything the builder has no field for. */
  const strangers = (text: string) => text.match(/skew|spring\(1\)|"tag"|soon|glow|mask|M0 0|audio|title/g)?.sort();

  it.each(EDITS)("writes %s, and it reads back as it was meant", (name, edit) => {
    const edited = edit(parseScene(raw)!);
    const text = writeScene(raw, edited);
    expect(seen(parseScene(text)!)).toBe(seen(edited));
    if (name === "nothing") expect(text).toBe(raw);
    // A file that is indented throughout is still, new parts and all.
    if (indent !== undefined) {
      expect(text.replace(/\r\n/g, "\n").trimEnd()).toBe(JSON.stringify(JSON.parse(text), null, indent));
      expect(/\s*$/.exec(text)![0]).toBe(/\s*$/.exec(raw)![0]);
    }
    if (raw.includes("\r\n")) expect(text.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    if (!raw.includes("\n")) expect(text).not.toContain("\n");
    if (!/taken away|gone|copy/.test(name)) expect(strangers(text)).toEqual(strangers(raw));
    if (name === "every key taken away") expect(text).toContain("soon");
  });
});

describe("writeScene in a file with parts in unexpected shapes", () => {
  it("carries over keys that are named like something every object has", () => {
    const raw = '{"constructor":"me","toString":1,"duration":3000,"layers":[]}';
    expect(writeScene(raw, { ...parseScene(raw)!, duration: 9 })).toBe(raw.replace("3000", "9"));
  });

  it.each([
    ["tracks in a list", '"tracks":[{"prop":"x","keys":[1,2]}]'],
    ["a base in a list", '"base":[1,2,3,4]'],
    ["a style by name", '"style":"hero"'],
  ])("draws no layer with %s, and only renames it", (_, part) => {
    const raw = `{"layers":[{${part}}]}`;
    const scene = parseScene(raw)!;
    expect(isDrawn(scene.layers[0])).toBe(false);
    expect(leftOut(raw)).toEqual(["Layer 1 (rect)"]);
    expect(writeScene(raw, on(0, (l) => ({ ...l, name: "A" }))(scene))).toBe(`{"layers":[{${part},"name":"A"}]}`);
  });

  it("adds a layer where the file has null for its layers", () => {
    const raw = '{"layers":null}';
    const scene = parseScene(raw);
    expect(scene?.layers).toEqual([]);
    const text = writeScene(raw, { ...scene!, layers: emptyScene().layers });
    expect(parseScene(text)!.layers).toHaveLength(emptyScene().layers.length);
  });

  it("tells of what an export has no field for, and not of remarks", () => {
    expect(leftOut('{"title":"t","author":"a","audio":"vo.mp3","layers":[{"note":"n","blendMode":"multiply","blur":4}]}'))
      .toEqual(["audio", "blendMode", "blur"]);
  });

  it("tells of keyframes it cannot read", () => {
    expect(leftOut('{"layers":[{"tracks":{"x":[[0,10],[500,50]],"y":[{"t":0,"value":1}]}}]}')).toEqual(["x"]);
  });
});

it("text that ends a script does not end the exported one", () => {
  const scene = emptyScene();
  const text = "</script><img src=x> <!-- <script>";
  const layer = createLayer("text", scene);
  const html = exportHtml({ ...scene, layers: [{ ...layer, style: { ...layer.style, text } }] }, "a");
  const page = new DOMParser().parseFromString(html, "text/html");
  expect(page.querySelectorAll("script")).toHaveLength(1);
  expect(page.querySelector("img")).toBeNull();
});

it("a frame's time is written without the noise of the sum", () => {
  for (const fps of [24, 25, 29.97, 30, 60]) {
    for (let t = 0; t < 3000; t += 7) expect(String(snapToFrame(t, fps)).length).toBeLessThanOrEqual(8);
  }
  expect(snapToFrame(1001, 30)).toBe(1000);
});
