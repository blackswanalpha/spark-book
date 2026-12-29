/* ============================================================
   sparkBook · src/editor/SocialComposer/DateField.tsx
   Picks the day and time of a post. Drawn here because the webview's own
   date field looks and works differently on every system.
   ============================================================ */
import { useEffect, useRef, useState } from "react";
import { Button } from "@ui/Button";
import { Popover, PopoverContent, PopoverTrigger } from "@ui/Popover";
import { atDay, dayOf, fullDayLabel, monthDays, monthLabel, parseTime, shiftDay, shiftMonth, timeOf, timeText, todayIs, weekdayLabel, whenLabel } from "./when";

interface PickerProps {
  value: string | null;
  onChange: (date: string | null) => void;
  onDone: () => void;
}

const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

export function DatePicker({ value, onChange, onDone }: PickerProps) {
  const today = todayIs();
  const chosen = value && dayOf(value);
  const [cursor, setCursor] = useState(chosen ?? today);
  const grid = useRef<HTMLDivElement>(null);
  const byKey = useRef(false);
  const month = cursor.slice(0, 7);
  const days = monthDays(month);

  useEffect(() => {
    if (!byKey.current) return;
    byKey.current = false;
    grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }, [cursor]);

  /** How often the month was turned by its buttons, and which way last. */
  const [turned, setTurned] = useState({ times: 0, by: 0 });
  const turn = (by: number) => {
    setTurned(({ times }) => ({ times: times + 1, by }));
    setCursor(`${shiftMonth(month, by)}-01`);
  };
  const move = (day: string) => { byKey.current = true; setCursor(day); };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = STEPS[e.key];
    if (step) move(shiftDay(cursor, step));
    else if (e.key === "PageUp" || e.key === "PageDown") move(`${shiftMonth(month, e.key === "PageUp" ? -1 : 1)}-01`);
    else if (e.key === "Enter") { onChange(atDay(value, cursor)); onDone(); }
    else return;
    e.preventDefault();
  };

  return (
    <div className="soc-cal">
      <div className="soc-cal__head">
        <span className="soc-cal__month" aria-live="polite">{monthLabel(month)}</span>
        <Button size="sm" variant="icon" icon="chevron-left" aria-label="Previous month" onClick={() => turn(-1)} />
        <Button size="sm" variant="icon" icon="chevron-right" aria-label="Next month" onClick={() => turn(1)} />
      </div>
      <div key={turned.times} className="soc-cal__grid" data-turned={turned.by || undefined} ref={grid} role="grid" aria-label={monthLabel(month)} onKeyDown={onKeyDown}>
        <div role="row" className="soc-cal__row">
          {days.slice(0, 7).map((d) => <span key={d} role="columnheader" className="soc-cal__weekday">{weekdayLabel(d).slice(0, 2)}</span>)}
        </div>
        {Array.from({ length: days.length / 7 }, (_, w) => (
          <div role="row" className="soc-cal__row" key={days[w * 7]}>
            {days.slice(w * 7, w * 7 + 7).map((d) => (
              <span role="gridcell" key={d} aria-selected={d === chosen}>
                <button
                  type="button"
                  className="soc-cal__day"
                  data-out={d.slice(0, 7) !== month || undefined}
                  data-today={d === today || undefined}
                  data-chosen={d === chosen || undefined}
                  tabIndex={d === cursor ? 0 : -1}
                  aria-label={fullDayLabel(d)}
                  onClick={() => { setCursor(d); onChange(atDay(value, d)); }}
                >
                  {Number(d.slice(8))}
                </button>
              </span>
            ))}
          </div>
        ))}
      </div>
      <div className="soc-cal__foot">
        <TimeInput
          value={value ? timeOf(value) : ""}
          onChange={(time) => onChange(`${chosen ?? cursor}${time && `T${time}`}`)}
          onDone={onDone}
        />
        <Button size="sm" variant="ghost" disabled={!value} onClick={() => { onChange(null); onDone(); }}>Clear</Button>
      </div>
    </div>
  );
}

function TimeInput({ value, onChange, onDone }: { value: string; onChange: (time: string) => void; onDone: () => void }) {
  const shown = value ? timeText(value) : "";
  const [typed, setTyped] = useState(shown);
  const [bad, setBad] = useState(false);
  useEffect(() => { setTyped(shown); setBad(false); }, [shown]);

  const take = (): boolean => {
    const time = typed.trim() ? parseTime(typed) : "";
    setBad(time === null);
    if (time === null) return false;
    if (time !== value) onChange(time);
    else setTyped(shown);
    return true;
  };

  return (
    <label className="soc-cal__time">
      <span>Time</span>
      <input
        value={typed}
        placeholder="Any time"
        aria-invalid={bad}
        title={bad ? "Write a time such as 9:30 or 9:30 pm" : undefined}
        onChange={(e) => { setTyped(e.target.value); setBad(false); }}
        onBlur={take}
        onKeyDown={(e) => { if (e.key === "Enter" && take()) onDone(); }}
      />
    </label>
  );
}

export function DateField({ value, onChange }: Omit<PickerProps, "onDone">) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button icon="calendar" aria-label={value ? `Date: ${whenLabel(value)}` : undefined}>
          {value ? whenLabel(value) : "Set a date"}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="soc-datepop"
        aria-label="Date and time"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).querySelector<HTMLElement>('.soc-cal__day[tabindex="0"]')?.focus();
        }}
      >
        <DatePicker value={value} onChange={onChange} onDone={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
