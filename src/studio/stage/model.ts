/* ============================================================
   sparkBook · src/studio/stage/model.ts
   Reads a 3D model and draws it. Loaded only when there is one to show.
   ============================================================ */
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MTLLoader } from "three/examples/jsm/loaders/MTLLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import { ColladaLoader } from "three/examples/jsm/loaders/ColladaLoader.js";
import { ThreeMFLoader } from "three/examples/jsm/loaders/3MFLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { USDLoader } from "three/examples/jsm/loaders/USDLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { extname, imageMime, readFileBase64 } from "@bridge/commands";
import { base64ToBytes, base64ToObjectUrl } from "@lib/binary";
import { NotShown } from "@lib/notShown";
import { fileOf, libOfObj, mapsInDae, mapsInMtl, namesInGltf } from "./parts";

export interface Model {
  object: THREE.Object3D;
  clips: THREE.AnimationClip[];
  meshes: THREE.Mesh[];
  triangles: number;
  /** Files it names that could not be read. */
  missing: string[];
  /** Files it is made of besides its own. */
  parts: string[];
  dispose: () => void;
}

/** Where the parts of a model are read. Those of an earlier version are kept
    elsewhere. */
export interface Source { /** The model that its parts stand beside. */ home: string; partAt: (part: string) => Promise<string> }

/** The files a model names, read through the host, for loaders that would
    fetch them from the web. */
async function beside({ home, partAt }: Source, names: string[]) {
  const urls = new Map<string, string>();
  const missing: string[] = [];
  const parts: string[] = [];
  await Promise.all([...new Set(names)].map(async (name) => {
    if (/^(data:|blob:|https?:)/i.test(name)) return;
    const file = fileOf(home, name);
    parts.push(file);
    try {
      urls.set(name, base64ToObjectUrl(await readFileBase64(await partAt(file)), /\.bin$/i.test(file) ? "application/octet-stream" : imageMime(file)));
    } catch { missing.push(name); }
  }));
  const manager = new THREE.LoadingManager();
  // Only what was read above: a model does not get to call out to the web.
  manager.setURLModifier((url) => (/^(data:|blob:)/i.test(url) ? url : urls.get(url) ?? "data:,"));
  return { manager, missing, parts, free: () => urls.forEach((u) => URL.revokeObjectURL(u)) };
}

const plain = (color = 0xb9bcc6) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05 });

function solid(geometry: THREE.BufferGeometry): THREE.Mesh {
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  const material = plain();
  if (geometry.getAttribute("color")) { material.vertexColors = true; material.color.set(0xffffff); }
  return new THREE.Mesh(geometry, material);
}

/** Printers have Z as up. */
function standing<T extends THREE.Object3D>(object: T): T {
  object.rotation.x = -Math.PI / 2;
  return object;
}

/** One with a normal for each face, as Blender writes flat shading to USD, is
    read as if they were for corners. Most then have none, and it looks torn. */
function mend(mesh: THREE.Mesh): void {
  const was = mesh.geometry as THREE.BufferGeometry;
  const normals = was.getAttribute("normal");
  if (!normals || Array.from({ length: normals.count }, (_, i) => normals.getX(i)).every(Number.isFinite)) return;
  const flat = was.index ? was.toNonIndexed() : was;
  flat.deleteAttribute("normal");
  flat.computeVertexNormals();
  mesh.geometry = flat;
  if (flat !== was) was.dispose();
}

/** The names an FBX has for its pictures come out only as it is read. */
async function parseFbx(buffer: ArrayBuffer, from: Source) {
  const read = (seen: (url: string) => void, find: (url: string) => string) => {
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => { seen(url); return /^(data:|blob:)/i.test(url) ? url : find(url); });
    return new FBXLoader(manager).parse(buffer, "");
  };
  const names = new Set<string>();
  // Pictures inside the file get addresses that nothing else lets go of.
  const made = new Set<string>();
  const note = (url: string) => void (/^blob:/i.test(url) ? made.add(url) : /^data:/i.test(url) || names.add(url));
  let object = read(note, () => "data:,");
  // Most name the picture by a path on the computer it was made on.
  const files = await beside(from, [...names].map((n) => n.split(/[\\/]/).pop()!));
  if (files.parts.length > files.missing.length) object = read(note, (url) => files.manager.resolveURL(url.split(/[\\/]/).pop()!));
  return { object, ...files, free: () => { files.free(); made.forEach((u) => URL.revokeObjectURL(u)); } };
}

