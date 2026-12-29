/* ============================================================
   sparkBook · src/editor/MediaPlayer/time.ts
   Clock and rate formatting for the transport.
   ============================================================ */

/** Playback rates the speed menu and the `<` / `>` keys step through. */
export const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4] as const;

/**
 * 0:07 · 4:05 · 1:02:03. Hours appear when `ref` (normally the duration)
 * reaches an hour, so the readout keeps one width for the whole file.
 * Non-finite input (unknown duration, live streams) renders as "--:--".
 */
export function formatTime(seconds: number, ref: number = seconds): string {
  if (!Number.isFinite(seconds)) return "--:--";
  const neg = seconds < 0;
  let s = Math.floor(Math.abs(seconds) + 1e-6);
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  const showHours = h > 0 || (Number.isFinite(ref) && Math.abs(ref) >= 3600);
  const ss = String(s).padStart(2, "0");
  const body = showHours ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
  return neg ? `-${body}` : body;
}

/** What is left to play, for the clock's other face. Never below zero:
    the picture can run a frame past the length the file states. */
export function formatRemaining(time: number, duration: number): string {
  return `-${formatTime(Math.max(0, duration - time), duration)}`;
}

/** Where to send a player for the end of its file. Sent to the length
    itself, WebKitGTK starts a streamed film over. */
export const lastMoment = (duration: number) => Math.max(0, duration - 0.005);

/** 1× · 1.5× · 0.25× */
export function formatRate(rate: number): string {
  return `${Number(rate.toFixed(2))}×`;
}

/** The next rate above (`dir` 1) or below (-1) `rate`, clamped to the list. */
export function stepRate(rate: number, dir: 1 | -1): number {
  if (dir > 0) return RATES.find((r) => r > rate + 1e-6) ?? RATES[RATES.length - 1];
  return [...RATES].reverse().find((r) => r < rate - 1e-6) ?? RATES[0];
}

/** Snap a measured frame rate to the broadcast rate it almost certainly is. */
export function snapFps(fps: number): number {
  const common = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 90, 120];
  let best = fps;
  let bestErr = Infinity;
  for (const c of common) {
    const err = Math.abs(c - fps) / c;
    if (err < bestErr) { best = c; bestErr = err; }
  }
  return bestErr < 0.04 ? best : Math.round(fps);
}

/**
 * The frame rate behind a run of presented frame times. Dropped frames
 * only make gaps longer, so the shortest gap is the truth; the gaps close
 * to it are averaged because WebM rounds times to a millisecond, and one
 * 16 ms gap on its own reads as 62.5 frames a second.
 */
export function estimateFps(times: readonly number[]): number | null {
  const gaps: number[] = [];
  for (let i = 1; i < times.length; i++) {
    const gap = times[i] - times[i - 1];
    if (gap > 0.002 && gap < 1.1) gaps.push(gap);
  }
  if (gaps.length < 8) return null;
  const least = Math.min(...gaps);
  const near = gaps.filter((g) => g < least * 1.5);
  return snapFps(near.length / near.reduce((sum, g) => sum + g, 0));
}

/** How much earlier than it starts a frame may be asked for, in seconds.
    Times are rounded on the way. */
const EARLY = 0.0005;

/** Row of the frame that is up at `t` in a list of when each starts. */
export function frameIndex(starts: Float64Array, t: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= t + EARLY) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** The same without a list, where frames come at an even rate. */
export function evenStart(t: number, fps: number): number {
  // 23.976 is 24000/1001. Over a film the difference grows to a frame.
  const ntsc = Math.round(fps * 1.001) / 1.001;
  const rate = Math.abs(ntsc - fps) < 0.002 ? ntsc : fps;
  return Math.floor(t * rate + 0.05) / rate;
}
