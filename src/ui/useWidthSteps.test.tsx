import { StrictMode, useRef } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWidthSteps } from "./useWidthSteps";

let observed: { el: Element; tell: () => void }[] = [];
let width = 0;

beforeEach(() => {
  observed = [];
  vi.stubGlobal("ResizeObserver", class {
    constructor(private tell: () => void) {}
    observe(el: Element) { observed.push({ el, tell: this.tell }); }
    disconnect() { observed = observed.filter((o) => o.tell !== this.tell); }
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const STEPS = [480, 760];
function Box({ ready = true, pad = 0 }: { ready?: boolean; pad?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useWidthSteps(ref, STEPS);
  return ready ? <div ref={ref} data-testid="box" style={{ padding: `0 ${pad}px` }} /> : <p>Loading</p>;
}
const from = () => screen.getByTestId("box").dataset.from;
const resize = (to: number) => act(() => { width = to; observed.forEach((o) => o.tell()); });

describe("useWidthSteps", () => {
  it("names the widths that are reached, from the first paint on", () => {
    width = 500;
    render(<StrictMode><Box /></StrictMode>);
    expect(from()).toBe("480");
    resize(760);
    expect(from()).toBe("480 760");
    resize(479);
    expect(from()).toBe("");
  });

  it("leaves the padding out, and keeps the layout while hidden", () => {
    width = 500;
    render(<Box pad={20} />);
    expect(from()).toBe("");
    resize(520);
    expect(from()).toBe("480");
    resize(0);
    expect(from()).toBe("480");
  });

  it("starts when the element shows up later, and stops with it", () => {
    width = 800;
    const { rerender, unmount } = render(<Box ready={false} />);
    expect(observed).toHaveLength(0);
    rerender(<Box />);
    expect(from()).toBe("480 760");
    rerender(<Box ready={false} />);
    expect(observed).toHaveLength(0);
    rerender(<Box />);
    unmount();
    expect(observed).toHaveLength(0);
  });
});
