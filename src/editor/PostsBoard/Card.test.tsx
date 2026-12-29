/* sparkBook — the keyboard around a card's date */
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { parsePost } from "@/content/post";
import { Card } from "./Card";

afterEach(cleanup);

describe("a card's date", () => {
  it("gives the keyboard back to the card on Escape", async () => {
    const post = parsePost("---\ntitle: Alpha\ndate: 2026-12-30T09:00\n---\n\nText.\n");
    const nothing = () => {};
    render(<Card path="/p/a.post.md" post={post} on="board" lifted={false} onOpen={nothing} onStatus={nothing} onDate={nothing} onStep={() => false} onPointerDown={nothing} />);
    const more = screen.getByRole("button", { name: "Move or open Alpha" });
    act(() => more.focus());
    fireEvent.keyDown(more, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Change date" }));
    await waitFor(() => expect(document.activeElement?.className).toContain("soc-cal__day"));

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(document.querySelector(".soc-datepop")).toBeNull());
    await act(() => new Promise<void>((r) => setTimeout(r, 20)));
    expect(document.activeElement).toBe(more);
  });
});
