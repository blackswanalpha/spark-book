/* ============================================================
   sparkBook · src/editor/Storyboard/index.tsx
   Shots of a video over a `.shots.md` file.

   The file is the storyboard. What is shown is parsed from
   `doc.raw`, and every change patches that text in place, so undo,
   saving and an agent editing the same file all just work.

   • Board: pictures in their real format with everything written
     about them. List: one line per shot, for writing quickly.
   • The strip on top shows every shot as wide as it is long.
   • Play runs it as a film. The teleprompter scrolls the voiceover.
   ============================================================ */
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type ClipboardEvent, type CSSProperties, type DragEvent, type FocusEvent, type KeyboardEvent,
} from "react";
import { arrive } from "@motion/index";
import { useWidthSteps } from "@ui/useWidthSteps";
import { isTauri, openFileDialog, openUrl } from "@bridge/commands";
import { onFileChanged } from "@bridge/events";
import { openPath } from "@shell/openDocument";
import { useDocs, basename } from "@store/documents";
import { useKept } from "@editor/shared/kept";
import { describeError, useExplorer } from "@store/explorer";
import {
  duplicateShot, insertShot, moveShot, parseShots, patchBoard, patchShot, removeShot,
  type Shot, type Storyboard as Board,
} from "@/content/shots";
import { changeEnd } from "../SocialComposer/TextBox";
import { takesText, useUndoKeys, type UndoWay } from "../SvgEditor/undoKeys";
import { Animatic } from "./Animatic";
import { EmptyBoard } from "./EmptyBoard";
import { runExport, toast, type ExportId } from "./exports";
import {
  clipboardPicture, framePath, isPicture, isRemote, keepFile, keepPath, PICTURE_EXTENSIONS, refreshFrames,
} from "./frames";
import { Header, type View } from "./Header";
import { rearrange, useReorder } from "./reorder";
import { BoardShot, ListShot } from "./ShotViews";
import { ratioOf } from "./sizes";
import { editsBetween, type Place } from "./steps";
import { GrowingText, SurfaceProvider, type Change, type ShotFieldName, type Source, type Surface } from "./surface";
import { Teleprompter } from "./Teleprompter";
import { TimingStrip, type LengthPreview } from "./TimingStrip";
import "./Storyboard.css";

const VIEW_KEY = "spark.storyboard.view";
/** Widths where the layout changes, see Storyboard.css. */
const WIDTHS = [521, 701, 861, 1081];

export function Storyboard({ docId }: { docId: string }) {
  const raw = useDocs((s) => s.docs[docId]?.raw);
  if (raw === undefined) return null;
  return <Shots key={docId} docId={docId} raw={raw} />;
}

/** The parsed file. Shots that read the same are the same objects as last
    time, so only the one that changed is drawn again. */
function useBoard(raw: string): Board {
  const last = useRef<Board | null>(null);
  return useMemo(() => {
    const board = parseShots(raw);
    const known = new Map((last.current?.shots ?? []).map((s) => [JSON.stringify(s), s]));
    board.shots = board.shots.map((s) => known.get(JSON.stringify(s)) ?? s);
    last.current = board;
    return board;
  }, [raw]);
}

const NOTES: Source = {
  read: (raw) => parseShots(raw).notes,
  write: (raw, notes) => patchBoard(raw, { notes }),
};

/** A shot, a field of one, or a field of the whole video. */
interface FocusRequest extends Partial<Place> { caret?: number }

