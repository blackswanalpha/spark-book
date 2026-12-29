/* Where an undo or redo changed a text, so that the caret can go there. */
import type { Storyboard } from "@/content/shots";
import { lengthText, type ShotFieldName } from "./surface";

export interface Place {
  /** Which shot. Without one it is a text of the whole video. */
  index?: number;
  field: ShotFieldName | "title" | "target" | "notes";
}
interface Edit extends Place { was: string; now: string }

const FIELDS = ["name", "size", "move", "action", "voice", "sound"] as const;

function textsOf({ title, target, notes, shots }: Storyboard): Array<Place & { text: string }> {
  return [
    { field: "title", text: title },
    { field: "target", text: lengthText(target) },
    { field: "notes", text: notes },
    ...shots.flatMap((shot, index) => [
      ...FIELDS.map((field) => ({ index, field, text: shot[field] })),
      { index, field: "duration" as const, text: lengthText(shot.duration) },
    ]),
  ];
}

/** The texts that differ. None when shots came or went: then their numbers
    say nothing about which is which. */
export function editsBetween(was: Storyboard, now: Storyboard): Edit[] {
  if (was.shots.length !== now.shots.length) return [];
  const after = textsOf(now);
  return textsOf(was).flatMap(({ text, ...place }, i) => (
    text === after[i].text ? [] : [{ ...place, was: text, now: after[i].text }]
  ));
}
