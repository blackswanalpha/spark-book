import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({
  calls: [] as string[], takes: {} as Record<string, object[]>, media: [] as object[], fails: {} as Record<string, unknown>, text: {} as Record<string, string>,
}));
vi.mock("@bridge/library", () => ({
  takeKeep: async (path: string, withFiles?: string[]) => {
    host.calls.push(`keep ${path}${withFiles ? "" : " as a result"}`);
    if (path in host.fails) { if (host.fails[path] === null) return null; throw host.fails[path]; }
    return {};
  },
  takeList: async (path: string) => host.takes[path] ?? [],
  takeRestore: async (path: string, id: string) => void host.calls.push(`restore ${path} ${id}`),
  mediaList: async () => host.media,
}));
vi.mock("@bridge/commands", async (real) => ({
  ...(await real<object>()),
  readFile: async (path: string) => { if (path in host.text) return host.text[path]; throw { kind: "NotFound" }; },
  stat: async (path: string) => ({ mtime: host.text[path] ?? "0" }),
}));

import type { Media } from "@bridge/library";
import { act, renderHook, waitFor } from "@testing-library/react";
import { announceChange, onFileChanged } from "@bridge/events";
import { useDocs } from "@store/documents";
import { useThreads, type ThreadInfo } from "@store/threads";
import type { Step, Turn } from "../agents/thread";
import host_kinds from "../../src-tauri/src/library.rs?raw";
import { asksFor, kindOf, KINDS, stageMode } from "./kinds";
import { sayArea, splitMarks, stamp, useMarks, withMarks, type Mark } from "./marks";
import { writtenBy } from "./results";
import { mayChange, prepare, prepareAgain } from "./send";
import { areaOf, markOf, pictureOf, shareAt, type Target } from "./stage/point";
import { mapsInDae, mapsInMtl, partsOf } from "./stage/parts";
import { clock, goBackTo, useTakes, useTakesOf } from "./takes";

describe("kinds", () => {
  it("knows media by name, and a storyboard from other Markdown", () => {
    expect(["a.MP4", "b.webp", "c.glb", "d.docx", "e.shots.md", "f.md", "g.wav", "h.ts"].map(kindOf))
      .toEqual(["video", "image", "model", "document", "board", "document", "audio", null]);
  });
  it("knows the same files as the host", () => {
    const listed = [...host_kinds.match(/const KINDS[^;]*;/)![0].matchAll(/"(\w+)"/g)].map((m) => m[1]).sort();
    const known = KINDS.flatMap((k) => k.test.source.match(/\((.*)\)/)?.[1].split("|") ?? []).filter((e) => /^\w+$/.test(e));
    expect(listed).toEqual([...new Set([...known, "sparkanim"])].sort());
  });
  it("leaves alone what only looks like media", () => {
    // TypeScript, and private keys.
    expect(["a.ts", "a.mts", "server.key", "favicon.ico"].map(kindOf)).toEqual([null, null, null, null]);
  });
  it("shows a model that opens as text as a model", () => {
    expect(stageMode({ mode: "code", name: "ship.gltf" })).toBe("model");
    expect(["a.usda", "a.usd", "a.dae"].map((name) => stageMode({ mode: "code", name }))).toEqual(["model", "model", "model"]);
    expect(stageMode({ mode: "code", name: "ship.ts" })).toBe("code");
    // Artwork that is text to a computer.
    expect(stageMode({ mode: "code", name: "logo.eps" })).toBe("image");
    expect(stageMode({ mode: "imageedit", name: "a.png" })).toBe("image");
  });
  it("has something to ask for every kind", () => {
    for (const f of [null, "a.mp4", "a.png", "a.glb", "a.pdf", "a.wav", "a.shots.md"]) expect(asksFor(f)).toHaveLength(4);
    // Speaks of a marked part only when there is one.
    expect(asksFor("a.mp4").join()).not.toContain("marked");
    expect(asksFor("a.mp4", true).join()).toContain("marked");
  });
});

