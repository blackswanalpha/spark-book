/* sparkBook · fakeMedia.ts
   For the tests of this folder: jsdom has <video> without playback, so
   the element is given a memory of what it is told. */
import { vi } from "vitest";
import { act, fireEvent } from "@testing-library/react";

export interface Fake { currentTime: number; duration: number; paused: boolean; ended: boolean; readyState: number; error: { code: number } | null; videoWidth: number }
const fakes = new WeakMap<HTMLMediaElement, Fake>();
export const fake = (el: HTMLMediaElement) => {
  if (!fakes.has(el)) fakes.set(el, { currentTime: 0, duration: NaN, paused: true, ended: false, readyState: 0, error: null, videoWidth: 640 });
  return fakes.get(el)!;
};
for (const key of ["duration", "paused", "ended", "readyState", "error"] as const) {
  Object.defineProperty(HTMLMediaElement.prototype, key, { configurable: true, get(this: HTMLMediaElement) { return fake(this)[key]; } });
}
Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, get(this: HTMLVideoElement) { return fake(this).videoWidth; } });
Object.defineProperty(HTMLMediaElement.prototype, "currentTime", {
  configurable: true,
  get(this: HTMLMediaElement) { return fake(this).currentTime; },
  set(this: HTMLMediaElement, t: number) {
    if (!Number.isFinite(t)) throw new TypeError("The provided double value is non-finite.");
    fake(this).currentTime = t;
    this.dispatchEvent(new Event("timeupdate"));
  },
});
export const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
  fake(this).paused = false;
  this.dispatchEvent(new Event("play"));
  return Promise.resolve();
});
export const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
  fake(this).paused = true;
  this.dispatchEvent(new Event("pause"));
});
export const load = vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});

export const media = () => document.querySelector<HTMLMediaElement>("video, audio")!;
export const root = () => document.querySelector<HTMLElement>(".mp")!;
export const key = (k: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key: k, ...init });

/** Metadata arrives. */
export function ready(duration: number) {
  act(() => {
    Object.assign(fake(media()), { duration, readyState: 4 });
    media().dispatchEvent(new Event("loadedmetadata"));
  });
}
