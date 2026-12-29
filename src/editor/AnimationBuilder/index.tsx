/* ============================================================
   sparkBook · src/editor/AnimationBuilder/index.tsx
   Keyframe animation builder over a `.sparkanim` JSON scene.

   Shape of the thing:
   • The file is the scene. What is shown is parsed from `doc.raw`
     and every edit is patched into it, so undo/redo, dirty state
     and save come from the document store for free. What the file
     holds beyond that is not shown, and not touched.
   • A drag previews on top of the file and is written once, on
     release, so it is one step to undo.
   • The stage is SVG sampled at the playhead. Dragging a layer
     writes a keyframe when that property is animated and the base
     value when it is not, which is what "auto-key" means here.
   • Export writes a standalone HTML player with the same sampling
     maths inlined, so a share needs no runtime.
   ============================================================ */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDocs } from "@store/documents";
import { useKept } from "@editor/shared/kept";
import { Button } from "@ui/Button";
import { Icon } from "@ui/Icon";
import { Popover, PopoverContent, PopoverTrigger } from "@ui/Popover";
import { saveFileDialog, writeFile, openFileDialog, readFileBase64, imageMime } from "@bridge/commands";
import { dataUri } from "@lib/binary";
import {
  ANIM_PROPS, EASINGS, createLayer, exportHtml, isDrawn, layerKeyTimes, leftOut, moveKeyframe,
  parseScene, removeKeyframe, sampleLayer, sampleProp, setEasing,
  setKeyframe, snapToFrame, writeScene,
  type AnimLayer, type AnimProp, type AnimScene, type LayerKind, type SampledLayer,
} from "./model";
import { ColorField } from "../SvgEditor/ColorField";
import { NumberField } from "../SvgEditor/NumberField";
import { useGlide } from "../SvgEditor/motion";
import { useRoom } from "../SvgEditor/room";
import { useUndoKeys } from "../SvgEditor/undoKeys";
import "./AnimationBuilder.css";
import "../editor.css";

const LAYER_KINDS: Array<{ kind: LayerKind; label: string; icon: string }> = [
  { kind: "rect",    label: "Rectangle", icon: "tool-rect" },
  { kind: "ellipse", label: "Ellipse",   icon: "tool-ellipse" },
  { kind: "text",    label: "Text",      icon: "tool-text" },
  { kind: "image",   label: "Image",     icon: "mode-image" },
];

type Handle = "nw" | "ne" | "sw" | "se";

interface Drag {
  kind: "move" | Handle;
  startX: number; startY: number;
  base: SampledLayer;
}

/** A key held in the timeline. Without `prop` it stands for the keys of
    every property at that time. */
interface HeldKey { layerId: string; prop?: AnimProp; from: number; at: number }

/** The way a corner moves, for each eighth of a turn. */
const RESIZE = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"];

type Edit = (scene: AnimScene) => AnimScene;

export function AnimationBuilder({ docId }: { docId: string }) {
  const raw = useDocs((s) => s.docs[docId]?.raw);
  const file = useMemo(() => (raw === undefined ? null : parseScene(raw)), [raw]);
  if (raw === undefined) return null;
  return file ? <Builder docId={docId} raw={raw} file={file} /> : <Unreadable docId={docId} />;
}

function Unreadable({ docId }: { docId: string }) {
  return (
    <div className="anim anim--error" role="alert">
      <Icon name="alert" size={24} />
      <p>This file is not a readable animation, so there is nothing to show here. It has not been changed.</p>
      <Button size="sm" onClick={() => useDocs.getState().setMode(docId, "code")}>Open as code</Button>
    </div>
  );
}

