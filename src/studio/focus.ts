/* sparkBook · src/studio/focus.ts
   Where the keyboard goes when what had it is taken away. */

/** Surfaces are split into chunks, so what is looked for can mount late. */
function focusFirst(selector: string, tries: number) {
  const el = document.querySelector<HTMLElement>(selector);
  if (el) el.focus({ preventScroll: true });
  else if (tries > 0) setTimeout(() => focusFirst(selector, tries - 1), 50);
}
export const focusBox = () => void setTimeout(() => focusFirst(".director:not([hidden]) .composer textarea", 2));
export const focusStage = () => void setTimeout(() => focusFirst(".stage > :not([hidden]) [data-takes-keys], .stage > [data-takes-keys], .stage > [data-sound]:not([hidden]) > [tabindex]", 30));
