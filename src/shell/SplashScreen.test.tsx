import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MARK_B, MARK_SPARK } from "@ui/Logo";
import { SplashScreen } from "./SplashScreen";
import { WindowBoundary } from "./WindowBoundary";

vi.mock("@bridge/page", () => ({ reportError: () => {} }));

const page = new DOMParser().parseFromString(readFileSync("index.html", "utf8"), "text/html");
const splash = () => document.getElementById("splash");
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe("the opening screen", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
    document.body.prepend(document.importNode(page.getElementById("splash")!, true));
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); splash()?.remove(); });

  it("shows the logo of the app", () => {
    expect([...splash()!.querySelectorAll("path")].map((p) => p.getAttribute("d"))).toEqual([MARK_B, MARK_SPARK]);
    expect(splash()!.querySelector(".splash__name")!.textContent).toBe("sparkBook");
  });

  it("stays for as long as the session loads, and says so", () => {
    render(<SplashScreen ready={false} />);
    wait(60_000);
    expect(screen.getByRole("status", { name: "Opening sparkBook" })).toBe(splash());
    expect(splash()!.dataset.ready).toBeUndefined();
  });

  it("lets clicks through at once, and slides away when the session has been drawn", () => {
    const { rerender } = render(<SplashScreen ready={false} />);
    rerender(<SplashScreen ready />);
    expect(splash()!.dataset.ready).toBe("");
    expect(splash()!.dataset.leaving).toBeUndefined();
    expect(screen.queryByRole("status")).toBeNull();
    wait(40);
    expect(splash()!.dataset.leaving).toBe("");
    // The letters end their own animation, which is not the end of the slide.
    splash()!.querySelector("span")!.dispatchEvent(new Event("animationend", { bubbles: true }));
    expect(splash()).not.toBeNull();
    splash()!.dispatchEvent(new Event("animationend"));
    expect(splash()).toBeNull();
  });

  it("goes in a window that does not play the slide", () => {
    render(<SplashScreen ready />);
    wait(3000);
    expect(splash()).toBeNull();
  });

  it.each([
    ["until the window is drawn smoothly", [100, 2100, 2300, 2320], 3],
    ["but not for long", [100, 2100, 2400, 2701, 3000], 3],
  ])("waits %s", (_name, times, slides) => {
    let next: FrameRequestCallback | undefined;
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => { next = f; return 1; });
    render(<SplashScreen ready />);
    times.slice(0, slides + 1).forEach((t, i) => {
      expect(splash()!.dataset.leaving, `before frame ${i}`).toBeUndefined();
      next!(t);
    });
    expect(splash()!.dataset.leaving).toBe("");
  });

  it("is gone at once with reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    render(<SplashScreen ready />);
    expect(splash()).toBeNull();
  });

  it("does not cover the message when the window cannot be drawn", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Broken = () => { throw new Error("no"); };
    render(<WindowBoundary><Broken /></WindowBoundary>);
    expect(screen.getByRole("alert").textContent).toContain("stopped working");
    expect(splash()).toBeNull();
  });
});
