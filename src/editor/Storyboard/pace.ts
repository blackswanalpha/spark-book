/* How far a teleprompter has scrolled. The position is kept in words, so
   changing the speed, the text size or the width keeps the line. */

/** `y` is the height in the text at which `words` words have been said. */
export interface Mark { words: number; y: number }

type Axis = "words" | "y";

function convert(marks: readonly Mark[], value: number, from: Axis, to: Axis): number {
  if (!marks.length) return 0;
  const next = marks.findIndex((m) => m[from] >= value);
  if (next < 0) return marks[marks.length - 1][to];
  if (next === 0) return marks[0][to];
  const a = marks[next - 1];
  const b = marks[next];
  return a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
}

export const heightAt = (marks: readonly Mark[], words: number) => convert(marks, words, "words", "y");
export const wordsAt = (marks: readonly Mark[], y: number) => convert(marks, y, "y", "words");

export const WPM = { min: 60, max: 400, step: 10, normal: 150 };
export const SIZE = { min: 24, max: 120, step: 4, normal: 52 };

export const within = (range: { min: number; max: number }, n: number) => Math.max(range.min, Math.min(range.max, n));
