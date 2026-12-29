/* The voiceover in large type, scrolling at reading speed. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@ui/Button";
import { Icon } from "@ui/Icon";
import { countWords, formatLength, type Storyboard } from "@/content/shots";
import { keepKeys, ownsSpace, useClock } from "./clock";
import { heightAt, SIZE, within, wordsAt, WPM, type Mark } from "./pace";

interface Settings { wpm: number; size: number; mirror: boolean }
const KEY = "spark.storyboard.teleprompter";

function readSettings(): Settings {
  let saved: Partial<Settings> = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {}; } catch { /* start over */ }
  return {
    wpm: within(WPM, Number(saved.wpm) || WPM.normal),
    size: within(SIZE, Number(saved.size) || SIZE.normal),
    mirror: saved.mirror === true,
  };
}

/** Where on the pane the line being read stays. */
const READ_AT = 1 / 3;

export function Teleprompter({ board, from, onLeave }: {
  board: Storyboard; from: number; onLeave: (shot: number) => void;
}) {
  const lines = useMemo(() => board.shots.flatMap((s, shot) => (
    s.voice ? s.voice.split(/\n\n+/).map((text) => ({ text, shot, words: countWords(text) })) : []
  )), [board]);
  const total = lines.reduce((n, l) => n + l.words, 0);

  const [settings, setSettings] = useState(readSettings);
  const { wpm, size, mirror } = settings;
  const change = (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch }));
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(settings)); }, [settings]);

  const rootRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const leftRef = useRef<HTMLSpanElement>(null);
  const marks = useRef<Mark[]>([]);
  /** Words said so far. */
  const said = useRef(0);
  const [line, setLine] = useState(0);

  const starts = useMemo(() => {
    let n = 0;
    return lines.map((l) => { const at = n; n += l.words; return at; });
  }, [lines]);

  const goTo = useCallback((words: number) => {
    said.current = Math.max(0, Math.min(total, words));
    const top = (paneRef.current?.clientHeight ?? 0) * READ_AT - heightAt(marks.current, said.current);
    if (textRef.current) textRef.current.style.transform = `translate3d(0, ${top}px, 0)`;
    if (leftRef.current) leftRef.current.textContent = formatLength(Math.ceil(((total - said.current) * 60) / wpm));
    let at = 0;
    while (at < starts.length - 1 && starts[at + 1] <= said.current) at++;
    setLine(at);
  }, [total, starts, wpm]);

  const { playing, setPlaying } = useClock((dt) => {
    goTo(said.current + (dt * wpm) / 60);
    return said.current < total;
  });
  const toggle = () => {
    if (!playing && said.current >= total) goTo(0);
    setPlaying(!playing && total > 0);
  };

  /* The height of every paragraph, measured again when the type size, the
     text or the width of the pane changes it. */
  const measure = useCallback(() => {
    const blocks = [...(textRef.current?.children ?? [])] as HTMLElement[];
    const last = blocks[blocks.length - 1];
    marks.current = [
      ...blocks.map((b, i) => ({ words: starts[i], y: b.offsetTop })),
      ...(last ? [{ words: total, y: last.offsetTop + last.offsetHeight }] : []),
    ];
    goTo(said.current);
  }, [starts, total, goTo]);
  useLayoutEffect(measure, [measure, size]);
  useEffect(() => {
    const watcher = new ResizeObserver(measure);
    if (paneRef.current) watcher.observe(paneRef.current);
    if (textRef.current) watcher.observe(textRef.current);
    return () => watcher.disconnect();
  }, [measure]);

  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
    goTo(starts[Math.max(0, lines.findIndex((l) => l.shot >= from))] ?? 0);
    // Only on opening: later the reader decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const leave = () => onLeave(lines[line]?.shot ?? from);
  const pace = (by: 1 | -1) => change({ wpm: within(WPM, wpm + by * WPM.step) });
  const zoom = (by: 1 | -1) => change({ size: within(SIZE, size + by * SIZE.step) });

  const back = () => {
    // To the start of this paragraph first. One without words begins where
    // the next does, and would hold the reader there.
    const before = said.current > starts[line] + 1 ? said.current : starts[line];
    goTo([...starts].reverse().find((s) => s < before) ?? 0);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    switch (e.key) {
      case " ": if (ownsSpace(e.target)) return; toggle(); break;
      case "Escape": leave(); break;
      case "ArrowUp": pace(1); break;
      case "ArrowDown": pace(-1); break;
      case "ArrowLeft": back(); break;
      case "ArrowRight": goTo(starts[line + 1] ?? total); break;
      case "Home": goTo(0); break;
      case "+": case "=": zoom(1); break;
      case "-": zoom(-1); break;
      case "m": case "M": change({ mirror: !mirror }); break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div ref={rootRef} className="shots-prompt" tabIndex={-1} role="region" aria-label="Teleprompter" onKeyDown={onKeyDown}>
      <div ref={paneRef} className="shots-prompt__pane" data-mirror={mirror || undefined}
        onClick={toggle}
        onWheel={(e) => goTo(wordsAt(marks.current, heightAt(marks.current, said.current) + e.deltaY))}>
        {total > 0 ? (
          <>
            <div ref={textRef} className="shots-prompt__text" style={{ fontSize: size }}>
              {lines.map((l, i) => <p key={i} data-said={i < line || undefined}>{l.text}</p>)}
            </div>
            <span className="shots-prompt__mark" aria-hidden="true"><Icon name="play" weight="fill" size={16} /></span>
          </>
        ) : (
          <p className="shots-play__empty">There is no voiceover yet. Write what the voice says in a shot, and it shows up here.</p>
        )}
      </div>
      <div className="shots-bar" onMouseDown={keepKeys(rootRef)}>
        <Button variant="icon" icon={playing ? "pause" : "play"} aria-label={playing ? "Pause" : "Start"} title="Space"
          disabled={total === 0} onClick={toggle} />
        <span className="shots-bar__time"><span ref={leftRef} /> left</span>
        <Stepper label="Speed" value={`${wpm} words a minute`} short={`${wpm} wpm`} keys="Up and Down"
          onLess={wpm > WPM.min ? () => pace(-1) : undefined} onMore={wpm < WPM.max ? () => pace(1) : undefined} />
        <Stepper label="Text size" value={`${size} pixels`} short={`${size} px`} keys="+ and -"
          onLess={size > SIZE.min ? () => zoom(-1) : undefined} onMore={size < SIZE.max ? () => zoom(1) : undefined} />
        <button type="button" role="switch" aria-checked={mirror} className="shots-switch" title="Mirror the text for a glass in front of the lens (M)"
          onClick={() => change({ mirror: !mirror })}>
          <span className="shots-switch__knob" aria-hidden="true" />
          Mirror
        </button>
        <span className="shots-bar__gap" />
        <Button variant="icon" icon="close" aria-label="Leave the teleprompter" title="Leave (Esc)" onClick={leave} />
      </div>
    </div>
  );
}

function Stepper({ label, value, short, keys, onLess, onMore }: {
  label: string; value: string; short: string; keys: string; onLess?: () => void; onMore?: () => void;
}) {
  // Not `disabled` at the end of the range: that takes the keyboard from the
  // button, and with it every key of the teleprompter.
  return (
    <span className="shots-stepper" role="group" aria-label={`${label}: ${value}`} title={`${label} (${keys})`}>
      <button type="button" className="shots__icon" aria-label={`Less, ${label.toLowerCase()}`} aria-disabled={!onLess} onClick={onLess}>
        <Icon name="minimize" size={14} />
      </button>
      <span className="shots-stepper__value" aria-live="polite">{short}</span>
      <button type="button" className="shots__icon" aria-label={`More, ${label.toLowerCase()}`} aria-disabled={!onMore} onClick={onMore}>
        <Icon name="plus" size={14} />
      </button>
    </span>
  );
}
