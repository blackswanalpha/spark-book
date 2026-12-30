/* ============================================================
   sparkBook · src/studio/stage/ModelView.tsx
   A 3D model to turn and look at. While the user points, a click names
   the part under it for the agent.
   ============================================================ */
import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { hostErrorMessage } from "@bridge/checkpoint";
import type { Take } from "@bridge/library";
import { useDocs } from "@store/documents";
import { Button } from "@ui/Button";
import { DropdownContent, DropdownRoot, DropdownTrigger } from "@ui/Dropdown";
import { Icon } from "@ui/Icon";
import { AskForButton } from "@editor/shared/AskFor";
import { NotShown } from "@lib/notShown";
import { focusBox } from "../focus";
import { useMarks } from "../marks";
import { nameOf } from "../kinds";
import { partAt } from "../takes";
import { frame, loadModel, makeRenderer, makeScene, partName, type Model } from "./model";
import { madeOf, useVersion } from "./version";
import "./ModelView.css";

interface Live {
  model: Model;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  draw: () => void;
  mixer: THREE.AnimationMixer | null;
  reset: () => void;
  setLines: (on: boolean) => void;
}

/** Where each model was looked at from, for when it is read again. */
const views = new Map<string, { at: THREE.Vector3; to: THREE.Vector3 }>();

/** A list longer than this helps nobody. */
const MOST_PARTS = 100;

interface Props {
  path: string;
  /** Beside another, without its own controls. */
  quiet?: boolean;
  /** `path` is this version of the model `of`, which its parts stand beside. */
  version?: { of: string; take: Take };
}

