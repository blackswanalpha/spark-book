import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { arrive, glide } from "./index";

const box = (left: number, top: number) => ({ left, top }) as DOMRect;
const reduced = (matches: boolean) => vi.stubGlobal("matchMedia", () => ({ matches }));

let el: HTMLElement;
let at: DOMRect;
const animate = vi.fn();

beforeEach(() => {
  el = document.createElement("div");
  at = box(0, 0);
  el.getBoundingClientRect = () => at;
  el.animate = animate as unknown as typeof el.animate;
});
afterEach(() => { animate.mockReset(); vi.unstubAllGlobals(); });

it("glides from where a thing was to where it is", () => {
  reduced(false);
  glide([el], () => { at = box(90, -20); });
  expect(animate.mock.calls[0][0]).toEqual({ translate: ["-90px 20px", "0 0"] });
});

it("leaves alone what did not move", () => {
  reduced(false);
  glide([el], () => {});
  expect(animate).not.toHaveBeenCalled();
});

it("makes the change and moves nothing when motion is reduced", () => {
  reduced(true);
  const change = vi.fn(() => { at = box(90, 0); });
  glide([el], change);
  arrive(el);
  expect(change).toHaveBeenCalledOnce();
  expect(animate).not.toHaveBeenCalled();
});
