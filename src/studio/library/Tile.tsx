/* sparkBook · src/studio/library/Tile.tsx · a file to put on the stage. */
import { memo, useState } from "react";
import type { Media } from "@bridge/library";
import { hostErrorMessage } from "@bridge/checkpoint";
import { openPath } from "@shell/openDocument";
import { focusStage } from "../focus";
import { nameOf } from "../kinds";
import { FileName } from "./FileName";
import { Thumb } from "./Thumb";

export const putOnStage = (path: string) => void openPath(path).catch((e) => window.dispatchEvent(
  new CustomEvent("spark:toast:error", { detail: {
    title: `Could not open ${nameOf(path)}`,
    body: /larger than/.test(hostErrorMessage(e)) ? "It is larger than 256 MB, which is the most that can be shown. Ask an agent for a smaller copy." : hostErrorMessage(e),
  } }),
));

interface Props {
  file: Media;
  front?: boolean;
  /** Where it is, when another file has the same name. */
  folder?: string;
  tabIndex?: number;
}

export const Tile = memo(function Tile({ file, front = false, folder, tabIndex }: Props) {
  const [over, setOver] = useState(false);
  return (
    <button
      type="button" className="tile" data-opens-file title={file.path} aria-current={front || undefined} tabIndex={tabIndex}
      aria-label={folder ? `${nameOf(file.path)} in ${folder}` : nameOf(file.path)} data-path={file.path}
      onClick={(e) => { putOnStage(file.path); if (!e.detail) focusStage(); }}
      onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}
    >
      <Thumb file={file} over={over} />
      <span className="tile__name"><FileName name={nameOf(file.path)} />{folder && <small>{folder}</small>}</span>
    </button>
  );
});
