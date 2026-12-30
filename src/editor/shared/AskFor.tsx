/* sparkBook · src/editor/shared/AskFor.tsx
   Under what a surface cannot show: a way on that stays in the app. */
import { useContext } from "react";
import { Button } from "@ui/Button";
import { AskFor } from "./onlyLook";

/** `what` the agent is to make, such as "a PNG". */
export function AskForButton({ what }: { what: string }) {
  const ask = useContext(AskFor);
  return ask && <Button size="sm" variant="primary" icon="agents" onClick={() => ask(what)}>Ask an agent for {what}</Button>;
}
