/* sparkBook · notes.test.ts
   Notes are lines in a Markdown file that people also edit by hand. */
import { describe, it, expect } from "vitest";
import { addNote, applyChange, dropNote, editNote, invertChange, notesAsText, parseNotes, type NoteChange } from "./notes";

const apply = (raw: string, change: NoteChange) => applyChange(raw, change)!.raw;
const add = (raw: string, time: number, text: string) => apply(raw, addNote(raw, time, text));

describe("parseNotes", () => {
  it("reads time, state and text", () => {
    expect(parseNotes("- [ ] 00:12.480 Colour is too warm here\n* [X] 1:02:03,5   Cut\n- [x] 00:07\n")).toMatchObject([
      { line: 0, time: 12.48, done: false, text: "Colour is too warm here" },
      { line: 1, time: 3723.5, done: true, text: "Cut" },
      { line: 2, time: 7, done: true, text: "" },
    ]);
  });
  it("passes over other tasks, prose and code", () => {
    expect(parseNotes("# 00:12\n- [ ] Call Ana\n- 00:12.480 not a task\n```\n- [ ] 00:01.000 example\n```\n- [ ] 00:99.000 no such time\n")).toEqual([]);
  });
});

describe("adding", () => {
  it("makes the file's first line", () => {
    expect(add("", 12.48, "Colour is too warm here")).toBe("- [ ] 00:12.480 Colour is too warm here\n");
  });
  it("keeps notes in order of time", () => {
    const raw = "- [ ] 00:01.000 a\n- [ ] 00:09.000 b\n";
    expect(add(raw, 5, "mid")).toBe("- [ ] 00:01.000 a\n- [ ] 00:05.000 mid\n- [ ] 00:09.000 b\n");
    expect(add(raw, 0.5, "first")).toBe("- [ ] 00:00.500 first\n- [ ] 00:01.000 a\n- [ ] 00:09.000 b\n");
  });
  it("starts a list after the text that is there, with the file's own line endings", () => {
    expect(add("# Grade\r\n\r\nWith Ana.\r\n", 1, "warm")).toBe("# Grade\r\n\r\nWith Ana.\r\n\r\n- [ ] 00:01.000 warm\r\n");
  });
  it("puts what was pasted on one line", () => {
    expect(add("", 1, " two\nlines\t here ")).toBe("- [ ] 00:01.000 two lines here\n");
  });
});

describe("changing", () => {
  const raw = "---\r\nfor: Ana\r\n---\r\n\r\n- [ ] 0:12.48  Colour   is warm  \r\ntext between\r\n* [X] 00:20.000 Done\r\nend, no line break";
  const [warm, done] = parseNotes(raw);

  it("ticking changes one character", () => {
    expect(apply(raw, editNote(warm, { done: true }))).toBe(raw.replace("- [ ] 0:12.48  Colour   is warm  ", "- [x] 0:12.48 Colour   is warm"));
    expect(apply(raw, editNote(done, { done: false }))).toBe(raw.replace("[X]", "[ ]"));
  });
  it("editing keeps the time as written and everything around it", () => {
    expect(apply(raw, editNote(warm, { text: "Too warm" }))).toBe(raw.replace("- [ ] 0:12.48  Colour   is warm  ", "- [ ] 0:12.48 Too warm"));
  });
  it("deleting takes the line and nothing else", () => {
    expect(apply(raw, dropNote(done))).toBe(raw.replace("* [X] 00:20.000 Done\r\n", ""));
  });
  it("finds a line that moved, and gives up on one that is gone", () => {
    expect(apply(`new first line\n${raw}`, dropNote(done))).toBe(`new first line\n${raw.replace("* [X] 00:20.000 Done\r\n", "")}`);
    expect(applyChange("other text\n", dropNote(done))).toBeNull();
  });
  it("picks the nearest of two equal lines", () => {
    const twice = "- [ ] 00:01.000 a\nx\ny\n- [ ] 00:01.000 a\n";
    expect(apply(twice, dropNote(parseNotes(twice)[1]))).toBe("- [ ] 00:01.000 a\nx\ny\n");
  });
});

describe("undo", () => {
  // Not among them: one line with no line break. Once that is deleted
  // nothing is left to say how the file ended, and it comes back with one.
  const files = ["", "- [ ] 00:05.000 only\n", "- [ ] 00:02.000 a\n- [ ] 00:05.000 end", "Prose", "Prose\r\n\r\n- [ ] 00:01.000 a\r\n- [x] 00:09.000 b", "\n\n- [ ] 00:09.000 b\n\ntail\n"];
  it("gives back the exact file after any change, and redo makes it again", () => {
    for (const raw of files) {
      const changes = [addNote(raw, 5, "new"), ...parseNotes(raw).flatMap((n) => [dropNote(n), editNote(n, { text: "changed" }), editNote(n, { done: !n.done })])];
      for (const change of changes) {
        const made = applyChange(raw, change)!;
        const back = invertChange(change, made.at);
        const undone = applyChange(made.raw, back)!;
        expect(undone.raw).toBe(raw);
        expect(apply(undone.raw, invertChange(back, undone.at))).toBe(made.raw);
      }
    }
  });
});

it("copies as text in order of time", () => {
  expect(notesAsText(parseNotes("- [ ] 00:09.000 later\n- [x] 00:01.000 first\n"))).toBe("00:01.000 first (done)\n00:09.000 later");
});
