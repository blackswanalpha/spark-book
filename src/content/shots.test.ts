import { describe, it, expect } from "vitest";
import {
  cuesOf, duplicateShot, formatLength, insertShot, moveShot, newStoryboard, parseSeconds, parseShots,
  patchBoard, patchShot, removeShot, shotsFromScript, tidyText, toCsv, toSrt, toVoiceover,
  type ShotPatch,
} from "./shots";

const FILE = `---
title: Teaser   # working title
aspect: 9:16
target: 30
client: "Acme: EU"
---

Notes about the whole video stay here.

<!-- keep this -->

## Hook
- size: CU
- move: push in
- duration: 3
- frame: frames/hook.png
- sound: riser
- lens: 35mm

She looks up from the phone.

> You are losing people in the first second.

<!-- alt take: smile -->

The phone lights her face.

> Here is
> why.

---

## Reveal
- duration: 1:05.5

The product turns.

## Close

> Get it today.
`;

/* The way people and agents write one by hand: everything is a field, and
   the headings carry their own numbers. */
const BY_HAND = `# Launch teaser

## 1. Hook
- duration: 3s
- voice: Stop scrolling. This took one evening.
- visual: Hands on a keyboard, close up
- lens: 35mm

## 2. The problem
- Length: 6 sec
- VO: Three apps open,
  and none of them talk to each other.

## 3. Demo

- time: 0:08
- mood: calm
- narration: One window.
- description: Screen recording
`;

const crlf = (s: string) => s.replace(/\n/g, "\r\n");
const names = (raw: string) => parseShots(raw).shots.map((s) => s.name);

