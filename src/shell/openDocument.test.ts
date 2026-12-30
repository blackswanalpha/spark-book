/* sparkBook · src/shell/openDocument.test.ts
   Reading a path with the right host command is the whole job of this
   module: a PNG read as UTF-8 text is silently unrecoverable. */
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@bridge/commands", async (importOriginal) => {
  // pickMode is pure; only the host reads are faked.
  const actual = await importOriginal<typeof import("@bridge/commands")>();
  return {
    ...actual,
    readFile: vi.fn(async (p: string) => `text:${p}`),
    readFileBase64: vi.fn(async (p: string) => `b64:${p}`),
    recentsAdd: vi.fn(async () => []),
    stat: vi.fn(async (p: string) => ({ path: p, isFile: true, isDir: false, size: 1, mtime: "" })),
  };
});

import { readFile, readFileBase64, recentsAdd, pickMode } from "@bridge/commands";
import { useDocs } from "@store/documents";
import { openPath, findOpenDoc } from "./openDocument";

const mockedReadFile = vi.mocked(readFile);
const mockedReadBase64 = vi.mocked(readFileBase64);
const mockedRecentsAdd = vi.mocked(recentsAdd);

beforeEach(() => {
  useDocs.setState({ docs: {}, order: [], active: null, history: {} });
  vi.clearAllMocks();
});

const doc = (id: string) => useDocs.getState().docs[id];

describe("openPath", () => {
  it("reads a markdown file as text", async () => {
    const { id, mode } = await openPath("/notes.md");
    expect(mode).toBe("markdown");
    expect(mockedReadFile).toHaveBeenCalledWith("/notes.md");
    expect(mockedReadBase64).not.toHaveBeenCalled();
    expect(doc(id).binary).toBe(false);
    expect(doc(id).raw).toBe("text:/notes.md");
  });

  it("reads a PNG as base64 and opens the viewer", async () => {
    const { id, mode } = await openPath("/pic.PNG");
    expect(mode).toBe("image");
    expect(mockedReadBase64).toHaveBeenCalledWith("/pic.PNG");
    expect(mockedReadFile).not.toHaveBeenCalled();
    expect(doc(id).binary).toBe(true);
    expect(doc(id).raw).toBe("b64:/pic.PNG");
  });

  it("reads a PDF as base64 and opens the reader", async () => {
    const { id, mode } = await openPath("/report.pdf");
    expect(mode).toBe("pdf");
    expect(mockedReadBase64).toHaveBeenCalledWith("/report.pdf");
    expect(doc(id).binary).toBe(true);
  });

  it("opens a .sparkanim scene as text", async () => {
    const { id, mode } = await openPath("/intro.sparkanim");
    expect(mode).toBe("animation");
    expect(mockedReadFile).toHaveBeenCalledWith("/intro.sparkanim");
    expect(doc(id).binary).toBe(false);
  });

  it("opens video and audio without reading their bytes", async () => {
    const v = await openPath("/films/Clip.MKV");
    const a = await openPath("/music/song.flac");
    expect(v.mode).toBe("video");
    expect(a.mode).toBe("audio");
    expect(mockedReadBase64).not.toHaveBeenCalled();
    expect(mockedReadFile).not.toHaveBeenCalled();
    expect(doc(v.id).raw).toBe("");
    expect(doc(v.id).binary).toBe(true);
  });

  it("rejects a missing media file instead of opening an empty player", async () => {
    const { stat } = await import("@bridge/commands");
    vi.mocked(stat).mockRejectedValueOnce({ kind: "NotFound", path: "/gone.mp4" });
    await expect(openPath("/gone.mp4")).rejects.toMatchObject({ kind: "NotFound" });
    expect(useDocs.getState().order).toHaveLength(0);
  });

  it("keeps .ts on the code surface, not the video player", async () => {
    const { mode } = await openPath("/src/app.ts");
    expect(mode).toBe("code");
  });

  it("keeps SVG on the vector surface rather than the raster one", async () => {
    const { mode } = await openPath("/logo.svg");
    expect(mode).toBe("svg");
    expect(mockedReadFile).toHaveBeenCalledWith("/logo.svg");
  });

  it("names the tab after the file and records it in recents", async () => {
    const { id } = await openPath("/a/b/photo.jpeg");
    expect(doc(id).name).toBe("photo.jpeg");
    expect(doc(id).path).toBe("/a/b/photo.jpeg");
    expect(mockedRecentsAdd).toHaveBeenCalledWith("/a/b/photo.jpeg");
  });

  it("still opens the tab when the recents write fails", async () => {
    mockedRecentsAdd.mockRejectedValueOnce(new Error("no store"));
    const { id } = await openPath("/x.md");
    expect(doc(id)).toBeDefined();
  });

  it("propagates a read failure instead of opening an empty tab", async () => {
    mockedReadFile.mockRejectedValueOnce({ kind: "NotFound", path: "/gone.md" });
    await expect(openPath("/gone.md")).rejects.toMatchObject({ kind: "NotFound" });
    expect(useDocs.getState().order).toHaveLength(0);
  });
});

