import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { SplashScreen } from "./SplashScreen";

const splash = () => document.querySelector<HTMLElement>(".splash");
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe("the opening screen", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("stays for as long as the session loads, and says so", () => {
    render(<SplashScreen ready={false} />);
    wait(60_000);
    expect(screen.getByRole("status", { name: "Opening sparkBook" })).toBe(splash());
    expect(splash()!.dataset.leaving).toBeUndefined();
  });

  it("leaves with a movement that ends on its own, and says nothing while it does", () => {
    const { rerender } = render(<SplashScreen ready={false} />);
    wait(1500);
    rerender(<SplashScreen ready />);
    expect(splash()!.dataset.leaving).toBe("true");
    expect(screen.queryByRole("status")).toBeNull();
    wait(520);
    expect(splash()).toBeNull();
  });

  it("is gone at once after a start too short to have shown it", () => {
    const { rerender } = render(<SplashScreen ready={false} />);
    wait(50);
    rerender(<SplashScreen ready />);
    expect(splash()).toBeNull();
  });

  it("is gone at once with reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { rerender } = render(<SplashScreen ready={false} />);
    wait(1500);
    rerender(<SplashScreen ready />);
    expect(splash()).toBeNull();
  });
});
