import * as THREE from "three";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { strToU8, zipSync } from "three/examples/jsm/libs/fflate.module.js";

const disk = vi.hoisted(() => ({ files: {} as Record<string, Uint8Array> }));
vi.mock("@bridge/commands", async (real) => ({
  ...(await real<object>()),
  readFileBase64: async (path: string) => {
    if (!(path in disk.files)) throw { kind: "NotFound" };
    return btoa(String.fromCharCode(...disk.files[path]));
  },
}));

import { NotShown } from "@lib/notShown";
import { loadModel } from "./model";

const USDA = `#usda 1.0
def Mesh "Tri" {
    int[] faceVertexCounts = [3]
    int[] faceVertexIndices = [0, 1, 2]
    point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
}`;
const DAE = `<?xml version="1.0"?><COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
<asset><unit name="meter" meter="1"/><up_axis>Y_UP</up_axis></asset>
<library_images><image id="oak"><init_from>oak.png</init_from></image></library_images>
<library_geometries><geometry id="g"><mesh>
<source id="p"><float_array id="pa" count="9">0 0 0 1 0 0 0 1 0</float_array><technique_common><accessor source="#pa" count="3" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>
<vertices id="v"><input semantic="POSITION" source="#p"/></vertices>
<triangles count="1"><input semantic="VERTEX" source="#v" offset="0"/><p>0 1 2</p></triangles>
</mesh></geometry></library_geometries>
<library_visual_scenes><visual_scene id="s"><node id="n"><instance_geometry url="#g"/></node></visual_scene></library_visual_scenes>
<scene><instance_visual_scene url="#s"/></scene></COLLADA>`;
const PRINT = zipSync({
  "_rels/.rels": strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
  "3D/3dmodel.model": strToU8('<?xml version="1.0"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources><build><item objectid="1"/></build></model>'),
});

describe("a model", () => {
  beforeEach(() => {
    disk.files = { "/a.usda": strToU8(USDA), "/a.usd": strToU8(USDA), "/a.dae": strToU8(DAE), "/a.3mf": PRINT, "/a.usdz": zipSync({ "a.usda": strToU8(USDA) }), "/a.blend": strToU8("BLENDER"), "/bad.usdc": strToU8("no"), "/bad.glb": strToU8("glTFxxxx") };
  });
  it.each(["/a.usda", "/a.usd", "/a.usdz", "/a.dae", "/a.3mf"])("is read from %s", async (path) => {
    const model = await loadModel(path);
    expect([model.meshes.length, model.triangles]).toEqual([1, 1]);
    // What it names and is not there is said.
    expect(model.missing).toEqual(path === "/a.dae" ? ["oak.png"] : []);
  });
  it("stands up a print, in clay where it has no colour", async () => {
    const { object, meshes } = await loadModel("/a.3mf");
    object.updateMatrixWorld(true);
    // Its depth of nothing was its height.
    expect(new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3()).toArray().map((n) => +n.toFixed(3))).toEqual([1, 0, 1]);
    expect((meshes[0].material as THREE.MeshStandardMaterial).color.getHex()).not.toBe(0xffffff);
  });
  it("shades a scene that has one normal for a face", async () => {
    disk.files["/flat.usda"] = strToU8(`#usda 1.0
def Mesh "Two" {
    int[] faceVertexCounts = [3, 3]
    int[] faceVertexIndices = [0, 1, 2, 0, 2, 3]
    normal3f[] normals = [(0, 0, 1), (0, 0, 1)] (
        interpolation = "uniform"
    )
    point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)]
}`);
    const normals = (await loadModel("/flat.usda")).meshes[0].geometry.getAttribute("normal");
    expect(normals.count).toBe(6);
    for (let i = 0; i < 6; i++) expect([normals.getX(i) + 0, normals.getY(i) + 0, normals.getZ(i)]).toEqual([0, 0, 1]);
  });
  it("says in its own words what is wrong, and what would help", async () => {
    const why = (path: string) => loadModel(path).then(() => null, (e: unknown) => e as NotShown);
    expect(await why("/a.blend")).toMatchObject({ message: "This is a Blender project, which only Blender can draw.", into: "a GLB" });
    for (const path of ["/bad.usdc", "/bad.glb"]) {
      const e = await why(path);
      expect(e).toBeInstanceOf(NotShown);
      expect(e!.message).not.toMatch(/THREE|undefined|DataView/);
    }
    // Not the format's fault.
    expect(await why("/gone.glb")).not.toBeInstanceOf(NotShown);
  });
});