describe("openPath — names that say too little", () => {
  const binary = (p: string) => mockedReadFile.mockImplementationOnce(async () => { throw { kind: "NotUtf8", path: p }; });
  it("opens as text what is text, as artwork in PostScript", async () => {
    for (const p of ["/logo.eps", "/scan.hdr", "/roads.mid", "/export.xls", "/scene.usd"]) {
      const { id, mode } = await openPath(p);
      expect(mode).toBe("code");
      expect(doc(id)).toMatchObject({ raw: `text:${p}`, binary: false });
    }
    expect(mockedReadBase64).not.toHaveBeenCalled();
  });
  it("opens the rest by its name", async () => {
    for (const [p, as] of [["/logo.eps", "image"], ["/sky.hdr", "image"], ["/tune.mid", "audio"], ["/old.doc", "docx"], ["/ship.usd", "model"], ["/art.ai", "pdf"]]) {
      binary(p);
      expect((await openPath(p)).mode).toBe(as);
    }
    // These can be made of plain letters.
    mockedReadFile.mockResolvedValueOnce("%PDF-1.4 …");
    expect((await openPath("/plain.ai")).mode).toBe("pdf");
    mockedReadFile.mockResolvedValueOnce("#?RADIANCE\n…");
    expect((await openPath("/plain.hdr")).mode).toBe("image");
  });
  it("still says that a file is gone", async () => {
    binary("/gone.eps");
    mockedReadBase64.mockRejectedValueOnce({ kind: "NotFound", path: "/gone.eps" });
    await expect(openPath("/gone.eps")).rejects.toMatchObject({ kind: "NotFound" });
  });
});

describe("openPath — one tab per file", () => {
  it("focuses the open tab instead of reading the file into a second one", async () => {
    const first = await openPath("/notes.md");
    await openPath("/other.md");
    mockedReadFile.mockClear();
    const again = await openPath("/notes.md");
    expect(again.id).toBe(first.id);
    expect(useDocs.getState().order).toHaveLength(2);
    expect(useDocs.getState().active).toBe(first.id);
    expect(mockedReadFile).not.toHaveBeenCalled();
    expect(findOpenDoc("/other.md")).not.toBeNull();
    expect(findOpenDoc("/nope.md")).toBeNull();
  });
});

describe("pickMode", () => {
  it("opens JSON as code: rich text cannot show it and wrote HTML over it", () => {
    expect(pickMode("/a/package.json")).toBe("code");
    expect(pickMode("/a/scene.anim.json")).toBe("animation");
    expect(pickMode("/a/notes.md")).toBe("markdown");
  });
});

describe("openPath — racing opens", () => {
  it("two opens of one file at once give one tab, not two buffers", async () => {
    const [a, b] = await Promise.all([openPath("/notes.md"), openPath("/notes.md")]);
    expect(a.id).toBe(b.id);
    expect(useDocs.getState().order).toEqual([a.id]);
  });

  it("a file asked for in one project lands there even after switching away", async () => {
    useDocs.setState({ project: "/one", parked: {} });
    const pending = openPath("/one/slow.md");
    useDocs.getState().enterProject("/two");
    const { id } = await pending;
    expect(useDocs.getState().order).toEqual([]);
    expect(useDocs.getState().parked["/one"]).toEqual({ order: [id], active: id });
  });
});
