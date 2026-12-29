// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NumberField } from "./NumberField";

afterEach(cleanup);

const heard = vi.fn();
function Field({ start, min, max }: { start: number; min?: number; max?: number }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <NumberField aria-label="n" value={value} min={min} max={max} onChange={(v) => { heard(v); setValue(v); }} />
      <button onClick={() => setValue(start)}>undo</button>
    </>
  );
}
const field = () => screen.getByLabelText("n") as HTMLInputElement;
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const setup = (start: number, min?: number, max?: number) => {
  heard.mockClear();
  render(<Field start={start} min={min} max={max} />);
};

describe("NumberField", () => {
  it("leaves what is typed alone on the way to a number", () => {
    setup(960, 16, 8192);
    for (const step of ["", "1", "19", "192", "1920"]) {
      type(step);
      expect(field().value).toBe(step);
    }
    expect(heard.mock.calls.flat()).toEqual([19, 192, 1920]);
  });

  it("goes to the nearest it takes when it is left, and back when it is empty", () => {
    setup(60, 1, 120);
    type("500");
    fireEvent.blur(field());
    expect(field().value).toBe("120");
    type("");
    fireEvent.blur(field());
    expect(field().value).toBe("120");
    expect(heard.mock.calls.flat()).toEqual([120]);
  });

  it("shows a value that changed elsewhere", () => {
    setup(3000, 100);
    type("5000");
    fireEvent.click(screen.getByText("undo"));
    expect(field().value).toBe("3000");
  });
});