async function parse(path: string, bytes: Uint8Array, from: Source) {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const text = () => new TextDecoder().decode(bytes);
  const none = { clips: [] as THREE.AnimationClip[], missing: [] as string[], parts: [] as string[], free: () => {} };
  switch (extname(path)) {
    case "glb":
    case "gltf": {
      const json = extname(path) === "gltf" ? JSON.parse(text()) as { buffers?: { uri?: string }[]; images?: { uri?: string }[] } : null;
      const { manager, missing, parts, free } = await beside(from, json ? namesInGltf(json) : []);
      if (json?.buffers?.some((b) => b.uri && missing.includes(b.uri))) {
        free();
        throw new NotShown(`The shapes of this model are in ${missing.join(", ")}, which is not beside it.`);
      }
      const gltf = await new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder).parseAsync(json ? text() : buffer, "");
      return { object: gltf.scene as THREE.Object3D, clips: gltf.animations, missing, parts, free };
    }
    case "obj": {
      const source = text();
      const lib = libOfObj(source);
      const loader = new OBJLoader();
      let missing: string[] = [];
      let parts: string[] = [];
      let free = () => {};
      let coloured = false;
      if (lib) {
        parts = [fileOf(from.home, lib)];
        try {
          const mtl = new TextDecoder().decode(base64ToBytes(await readFileBase64(await from.partAt(parts[0]))));
          const files = await beside(from, mapsInMtl(mtl));
          ({ missing, free } = files);
          parts = [...parts, ...files.parts];
          const materials = new MTLLoader(files.manager).parse(mtl, "");
          materials.preload();
          loader.setMaterials(materials);
          coloured = true;
        } catch { missing = [lib]; }
      }
      const object = loader.parse(source);
      if (!coloured) object.traverse((o) => { if (o instanceof THREE.Mesh) o.material = plain(); });
      return { ...none, object: object as THREE.Object3D, missing, parts, free };
    }
    case "stl": return { ...none, object: standing(solid(new STLLoader().parse(buffer))) as THREE.Object3D };
    case "ply": return { ...none, object: solid(new PLYLoader().parse(buffer)) as THREE.Object3D };
    case "fbx": {
      const { object, missing, parts, free } = await parseFbx(buffer, from);
      return { object: object as THREE.Object3D, clips: object.animations, missing, parts, free };
    }
    case "3mf": {
      const object = standing(new ThreeMFLoader((await beside(from, [])).manager).parse(buffer));
      object.traverse((o) => {
        if (o instanceof THREE.Mesh && (o.material as THREE.Material).name === THREE.Loader.DEFAULT_MATERIAL_NAME) { o.material = plain(); o.material.flatShading = true; }
      });
      return { ...none, object: object as THREE.Object3D };
    }
    case "dae": {
      const source = text();
      const { manager, missing, parts, free } = await beside(from, mapsInDae(source));
      const scene = new ColladaLoader(manager).parse(source, "")?.scene;
      if (!scene) { free(); throw new Error("no scene"); }
      return { ...none, object: scene as THREE.Object3D, missing, parts, free };
    }
    case "usd":
    case "usda":
    case "usdc":
    case "usdz": return { ...none, object: new USDLoader((await beside(from, [])).manager).parse(buffer) as THREE.Object3D };
    case "blend": throw new NotShown("This is a Blender project, which only Blender can draw.", "a GLB");
    default: throw new Error("no 3D format");
  }
}

