/* ============================================================
   sparkBook · src/studio/ModeSwitch.tsx
   Terminal or Studio. It stands at the same place in both, and says in
   Terminal mode how many threads wait for the user.
   ============================================================ */
import { memo } from "react";
import { Icon } from "@ui/Icon";
import { chosenMark, motion } from "@motion/index";
import { needsYou, useThreads } from "@store/threads";
import type { Mode } from "@store/settings";
import { isMac } from "@shell/shortcuts";
import { setMode, useStudioMode } from "./mode";
import { plural } from "./director/words";
import "./ModeSwitch.css";

const MODES: { id: Mode; label: string; icon: string; about: string }[] = [
  { id: "terminal", label: "Terminal", icon: "terminal", about: "Files, tabs and shells" },
  { id: "studio", label: "Studio", icon: "mode-storyboard", about: "Your agents, and what they make" },
];
const KEYS = isMac ? "⌘⇧D" : "Ctrl+Shift+D";

/** `place` tells the two apart: in the sidebar, or in the bar without one. */
export const ModeSwitch = memo(function ModeSwitch({ place }: { place: "side" | "bar" }) {
  const studio = useStudioMode();
  const waiting = useThreads((s) => s.threads.filter((t) => !t.settled && needsYou(t)).length);
  return (
    <div className={`modes modes--${place}`} role="group" aria-label="Mode">
      {MODES.map((m) => {
        const on = (m.id === "studio") === studio;
        const count = m.id === "studio" && !studio ? waiting : 0;
        return (
          <button
            key={m.id}
            type="button"
            aria-pressed={on}
            aria-label={count ? `${m.label}, ${plural(count, "thread")} waiting` : m.label}
            title={`${m.about} (${KEYS} switches)`}
            onClick={() => setMode(m.id)}
          >
            {on && <motion.i className="modes__mark" {...chosenMark(`mode-${place}`)} />}
            <Icon name={m.icon} size={14} />
            <span>{m.label}</span>
            {count > 0 && <b className="modes__count">{count}</b>}
          </button>
        );
      })}
    </div>
  );
});