function Builder({ docId, raw, file }: { docId: string; raw: string; file: AnimScene }) {
  const docName = useDocs((s) => s.docs[docId]?.name);
  const setRaw = useDocs((s) => s.setRaw);

  /** An edit that is still being dragged. */
  const [gesture, setGesture] = useState<Edit | null>(null);
  const scene = useMemo(() => (gesture ? gesture(file) : file), [file, gesture]);
  const [selectedId, setSelectedId] = useKept<string | null>(docId, "layer", file.layers[0]?.id ?? null);
  const [playhead, setTime] = useKept(docId, "time", 0);
  // The scene can have become shorter since.
  const time = Math.min(playhead, scene.duration);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useKept(docId, "loop", true);
  const [autoKey, setAutoKey] = useKept(docId, "auto-key", true);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [stageScale, setStageScale] = useState(1);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const stageWrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [held, setHeld] = useState<HeldKey | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTickRef = useRef(0);
  /** The scene in the file, kept current between renders so that two
      edits in one event build on each other. */
  const sceneRef = useRef(file);
  sceneRef.current = file;
  const rawRef = useRef(raw);
  rawRef.current = raw;

  const layersRef = useRef<HTMLUListElement>(null);
  useGlide(layersRef, scene.layers.map((l) => l.id).join(" "));

  // The bar holds the most here, so it is the first to run out of room.
  const room = useRoom(rootRef, 1000, 560);
  useUndoKeys(rootRef, docId);

  const selected = useMemo(
    () => scene.layers.find((l) => l.id === selectedId) ?? null,
    [scene, selectedId],
  );

  /* ==============================================================
     Scene ⇄ document
     ============================================================== */
  /* An undo, or an edit made elsewhere, can take the selected layer away. */
  useEffect(() => {
    setSelectedId((id) => (
      id && !file.layers.some((l) => l.id === id) ? file.layers[0]?.id ?? null : id
    ));
  }, [file]);

  /** Write an edit to the document. Returns the scene as the file has it now.
      Edits in a row with the same `run` are one undo step. */
  const commit = useCallback((edit: Edit, run?: string): AnimScene => {
    const text = writeScene(rawRef.current, edit(sceneRef.current));
    rawRef.current = text;
    sceneRef.current = parseScene(text)!;
    setRaw(docId, text, run);
    return sceneRef.current;
  }, [docId, setRaw]);

  const gestureRef = useRef<Edit | null>(null);
  const previewGesture = useCallback((next: Edit) => {
    gestureRef.current = next;
    setGesture(() => next);
  }, []);
  const endGesture = useCallback((keep: boolean) => {
    const done = gestureRef.current;
    gestureRef.current = null;
    setGesture(null);
    if (done && keep) commit(done);
  }, [commit]);

  const patchLayer = useCallback((id: string, fn: (l: AnimLayer) => AnimLayer, run?: string) => {
    commit((sc) => withLayer(sc, id, fn), run && `${run} ${id}`);
  }, [commit]);

  /* ==============================================================
     Playback
     ============================================================== */
  useEffect(() => {
    if (!playing) {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      return;
    }
    lastTickRef.current = performance.now();
    const tick = (now: number) => {
      const dt = now - lastTickRef.current;
      lastTickRef.current = now;
      setTime((t) => {
        const next = t + dt;
        if (next < sceneRef.current.duration) return next;
        if (loop) return next % sceneRef.current.duration;
        setPlaying(false);
        return sceneRef.current.duration;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current != null) cancelAnimationFrame(rafRef.current); };
  }, [playing, loop]);

  const togglePlay = useCallback(() => {
    // From the end there is nothing left to play.
    if (!playing && time >= sceneRef.current.duration) setTime(0);
    setPlaying(!playing);
  }, [playing, time, setTime]);

  /* ==============================================================
     Stage sizing
     ============================================================== */
  useEffect(() => {
    const wrap = stageWrapRef.current;
    if (!wrap) return;
    const fit = () => {
      const pad = 32;
      const sx = (wrap.clientWidth - pad) / scene.width;
      const sy = (wrap.clientHeight - pad) / scene.height;
      setStageScale(Math.max(0.05, Math.min(2, Math.min(sx, sy))));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [scene.width, scene.height]);

  /* ==============================================================
     Property editing
     ============================================================== */
  /** `layer` with `values` set at the playhead: as a keyframe when the
      property is already animated or auto-key is on, otherwise as the
      base value. */
  const setProps = useCallback((
    layer: AnimLayer, values: Partial<Record<AnimProp, number | string>>,
  ): AnimLayer => {
    const at = snapToFrame(time, file.fps);
    return (Object.entries(values) as Array<[AnimProp, number | string]>).reduce((l, [prop, value]) => {
      if (l.unreadable.includes(prop)) return l;
      const animated = (l.tracks[prop]?.length ?? 0) > 0;
      if (animated || autoKey) return setKeyframe(l, prop, at, value);
      return { ...l, base: { ...l.base, [prop]: value } };
    }, layer);
  }, [autoKey, time, file.fps]);

  const applyProp = useCallback((layerId: string, prop: AnimProp, value: number | string) => {
    patchLayer(layerId, (l) => setProps(l, { [prop]: value }), prop);
  }, [patchLayer, setProps]);

  const toggleKeyAt = useCallback((layerId: string, prop: AnimProp) => {
    const t = snapToFrame(time, sceneRef.current.fps);
    patchLayer(layerId, (l) => {
      const has = (l.tracks[prop] ?? []).some((k) => Math.abs(k.t - t) < 1);
      if (has) return removeKeyframe(l, prop, t);
      return setKeyframe(l, prop, t, sampleProp(l, prop, t));
    });
  }, [patchLayer, time]);

  /* ==============================================================
     Stage interaction
     ============================================================== */
  const startDrag = useCallback((e: React.PointerEvent, layer: AnimLayer, kind: Drag["kind"]) => {
    if (layer.locked) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setSelectedId(layer.id);
    setPlaying(false);
    const s = sampleLayer(layer, time);
    dragRef.current = {
      kind,
      startX: e.clientX,
      startY: e.clientY,
      base: s,
    };
  }, [time, setSelectedId]);

  const onStagePointerMove = useCallback((e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || !selectedId) return;
    const dx = (e.clientX - d.startX) / stageScale;
    const dy = (e.clientY - d.startY) / stageScale;
    // A press reports a move of nothing; with auto-key on, acting on it
    // would add keyframes to a layer that was only clicked.
    if (!dx && !dy && !gestureRef.current) return;

    const values: Partial<Record<AnimProp, number>> = {};
    if (d.kind === "move") {
      values.x = Math.round(d.base.x + dx);
      values.y = Math.round(d.base.y + dy);
    } else {
      // Corner resize: the corner across stays put. The pointer moves on the
      // stage, and the sides of the layer lie as it is turned and scaled.
      const { base } = d;
      const turn = (base.rotation * Math.PI) / 180;
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
      const scale = base.scale || 1;
      const east = d.kind === "ne" || d.kind === "se" ? 1 : -1;
      const south = d.kind === "sw" || d.kind === "se" ? 1 : -1;
      values.width = Math.max(4, Math.round(base.width + (east * (dx * cos + dy * sin)) / scale));
      values.height = Math.max(4, Math.round(base.height + (south * (dy * cos - dx * sin)) / scale));
      // Where that puts the middle, which it turns around.
      const mx = (scale * east * (values.width - base.width)) / 2;
      const my = (scale * south * (values.height - base.height)) / 2;
      const hundredth = (v: number) => Math.round(v * 100) / 100;
      const x = hundredth(base.x + base.width / 2 + mx * cos - my * sin - values.width / 2);
      const y = hundredth(base.y + base.height / 2 + mx * sin + my * cos - values.height / 2);
      if (x !== hundredth(base.x)) values.x = x;
      if (y !== hundredth(base.y)) values.y = y;
    }
    previewGesture((sc) => withLayer(sc, selectedId, (l) => setProps(l, values)));
  }, [selectedId, stageScale, setProps, previewGesture]);

  const endDrag = useCallback((keep: boolean) => {
    dragRef.current = null;
    endGesture(keep);
  }, [endGesture]);

  /* ==============================================================
     Timeline interaction
     ============================================================== */
  const seekFromClient = useCallback((clientX: number) => {
    const el = rulerRef.current;
    if (!el) return;
    const ratio = alongRow(el, clientX);
    setTime(snapToFrame(ratio * sceneRef.current.duration, sceneRef.current.fps));
  }, []);

  const onRulerDown = useCallback((e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setPlaying(false);
    seekFromClient(e.clientX);
  }, [seekFromClient]);

  const onRulerMove = useCallback((e: React.PointerEvent) => {
    if (e.buttons !== 1) return;
    seekFromClient(e.clientX);
  }, [seekFromClient]);

  const onKeyframeDown = useCallback((e: React.PointerEvent, key: Omit<HeldKey, "at">) => {
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setHeld({ ...key, at: key.from });
    // The easings shown are those of the selected layer.
    setSelectedId(key.layerId);
    setPlaying(false);
    setTime(key.from);
  }, [setSelectedId, setTime]);

  const onTrackMove = useCallback((e: React.PointerEvent) => {
    if (!held || e.buttons !== 1) return;
    const ratio = alongRow(e.currentTarget as HTMLElement, e.clientX);
    const to = snapToFrame(ratio * sceneRef.current.duration, sceneRef.current.fps);
    if (Math.abs(to - held.at) < 1) return;
    // Always from where the key started, so passing over a neighbour on the
    // way does not pick that key up too.
    const props = held.prop ? [held.prop] : ANIM_PROPS.map((p) => p.key);
    previewGesture((sc) => withLayer(sc, held.layerId, (l) => props.reduce((x, prop) => moveKeyframe(x, prop, held.from, to), l)));
    setHeld({ ...held, at: to });
    setTime(to);
  }, [held, previewGesture, setTime]);

  const endKfDrag = useCallback((keep: boolean) => {
    setHeld(null);
    endGesture(keep);
  }, [endGesture]);

  /** The time a key had when it was taken hold of, which names it for as
      long as it is held: under a new name it would be a new diamond. */
  const heldAs = (layerId: string, prop: AnimProp | undefined, t: number): { key: number; held: boolean } => (
    held && held.layerId === layerId && held.prop === prop && Math.abs(held.at - t) < 1
      ? { key: held.from, held: true } : { key: t, held: false }
  );

  /* ==============================================================
     Layer management
     ============================================================== */
  const addLayer = useCallback((kind: LayerKind) => {
    const l = createLayer(kind, sceneRef.current);
    commit((sc) => ({ ...sc, layers: [...sc.layers, l] }));
    setSelectedId(l.id);
  }, [commit]);

  const deleteLayer = useCallback((id: string) => {
    const { layers } = commit((sc) => ({ ...sc, layers: sc.layers.filter((l) => l.id !== id) }));
    if (selectedId === id) setSelectedId(layers.at(-1)?.id ?? null);
  }, [commit, selectedId]);

  const duplicateLayer = useCallback((id: string) => {
    const src = sceneRef.current.layers.find((l) => l.id === id);
    if (!src) return;
    const copy: AnimLayer = {
      ...src,
      id: `${src.id}-c${Date.now().toString(36)}`,
      name: `${src.name} copy`,
      base: { ...src.base },
      style: { ...src.style },
      tracks: Object.fromEntries(
        Object.entries(src.tracks).map(([k, v]) => [k, v?.map((kf) => ({ ...kf }))]),
      ),
    };
    commit((sc) => ({ ...sc, layers: [...sc.layers, copy] }));
    setSelectedId(copy.id);
  }, [commit]);

  const reorderLayer = useCallback((id: string, dir: 1 | -1) => {
    const layers = sceneRef.current.layers.slice();
    const idx = layers.findIndex((l) => l.id === id);
    const next = idx + dir;
    if (idx < 0 || next < 0 || next >= layers.length) return;
    [layers[idx], layers[next]] = [layers[next], layers[idx]];
    // A layer with no id of its own goes by its place, which is a new one.
    setSelectedId(commit((sc) => ({ ...sc, layers })).layers[next].id);
  }, [commit]);

  const pickImage = useCallback(async (layerId: string) => {
    const picked = await openFileDialog({
      multiple: false,
      filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp"] }],
    });
    const path = Array.isArray(picked) ? picked[0] : picked;
    if (!path) return;
    try {
      const b64 = await readFileBase64(path);
      patchLayer(layerId, (l) => ({ ...l, style: { ...l.style, src: dataUri(b64, imageMime(path)) } }));
    } catch {
      setNotice("That image could not be read.");
    }
  }, [patchLayer]);

  /* ==============================================================
     Export
     ============================================================== */
  const exportStandalone = useCallback(async () => {
    setBusy(true);
    setNotice(null);
    try {
      const base = (docName ?? "animation").replace(/\.[^.]+$/, "");
      const path = await saveFileDialog({
        defaultPath: `${base}.html`,
        filters: [{ name: "HTML", extensions: ["html"] }],
      });
      if (!path) return;
      await writeFile(path, exportHtml(sceneRef.current, base));
      const missing = leftOut(rawRef.current);
      setNotice(`Exported to ${path}.${missing.length > 0
        ? ` The builder does not know these parts of the file, so the export plays without them: ${missing.join(", ")}.`
        : ""}`);
    } catch {
      setNotice("Export failed.");
    } finally {
      setBusy(false);
    }
  }, [docName]);

  /* ==============================================================
     Keyboard
     ============================================================== */
  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement;
    if (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA") return;
    const frame = 1000 / scene.fps;
    switch (e.key) {
      case " ": togglePlay(); break;
      case "Home": setTime(0); break;
      case "End": setTime(scene.duration); break;
      case "ArrowLeft": setTime((t) => Math.max(0, snapToFrame(t - frame, scene.fps))); break;
      case "ArrowRight": setTime((t) => Math.min(scene.duration, snapToFrame(t + frame, scene.fps))); break;
      case "Delete": case "Backspace": if (selectedId) deleteLayer(selectedId); break;
      default: return;
    }
    e.preventDefault();
  }, [scene.fps, scene.duration, selectedId, deleteLayer, togglePlay, setTime]);

  const pct = scene.duration > 0 ? (time / scene.duration) * 100 : 0;

  /* Every property with a key at the playhead, and the easing of that key. */
  const at = snapToFrame(time, scene.fps);
  const keyed = ANIM_PROPS.flatMap((p) => {
    const key = selected?.tracks[p.key]?.find((k) => Math.abs(k.t - at) < 1);
    return key ? [{ ...p, easing: key.easing }] : [];
  });
  const easings = keyed.map((p) => (
    <label key={p.key} className="anim__field">
      <span>{p.label}</span>
      <select value={p.easing}
        onChange={(e) => patchLayer(selected!.id, (l) => setEasing(l, p.key, at, e.target.value))}>
        {!(EASINGS as string[]).includes(p.easing) && <option value={p.easing}>{p.easing}</option>}
        {EASINGS.map((es) => <option key={es} value={es}>{es}</option>)}
      </select>
    </label>
  ));

  const sceneFields = (
    <>
      <label className="anim__field"><span>Duration</span>
        <NumberField min={100} max={600000} step={100} value={scene.duration}
          onChange={(duration) => commit((sc) => ({ ...sc, duration }), "duration")} />
        <em>ms</em>
      </label>
      <label className="anim__field"><span>FPS</span>
        <NumberField min={1} max={120} value={scene.fps}
          onChange={(fps) => commit((sc) => ({ ...sc, fps }), "fps")} />
      </label>
      <label className="anim__field"><span>Stage</span>
        <NumberField min={16} max={8192} value={scene.width}
          aria-label="Stage width"
          onChange={(width) => commit((sc) => ({ ...sc, width }), "width")} />
        <em>×</em>
        <NumberField min={16} max={8192} value={scene.height}
          aria-label="Stage height"
          onChange={(height) => commit((sc) => ({ ...sc, height }), "height")} />
      </label>
      <ColorField label="Stage background" value={normalizeHex(scene.background)}
        onChange={(background) => commit((sc) => ({ ...sc, background }), "background")} />
    </>
  );

  return (
    <div ref={rootRef} className="anim" data-room={room} data-takes-keys tabIndex={0} onKeyDown={onKeyDown}>
      {/* ---------- Transport ---------- */}
      <div className="anim__topbar">
        <div className="anim__group">
          <Button size="sm" variant="ghost" icon="skip-back" aria-label="Go to start"
            title="Go to start (Home)" onClick={() => { setPlaying(false); setTime(0); }} />
          <Button size="sm" variant={playing ? "primary" : "secondary"}
            icon={playing ? "pause" : "play"} aria-label={playing ? "Pause" : "Play"}
            title="Play / pause (Space)" onClick={togglePlay} />
          <Button size="sm" variant="ghost" icon="skip-forward" aria-label="Go to end"
            title="Go to end (End)" onClick={() => { setPlaying(false); setTime(scene.duration); }} />
          <Button size="sm" variant={loop ? "secondary" : "ghost"} icon="loop"
            aria-label="Loop" aria-pressed={loop} title="Loop playback" onClick={() => setLoop((v) => !v)} />
          <span className="anim__time">{(time / 1000).toFixed(2)}s / {(scene.duration / 1000).toFixed(2)}s</span>
        </div>

        <div className="anim__sep" aria-hidden />

        {room === "wide" ? (
          <div className="anim__group anim__group--fields">{sceneFields}</div>
        ) : (
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="ghost" icon="sliders" title="Duration, frame rate, stage size and background">Scene</Button>
            </PopoverTrigger>
            <PopoverContent className="anim__scenepop">{sceneFields}</PopoverContent>
          </Popover>
        )}

        <div className="anim__spacer" aria-hidden />

        <label className="anim__check" title="New values become keyframes at the playhead">
          <input type="checkbox" checked={autoKey} onChange={(e) => setAutoKey(e.target.checked)} />
          <span>Auto-key</span>
        </label>
        <Button size="sm" variant="secondary" icon="export" loading={busy}
          title="Export as a standalone HTML page" onClick={exportStandalone}>
          {room === "tight" ? "Export" : "Export HTML"}
        </Button>
      </div>

      {notice && (
        <div className="anim__notice" role="status">
          <span>{notice}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)}>
            <Icon name="close" size={12} />
          </button>
        </div>
      )}

      {/* ---------- Body ---------- */}
      <div className="anim__body">
        {/* Layer list */}
        <aside className="anim__layers">
          <header className="anim__panelhead">
            <h3>Layers</h3>
          </header>
          <div className="anim__addrow">
            {LAYER_KINDS.map((k) => (
              <Button key={k.kind} size="sm" variant="ghost" icon={k.icon}
                aria-label={`Add ${k.label}`} title={`Add ${k.label}`} onClick={() => addLayer(k.kind)} />
            ))}
          </div>
          <ul ref={layersRef} className="anim__layerlist">
            {[...scene.layers].reverse().map((l) => (
              <li key={l.id}
                className={`anim__layeritem ${l.id === selectedId ? "is-active" : ""}`}
                onClick={() => setSelectedId(l.id)}>
                <button type="button" className="anim__iconbtn"
                  aria-label={l.visible ? `Hide ${l.name}` : `Show ${l.name}`}
                  title={l.visible ? "Hide" : "Show"}
                  onClick={(e) => { e.stopPropagation(); patchLayer(l.id, (x) => ({ ...x, visible: !x.visible })); }}>
                  <Icon key={String(l.visible)} name={l.visible ? "eye" : "eye-slash"} size={13} />
                </button>
                <button type="button" className="anim__iconbtn"
                  aria-label={l.locked ? `Unlock ${l.name}` : `Lock ${l.name}`}
                  title={l.locked ? "Unlock" : "Lock"}
                  onClick={(e) => { e.stopPropagation(); patchLayer(l.id, (x) => ({ ...x, locked: !x.locked })); }}>
                  <Icon key={String(l.locked)} name={l.locked ? "lock" : "unlock"} size={13} />
                </button>
                <input className="anim__layername" value={l.name}
                  aria-label={`Name of ${l.name}`}
                  onClick={(e) => e.stopPropagation()}
                  onFocus={() => setSelectedId(l.id)}
                  onChange={(e) => patchLayer(l.id, (x) => ({ ...x, name: e.target.value }), "name")} />
                {!isDrawn(l) && <small className="anim__layerkind">{l.kind}, not drawn</small>}
              </li>
            ))}
            {scene.layers.length === 0 && <li className="anim__empty">Add a shape to begin.</li>}
          </ul>
          {selected && (
            <div className="anim__layeractions">
              <Button size="sm" variant="ghost" icon="copy" aria-label="Duplicate layer"
                title="Duplicate" onClick={() => duplicateLayer(selected.id)} />
              <Button size="sm" variant="ghost" icon="arrow-up" aria-label="Raise layer"
                title="Raise" onClick={() => reorderLayer(selected.id, 1)} />
              <Button size="sm" variant="ghost" icon="chevron-down" aria-label="Lower layer"
                title="Lower" onClick={() => reorderLayer(selected.id, -1)} />
              <Button size="sm" variant="ghost" icon="trash" aria-label="Delete layer"
                title="Delete" onClick={() => deleteLayer(selected.id)} />
            </div>
          )}
        </aside>

        {/* Stage */}
        <div ref={stageWrapRef} className="anim__stagewrap" onClick={() => setSelectedId(null)}>
          <svg
            ref={svgRef}
            className="anim__stage"
            viewBox={`0 0 ${scene.width} ${scene.height}`}
            width={scene.width * stageScale}
            height={scene.height * stageScale}
            style={{ background: scene.background }}
            onPointerMove={onStagePointerMove}
            onPointerUp={() => endDrag(true)}
            onPointerLeave={() => endDrag(true)}
            onPointerCancel={() => endDrag(false)}
            onClick={(e) => e.stopPropagation()}
          >
            {scene.layers.filter(isDrawn).map((layer) => {
              const s = sampleLayer(layer, time);
              const cx = s.x + s.width / 2;
              const cy = s.y + s.height / 2;
              const st = layer.style;
              const strokeProps = st.strokeWidth > 0
                ? { stroke: st.stroke, strokeWidth: st.strokeWidth }
                : {};
              return (
                <g key={layer.id} opacity={layer.visible ? s.opacity : 0} transform={placing(s)}
                   // One that is hidden is not in the way of what is under it.
                   pointerEvents={layer.visible ? undefined : "none"}
                   style={{ cursor: layer.locked ? "not-allowed" : "move" }}
                   onPointerDown={(e) => startDrag(e, layer, "move")}>
                  {layer.kind === "ellipse" && (
                    <ellipse cx={cx} cy={cy} rx={s.width / 2} ry={s.height / 2} fill={s.fill} {...strokeProps} />
                  )}
                  {layer.kind === "rect" && (
                    <rect x={s.x} y={s.y} width={s.width} height={s.height} rx={st.radius} fill={s.fill} {...strokeProps} />
                  )}
                  {layer.kind === "text" && (
                    <text x={s.x} y={s.y + st.fontSize} fill={s.fill}
                      fontSize={st.fontSize} fontFamily={st.fontFamily} fontWeight={st.fontWeight}>
                      {st.text}
                    </text>
                  )}
                  {layer.kind === "image" && (
                    st.src
                      ? <image href={st.src} x={s.x} y={s.y} width={s.width} height={s.height}
                          preserveAspectRatio="xMidYMid slice" />
                      : <rect x={s.x} y={s.y} width={s.width} height={s.height}
                          fill="none" stroke="#8a93a3" strokeDasharray="8 6" strokeWidth={2} />
                  )}
                </g>
              );
            })}

            {/* Selection frame + resize handles */}
            {selected && isDrawn(selected) && (() => {
              const s = sampleLayer(selected, time);
              // The layer's own scale does not make the frame thicker.
              const px = 1 / (stageScale * (Math.abs(s.scale) || 1));
              const hs = 8 * px;
              const corners: Array<[Handle, number, number]> = [
                ["nw", s.x, s.y],
                ["ne", s.x + s.width, s.y],
                ["sw", s.x, s.y + s.height],
                ["se", s.x + s.width, s.y + s.height],
              ];
              return (
                <g key={selected.id} className="anim__selection" pointerEvents="none" transform={placing(s)}>
                  <rect x={s.x} y={s.y} width={s.width} height={s.height}
                    fill="none" stroke="#1f5ed0" strokeWidth={1.5 * px}
                    strokeDasharray={`${5 * px} ${4 * px}`} />
                  {!selected.locked && corners.map(([h, hx, hy]) => (
                    <rect key={h} className="anim__handle" x={hx - hs / 2} y={hy - hs / 2} width={hs} height={hs}
                      fill="#ffffff" stroke="#1f5ed0" strokeWidth={1.5 * px}
                      pointerEvents="all"
                      style={{ cursor: RESIZE[(((h === "nw" || h === "se" ? 1 : 3) + Math.round(s.rotation / 45)) % 4 + 4) % 4] }}
                      onPointerDown={(e) => startDrag(e, selected, h)} />
                  ))}
                </g>
              );
            })()}
          </svg>
        </div>

        {/* Properties */}
        <aside className="anim__props">
          <header className="anim__panelhead"><h3>Properties</h3></header>
          {!selected ? (
            <p className="anim__hint">Select a layer to edit its properties and set keyframes.</p>
          ) : !isDrawn(selected) ? (
            <p className="anim__hint">
              The builder cannot draw this layer. It stays in the file as it is written, and can be edited in the
              source.
            </p>
          ) : (
            <>
              {selected.kind === "text" && (
                <>
                  <label className="anim__field anim__field--stack"><span>Text</span>
                    <input type="text" value={selected.style.text}
                      onChange={(e) => patchLayer(selected.id, (l) => ({ ...l, style: { ...l.style, text: e.target.value } }), "text")} />
                  </label>
                  <label className="anim__field"><span>Size</span>
                    <NumberField min={4} max={400} value={selected.style.fontSize}
                      onChange={(fontSize) => patchLayer(selected.id, (l) => ({ ...l, style: { ...l.style, fontSize } }), "fontSize")} />
                  </label>
                  <label className="anim__field"><span>Weight</span>
                    <select value={selected.style.fontWeight}
                      onChange={(e) => patchLayer(selected.id, (l) => ({ ...l, style: { ...l.style, fontWeight: +e.target.value } }))}>
                      {[300, 400, 500, 600, 700, 800].map((w) => <option key={w} value={w}>{w}</option>)}
                    </select>
                  </label>
                </>
              )}

              {selected.kind === "rect" && (
                <label className="anim__field"><span>Radius</span>
                  <NumberField min={0} max={400} value={selected.style.radius}
                    onChange={(radius) => patchLayer(selected.id, (l) => ({ ...l, style: { ...l.style, radius } }), "radius")} />
                </label>
              )}

              {selected.kind === "image" && (
                <div className="anim__field anim__field--stack">
                  <span>Source</span>
                  <Button size="sm" variant="secondary" icon="open" onClick={() => pickImage(selected.id)}>
                    {selected.style.src ? "Replace image…" : "Choose image…"}
                  </Button>
                </div>
              )}

              <div className="anim__field"><span>Stroke</span>
                <ColorField label="Stroke colour" value={normalizeHex(selected.style.stroke)}
                  onChange={(stroke) => patchLayer(selected.id, (l) => ({ ...l, style: { ...l.style, stroke } }), "stroke")} />
              </div>
              <label className="anim__field"><span>Stroke width</span>
                <NumberField min={0} max={80} value={selected.style.strokeWidth}
                  onChange={(strokeWidth) => patchLayer(selected.id, (l) => ({ ...l, style: { ...l.style, strokeWidth } }), "strokeWidth")} />
              </label>

              <div className="anim__divider" aria-hidden />

              {ANIM_PROPS.map((p) => {
                const value = sampleProp(selected, p.key, time);
                const track = selected.tracks[p.key] ?? [];
                const locked = selected.unreadable.includes(p.key);
                const keyed = track.some((k) => Math.abs(k.t - snapToFrame(time, scene.fps)) < 1);
                return (
                  <div key={`${selected.id} ${p.key}`} className="anim__propRow">
                    <button
                      type="button"
                      className={`anim__keybtn ${keyed ? "is-keyed" : ""} ${track.length ? "is-animated" : ""}`}
                      aria-label={keyed ? `Remove ${p.label} keyframe` : `Add ${p.label} keyframe`}
                      aria-pressed={keyed}
                      title={keyed ? "Remove keyframe at playhead" : "Add keyframe at playhead"}
                      disabled={locked}
                      onClick={() => toggleKeyAt(selected.id, p.key)}
                    >
                      <Icon name="keyframe" size={11} />
                    </button>
                    <span className="anim__proplabel">{p.label}</span>
                    {locked ? (
                      <span className="anim__insource"
                        title="The file animates this in a way the builder cannot read. Edit it in the source.">in source</span>
                    ) : p.kind === "color" ? (
                      <ColorField label={p.label} value={normalizeHex(String(value))}
                        onChange={(hex) => applyProp(selected.id, p.key, hex)} />
                    ) : (
                      <NumberField min={p.min} max={p.max} step={p.step ?? 1}
                        value={roundTo(Number(value), p.step ?? 1)}
                        aria-label={p.label}
                        onChange={(v) => applyProp(selected.id, p.key, v)} />
                    )}
                  </div>
                );
              })}
            </>
          )}
        </aside>
      </div>

      {/* ---------- Timeline ---------- */}
      <div className="anim__timeline">
        <div className="anim__tlhead">
          <span className="anim__tltitle">Timeline</span>
          <span className="anim__tlhint">Drag a diamond to retime · click the ruler to scrub</span>
        </div>

        <div className="anim__tlgrid">
          <div className="anim__tlgutter">
            <div className="anim__tlrulerlabel">Layer</div>
            {scene.layers.map((l) => {
              const open = expanded.has(l.id);
              return (
                <div key={l.id} className="anim__tlgutteritem">
                  <div className={`anim__tlrowlabel ${l.id === selectedId ? "is-active" : ""}`}
                    onClick={() => setSelectedId(l.id)}>
                    <button type="button" className="anim__iconbtn"
                      aria-label={open ? `Collapse ${l.name}` : `Expand ${l.name}`}
                      aria-expanded={open}
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpanded((prev) => {
                          const next = new Set(prev);
                          if (next.has(l.id)) next.delete(l.id); else next.add(l.id);
                          return next;
                        });
                      }}>
                      <Icon name={open ? "chevron-down" : "chevron-right"} size={12} />
                    </button>
                    <span className="anim__tlname">{l.name}</span>
                  </div>
                  {open && Object.keys(l.tracks).length === 0 && (
                    <div className="anim__tlproplabel anim__tlproplabel--muted">no keyframes yet</div>
                  )}
                  {open && ANIM_PROPS.filter((p) => (l.tracks[p.key]?.length ?? 0) > 0).map((p) => (
                    <div key={p.key} className="anim__tlproplabel">{p.label}</div>
                  ))}
                </div>
              );
            })}
          </div>

          <div className="anim__tltracks">
            <div ref={rulerRef} className="anim__tlruler"
              onPointerDown={onRulerDown} onPointerMove={onRulerMove}>
              {buildTicks(scene.duration, room === "wide" ? 12 : 6).map((tick) => (
                <span key={tick} className="anim__tick" style={{ left: `${(tick / scene.duration) * 100}%` }}>
                  {tick / 1000}s
                </span>
              ))}
              <div className="anim__playhead" style={{ left: `${pct}%` }} />
            </div>

            {scene.layers.map((l) => {
              const open = expanded.has(l.id);
              const summary = layerKeyTimes(l);
              return (
                <div key={l.id} className="anim__tllayer">
                  <div className={`anim__tlrow ${l.id === selectedId ? "is-active" : ""}`}
                    onPointerMove={onTrackMove} onPointerUp={() => endKfDrag(true)}
                    onPointerLeave={() => endKfDrag(true)} onPointerCancel={() => endKfDrag(false)}
                    onClick={() => setSelectedId(l.id)}>
                    {summary.map((t) => {
                      const { key, held } = heldAs(l.id, undefined, t);
                      return (
                        <span key={key} className={`anim__kf anim__kf--summary ${held ? "is-held" : ""}`}
                          style={{ left: `${(t / scene.duration) * 100}%` }}
                          title={`${(t / 1000).toFixed(2)}s`}
                          onPointerDown={(e) => onKeyframeDown(e, { layerId: l.id, from: t })} />
                      );
                    })}
                    <div className="anim__playline" style={{ left: `${pct}%` }} />
                  </div>

                  {open && ANIM_PROPS.filter((p) => (l.tracks[p.key]?.length ?? 0) > 0).map((p) => (
                    <div key={p.key} className="anim__tlrow anim__tlrow--prop"
                      onPointerMove={onTrackMove} onPointerUp={() => endKfDrag(true)}
                      onPointerLeave={() => endKfDrag(true)} onPointerCancel={() => endKfDrag(false)}>
                      {(l.tracks[p.key] ?? []).map((k) => {
                        const { key, held } = heldAs(l.id, p.key, k.t);
                        return (
                          <span
                            key={key}
                            className={`anim__kf ${Math.abs(k.t - time) < 1 ? "is-current" : ""} ${held ? "is-held" : ""}`}
                            style={{ left: `${(k.t / scene.duration) * 100}%` }}
                            title={`${p.label} @ ${(k.t / 1000).toFixed(2)}s — ${k.easing}`}
                            onPointerDown={(e) => onKeyframeDown(e, { layerId: l.id, prop: p.key, from: k.t })}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              patchLayer(l.id, (x) => removeKeyframe(x, p.key, k.t));
                            }}
                          />
                        );
                      })}
                      <div className="anim__playline" style={{ left: `${pct}%` }} />
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>

        {/* Easing for the keyframe at the playhead */}
        {selected && (
          <div className="anim__easingbar">
            <span className="anim__easinglabel">Easing at playhead</span>
            {keyed.length <= (room === "wide" ? 5 : 2) ? easings : (
              <Popover>
                <PopoverTrigger asChild>
                  <Button size="sm">{keyed.length} properties</Button>
                </PopoverTrigger>
                <PopoverContent side="top" className="anim__scenepop">{easings}</PopoverContent>
              </Popover>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Where `s` is on the stage: scaled and turned around its middle. */
function placing(s: SampledLayer): string {
  const cx = s.x + s.width / 2;
  const cy = s.y + s.height / 2;
  return `rotate(${s.rotation} ${cx} ${cy}) translate(${cx} ${cy}) scale(${s.scale}) translate(${-cx} ${-cy})`;
}

function withLayer(scene: AnimScene, id: string, fn: (l: AnimLayer) => AnimLayer): AnimScene {
  return { ...scene, layers: scene.layers.map((l) => (l.id === id ? fn(l) : l)) };
}

/** Where `clientX` falls on a timeline row, from 0 to 1. The sides of a row
    are borders, so that a key at either end has room. */
function alongRow(row: HTMLElement, clientX: number): number {
  const start = row.getBoundingClientRect().left + row.clientLeft;
  return Math.max(0, Math.min(1, (clientX - start) / row.clientWidth));
}

/** Times to label on the ruler, no more than `most` where the scene allows. */
function buildTicks(duration: number, most: number): number[] {
  const targets = [100, 250, 500, 1000, 2000, 5000, 10000];
  const step = targets.find((s) => duration / s <= most) ?? 30000;
  const out: number[] = [];
  for (let t = 0; t <= duration; t += step) out.push(t);
  return out;
}

/** `<input type="color">` rejects 8-digit hex and anything non-hex. */
function normalizeHex(v: string): string {
  const m = /^#([0-9a-f]{6})/i.exec(v.trim());
  if (m) return `#${m[1]}`;
  const short = /^#([0-9a-f]{3})$/i.exec(v.trim());
  if (short) return `#${short[1].split("").map((c) => c + c).join("")}`;
  // A canvas gives back any colour it knows in hex, if it is solid.
  const c = document.createElement("canvas").getContext("2d");
  if (c) c.fillStyle = v;
  return c && /^#[0-9a-f]{6}$/i.test(String(c.fillStyle)) ? String(c.fillStyle) : "#000000";
}

function roundTo(v: number, step: number): number {
  const digits = step < 1 ? String(step).split(".")[1]?.length ?? 2 : 0;
  return Number(v.toFixed(digits));
}

export default AnimationBuilder;
