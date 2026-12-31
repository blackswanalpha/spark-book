/* sparkBook · src/console/views/now/keepFocus.ts · the keyboard stays on what it was on. */
import { useEffect, type RefObject } from "react";

const thingOf = (el: Element | null) => el?.closest<HTMLElement>("[data-thing]")?.dataset.thing;

/** A list that is asked for again and again takes rows away and puts them
    into another section. The keyboard follows the row that had it, or goes
    to what took its place, and never back to the start of the window. */
export function useKeptFocus(view: RefObject<HTMLElement>) {
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    let had: { button: HTMLElement; thing?: string; at: number } | null = null;
    const buttons = () => [...el.querySelectorAll<HTMLElement>("button:not(:disabled), [tabindex='0']")];
    const onFocus = (e: FocusEvent) => {
      const button = e.target as HTMLElement;
      had = el.contains(button) ? { button, thing: thingOf(button), at: buttons().indexOf(button) } : null;
    };
    // Whoever clicked beside it is done with it. A row that goes away blurs too.
    const onBlur = () => setTimeout(() => {
      if (had?.button.isConnected && document.hasFocus() && document.activeElement !== had.button) had = null;
    });
    const onChange = () => {
      if (!had) return;
      if (had.button.isConnected) { had.at = buttons().indexOf(had.button); return; }
      const { thing, at } = had;
      had = null;
      if (document.activeElement && document.activeElement !== document.body) return;
      const row = thing === undefined ? undefined : [...el.querySelectorAll<HTMLElement>("[data-thing]")].find((r) => r.dataset.thing === thing);
      const left = buttons();
      (row?.querySelector<HTMLElement>("[data-row]") ?? left[Math.min(at, left.length - 1)])?.focus({ preventScroll: !row });
    };
    document.addEventListener("focusin", onFocus);
    el.addEventListener("focusout", onBlur);
    const changes = new MutationObserver(onChange);
    changes.observe(el, { childList: true, subtree: true });
    return () => {
      document.removeEventListener("focusin", onFocus);
      el.removeEventListener("focusout", onBlur);
      changes.disconnect();
    };
  }, [view]);
}