describe("a message with marks", () => {
  const mark = (path: string, say: string): Mark => ({ id: say, path, label: say, say });
  it("names files from the project's folder, and the one on the stage once", () => {
    expect(withMarks(" Trim it ", "/p", "/p/a.mp4", [mark("/p/a.mp4", "at 0:02"), mark("/q/b.png", "around 1, 2 px")]))
      .toBe("Trim it\n\nLook at:\n- a.mp4, at 0:02\n- /q/b.png, around 1, 2 px");
    expect(withMarks("Hello", "/p", null, [])).toBe("Hello");
  });
  it("comes apart as it was put together, and other text stays whole", () => {
    expect(splitMarks("Trim it\n\nLook at:\n- a.mp4, at 0:02")).toEqual({ text: "Trim it", about: ["a.mp4, at 0:02"] });
    const own = "Read this.\n\nLook at:\n- the light\nand say more";
    expect(splitMarks(own)).toEqual({ text: own, about: [] });
  });
  it("writes times to the hundredth, without zeros that say nothing", () => {
    expect([0, 2.4, 59.999, 62.05, 600].map(stamp)).toEqual(["0:00", "0:02.4", "1:00", "1:02.05", "10:00"]);
  });
  it("keeps one mark for one thing", () => {
    useMarks.setState({ marks: [] });
    const m = { path: "/p/a.png", label: "x", say: "y" };
    useMarks.getState().add(m);
    useMarks.getState().add(m);
    expect(useMarks.getState().marks).toHaveLength(1);
  });
});

describe("pointing", () => {
  afterEach(() => vi.restoreAllMocks());
  const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height }) as DOMRect;
  it("finds the place in a film that leaves bars in its box", () => {
    const film = document.createElement("video");
    Object.defineProperties(film, { videoWidth: { value: 1920 }, videoHeight: { value: 1080 } });
    // 16:9 in a square: 220 px of bar above and below.
    film.getBoundingClientRect = () => box(0, 0, 1000, 1000);
    const p = shareAt(film, 500, 218.75);
    expect(p.x).toBeCloseTo(0.5);
    expect(p.y).toBeCloseTo(0);
    expect(shareAt(film, 500, 100).y).toBeLessThan(0);
  });
  it("finds the place in a picture that is drawn smaller than its box", () => {
    const pic = document.createElement("img");
    pic.style.objectFit = "contain";
    Object.defineProperties(pic, { naturalWidth: { value: 400 }, naturalHeight: { value: 1200 } });
    pic.getBoundingClientRect = () => box(0, 0, 379, 672);
    // 224 px wide, so 77.5 px are left on each side.
    expect(shareAt(pic, 77.5, 0).x).toBeCloseTo(0);
    expect(pictureOf(pic).left).toBeCloseTo(77.5);
  });
  it("gives an area in the pixels of the file, cut to the picture", () => {
    const pic = document.createElement("img");
    Object.defineProperties(pic, { naturalWidth: { value: 400 }, naturalHeight: { value: 200 } });
    const m = markOf("/p/a.png", pic as Target, { x: 0, y: 0 }, areaOf({ x: 0.75, y: 1.4 }, { x: 0.25, y: 0.5 }));
    expect(m.say).toBe("the area 200 x 100 px whose top left corner is at 100, 100 (the picture is 400 x 200)");
    expect(sayArea({ x: 0, y: 0, w: 1, h: 1 }, 10, 20)).toContain("10 x 20 px");
  });
  it("names the page of a document", () => {
    const page = document.createElement("div");
    page.dataset.page = "3";
    const canvas = page.appendChild(document.createElement("canvas"));
    expect(markOf("/p/a.pdf", canvas, { x: 0, y: 0 }, null).say).toBe("page 3");
  });
});