/** Where `b` differs from `a`: the replaced text and what replaced it. */
function change(a: string, b: string): { was: string; now: string } {
  let from = 0;
  while (from < a.length && from < b.length && a[from] === b[from]) from++;
  let end = 0;
  while (end < a.length - from && end < b.length - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { was: a.slice(from, a.length - end), now: b.slice(from, b.length - end) };
}

describe("parseShots", () => {
  it("reads the front matter, the notes and the shots", () => {
    const board = parseShots(FILE);
    expect(board).toMatchObject({ title: "Teaser", aspect: "9:16", target: 30 });
    expect(board.notes).toBe("Notes about the whole video stay here.\n\n<!-- keep this -->");
    expect(board.shots).toHaveLength(3);
    expect(board.shots[0]).toEqual({
      name: "Hook", size: "CU", move: "push in", duration: 3, seconds: 3,
      frame: "frames/hook.png", sound: "riser",
      action: "She looks up from the phone.\n\nThe phone lights her face.",
      voice: "You are losing people in the first second.\n\nHere is\nwhy.",
      extra: [{ key: "lens", value: "35mm" }],
    });
  });

  it("reads the same storyboard from a file with CRLF line endings", () => {
    expect(parseShots(crlf(FILE))).toEqual(parseShots(FILE));
  });

  it("reads and changes a picture under the name the file gives it", () => {
    const raw = "## 1. Hook\n- image: frames/a.png\n";
    expect(parseShots(raw).shots[0]).toMatchObject({ frame: "frames/a.png", extra: [] });
    expect(patchShot(raw, 0, { frame: "frames/b.png" })).toBe("## 1. Hook\n- image: frames/b.png\n");
  });

  it("takes the length of a shot without one from its voiceover at 150 words a minute", () => {
    const [, reveal, close] = parseShots(FILE).shots;
    expect(reveal).toMatchObject({ duration: 65.5, seconds: 65.5 });
    expect(close).toMatchObject({ duration: null, seconds: 1.2 });
    expect(parseShots("## Silent").shots[0]).toMatchObject({ duration: null, seconds: 0 });
  });

  it("has defaults for a file with nothing in it", () => {
    expect(parseShots("")).toEqual({ title: "", aspect: "9:16", target: null, notes: "", shots: [] });
  });

  it("keeps a shot whose name is empty", () => {
    expect(names("## One\n\n##\n\ntext\n\n## Three\n")).toEqual(["One", "", "Three"]);
  });

  it("reads fields a formatter has moved below a blank line, in any case and with any bullet", () => {
    expect(parseShots("## A\n\n* Size: WS\n* Duration: 2s\n\nText").shots[0])
      .toMatchObject({ size: "WS", duration: 2, action: "Text" });
  });

  it("leaves a list that is part of the action in the action", () => {
    expect(parseShots("## A\n\n- Anna: walks in\n- sits down\n").shots[0])
      .toMatchObject({ action: "- Anna: walks in\n- sits down", extra: [] });
  });

  it("keeps a dash line that is not a field, and what follows it", () => {
    expect(parseShots("## A\n- handheld if possible\n- size: MS\n").shots[0])
      .toMatchObject({ size: "MS", extra: [{ key: "", value: "handheld if possible" }] });
  });

  it("does not take a heading inside a comment or a code block for a shot", () => {
    const raw = "## A\n\n<!--\n## Cut\n\n- size: CU\n-->\n\n```\n## code\n```\n\n## B\n";
    expect(names(raw)).toEqual(["A", "B"]);
    expect(parseShots(raw).shots[0].action).toBe("```\n## code\n```");
  });

  it("still finds the shots after a comment or a code block that never ends", () => {
    expect(names("## A\n\n<!-- open\n\n```\n\n## B\n")).toEqual(["A", "B"]);
  });

  it("does not read a missing end of the front matter as front matter", () => {
    expect(parseShots("---\ntitle: x\n\n## A\n")).toMatchObject({ title: "", shots: [{ name: "A" }] });
  });
});

describe("parseSeconds", () => {
  it.each([
    ["3", 3], ["2.5", 2.5], ["0.75", 0.75], ["1:05", 65], ["1:05.5", 65.5], ["1:00:01", 3601],
    ["4s", 4], ["4 sec", 4], ["2,5", 2.5],
    ["", null], ["0", null], ["-3", null], ["soon", null], ["3 to 4", null],
  ])("%s", (text, seconds) => expect(parseSeconds(text)).toBe(seconds));

  it("reads back what the surface shows", () => {
    for (const n of [0.4, 3, 2.25, 59.9, 60, 65.5, 125]) expect(parseSeconds(formatLength(n))).toBe(n);
  });
});

describe("patchShot", () => {
  const patches: Array<[ShotPatch, string, string]> = [
    [{ name: "Cold open" }, "Hook", "Cold open"],
    [{ size: "ECU" }, "", "E"],
    [{ move: "static" }, "push in", "static"],
    [{ duration: 4.25 }, "3", "4.25"],
    [{ frame: "frames/a b.png" }, "hook", "a b"],
  ];
  it.each(patches)("changes only the bytes of the field: %o", (patch, was, now) => {
    const next = patchShot(FILE, 0, patch);
    expect(change(FILE, next)).toEqual({ was, now });
    expect(patchShot(crlf(FILE), 0, patch)).toBe(crlf(next));
  });

  it("takes out the line of a field that is cleared", () => {
    expect(patchShot(FILE, 0, { sound: "" })).toBe(FILE.replace("- sound: riser\n", ""));
  });

  it("gives back the same text when nothing changes", () => {
    for (const raw of [FILE, crlf(FILE), FILE.trimEnd()]) {
      parseShots(raw).shots.forEach((shot, i) => {
        const { seconds, extra, ...same } = shot;
        expect(patchShot(raw, i, same)).toBe(raw);
      });
    }
    expect(patchShot(FILE, 9, { name: "x" })).toBe(FILE);
  });

  it("writes a length the way the file writes it", () => {
    expect(patchShot(FILE, 1, { duration: 62 })).toContain("- duration: 1:02\n");
    expect(patchShot(FILE, 1, { duration: 9.5 })).toContain("- duration: 0:09.5\n");
    expect(patchShot(FILE, 1, { duration: null })).toContain("## Reveal\n\nThe product turns.");
  });

  it("puts a new field in the usual order", () => {
    const one = patchShot(FILE, 1, { frame: "a.png" });
    const two = patchShot(one, 1, { size: "WS" });
    expect(two).toContain("## Reveal\n- size: WS\n- duration: 1:05.5\n- frame: a.png\n\nThe product turns.");
    expect(patchShot(FILE, 2, { size: "MS" })).toContain("## Close\n- size: MS\n\n> Get it today.\n");
    expect(patchShot("## A\ntext", 0, { size: "MS" })).toBe("## A\n- size: MS\n\ntext");
  });

  it("changes one paragraph of the action and leaves the voiceover between them alone", () => {
    const next = patchShot(FILE, 0, { action: "She looks up from the phone.\n\nThe screen lights her face." });
    expect(change(FILE, next)).toEqual({ was: "phone", now: "screen" });
  });

  it("adds and removes paragraphs in place", () => {
    const more = patchShot(FILE, 0, { voice: "You are losing people in the first second.\n\nHere is\nwhy.\n\nStay." });
    expect(more).toContain("> Here is\n> why.\n>\n> Stay.\n\n---\n\n## Reveal");
    const less = patchShot(FILE, 0, { voice: "Here is\nwhy." });
    expect(less).toContain("She looks up from the phone.\n\n<!-- alt take: smile -->\n\nThe phone lights her face.\n\n> Here is\n> why.\n");
    const none = patchShot(FILE, 0, { action: "", voice: "" });
    expect(none).toContain("- lens: 35mm\n\n<!-- alt take: smile -->\n\n---\n\n## Reveal");
  });

  it("keeps what stood around a removed paragraph apart", () => {
    expect(patchShot("## A\none\n> two\nthree\n", 0, { voice: "" })).toBe("## A\none\n\nthree\n");
    expect(patchShot("## A\n> one\ntwo\n> three\n", 0, { action: "" })).toBe("## A\n> one\n\n> three\n");
  });

  it("writes the first action above the voiceover and the first voiceover below the action", () => {
    expect(patchShot(FILE, 2, { action: "Logo." })).toContain("## Close\n\nLogo.\n\n> Get it today.\n");
    expect(patchShot(FILE, 1, { voice: "Look." })).toContain("The product turns.\n\n> Look.\n\n## Close");
    expect(patchShot("## A", 0, { voice: "Hi.", action: "Waves." })).toBe("## A\n\nWaves.\n\n> Hi.");
  });
});

describe("a file where the voiceover and the action are fields", () => {
  const read = (fields: string) => parseShots(`## A\n${fields}\n`).shots[0];

  it("reads them, with the lengths however they are written", () => {
    const { shots } = parseShots(BY_HAND);
    expect(shots.map((s) => [s.duration, s.voice, s.action])).toEqual([
      [3, "Stop scrolling. This took one evening.", "Hands on a keyboard, close up"],
      [6, "Three apps open,\nand none of them talk to each other.", ""],
      [8, "One window.", "Screen recording"],
    ]);
    expect(shots.map((s) => s.extra)).toEqual([
      [{ key: "lens", value: "35mm" }], [], [{ key: "mood", value: "calm" }],
    ]);
    expect(parseShots(crlf(BY_HAND)).shots).toEqual(shots);
  });

  it.each(["voice", "vo", "voiceover", "narration", "audio", "VO", "Voiceover"])("reads %s as the voiceover", (key) => {
    expect(read(`- ${key}: Hey: you.`)).toMatchObject({ voice: "Hey: you.", seconds: 0.8, extra: [] });
  });
  it.each(["action", "visual", "description", "Visual"])("reads %s as what happens", (key) => {
    expect(read(`- ${key}: She waves.`)).toMatchObject({ action: "She waves.", extra: [] });
  });
  it.each([["length", "3s"], ["time", "0:03"], ["Length", "3 sec"], ["duration", "3 seconds"]])("reads %s: %s as three seconds", (key, value) => {
    expect(read(`- ${key}: ${value}`)).toMatchObject({ duration: 3, extra: [] });
  });

  it("takes only a length for a length", () => {
    expect(read("- time: night")).toMatchObject({ duration: null, extra: [{ key: "time", value: "night" }] });
    expect(patchShot("## A\n- time: night\n", 0, { duration: 2 })).toBe("## A\n- duration: 2\n- time: night\n");
  });

  it("goes by the paragraph when a shot has both", () => {
    const both = "## A\n- voice: field\n- visual: field\n\nParagraph.\n\n> Quote.\n";
    expect(parseShots(both).shots[0]).toMatchObject({
      action: "Paragraph.", voice: "Quote.",
      extra: [{ key: "voice", value: "field" }, { key: "visual", value: "field" }],
    });
    expect(patchShot(both, 0, { voice: "New." })).toBe(both.replace("Quote.", "New."));
  });

  it("takes the first name it knows when a shot has two", () => {
    const two = "## A\n- audio: whoosh\n- voice: Hey.\n";
    expect(parseShots(two).shots[0]).toMatchObject({ voice: "Hey.", extra: [{ key: "audio", value: "whoosh" }] });
    expect(patchShot(two, 0, { voice: "You." })).toBe(two.replace("Hey.", "You."));
  });

  const edits: Array<[number, ShotPatch, string, string]> = [
    [0, { voice: "Wait." }, "Stop scrolling. This took one evening.", "Wait."],
    [0, { action: "Hands on a phone, close up" }, "keyboard", "phone"],
    [0, { duration: 2.5 }, "3s", "2.5s"],
    [1, { duration: 4 }, "6 sec", "4 sec"],
    [2, { duration: 65 }, "0:08", "1:05"],
    [1, { voice: "Three apps open,\nand none of them listen." }, "talk to each other.", "listen."],
    [1, { voice: "Three apps." }, "Three apps open,\n  and none of them talk to each other.", "Three apps."],
    [2, { voice: "One window.\n- And one > key." }, "One window.", "One window.\n  \\- And one > key."],
    [0, { voice: "" }, "- voice: Stop scrolling. This took one evening.\n", ""],
    [1, { voice: "" }, "- VO: Three apps open,\n  and none of them talk to each other.\n", ""],
  ];
  it.each(edits)("rewrites the line of shot %i in place: %o", (index, patch, was, now) => {
    const next = patchShot(BY_HAND, index, patch);
    expect(next).toBe(BY_HAND.replace(was, now));
    expect(parseShots(next).shots[index]).toMatchObject(patch);
    expect(patchShot(crlf(BY_HAND), index, patch)).toBe(crlf(next));
  });

  it("goes on in the form of the file for a shot that has none yet", () => {
    expect(patchShot(BY_HAND, 1, { action: "A messy desk." })).toBe(
      BY_HAND.replace("  and none of them talk to each other.\n", "$&- visual: A messy desk.\n"),
    );
    expect(patchShot(`${BY_HAND}\n## 4. End\n`, 3, { voice: "Bye.", duration: 2 })).toMatch(/\n## 4\. End\n- duration: 2\n- voice: Bye\.\n$/);
  });

  it("keeps an indented action apart from the field above it", () => {
    const next = patchShot("## A\n- size: CU\ntext\n", 0, { action: "  lead" });
    expect(next).toBe("## A\n- size: CU\n\n  lead\n");
    expect(parseShots(next).shots[0]).toMatchObject({ size: "CU", action: "  lead" });
  });

  it("writes what does not fit on a line as paragraphs", () => {
    const next = patchShot(BY_HAND, 0, { voice: "Stop.\n\nThis took one evening." });
    expect(next).toBe(BY_HAND
      .replace("- voice: Stop scrolling. This took one evening.\n", "")
      .replace("- lens: 35mm\n", "$&\n> Stop.\n>\n> This took one evening.\n"));
    expect(parseShots(next).shots[0].voice).toBe("Stop.\n\nThis took one evening.");
  });
});

describe("headings with their own number", () => {
  it.each([
    ["1. Hook", "Hook"], ["1) Hook", "Hook"], ["01. Hook", "Hook"], ["2 - Hook", "Hook"], ["3 — Hook", "Hook"], ["1: Hook", "Hook"],
    ["Shot 2: Demo", "Demo"], ["Scene 3 - Demo", "Demo"], ["SHOT 4. Demo", "Demo"], ["Shot 5", ""], ["1.", ""],
    ["3 ways to win", "3 ways to win"], ["1.5x zoom", "1.5x zoom"], ["3-point lighting", "3-point lighting"], ["10:30 train", "10:30 train"],
    ["2026: a year", "2026: a year"], ["Shot of the day", "Shot of the day"], ["7", "7"], ["Take 2: again", "Take 2: again"],
  ])("%s is called %j", (heading, name) => {
    expect(names(`## ${heading}\n`)).toEqual([name]);
    expect(names(`## ${heading} ##\n`)).toEqual([name]);
  });

  it.each([
    ["1. Hook", "Open", "1. Open"], ["Shot 2: Demo", "Open", "Shot 2: Open"], ["Scene 3 - Demo", "", "Scene 3 -"],
    ["Scene 3 -", "Open", "Scene 3 - Open"], ["Shot 5", "Open", "Shot 5: Open"], ["1.  Hook", "Hook", "1.  Hook"],
    ["1. Hook", "2. Open", "1. Open"], ["Hook", "2. Open", "2. Open"],
  ])("%s renamed to %j is %s", (heading, name, next) => {
    expect(patchShot(`## ${heading}\n- size: CU\n`, 0, { name })).toBe(`## ${next}\n- size: CU\n`);
    expect(patchShot(`## ${next}\n`, 0, { name })).toBe(`## ${next}\n`);
  });

  it("do not come from a name that is still being typed", () => {
    for (const typed of [["1.", "1.5x zoom"], ["10:", "10:30 train"], ["2", "2.", "2. Open"]]) {
      const raw = typed.reduce((text, name) => patchShot(text, 0, { name }), "##\n");
      expect(raw).toBe(`## ${typed[typed.length - 1]}\n`);
    }
  });

  const heads = (raw: string) => raw.match(/^##.*$/gm);

  it("stay in order when they were", () => {
    const moved = moveShot(BY_HAND, 0, 2);
    expect(heads(moved)).toEqual(["## 1. The problem", "## 2. Demo", "## 3. Hook"]);
    expect(moveShot(moved, 2, 0)).toBe(BY_HAND);
    expect(heads(removeShot(BY_HAND, 0))).toEqual(["## 1. The problem", "## 2. Demo"]);
    expect(heads(duplicateShot(BY_HAND, 0))).toEqual(["## 1. Hook", "## 2. Hook", "## 3. The problem", "## 4. Demo"]);
    const added = insertShot(BY_HAND, 1);
    expect(heads(added)).toEqual(["## 1. Hook", "## 2.", "## 3. The problem", "## 4. Demo"]);
    expect(removeShot(added, 1)).toBe(BY_HAND);
    expect(patchShot(added, 1, { name: "Desk" })).toBe(added.replace("## 2.", "## 2. Desk"));
    expect(heads(insertShot("## Shot 01: A\n\n## Shot 02\n", 2, { name: "B" }))).toEqual(["## Shot 01: A", "## Shot 02", "## Shot 03: B"]);
  });

  it("are left alone when they were in no order", () => {
    for (const raw of ["## 2. A\n\n## 5. B\n", "## 1. A\n\n## B\n", "## Scene 1 - A\n\n## Scene 1 - B\n", "## 1. A\n\n## 02. B\n"]) {
      expect(heads(moveShot(raw, 0, 1))).toEqual([...heads(raw)!].reverse());
      expect(heads(insertShot(raw, 0))).toEqual(["##", ...heads(raw)!]);
    }
  });
});

/* Anything a person can type or paste has to come back as it was, and may
   not turn into another shot, another field or a comment. */
describe("text that looks like the format", () => {
  const nasty = [
    "## Not a shot", "##", "# Title", "> quoted", ">", "- size: ECU", "* move: pan\n* b", "---", "***", "<!-- open",
    "<!-- shut -->", "-->", "```", "```\n## code\n\n> more\n```", "~~~", "\\## escaped", "\\> escaped", "\\\\share\\x",
    "one\ntwo\n\nthree", "one\r\ntwo", "a\n\n\n\nb", "  lead", "tab\tbed", "“quotes” — ünï 🎬", "key: value", "    indented",
    "text\n## then heading\n> then quote", "- plain\n- list", "1. first", "size: CU",
  ];
  const files: Array<[string, string]> = [
    ["LF", FILE], ["CRLF", crlf(FILE)], ["no final newline", FILE.trimEnd()], ["bare", "## A\n## B\n## C"],
    ["by hand", BY_HAND], ["by hand, CRLF", crlf(BY_HAND)], ["by hand, no final newline", BY_HAND.trimEnd()],
  ];
  for (const [label, raw] of files) {
    const before = parseShots(raw);
    for (const index of [0, 1, 2]) {
      for (const field of ["action", "voice"] as const) {
        it.each(nasty)(`${label}: ${field} of shot ${index} is %j`, (text) => {
          const next = patchShot(raw, index, { [field]: text });
          const after = parseShots(next);
          expect(after.shots[index][field]).toBe(tidyText(text));
          const { seconds, ...rest } = { ...after.shots[index], [field]: before.shots[index][field] };
          expect({ ...before.shots[index] }).toMatchObject(rest);
          expect(after.shots.filter((_, i) => i !== index)).toEqual(before.shots.filter((_, i) => i !== index));
          expect(after.notes).toBe(before.notes);
          if (raw.includes("\r\n")) expect(next.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
          // Taking it out again leaves no trace beyond the field itself.
          const back = parseShots(patchShot(next, index, { [field]: before.shots[index][field] }));
          expect(back).toEqual(before);
        });
      }
      it.each(["a: b", "- x", "two\nlines", " pad ", "#", "Take #", "C#", "\\"])(`${label}: fields of shot ${index} are %j`, (text) => {
        const line = text.replace(/\s+/g, " ").trim();
        const next = parseShots(patchShot(raw, index, { name: text, size: text, move: text, sound: text, frame: text }));
        expect(next.shots[index]).toMatchObject({ name: line, size: line, move: line, sound: line, frame: line });
        expect(next.shots).toHaveLength(3);
      });
    }
    it.each(nasty)(`${label}: notes are %j`, (text) => {
      const next = parseShots(patchBoard(raw, { notes: text }));
      expect(next.shots).toEqual(before.shots);
      expect(next.notes.replace(/\s+/g, " ").trim()).toBe(text.replace(/\s+/g, " ").trim());
    });
    it.each(["Plain", "a: b", "a # b", "# x", "\"q\"", "it's", "- x", "[x]", "back\\slash \"q\"", "", "yes", "🎬"])(`${label}: the title is %j`, (title) => {
      const next = parseShots(patchBoard(raw, { title }));
      expect(next).toEqual({ ...before, title });
    });
  }
});

describe("order", () => {
  it("moves a shot and leaves the file as it was when moved back", () => {
    for (const raw of [FILE, crlf(FILE), FILE.trimEnd()]) {
      const moved = moveShot(raw, 0, 2);
      expect(names(moved)).toEqual(["Reveal", "Close", "Hook"]);
      expect(moved).toHaveLength(raw.length);
      expect(moveShot(moved, 2, 0)).toBe(raw);
    }
    expect(moveShot(FILE, 1, 1)).toBe(FILE);
    expect(moveShot(FILE, 0, 7)).toBe(FILE);
  });

  it("adds a shot anywhere without touching the others", () => {
    for (const at of [0, 1, 2, 3]) {
      for (const raw of [FILE, crlf(FILE), FILE.trimEnd()]) {
        const next = insertShot(raw, at, { name: "New", voice: "Hello.", duration: 2 });
        expect(parseShots(next).shots[at]).toMatchObject({ name: "New", voice: "Hello.", duration: 2 });
        expect(removeShot(next, at)).toBe(raw);
      }
    }
  });

  it("adds the first shot to a file without any", () => {
    expect(insertShot("", 0, { name: "A" })).toBe("## A\n");
    expect(insertShot("Notes", 0)).toBe("Notes\n\n##\n");
    expect(insertShot(newStoryboard({ title: "T" }), 0, { name: "A" })).toBe("---\ntitle: T\naspect: 9:16\n---\n\n## A\n");
  });

  it("removes a shot with everything in it", () => {
    expect(names(removeShot(FILE, 0))).toEqual(["Reveal", "Close"]);
    expect(removeShot(FILE, 2)).toBe(FILE.slice(0, FILE.indexOf("\n## Close")));
    expect(removeShot(FILE, 5)).toBe(FILE);
  });

  it("copies a shot with the fields it does not know", () => {
    const { shots } = parseShots(duplicateShot(FILE, 0));
    expect(shots).toHaveLength(4);
    expect(shots[1]).toEqual(shots[0]);
    expect(names(duplicateShot(FILE.trimEnd(), 2))).toEqual(["Hook", "Reveal", "Close", "Close"]);
  });
});

describe("patchBoard", () => {
  it("keeps comments and unknown keys in the front matter", () => {
    expect(change(FILE, patchBoard(FILE, { title: "Trailer" }))).toEqual({ was: "eas", now: "rail" });
    expect(change(FILE, patchBoard(FILE, { target: 45 }))).toEqual({ was: "30", now: "45" });
    expect(change(FILE, patchBoard(FILE, { target: null }))).toEqual({ was: "target: 30\n", now: "" });
    const all = parseShots(FILE);
    expect(patchBoard(FILE, { title: all.title, aspect: all.aspect, target: 30, notes: all.notes })).toBe(FILE);
  });

  it("adds front matter to a file that has none", () => {
    expect(patchBoard("## A\n", { aspect: "16:9" })).toBe("---\naspect: 16:9\n---\n\n## A\n");
    expect(patchBoard("", { title: "T" })).toBe("---\ntitle: T\n---\n");
  });

  it("writes notes between the front matter and the first shot", () => {
    expect(patchBoard("---\ntitle: T\n---\n\n## A\n", { notes: "One\n\nTwo" })).toBe("---\ntitle: T\n---\n\nOne\n\nTwo\n\n## A\n");
    expect(patchBoard("## A\n", { notes: "One" })).toBe("One\n\n## A\n");
    expect(patchBoard("One\n\n## A\n", { notes: "" })).toBe("## A\n");
  });
});

describe("shotsFromScript", () => {
  it("makes one shot of each paragraph, or of each line when there are no paragraphs", () => {
    expect(shotsFromScript("First thing here now.\nSame one.\n\n\nSecond!\n")).toEqual([
      { name: "First thing here now", voice: "First thing here now.\nSame one." },
      { name: "Second", voice: "Second!" },
    ]);
    expect(shotsFromScript("One\r\nTwo").map((s) => s.voice)).toEqual(["One", "Two"]);
    expect(shotsFromScript(" \n ")).toEqual([]);
  });
});

describe("exports", () => {
  it("writes the voiceover as text", () => {
    expect(toVoiceover(parseShots(FILE))).toBe(
      "You are losing people in the first second.\n\nHere is\nwhy.\n\nGet it today.\n");
    expect(toVoiceover(parseShots("## A\n"))).toBe("");
  });

  it("writes the shot list as CSV, with quotes, commas and line breaks inside cells", () => {
    const raw = patchShot("## A, \"one\"\n- duration: 2\n- lens: 35mm\n\n## B\n\nx\n", 0, { action: "a\nb" });
    expect(toCsv(parseShots(raw))).toBe([
      "Shot,Name,Start,Length,Size,Move,Action,Voiceover,Sound,Frame,lens",
      '1,"A, ""one""",0,2,,,"a\nb",,,,35mm',
      "2,B,2,0,,,x,,,,",
      "",
    ].join("\r\n"));
  });

  it("writes the voiceover as subtitles at the times of the shots", () => {
    expect(toSrt(parseShots("## A\n- duration: 1.5\n\n> Hi.\n\n## B\n- duration: 2\n\n## C\n- duration: 1:00\n\n> There\n>\n> you.\n"))).toBe(
      "1\n00:00:00,000 --> 00:00:01,500\nHi.\n\n2\n00:00:03,500 --> 00:01:03,500\nThere you.\n");
  });

  it("splits a long voiceover into cues that fit two lines and fill the shot", () => {
    const voice = "This is a long first sentence that says a good deal about the product. And then a second one follows it. " +
      "The third one is so long that it has to be broken somewhere in the middle because nobody can read that many words at once.";
    const cues = cuesOf(parseShots(insertShot("", 0, { duration: 12, voice })));
    expect(cues.length).toBeGreaterThan(2);
    expect(cues.map((c) => c.text).join(" ")).toBe(voice);
    expect(cues[0].start).toBe(0);
    expect(cues[cues.length - 1].end).toBe(12);
    cues.forEach((c, i) => {
      expect(c.text.length).toBeLessThanOrEqual(84);
      if (i) expect(c.start).toBe(cues[i - 1].end);
    });
  });
});
