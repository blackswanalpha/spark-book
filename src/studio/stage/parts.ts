/* ============================================================
   sparkBook · src/studio/stage/parts.ts
   The files a 3D model is made of besides its own: shapes, materials and
   pictures that stand beside it.
   ============================================================ */
import { extname, readFile, stat } from "@bridge/commands";

const folderOf = (path: string) => path.slice(0, path.length - (path.split(/[\\/]/).pop()?.length ?? 0));
const outside = (name: string) => /^(data:|blob:|https?:)/i.test(name);

/** Where a file is that `model` calls `name`. */
export function fileOf(model: string, name: string): string {
  let file = name;
  try { file = decodeURIComponent(name); } catch { /* a percent sign of its own */ }
  file = file.replace(/\\/g, "/").replace(/^\.\//, "");
  return /^(\/|[a-z]:)/i.test(file) ? file : folderOf(model) + file;
}

export function namesInGltf(json: { buffers?: { uri?: string }[]; images?: { uri?: string }[] }): string[] {
  return [...(json.buffers ?? []), ...(json.images ?? [])].flatMap((x) => (x.uri && !outside(x.uri) ? [x.uri] : []));
}
export const libOfObj = (obj: string) => /^mtllib\s+(.+)$/m.exec(obj)?.[1].trim() ?? null;
export const mapsInMtl = (mtl: string) =>
  [...mtl.matchAll(/^\s*(?:map_\w+|bump|norm|disp)\s+(.+)$/gim)].map((m) => m[1].trim().split(/\s+/).pop()!);

/** Those of Collada. A texture's own init_from is a name inside the file. */
export const mapsInDae = (dae: string) =>
  [...dae.matchAll(/<image\b[^>]*>[\s\S]*?<init_from>(?:\s*<ref>)?([^<]+)</g)].map((m) => m[1].trim()).filter((n) => !outside(n));

const known = new Map<string, { mtime: string; parts: string[] }>();

/** All of them for `model`, as paths. A model in one file has none. */
export async function partsOf(model: string): Promise<string[]> {
  if (!/\.(gltf|obj|dae)$/i.test(model)) return [];
  const mtime = await stat(model).then((s) => s.mtime, () => "");
  const was = known.get(model);
  if (was && was.mtime === mtime) return was.parts;
  // An OBJ is long, and has to be read whole for one line.
  const parts = await read(model);
  known.set(model, { mtime, parts });
  return parts;
}

async function read(model: string): Promise<string[]> {
  try {
    if (extname(model) === "gltf") return namesInGltf(JSON.parse(await readFile(model))).map((n) => fileOf(model, n));
    if (extname(model) === "dae") return mapsInDae(await readFile(model)).map((n) => fileOf(model, n));
    const lib = libOfObj(await readFile(model));
    if (!lib) return [];
    const mtl = fileOf(model, lib);
    return [mtl, ...mapsInMtl(await readFile(mtl)).map((n) => fileOf(model, n))];
  } catch {
    return [];
  }
}
