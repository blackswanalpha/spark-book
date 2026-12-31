/* ============================================================
   sparkBook · src/console/views/now/Activity.tsx
   How much was asked of agents here, day by day. The sentence says it
   without the picture, and each day can be read by pointer and by key.
   ============================================================ */
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { DayCount } from "@bridge/console";
import { plural } from "@studio/director/words";
import { useWidthSteps } from "@ui/useWidthSteps";
import { Section } from "../../parts";

const DAYS = 84;
/** Days that the name of a month takes on the axis at the narrowest. */
const NAME = 9;
/** Widths from which a day gets a pixel more. Whole pixels keep bars even. */
const STEPS = [4, 5, 6, 7].map((px) => px * DAYS);

const two = (n: number) => String(n).padStart(2, "0");

/** Every one of the last 12 weeks' days, also those without a prompt. */
export function lastDays(counts: readonly DayCount[], now: number): { at: Date; prompts: number }[] {
  const known = new Map(counts.map((c) => [c.day, c.prompts]));
  return Array.from({ length: DAYS }, (_, i) => {
    const at = new Date(now);
    // Noon, so that a change of the clock does not skip a day.
    at.setHours(12, 0, 0, 0);
    at.setDate(at.getDate() - (DAYS - 1 - i));
    return { at, prompts: known.get(`${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`) ?? 0 };
  });
}

export function Activity({ counts, now }: { counts: readonly DayCount[]; now: number }) {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const days = useMemo(() => lastDays(counts, today), [counts, today]);
  const strip = useRef<HTMLDivElement>(null);
  useWidthSteps(strip, STEPS);
  const [over, setOver] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);

  const total = days.reduce((n, d) => n + d.prompts, 0);
  if (!total) return null;
  const most = Math.max(...days.map((d) => d.prompts));
  const at = over ?? focused;
  const day = days[at ?? DAYS - 1];
  const words = `${plural(day.prompts, "prompt")} on ${day.at.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}`;
  const months = days.flatMap((d, i) => (d.at.getDate() === 1 || i === 0 ? [{ i, name: d.at.toLocaleDateString(undefined, { month: "short" }) }] : []))
    .filter((m, k, all) => (all[k + 1]?.i ?? DAYS) - m.i >= NAME);
  // As far along as the day is, and never past an end.
  const along = ((at ?? 0) / (DAYS - 1)) * 100;

  const nearest = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setOver(Math.max(0, Math.min(DAYS - 1, Math.floor(((e.clientX - box.left) / box.width) * DAYS))));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const from = focused ?? DAYS - 1;
    const to = {
      ArrowRight: from + 1, ArrowUp: from + 1, ArrowLeft: from - 1, ArrowDown: from - 1,
      PageUp: from + 7, PageDown: from - 7, Home: 0, End: DAYS - 1,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setOver(null);
    setFocused(Math.max(0, Math.min(DAYS - 1, to)));
  };

  return (
    <Section title="Activity">
      <div className="nact" ref={strip}>
        <p>{total.toLocaleString()} {total === 1 ? "prompt" : "prompts"} in the last 12 weeks, on {plural(days.filter((d) => d.prompts).length, "day")}</p>
        <div className="nact__plot">
          <div
            className="nact__days" role="slider" tabIndex={0} aria-label="Prompts on one day"
            aria-valuemin={1} aria-valuemax={DAYS} aria-valuenow={(at ?? DAYS - 1) + 1} aria-valuetext={words}
            onPointerMove={nearest} onPointerLeave={() => setOver(null)}
            onFocus={() => setFocused(over ?? DAYS - 1)} onBlur={() => setFocused(null)} onKeyDown={onKeyDown}
          >
            {days.map((d, i) => (
              <span key={i} data-on={i === at ? "" : undefined}>
                {d.prompts > 0 && <i style={{ height: `${(d.prompts / most) * 100}%` }} />}
              </span>
            ))}
          </div>
          <div className="nact__axis" aria-hidden>
            {at === null
              ? months.map((m) => <span key={m.i} style={{ left: `${(m.i / DAYS) * 100}%` }}>{m.name}</span>)
              : <strong style={{ left: `${along}%`, transform: `translateX(-${along}%)` }}>{words}</strong>}
          </div>
        </div>
      </div>
    </Section>
  );
}
