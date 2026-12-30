/* The mark behind a chosen button measures the page when it moves, and
   only then. It once did so whenever anything near it was drawn again,
   which made the page lay out all of its text on every keystroke. */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { chosenMark, motion } from "./index";

afterEach(cleanup);

const row = (chosen: string, note: string) => (
  <div>
    {note}
    {["a", "b"].map((id) => <button key={id}>{id === chosen && <motion.i {...chosenMark("test")} />}</button>)}
  </div>
);

it("measures when the choice changes and not when the rest is drawn again", async () => {
  const { rerender } = render(row("a", "1"));
  await new Promise((r) => setTimeout(r, 50));
  const measured = vi.spyOn(Element.prototype, "getBoundingClientRect");
  rerender(row("a", "2"));
  await new Promise((r) => setTimeout(r, 50));
  expect(measured).not.toHaveBeenCalled();
  rerender(row("b", "2"));
  await new Promise((r) => setTimeout(r, 50));
  expect(measured).toHaveBeenCalled();
});
