/* sparkBook · src/ui/Toast.test.tsx */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { Icon } from "./Icon";
import { ToastProvider, useToast } from "./Toast";

// Leaving is animated on real frames, which fake timers do not move.
vi.mock("@motion/index", async (original) => ({
  ...(await original<typeof import("@motion/index")>()),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
}));

let toast: ReturnType<typeof useToast>;
function Grab() { toast = useToast(); return null; }

beforeEach(() => { vi.useFakeTimers(); render(<ToastProvider><Grab /></ToastProvider>); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const closes = () => screen.queryAllByLabelText("Dismiss").length;
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe("toasts", () => {
  it("stay while the pointer is on them, then leave", async () => {
    act(() => toast.success("Saved"));
    fireEvent.pointerEnter(screen.getByRole("status"));
    await pass(20_000);
    expect(closes()).toBe(1);
    fireEvent.pointerLeave(screen.getByRole("status"));
    await pass(5_000);
    expect(closes()).toBe(0);
  });

  it("say a repeated message once", () => {
    act(() => { for (let i = 0; i < 4; i++) toast.error("Could not save", "The disk is full"); });
    act(() => toast.error("Could not save", "Permission denied"));
    expect(closes()).toBe(2);
  });

  it("can be said again after being dismissed", async () => {
    act(() => toast.info("Copied"));
    fireEvent.click(screen.getByLabelText("Dismiss"));
    expect(closes()).toBe(0);
    act(() => toast.info("Copied"));
    expect(closes()).toBe(1);
  });

  it("show a sign for each kind that can be made out", () => {
    const drawn = (name: string) => renderToStaticMarkup(<Icon name={name} size={16} />);
    act(() => { toast.info("Copied"); });
    expect(document.querySelector(".toast svg")!.outerHTML).toBe(drawn("info"));
    expect(drawn("info")).not.toBe(drawn("dot"));
  });
});