export function ModelView({ path, quiet = false, version: earlier }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef<Live | null>(null);
  const version = useVersion(path);
  const pointing = useMarks((s) => s.pointing) && !quiet;
  const [facts, setFacts] = useState<{ triangles: number; parts: number; clips: number; missing: string[] } | null>(null);
  const [error, setError] = useState<{ text: string; into?: string } | null>(null);
  const [turning, setTurning] = useState(false);
  const [lines, setLines] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [under, setUnder] = useState<string | null>(null);

  useEffect(() => {
    const el = host.current!;
    let gone = false;
    let undo = () => {};
    setError(null);
    const of = earlier?.of ?? path;
    const take = earlier?.take;
    loadModel(path, { home: of, partAt: async (p) => (take && (await partAt(p, take))?.path) || p }).then((model) => {
      if (gone) { model.dispose(); return; }
      madeOf(path, model.parts);
      let renderer: THREE.WebGLRenderer;
      try { renderer = makeRenderer(); } catch {
        model.dispose();
        setError({ text: "This computer's web engine has no 3D graphics (WebGL) to draw it with." });
        return;
      }
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
      renderer.domElement.setAttribute("role", "img");
      renderer.domElement.setAttribute("aria-label", `3D model ${nameOf(path)}`);
      el.append(renderer.domElement);
      const { scene, free } = makeScene(renderer, model);
      const camera = new THREE.PerspectiveCamera(32, 1);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.12;
      let due = 0;
      const mixer = model.clips.length ? new THREE.AnimationMixer(model.object) : null;
      const timer = new THREE.Clock();
      const run = () => {
        due = 0;
        const dt = timer.getDelta();
        const at = live.current;
        if (mixer && el.dataset.playing) mixer.update(dt);
        // Drawn only while something moves.
        const moved = controls.update(dt);
        renderer.render(scene, camera);
        if (at && (moved || controls.autoRotate || el.dataset.playing)) draw();
      };
      const draw = () => { due ||= requestAnimationFrame(run); };
      const reset = () => { controls.target.copy(frame(camera, model)); controls.update(); draw(); };
      const fit = () => {
        const { clientWidth: w, clientHeight: h } = el;
        if (!w || !h) return;
        renderer.setSize(w, h);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        draw();
      };
      camera.aspect = (el.clientWidth || 1) / (el.clientHeight || 1);
      reset();
      const known = views.get(path);
      if (known) { camera.position.copy(known.at); controls.target.copy(known.to); controls.update(); }
      fit();
      controls.addEventListener("change", draw);
      const seen = new ResizeObserver(fit);
      seen.observe(el);
      live.current = {
        model, camera, controls, draw, mixer, reset,
        setLines: (on) => {
          for (const m of model.meshes) for (const mat of [m.material].flat()) (mat as THREE.MeshStandardMaterial).wireframe = on;
          draw();
        },
      };
      setFacts({ triangles: model.triangles, parts: model.meshes.length, clips: model.clips.length, missing: model.missing });
      // Pictures on the model arrive a little after it.
      const late = [120, 500, 1500].map((ms) => setTimeout(draw, ms));
      undo = () => {
        views.set(path, { at: camera.position.clone(), to: controls.target.clone() });
        live.current = null;
        late.forEach(clearTimeout);
        cancelAnimationFrame(due);
        seen.disconnect();
        controls.dispose();
        free();
        model.dispose();
        renderer.dispose();
        renderer.forceContextLoss();
        renderer.domElement.remove();
      };
    }, (e) => { if (!gone) { setFacts(null); setError({ text: hostErrorMessage(e), into: e instanceof NotShown ? e.into : undefined }); } });
    return () => { gone = true; undo(); };
  }, [path, version, earlier?.of, earlier?.take]);

  useEffect(() => {
    const at = live.current;
    if (!at) return;
    at.controls.autoRotate = turning;
    at.controls.autoRotateSpeed = 2.4;
    at.draw();
  }, [turning, facts]);
  useEffect(() => live.current?.setLines(lines), [lines, facts]);
  useEffect(() => {
    const at = live.current;
    if (!at?.mixer) return;
    if (playing) { at.mixer.stopAllAction(); at.mixer.clipAction(at.model.clips[0]).play(); }
    if (playing) host.current!.dataset.playing = "1"; else delete host.current!.dataset.playing;
    at.draw();
  }, [playing, facts]);

  /* ---------- Pointing at a part ---------- */
  const choose = useCallback((mesh: THREE.Mesh) => {
    const { name, say } = partName(mesh, live.current!.model);
    useMarks.getState().add({ path, label: name, say, part: true });
  }, [path]);
  useEffect(() => {
    const at = live.current;
    const el = host.current;
    if (!pointing || !at || !el) return;
    const ray = new THREE.Raycaster();
    const outline = new THREE.BoxHelper(at.model.object, 0xffffff);
    outline.material.color.set(getComputedStyle(el).getPropertyValue("--accent").trim() || "#7c5cff");
    outline.material.depthTest = false;
    outline.visible = false;
    at.model.object.parent?.add(outline);
    const hit = (e: PointerEvent) => {
      const box = el.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2), at.camera);
      return ray.intersectObjects(at.model.meshes, false)[0]?.object as THREE.Mesh | undefined;
    };
    const onMove = (e: PointerEvent) => {
      const mesh = hit(e);
      outline.visible = Boolean(mesh);
      if (mesh) outline.setFromObject(mesh);
      setUnder(mesh ? partName(mesh, at.model).name : null);
      at.draw();
    };
    let from: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => { from = { x: e.clientX, y: e.clientY }; };
    const onUp = (e: PointerEvent) => {
      // A drag turns the model. It does not choose a part.
      if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 4) return;
      const mesh = hit(e);
      if (!mesh) return;
      choose(mesh);
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerdown", onDown, true);
    el.addEventListener("pointerup", onUp, true);
    return () => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerdown", onDown, true);
      el.removeEventListener("pointerup", onUp, true);
      outline.removeFromParent();
      outline.dispose();
      setUnder(null);
      at.draw();
    };
  }, [pointing, choose, facts]);

  /** Turn it with the arrows, as a drag does. */
  const onKeyDown = (e: React.KeyboardEvent) => {
    const at = live.current;
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!at || !by || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const { camera, controls } = at;
    const place = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    place.theta += by[0] * 0.15;
    place.phi += by[1] * 0.12;
    camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(place.makeSafe()));
    controls.update();
    at.draw();
  };

  return (
    <div className="model" data-pointing={pointing || undefined}>
      <div className="model__view" ref={host} tabIndex={quiet ? undefined : 0} data-takes-keys={quiet ? undefined : ""} aria-label={quiet ? undefined : `3D model ${nameOf(path)}`} role="group" onKeyDown={onKeyDown} />
      {error && <div className="model__error" role="alert"><p>{error.text}</p>{error.into && <AskForButton what={error.into} />}</div>}
      {!facts && !error && <p className="model__wait">Opening {nameOf(path)}…</p>}
      {under && <p className="model__under">{under}</p>}
      {pointing && facts && !error && (
        <div className="point__say">
          <span role="status">Click the part you mean</span>
          <DropdownRoot>
            <DropdownTrigger>Choose from a list</DropdownTrigger>
            <DropdownContent
              entries={(live.current?.model.meshes ?? []).slice(0, MOST_PARTS).map((m, i) => ({ id: String(i), label: partName(m, live.current!.model).name }))}
              onSelect={(i) => choose(live.current!.model.meshes[Number(i)])}
            />
          </DropdownRoot>
          <button type="button" onClick={() => { useMarks.getState().setPointing(false); focusBox(); }}>Cancel</button>
        </div>
      )}
      {!quiet && facts && !error && (
        <div className="model__bar">
          <span className="model__facts">
            {facts.triangles.toLocaleString()} triangles, {facts.parts} part{facts.parts === 1 ? "" : "s"}
            {facts.missing.length > 0 && <em title={facts.missing.join("\n")}><Icon name="warning-circle" size={13} />{facts.missing.length} missing file{facts.missing.length === 1 ? "" : "s"}</em>}
          </span>
          {facts.clips > 0 && <Button size="sm" variant="ghost" icon={playing ? "pause" : "play"} onClick={() => setPlaying(!playing)}>{playing ? "Pause" : "Play"}</Button>}
          <Button size="sm" variant={turning ? "secondary" : "ghost"} icon="refresh" aria-pressed={turning} onClick={() => setTurning(!turning)}>Turntable</Button>
          <Button size="sm" variant={lines ? "secondary" : "ghost"} icon="grid" aria-pressed={lines} onClick={() => setLines(!lines)}>Wireframe</Button>
          <Button size="sm" variant="ghost" onClick={() => live.current?.reset()}>Reset view</Button>
        </div>
      )}
    </div>
  );
}

/** As the surface of an open file. */
export function ModelSurface({ docId }: { docId: string }) {
  const path = useDocs((s) => s.docs[docId]?.path);
  return path ? <ModelView path={path} /> : null;
}