describe("what a turn wrote", () => {
  const file = (path: string, modified: number): Media => ({ path, modified, size: 1 });
  const turn = (start: number, end: number | undefined, said = ""): Turn => ({
    id: "t", asked: "", start, end, how: "done",
    items: [{ kind: "step", id: "s", t: 0, step: "command", title: said, detail: said, status: "done", output: "" } as Step],
  });
  it("is what changed between its start and its end", () => {
    const media = [file("/p/new.mp4", 15_000), file("/p/old.mp4", 5_000), file("/p/later.png", 40_000), file("/p/notes.md", 15_000)];
    expect(writtenBy(turn(10_500, 20_000), media, [])).toEqual(["/p/new.mp4", "/p/notes.md"]);
  });
  it("leaves another agent's file to it, unless both name it", () => {
    const media = [file("/p/a.png", 15_000), file("/p/b.png", 15_000)];
    const mine = turn(10_000, 20_000, "magick in.png a.png");
    expect(writtenBy(mine, media, [turn(9_000, undefined, "magick in.png b.png")])).toEqual(["/p/a.png"]);
    expect(writtenBy(mine, media, [turn(9_000, undefined, "ls a.png")])).toEqual(["/p/a.png", "/p/b.png"]);
  });
});

describe("what is kept before a message goes", () => {
  const doc = (path: string, dirty = false) => ({ id: "d", path, name: path.split("/").pop(), raw: "", mode: "image", dirty }) as never;
  const put = (path: string, dirty = false) => useDocs.setState({ docs: { d: doc(path, dirty) }, order: ["d"], active: "d" });
  const thread = (stand: string) => useThreads.setState({ threads: [{ id: "t", root: "/p", title: "Warm it up", stand } as ThreadInfo] });
  beforeEach(() => {
    Object.assign(host, { calls: [], takes: {}, media: [], fails: {}, text: {} });
    useMarks.setState({ marks: [], without: null });
    useThreads.setState({ threads: [] });
  });
  afterEach(() => useDocs.setState({ docs: {}, order: [], active: null }));

  it("is what lies on the disk, before unsaved edits go over it, and after", async () => {
    put("/p/a.png", true);
    useDocs.setState({ saveDocument: async () => { host.calls.push("save"); return { ok: true } as never; } });
    await prepare("Warm it up", "/p");
    expect(host.calls).toEqual(["keep /p/a.png", "save", "keep /p/a.png"]);
  });
  it("is also what the text names, however large, and the newest that are small", async () => {
    const file = (path: string, size: number): Media => ({ path, size, modified: 1 });
    host.media = [file("/p/new.png", 10), file("/p/film.mp4", 1 << 30), file("/p/other.mp4", 1 << 30)];
    expect(mayChange("Cut Film.mp4 down", host.media as Media[])).toEqual(["/p/film.mp4", "/p/new.png"]);
    await prepare("Cut film.mp4 down", "/p");
    expect(host.calls).toEqual(["keep /p/film.mp4", "keep /p/new.png"]);
  });
  it("stops the message when that fails, with the marks still there", async () => {
    put("/p/a.png");
    useMarks.getState().add({ path: "/p/a.png", label: "x", say: "at 1, 1" });
    host.fails["/p/a.png"] = { kind: "Internal", data: { message: "No space left on device" } };
    await expect(prepare("Warm it up", "/p")).rejects.toThrow(/a\.png could be kept.*No space left/);
    expect(useMarks.getState().marks).toHaveLength(1);
    // An agent at work may be writing it. What it says next still goes.
    thread("working");
    await expect(prepare("And warmer", "/p")).resolves.toContain("a.png, at 1, 1");
    // Too large is said, and goes.
    thread("done");
    host.fails["/p/a.png"] = null;
    await expect(prepare("Warm it up", "/p")).resolves.toContain("Look at:");
  });
  it("leaves alone what was pointed at while it was kept", async () => {
    put("/p/a.png");
    const going = prepare("Warm it up", "/p");
    useMarks.getState().add({ path: "/p/a.png", label: "x", say: "later" });
    expect(await going).not.toContain("later");
    expect(useMarks.getState().marks).toHaveLength(1);
  });
  it("is done again for a message that is sent again", async () => {
    const said = "Warm it up\n\nLook at:\n- out/a.png, at 1, 1\n- /q/b.png";
    expect(await prepareAgain(said, "/p")).toBe(said);
    expect(host.calls).toEqual(["keep /p/out/a.png", "keep /q/b.png"]);
  });
  it("is a model with its parts, and those first", async () => {
    host.text = { "/p/m/ship.gltf": JSON.stringify({ buffers: [{ uri: "ship%20hull.bin" }], images: [{ uri: "data:image/png;base64,x" }, { uri: "tex/wood.png" }] }) };
    put("/p/m/ship.gltf");
    await prepare("Brush the metal", "/p");
    expect(host.calls).toEqual(["keep /p/m/ship hull.bin", "keep /p/m/tex/wood.png", "keep /p/m/ship.gltf"]);
    expect(await partsOf("/p/ship.glb")).toEqual([]);
    expect(mapsInDae('<image id="i"><init_from>tex/oak.png</init_from></image><surface><init_from>i</init_from></surface>')).toEqual(["tex/oak.png"]);
    expect(mapsInMtl("newmtl a\nmap_Kd -s 1 1 1 wood.png\n bump grain.png")).toEqual(["wood.png", "grain.png"]);
  });
});

