/* A storyboard without shots: the first shot, or a whole script at once. */
import { useState } from "react";
import { Button } from "@ui/Button";
import { insertShots, shotsFromScript } from "@/content/shots";
import { useSurface } from "./surface";

export function EmptyBoard() {
  const { addAfter, edit } = useSurface();
  const [script, setScript] = useState("");
  const count = shotsFromScript(script).length;
  const make = (text: string) => {
    const shots = shotsFromScript(text);
    if (shots.length) edit((raw) => insertShots(raw, 0, shots));
    return shots.length > 0;
  };
  return (
    <div className="shots-empty">
      <h2>No shots yet</h2>
      <p>Plan the video one picture at a time, or start from what the voice says.</p>
      <Button variant="primary" icon="plus" onClick={() => addAfter(-1)}>Add the first shot</Button>
      <label htmlFor="shots-script">Paste a script. Every paragraph becomes a shot with that voiceover.</label>
      <textarea
        id="shots-script"
        rows={6}
        value={script}
        placeholder={"You are losing people in the first second.\n\nHere is how to keep them."}
        onChange={(e) => setScript(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && make(script)) e.preventDefault();
        }}
        onPaste={(e) => {
          if (script.trim() || !make(e.clipboardData.getData("text/plain"))) return;
          e.preventDefault();
        }}
      />
      {count > 0 && (
        <Button onClick={() => make(script)}>{count === 1 ? "Make 1 shot" : `Make ${count} shots`}</Button>
      )}
    </div>
  );
}
