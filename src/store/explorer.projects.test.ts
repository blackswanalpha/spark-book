/* One tree per open project. No bridge mock: outside Tauri the bridge
   serves its in-memory filesystem, as in explorer.test.ts. */
import { describe, it, expect, beforeEach } from "vitest";
import { useExplorer, sliceOf } from "./explorer";

const e = () => useExplorer.getState();
const saved = (root: string | null, expanded: string[] = []) => ({
  root, expanded, showHidden: false, selectedPath: null,
});
const settle = () => new Promise((r) => setTimeout(r, 20));

beforeEach(async () => {
  await e().setRoot(null);
  useExplorer.setState({ project: "/docs", parked: {}, showHidden: false, clipboard: null });
});

describe("switching projects", () => {
  it("brings back the tree as it was left, without a spinner", async () => {
    await e().setRoot("/docs");
    await e().setExpanded("/docs/audits", true);
    e().setSelected("/docs/README.md");
    e().setFilter("read");

    e().enterProject("/demo", saved("/demo"));
    expect(e().root).toBe("/demo");
    expect(e().filter).toBe("");
    await settle();
    expect(e().children.get("/demo")?.length).toBeGreaterThan(0);

    e().enterProject("/docs");
    // Listings are already there: nothing to wait for.
    expect(e().children.has("/docs")).toBe(true);
    expect(e().loading.size).toBe(0);
    expect(e()).toMatchObject({ root: "/docs", selectedPath: "/docs/README.md", filter: "read", historyIndex: 0 });
    expect([...e().expanded].sort()).toEqual(["/docs", "/docs/audits"]);
  });

  it("starts a project from its snapshot", async () => {
    e().enterProject("/docs2", { ...saved("/docs", ["/docs", "/docs/audits"]), showHidden: true, selectedPath: "/docs/README.md" });
    expect(e()).toMatchObject({ root: "/docs", showHidden: true, selectedPath: "/docs/README.md" });
    await settle();
    expect(e().children.has("/docs/audits")).toBe(true);
  });

  it("a listing that lands after a switch goes nowhere", async () => {
    const slow = e().setRoot("/docs");
    e().enterProject("/demo", saved("/demo"));
    await slow;
    await settle();
    expect(e().children.has("/docs")).toBe(false);
    expect(sliceOf(e(), "/docs")?.root).toBe("/docs");
  });

  it("a project with no folder has an empty tree and can paste from another", async () => {
    await e().setRoot("/docs");
    e().setClipboard({ op: "copy", path: "/docs/README.md" });
    e().enterProject("(no folder)", saved(null));
    expect(e()).toMatchObject({ root: null, explicitRoot: false, history: [] });
    expect(e().children.size).toBe(0);
    expect(e().clipboard?.path).toBe("/docs/README.md");
  });

  it("dropProject forgets a parked tree", async () => {
    await e().setRoot("/docs");
    e().enterProject("/demo", saved("/demo"));
    e().dropProject("/docs");
    expect(sliceOf(e(), "/docs")).toBeNull();
  });
});

describe("moving a listed folder", () => {
  const seed = () => {
    const file = { name: "a.ts", path: "/docs/src/a.ts", isDir: false, isFile: true };
    const dir = { name: "src", path: "/docs/src", isDir: true, isFile: false };
    useExplorer.setState({
      root: "/docs",
      expanded: new Set(["/docs", "/docs/src"]),
      children: new Map([["/docs", [dir]], ["/docs/src", [file]]]),
      clipboard: { op: "copy", path: "/docs/src/a.ts" },
    });
  };

  it("rename points the listed children at the new path", async () => {
    seed();
    expect((await e().renamePath("/docs/src", "lib")).ok).toBe(true);
    expect(e().children.get("/docs/lib")?.map((n) => n.path)).toEqual(["/docs/lib/a.ts"]);
    expect(e().clipboard?.path).toBe("/docs/lib/a.ts");
  });

  it("so does a move", async () => {
    seed();
    expect((await e().moveTo("/docs/src", "/docs/audits/src")).ok).toBe(true);
    expect(e().children.get("/docs/audits/src")?.map((n) => n.path)).toEqual(["/docs/audits/src/a.ts"]);
    expect(e().clipboard?.path).toBe("/docs/audits/src/a.ts");
  });
});

describe("beginCreate", () => {
  it("opens every folder above the target and clears a filter that would hide it", () => {
    useExplorer.setState({ root: "/docs", expanded: new Set(["/docs"]), filter: "zzz" });
    e().beginCreate("file", "/docs/a/b");
    expect([...e().expanded].sort()).toEqual(["/docs", "/docs/a", "/docs/a/b"]);
    expect(e().filter).toBe("");
  });
});