function Shots({ docId, raw }: { docId: string; raw: string }) {
  const docPath = useDocs((s) => s.docs[docId]?.path ?? null);
  const docName = useDocs((s) => s.docs[docId]?.name ?? "");
  const board = useBoard(raw);
  const { shots, aspect } = board;

  const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW_KEY) === "list" ? "list" : "board"));
  const [picked, select] = useKept(docId, "shot", 0);
  const selected = Math.max(0, Math.min(picked, shots.length - 1));
  const [mode, setMode] = useState<"edit" | "play" | "prompt">("edit");
  const [preview, setPreview] = useState<LengthPreview | null>(null);
  const [dropOn, setDropOn] = useState<number | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  useWidthSteps(rootRef, WIDTHS);
  const scrollRef = useRef<HTMLDivElement>(null);
  const live = useRef({ board, selected, view, docPath, mode });
  live.current = { board, selected, view, docPath, mode };

  /* ---------- Changing the file ---------- */
  const pending = useRef(new Set<() => void>()).current;
  const drafts = useRef(new Set<() => void>()).current;
  const flush = useCallback(() => [...pending].forEach((f) => f()), [pending]);
  const write = useCallback((change: Change) => {
    const { docs, setRaw } = useDocs.getState();
    if (docs[docId]) setRaw(docId, change(docs[docId].raw));
  }, [docId]);
  const edit = useCallback((change: Change) => { flush(); write(change); }, [flush, write]);

  useEffect(() => {
    const onFlush = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string } | null>).detail?.id;
      if (!id || id === docId) flush();
    };
    window.addEventListener("spark:surface:flush", onFlush);
    return () => window.removeEventListener("spark:surface:flush", onFlush);
  }, [docId, flush]);

  /* ---------- Focus ---------- */
  const wanted = useRef<FocusRequest | null>(null);
  const hasFocus = useRef(false);
  /** The focus has left one element and is about to reach the next. */
  const moving = useRef(false);

  const go = useCallback((request: FocusRequest) => {
    if (request.index !== undefined) select(request.index);
    wanted.current = request;
  }, [select]);

  const focusShot = useCallback(({ index, field, caret }: FocusRequest): boolean => {
    const place = rootRef.current?.querySelector<HTMLElement>(
      index === undefined ? `[data-board="${field}"]` : `[data-shot="${index}"]`,
    );
    if (!place) return false;
    const target = (index !== undefined && field && place.querySelector<HTMLElement>(`[data-field="${field}"]`)) || place;
    target.focus({ preventScroll: true });
    place.scrollIntoView?.({ block: "nearest" });
    if (caret !== undefined && "setSelectionRange" in target) {
      (target as HTMLInputElement).setSelectionRange(caret, caret);
    }
    return true;
  }, []);

  // Every render: the shot asked for may only be there after this one.
  useLayoutEffect(() => {
    if (mode !== "edit") return;
    const lost = () => hasFocus.current && !moving.current && document.activeElement === document.body;
    if (wanted.current) {
      if (focusShot(wanted.current)) wanted.current = null;
    } else if (lost()) {
      // What had the keyboard is gone, with an undo or a change on disk.
      focusShot({ index: selected });
    }
    // No shot left to take it. The surface does, so its keys go on working.
    if (lost()) rootRef.current?.focus({ preventScroll: true });
  });

  useEffect(() => {
    const shot = rootRef.current?.querySelector<HTMLElement>('[data-shot][aria-current]');
    shot?.scrollIntoView?.({ block: "nearest" });
    if (document.activeElement === document.body) (shot ?? rootRef.current)?.focus({ preventScroll: true });
  }, []);

  /* ---------- Undo ---------- */
  const step = useCallback((way: UndoWay) => {
    flush();
    const read = () => parseShots(useDocs.getState().docs[docId]?.raw ?? "");
    const was = read();
    useDocs.getState()[way](docId);
    [...drafts].forEach((drop) => drop());
    // Someone writing goes to the text that changed. With several, only
    // when it is the one they are in.
    const el = document.activeElement as HTMLElement | null;
    if (!takesText(el) || !rootRef.current?.contains(el)) return;
    const edits = editsBetween(was, read());
    const index = el!.closest<HTMLElement>("[data-shot]")?.dataset.shot;
    const here = edits.find((e) => (
      e.index === undefined ? el!.dataset.board === e.field : String(e.index) === index && el!.dataset.field === e.field
    ));
    const to = here ?? (edits.length === 1 ? edits[0] : null);
    if (to) go({ index: to.index, field: to.field, caret: changeEnd(to.was, to.now) });
  }, [docId, flush, drafts, go]);
  useUndoKeys(rootRef, docId, step);

  useEffect(() => {
    const take = (way: UndoWay) => (e: Event) => {
      if ((e as CustomEvent<{ docId?: string } | null>).detail?.docId !== docId) return;
      e.preventDefault();
      step(way);
    };
    const [onUndo, onRedo] = [take("undo"), take("redo")];
    window.addEventListener("spark:surface:undo", onUndo);
    window.addEventListener("spark:surface:redo", onRedo);
    return () => {
      window.removeEventListener("spark:surface:undo", onUndo);
      window.removeEventListener("spark:surface:redo", onRedo);
    };
  }, [docId, step]);

  /* ---------- Shots ---------- */
  /** One more shot after `index`, while the later ones make room. */
  const insert = useCallback((index: number, change: Change, field?: ShotFieldName) => {
    rearrange(scrollRef.current!, (i) => (i <= index ? i : i + 1), () => {
      edit(change);
      go({ index: index + 1, field });
    });
    arrive(rootRef.current!.querySelector<HTMLElement>(`[data-shot="${index + 1}"]`));
  }, [edit, go]);
  const addAfter = useCallback((index: number, field: ShotFieldName = "name") => {
    insert(index, (text) => insertShot(text, index + 1), field);
  }, [insert]);
  const duplicate = useCallback((index: number) => insert(index, (text) => duplicateShot(text, index)), [insert]);
  const move = useCallback((from: number, to: number, settle?: () => void) => {
    // The place a held shot was over can be gone by now, after an undo.
    if (to < 0 || to >= live.current.board.shots.length) return settle?.();
    // Someone typing goes on in the same field of the same shot.
    const el = document.activeElement as HTMLInputElement | null;
    const typing = takesText(el) && rootRef.current?.contains(el);
    const field = typing ? (el!.dataset.field as ShotFieldName) : undefined;
    const caret = typing ? el!.selectionStart ?? undefined : undefined;
    const placeOf = (i: number) => (i === from ? to : i > from && i <= to ? i - 1 : i < from && i >= to ? i + 1 : i);
    rearrange(scrollRef.current!, placeOf, () => {
      settle?.();
      edit((text) => moveShot(text, from, to));
      go({ index: to, field, caret });
    });
  }, [edit, go]);
  const remove = useCallback((index: number) => {
    const last = live.current.board.shots.length - 1;
    rearrange(scrollRef.current!, (i) => (i === index ? null : i > index ? i - 1 : i), () => {
      edit((text) => removeShot(text, index));
      go({ index: Math.max(0, Math.min(index, last - 1)) });
    });
  }, [edit, go]);
  const patch = useCallback<Surface["patch"]>((index, change) => edit((text) => patchShot(text, index, change)), [edit]);

  /* ---------- Pictures ---------- */
  /** Give a shot the picture that `get` comes back with. Asking and saving
      take time in which shots can move, so the shot is looked up again. */
  const setFrame = useCallback(async (
    index: number, get: (docPath: string, name: string) => Promise<string | null>,
  ) => {
    flush();
    const read = () => parseShots(useDocs.getState().docs[docId]?.raw ?? "").shots;
    const before = read();
    const shot = before[index];
    const path = useDocs.getState().docs[docId]?.path;
    if (!shot) return;
    if (!path) {
      toast("info", "Save this storyboard first", "Its pictures are kept in a folder next to it.");
      return;
    }
    try {
      const frame = await get(path, shot.name || `shot-${index + 1}`);
      if (!frame) return;
      flush();
      const now = read();
      const same = (s: Shot | undefined) => s?.name === shot.name && s.action === shot.action && s.voice === shot.voice;
      let at = same(now[index]) ? index : now.findIndex(same);
      // Rewritten in place meanwhile: still the same number of shots.
      if (at < 0 && now.length === before.length) at = index;
      if (at < 0) toast("info", "The shot is gone", `Its picture was kept as ${frame}.`);
      else write((text) => patchShot(text, at, { frame }));
    } catch (e) {
      toast("error", "Could not use that picture", describeError(e));
    }
  }, [docId, flush, write]);

  const linkFrame = useCallback((index: number, path: string) => (
    setFrame(index, (doc) => keepPath(doc, path, useExplorer.getState().root))
  ), [setFrame]);
  const chooseFrame = useCallback((index: number) => setFrame(index, async (doc) => {
    const chosen = await openFileDialog({ multiple: false, filters: [{ name: "Pictures", extensions: PICTURE_EXTENSIONS }] });
    const path = Array.isArray(chosen) ? chosen[0] : chosen;
    return path ? keepPath(doc, path, useExplorer.getState().root) : null;
  }), [setFrame]);
  const pasteFrame = useCallback((index: number) => setFrame(index, async (doc, name) => {
    const file = await clipboardPicture();
    if (file) return keepFile(doc, file, name);
    toast("info", "No picture on the clipboard", "Copy one, then paste it here.");
    return null;
  }), [setFrame]);
  const openFrame = useCallback((frame: string) => {
    const path = framePath(live.current.docPath, frame);
    const opened = isRemote(frame) ? openUrl(frame) : path ? openPath(path) : null;
    opened?.catch((e: unknown) => toast("error", "Could not open the picture", describeError(e)));
  }, []);

  useEffect(() => {
    let stop = () => {};
    let gone = false;
    void onFileChanged(refreshFrames).then((off) => { if (gone) off(); else stop = off; });
    return () => { gone = true; stop(); };
  }, []);

  const shotAt = (el: Element | null | undefined): number | null => {
    const shot = rootRef.current?.contains(el ?? null) ? el!.closest<HTMLElement>("[data-shot]") : null;
    return shot ? Number(shot.dataset.shot) : null;
  };

  /* The host keeps files dragged in from other programs to itself and
     says where they are, in device pixels. */
  useEffect(() => {
    if (!isTauri) return;
    let stop = () => {};
    let gone = false;
    void import("@tauri-apps/api/webview")
      .then(({ getCurrentWebview }) => getCurrentWebview().onDragDropEvent(({ payload }) => {
        if (payload.type === "leave" || live.current.mode !== "edit") { setDropOn(null); return; }
        const { x, y } = payload.position;
        const over = shotAt(document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio));
        if (payload.type !== "drop") { setDropOn(over); return; }
        setDropOn(null);
        const path = payload.paths.find(isPicture) ?? payload.paths[0];
        if (over !== null && path) void linkFrame(over, path);
      }))
      .then((off) => { if (gone) off(); else stop = off; })
      .catch(() => {});
    return () => { gone = true; stop(); };
  }, [linkFrame]);

  /* A file from the explorer arrives as its path, one from a browser as
     the file itself. */
  const onDragOver = (e: DragEvent) => {
    const over = shotAt(e.target as Element);
    const files = e.dataTransfer.types.includes("Files");
    // Text can go into a field. Whether it names a picture shows on the drop.
    if (!files && (over === null || takesText(e.target))) { setDropOn(null); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = over === null ? "none" : "copy";
    setDropOn(over);
  };
  const onDrop = (e: DragEvent) => {
    const over = shotAt(e.target as Element);
    setDropOn(null);
    if (over === null) return;
    const file = [...e.dataTransfer.files].find((f) => f.type.startsWith("image/")) ?? e.dataTransfer.files[0];
    const path = e.dataTransfer.getData("text/plain");
    const picture = /^(\/|[a-z]:\\)[^\n]+$/i.test(path) && isPicture(path);
    if (!file && !picture && takesText(e.target)) return;
    e.preventDefault();
    if (file) void setFrame(over, (doc, name) => keepFile(doc, file, name));
    else if (path) void linkFrame(over, path);
  };
  const onPaste = (e: ClipboardEvent) => {
    if (mode !== "edit" || !rootRef.current?.contains(e.target as Node) || !shots.length) return;
    const index = shotAt(e.target as Element) ?? selected;
    const file = [...e.clipboardData.files].find((f) => f.type.startsWith("image/"));
    const hasText = e.clipboardData.types.includes("text/plain");
    if (file && !(hasText && takesText(e.target))) {
      e.preventDefault();
      void setFrame(index, (doc, name) => keepFile(doc, file, name));
    } else if (!hasText && !takesText(e.target)) {
      e.preventDefault();
      void pasteFrame(index);
    }
  };

  /* ---------- Keyboard ---------- */
  /** The shot reached from `index` with an arrow key. */
  const neighbour = (index: number, key: string): number => {
    if (key === "Home") return 0;
    if (key === "End") return shots.length - 1;
    const by = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
    if (view === "board" && (key === "ArrowUp" || key === "ArrowDown")) return rowNeighbour(rootRef.current!, index, by);
    return Math.max(0, Math.min(shots.length - 1, index + by));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    // Menus are drawn elsewhere, but their keys come through here.
    if (e.defaultPrevented || e.nativeEvent.isComposing || mode !== "edit" || !rootRef.current?.contains(target)) return;
    const mod = e.ctrlKey || e.metaKey;
    const typing = takesText(target);
    const field = target.dataset.field as ShotFieldName | undefined;
    const inShot = shotAt(target);
    const index = inShot ?? selected;
    const arrow = e.key.startsWith("Arrow");
    const done = () => { e.preventDefault(); e.stopPropagation(); };

    if (mod && e.key === "Enter") {
      done();
      addAfter(shots.length ? index : -1, field);
    } else if (!shots.length) {
      return;
    } else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") {
      done();
      duplicate(index);
    } else if (e.altKey && !mod && arrow) {
      // Left and Right move by words in a text field on some systems.
      if (typing && (inShot === null || e.key === "ArrowLeft" || e.key === "ArrowRight")) return;
      done();
      move(index, neighbour(index, e.key));
    } else if (mod || e.altKey) {
      return;
    } else if (typing) {
      typingKey(e, target as HTMLInputElement, inShot, field, done);
    } else if (arrow || e.key === "Home" || e.key === "End") {
      done();
      const next = neighbour(index, e.key);
      if (target.dataset.segment === undefined) go({ index: next });
      else {
        select(next);
        rootRef.current.querySelector<HTMLElement>(`[data-segment="${next}"]`)?.focus();
        rootRef.current.querySelector(`[data-shot="${next}"]`)?.scrollIntoView?.({ block: "nearest" });
      }
    } else if (target.dataset.shot === undefined && target !== rootRef.current) {
      return; // Enter and Delete on a button are the button's
    } else if (e.key === "Enter") {
      done();
      focusShot({ index, field: "name" });
    } else if (e.key === "Delete" || e.key === "Backspace") {
      done();
      remove(index);
    }
  };

  /** Keys that leave a text field. In the list they go up and down a
      column, as in a sheet. */
  const typingKey = (
    e: KeyboardEvent, input: HTMLInputElement, index: number | null, field: ShotFieldName | undefined, done: () => void,
  ) => {
    if (e.key === "Escape") {
      done();
      focusShot({ index: index ?? selected });
      return;
    }
    if (index === null) return;
    const single = input.tagName === "INPUT";
    if (single && e.key === "Enter") {
      done();
      const next = index + (e.shiftKey ? -1 : 1);
      if (view === "list" && next >= 0 && next < shots.length) focusShot({ index: next, field });
      else focusShot({ index });
      return;
    }
    if (view !== "list" || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    const up = e.key === "ArrowUp";
    const atEdge = input.selectionStart === input.selectionEnd && input.selectionStart === (up ? 0 : input.value.length);
    const next = index + (up ? -1 : 1);
    if ((!single && !atEdge) || next < 0 || next >= shots.length) return;
    done();
    focusShot({ index: next, field });
  };

  const onFocus = (e: FocusEvent) => {
    if (!rootRef.current?.contains(e.target)) return;
    hasFocus.current = true;
    moving.current = false;
    const index = shotAt(e.target);
    if (index !== null) select(index);
  };
  const onBlur = (e: FocusEvent) => {
    hasFocus.current = rootRef.current?.contains(e.relatedTarget) ?? false;
    moving.current = hasFocus.current;
  };

  /* ---------- Parts ---------- */
  const startReorder = useReorder(scrollRef, move);
  const surface = useMemo<Surface>(() => ({
    docPath, aspect, count: shots.length, edit, write, patch, pending, drafts, step, select, addAfter, duplicate, move, remove,
    chooseFrame, pasteFrame, openFrame, startReorder,
  }), [docPath, aspect, shots.length, edit, write, patch, pending, drafts, step, addAfter, duplicate, move, remove,
    chooseFrame, pasteFrame, openFrame, startReorder]);

  const changeView = useCallback((next: View) => {
    localStorage.setItem(VIEW_KEY, next);
    setView(next);
  }, []);
  const play = useCallback(() => { flush(); setMode("play"); }, [flush]);
  const prompt = useCallback(() => { flush(); setMode("prompt"); }, [flush]);
  const leave = useCallback((index: number) => { setMode("edit"); go({ index }); }, [go]);
  const add = useCallback(() => {
    addAfter(live.current.board.shots.length ? live.current.selected : -1);
  }, [addAfter]);
  const exportAs = useCallback((id: ExportId) => {
    flush();
    const doc = useDocs.getState().docs[docId];
    if (doc) void runExport(id, parseShots(doc.raw), doc);
  }, [docId, flush]);
  const resize = useCallback((index: number, seconds: number) => patch(index, { duration: seconds }), [patch]);

  const timed = useMemo(() => (
    preview ? shots.map((s, i) => (i === preview.index ? { ...s, duration: preview.seconds, seconds: preview.seconds } : s)) : shots
  ), [shots, preview]);
  const Item = view === "board" ? BoardShot : ListShot;

  return (
    <SurfaceProvider value={surface}>
      <div ref={rootRef} className="shots" style={{ "--ratio": ratioOf(aspect) } as CSSProperties} tabIndex={-1} onKeyDown={onKeyDown} onPaste={onPaste} onFocus={onFocus} onBlur={onBlur}
        onDragOver={onDragOver} onDragLeave={() => setDropOn(null)} onDrop={onDrop}>
        <div className="shots__edit" {...(mode === "edit" ? {} : { inert: "" })}>
          <Header board={board} fallbackTitle={basename(docName).replace(/(\.shots)?\.md$/i, "") || "Title"} view={view} onView={changeView}
            onPlay={play} onPrompt={prompt} onExport={exportAs} onAdd={add} />
          {shots.length > 0 && (
            <TimingStrip shots={timed} target={board.target} selected={selected}
              onGo={(index) => focusShot({ index })} onPreview={setPreview} onResize={resize} />
          )}
          <div ref={scrollRef} className="shots__scroll">
            <GrowingText className="shots__notes" data-board="notes" value={board.notes} source={NOTES}
              aria-label="Notes" placeholder="Notes for the whole video" />
            {shots.length === 0 ? <EmptyBoard /> : (
              <>
                {view === "list" && (
                  <div className="shot-row shot-row--head" aria-hidden="true">
                    <span /><span /><span>Name</span><span>Size</span><span>Move</span><span>Length</span>
                    <span className="shot-row__action">Action</span><span className="shot-row__voice">Voiceover</span><span />
                  </div>
                )}
                <div key={view} role="list" aria-label="Shots" className={view === "board" ? "shots__board" : "shots__list"}
                  data-tall={ratioOf(aspect) < 0.95 || undefined}>
                  {shots.map((shot, i) => (
                    <Item key={i} shot={shot} index={i} count={shots.length} selected={i === selected}
                      dropping={dropOn === i} preview={preview?.index === i ? preview.seconds : undefined} />
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
        {mode === "play" && <Animatic board={board} docPath={docPath} from={selected} onLeave={leave} />}
        {mode === "prompt" && <Teleprompter board={board} from={selected} onLeave={leave} />}
      </div>
    </SurfaceProvider>
  );
}

/** The shot above or below on the board: the closest one in the next row. */
function rowNeighbour(root: HTMLElement, index: number, by: number): number {
  const boxes = [...root.querySelectorAll("[data-shot]")].map((el) => el.getBoundingClientRect());
  const here = boxes[index];
  const rows = [...new Set(boxes.map((b) => Math.round(b.top)))].sort((a, b) => a - b);
  const row = rows[rows.indexOf(Math.round(here.top)) + by];
  if (row === undefined) return index;
  return boxes.reduce((best, b, i) => (
    Math.round(b.top) === row && (best < 0 || Math.abs(b.left - here.left) < Math.abs(boxes[best].left - here.left)) ? i : best
  ), -1);
}