export async function loadModel(path: string, from: Source = { home: path, partAt: async (p) => p }): Promise<Model> {
  const bytes = base64ToBytes(await readFileBase64(path));
  let read;
  try {
    read = await parse(path, bytes, from);
  } catch (e) {
    if (e instanceof NotShown) throw e;
    const why = e instanceof Error ? e.message : String(e);
    throw /draco/i.test(why)
      ? new NotShown("This model is packed with Draco, which sparkBook cannot unpack.", "a GLB without Draco compression")
      // What a library says is for its makers.
      : new NotShown("This model is damaged, or of a kind that sparkBook cannot read.", "a GLB");
  }
  const { object, clips, missing, parts, free } = read;
  const meshes: THREE.Mesh[] = [];
  let triangles = 0;
  object.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    mend(o);
    meshes.push(o);
    const g = o.geometry as THREE.BufferGeometry;
    triangles += (g.index?.count ?? g.getAttribute("position")?.count ?? 0) / 3;
  });
  if (!meshes.length) { free(); throw new NotShown("There is nothing in this model that can be drawn.", "a GLB"); }
  return {
    object, clips, meshes, missing, parts,
    triangles: Math.round(triangles),
    dispose: () => {
      free();
      for (const m of meshes) {
        m.geometry.dispose();
        for (const mat of [m.material].flat()) {
          for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
          mat.dispose();
        }
      }
    },
  };
}

/** What a part is called, for the user and for an agent. */
export function partName(mesh: THREE.Mesh, model: Model): { name: string; say: string } {
  const at = model.meshes.indexOf(mesh) + 1;
  const material = [mesh.material].flat()[0]?.name;
  const named = mesh.name || (mesh.parent && mesh.parent !== model.object ? mesh.parent.name : "");
  const name = named || material || `Part ${at}`;
  return { name, say: `the part "${name}" (mesh ${at} of ${model.meshes.length}${material ? `, material "${material}"` : ""})` };
}

/* ---------- Drawing ---------- */

export function makeRenderer(): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  // Keeps the colours of the materials.
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.setClearColor(0, 0);
  return renderer;
}

export function makeScene(renderer: THREE.WebGLRenderer, model: Model) {
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const light = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = light.texture;
  scene.environmentIntensity = 0.55;
  pmrem.dispose();
  const key = new THREE.DirectionalLight(0xffffff, 1.1);
  key.position.set(3, 5, 4);
  scene.add(key, model.object);
  return { scene, free: () => { light.dispose(); scene.remove(model.object); } };
}

/** Stand far enough off to see all of it. */
export function frame(camera: THREE.PerspectiveCamera, model: Model): THREE.Vector3 {
  const ball = new THREE.Box3().setFromObject(model.object).getBoundingSphere(new THREE.Sphere());
  const radius = ball.radius || 1;
  const fov = THREE.MathUtils.degToRad(camera.fov) * Math.min(1, camera.aspect);
  const away = (radius / Math.sin(fov / 2)) * 1.02;
  camera.near = radius / 100;
  camera.far = away + radius * 20;
  camera.position.copy(ball.center).add(new THREE.Vector3(0.75, 0.45, 1).normalize().multiplyScalar(away));
  camera.lookAt(ball.center);
  camera.updateProjectionMatrix();
  return ball.center;
}

let still: THREE.WebGLRenderer | null = null;
/** A picture of the model, for the library. One canvas draws them all: an
    engine allows only a few at a time. */
export async function modelStill(path: string, width: number, height: number): Promise<string> {
  const model = await loadModel(path);
  // Pictures on it are still being decoded when the loader is done.
  await new Promise((r) => setTimeout(r, 60));
  still ??= makeRenderer();
  still.setSize(width, height, false);
  const { scene, free } = makeScene(still, model);
  const camera = new THREE.PerspectiveCamera(32, width / height);
  frame(camera, model);
  still.render(scene, camera);
  const url = still.domElement.toDataURL("image/png");
  free();
  model.dispose();
  return url;
}
