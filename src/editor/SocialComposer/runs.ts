/** A stretch of text to give a class. Later layers win where they overlap. */
export interface Layer { from: number; to: number; tone: string }
export interface Run { from: number; to: number; tone: string | null }

/** `length` characters cut into stretches of one tone each. */
export function runsOf(length: number, layers: Layer[]): Run[] {
  const cuts = [...new Set([0, length, ...layers.flatMap((l) => [l.from, l.to])])]
    .filter((n) => n >= 0 && n <= length).sort((a, b) => a - b);
  const runs: Run[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [from, to] = [cuts[i], cuts[i + 1]];
    const tone = layers.filter((l) => l.from <= from && l.to >= to).at(-1)?.tone ?? null;
    const last = runs.at(-1);
    if (last && last.tone === tone) last.to = to;
    else runs.push({ from, to, tone });
  }
  return runs;
}
