/* ============================================================
   sparkBook · src/editor/CodeEditor/play.ts

   Small answers to what was just done, in every text surface. The
   movements are in editor.css.
   ============================================================ */

/** Plays the animation of a class from its start. The class is put on by
    the hand that ticked or asked, and not by the state it led to: undo and
    a page that is drawn again lead there too. */
export function play(el: HTMLElement, name: "is-ticked" | "is-nudged"): void {
  el.classList.remove(name);
  // Read for the page to see the element without it.
  void el.offsetWidth;
  el.classList.add(name);
}