describe("going back", () => {
  const take = { id: "5.gltf", path: "/t/5.gltf", at: 500, size: 1, current: false };
  beforeEach(() => {
    Object.assign(host, { calls: [], fails: {}, text: { "/p/ship.gltf": JSON.stringify({ buffers: [{ uri: "ship.bin" }] }) } });
    host.takes = { "/p/ship.bin": [{ ...take, id: "9.bin", at: 900, current: true }, { ...take, id: "4.bin", at: 499 }] };
    useThreads.setState({ threads: [] });
  });
  it("brings the parts of a model back with it, as they were then", async () => {
    const heard: string[] = [];
    const off = await onFileChanged((e) => heard.push(e.path));
    useTakes.getState().compare("/p/ship.gltf", take);
    await goBackTo("/p/ship.gltf", take);
    off();
    expect(host.calls).toEqual(["restore /p/ship.gltf 5.gltf", "restore /p/ship.bin 4.bin"]);
    expect(heard).toEqual(["/p/ship.gltf", "/p/ship.bin"]);
    expect(useTakes.getState().comparing).toBeNull();
  });
  it("waits for an agent that could write over it", async () => {
    const said: string[] = [];
    const hear = (e: Event) => said.push((e as CustomEvent).detail.body);
    window.addEventListener("spark:toast:info", hear);
    useThreads.setState({ threads: [{ id: "t", root: "/p", title: "Warm it up", stand: "working" } as ThreadInfo] });
    await goBackTo("/p/ship.gltf", take);
    window.removeEventListener("spark:toast:info", hear);
    expect(host.calls).toEqual([]);
    expect(said[0]).toContain("Warm it up");
  });
});

it("a version is there to compare as soon as the file is another, and not only after an answer", async () => {
  const kept = { id: "5.mp4", path: "/t/5.mp4", at: 500, size: 1, current: true };
  host.takes = { "/p/film.mp4": [kept] };
  const { result } = renderHook(() => useTakesOf("/p/film.mp4"));
  await act(async () => {});
  expect(result.current).toEqual([]);
  host.takes = { "/p/film.mp4": [{ ...kept, current: false }] };
  act(() => announceChange("/p/film.mp4"));
  await waitFor(() => expect(result.current).toHaveLength(1));
});

it("a version says its day when that is not today", () => {
  const now = new Date(2026, 4, 2, 15, 0);
  expect(clock(new Date(2026, 4, 2, 9, 5).getTime(), now)).not.toContain(",");
  expect(clock(new Date(2026, 4, 1, 9, 5).getTime(), now)).toContain(",");
});
