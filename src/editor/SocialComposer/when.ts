/* ============================================================
   sparkBook · src/editor/SocialComposer/when.ts

   Days and times of posts. A post's date is local wall-clock text
   ("2026-12-30T09:00") and stays text: a round trip through Date would
   shift it when the clocks change.
   ============================================================ */

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const utc = (day: string) => new Date(`${day}T00:00:00Z`);

/** Where a post lands that had no date before. */
export const FIRST_TIME = "09:00";

export const dayOf = (date: string) => date.slice(0, 10);
export const timeOf = (date: string) => date.slice(11);

export const todayIs = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
export const nowIs = (now = new Date()) => `${todayIs(now)}T${pad(now.getHours())}:${pad(now.getMinutes())}`;

/** `date` on another day, at the time it had. */
export const atDay = (date: string | null, day: string) => day + (date === null ? `T${FIRST_TIME}` : date.slice(10));

export function shiftDay(day: string, by: number): string {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + by);
  return ymd(d);
}

/** `month` and the result are "YYYY-MM". */
export function shiftMonth(month: string, by: number): string {
  const d = utc(`${month}-01`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return ymd(d).slice(0, 7);
}

/** 1 is Monday, 7 is Sunday. */
export function firstWeekday(): number {
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & {
    getWeekInfo?: () => { firstDay: number };
    weekInfo?: { firstDay: number };
  };
  return (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1;
}

/** The days of `month`, with those before and after it that fill its weeks. */
export function monthDays(month: string, weekStart = firstWeekday()): string[] {
  const first = `${month}-01`;
  const days: string[] = [];
  let day = shiftDay(first, -((utc(first).getUTCDay() - weekStart + 7) % 7));
  do {
    for (let i = 0; i < 7; i++) days.push(shiftDay(day, i));
    day = shiftDay(day, 7);
  } while (day.slice(0, 7) === month);
  return days;
}

const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" });
const DAY = format({ weekday: "short", day: "numeric", month: "short" });
const DAY_AND_YEAR = format({ weekday: "short", day: "numeric", month: "short", year: "numeric" });
const DAY_IN_FULL = format({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
const MONTH = format({ month: "long", year: "numeric" });
const WEEKDAY = format({ weekday: "short" });
const TIME = format({ hour: "numeric", minute: "2-digit" });

export const dayLabel = (day: string, today = todayIs()) =>
  (day.slice(0, 4) === today.slice(0, 4) ? DAY : DAY_AND_YEAR).format(utc(day));
export const fullDayLabel = (day: string) => DAY_IN_FULL.format(utc(day));
export const monthLabel = (month: string) => MONTH.format(utc(`${month}-01`));
export const weekdayLabel = (day: string) => WEEKDAY.format(utc(day));
export const timeLabel = (time: string) => TIME.format(new Date(`1970-01-01T${time}:00Z`));

export function whenLabel(date: string): string {
  const time = timeOf(date);
  return time ? `${dayLabel(dayOf(date))}, ${timeLabel(time)}` : dayLabel(dayOf(date));
}

/** What someone typed as a time, as "HH:MM", or null. */
export function parseTime(typed: string): string | null {
  const m = /^(\d{1,2})(?:[:.h ]?(\d\d))?\s*([ap])?\.?\s*(?:m\.?)?$/i.exec(typed.trim());
  if (!m) return null;
  let hour = Number(m[1]);
  const half = m[3]?.toLowerCase();
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === "p" ? 12 : 0);
  }
  const minute = Number(m[2] ?? 0);
  return hour < 24 && minute < 60 ? `${pad(hour)}:${pad(minute)}` : null;
}

/** A time in the field it is typed in: as written where the reader lives, if
    that can be read back, and as "14:05" where it says "오후 2:05". */
export function timeText(time: string): string {
  const label = timeLabel(time);
  return parseTime(label) === time ? label : time;
}
