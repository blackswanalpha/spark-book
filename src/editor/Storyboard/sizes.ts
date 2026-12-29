/* Shot sizes and camera moves: what to suggest, and which framing guide a
   size stands for however it is written. */

export type GuideKind = "EWS" | "WS" | "MS" | "MCU" | "CU" | "ECU" | "OTS" | "POV" | "INSERT";

export interface Suggestion { value: string; hint?: string }

const SIZES: Array<Suggestion & { kind: GuideKind; also: string[] }> = [
  { kind: "EWS", value: "EWS", hint: "Extreme wide", also: ["xws", "els", "xls", "extreme wide shot", "extreme long shot", "establishing"] },
  { kind: "WS", value: "WS", hint: "Wide", also: ["ls", "fs", "full", "full shot", "wide shot", "long shot"] },
  { kind: "MS", value: "MS", hint: "Medium", also: ["medium shot", "mid", "mid shot", "mws", "mls", "medium wide", "cowboy"] },
  { kind: "MCU", value: "MCU", hint: "Medium close-up", also: ["medium close up"] },
  { kind: "CU", value: "CU", hint: "Close-up", also: ["close up", "close", "closeup"] },
  { kind: "ECU", value: "ECU", hint: "Extreme close-up", also: ["xcu", "bcu", "big close up", "extreme close up"] },
  { kind: "OTS", value: "OTS", hint: "Over the shoulder", also: ["over shoulder"] },
  { kind: "POV", value: "POV", hint: "Point of view", also: [] },
  { kind: "INSERT", value: "Insert", hint: "Detail of an object", also: ["ins", "cutaway", "detail"] },
];

export const SIZE_SUGGESTIONS: Suggestion[] = SIZES.map(({ value, hint }) => ({ value, hint }));

export const MOVE_SUGGESTIONS: Suggestion[] = [
  "static", "push in", "pull out", "pan left", "pan right", "tilt up", "tilt down",
  "dolly in", "dolly out", "track", "follow", "handheld", "zoom in", "zoom out", "crane", "orbit", "whip pan",
].map((value) => ({ value }));

const plain = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, " ").trim();
const BY_NAME = new Map(SIZES.flatMap((s) => (
  [s.value, s.hint!, ...s.also].map((n) => [plain(n), s] as const)
)));

export const guideFor = (size: string): GuideKind | null => BY_NAME.get(plain(size))?.kind ?? null;

/** "cu" as people type it, "CU" as the file writes it. */
export function tidySize(text: string): string {
  const typed = text.trim();
  return SIZES.find((s) => s.value.toLowerCase() === typed.toLowerCase())?.value ?? typed;
}

/** Suggestions for `text`, those that start with it first. */
export function matching(all: Suggestion[], text: string): Suggestion[] {
  const q = plain(text);
  if (!q) return all;
  const at = ({ value, hint }: Suggestion) => {
    const names = [plain(value), plain(hint ?? "")];
    return names.some((n) => n.startsWith(q)) ? 0 : names.some((n) => n.includes(q)) ? 1 : 2;
  };
  return all.filter((s) => at(s) < 2).sort((a, b) => at(a) - at(b));
}

/** Width over height of "9:16". Anything that is no ratio counts as 9:16. */
export function ratioOf(aspect: string): number {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:x/]\s*(\d+(?:\.\d+)?)\s*$/i.exec(aspect);
  const ratio = m ? Number(m[1]) / Number(m[2]) : NaN;
  return ratio > 0.2 && ratio < 5 ? ratio : 9 / 16;
}
