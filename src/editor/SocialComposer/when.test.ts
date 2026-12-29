import { afterEach, describe, expect, it, vi } from "vitest";
import { atDay, dayLabel, monthDays, parseTime, shiftDay, shiftMonth, todayIs } from "./when";

describe("moving a post to another day", () => {
  it("keeps its time", () => expect(atDay("2026-12-30T17:45", "2027-01-02")).toBe("2027-01-02T17:45"));
  it("keeps a day without a time that way", () => expect(atDay("2026-12-30", "2027-01-02")).toBe("2027-01-02"));
  it("gives one with no date the morning", () => expect(atDay(null, "2027-01-02")).toBe("2027-01-02T09:00"));
});

describe("days", () => {
  it("crosses months, years and leap days", () => {
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2028-03-01", -1)).toBe("2028-02-29");
    expect(shiftDay("2026-03-29", 7)).toBe("2026-04-05");
  });

  it("moves by month, holding on to the last day", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  });

  it("fills whole weeks around a month", () => {
    const monday = monthDays("2026-12", 1);
    expect(monday[0]).toBe("2026-11-30");
    expect(monday.at(-1)).toBe("2027-01-03");
    expect(monday).toHaveLength(35);
    expect(monthDays("2026-12", 7)[0]).toBe("2026-11-29");
    expect(monthDays("2027-02", 1)).toHaveLength(28);
  });

  it("reads today off the local clock", () => {
    expect(todayIs(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("names the year only when it is another one", () => {
    expect(dayLabel("2026-12-30", "2026-01-01")).not.toContain("2026");
    expect(dayLabel("2027-12-30", "2026-01-01")).toContain("2027");
  });
});

describe("a time in its field", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  it.each(["en-US", "de-DE", "es-CO", "ko-KR", "zh-TW", "ar-EG"])("can be read back in %s", async (locale) => {
    const { DateTimeFormat } = Intl;
    vi.stubGlobal("Intl", { ...Intl, DateTimeFormat: function (_: undefined, o: Intl.DateTimeFormatOptions) { return new DateTimeFormat(locale, o); } });
    vi.resetModules();
    const when = await import("./when");
    for (const time of ["00:30", "09:05", "12:00", "14:05"]) expect(when.parseTime(when.timeText(time))).toBe(time);
  });
});

describe("parseTime", () => {
  it.each([
    ["9", "09:00"], ["9:5", null], ["9:05", "09:05"], ["0930", "09:30"], ["21.30", "21:30"],
    ["9pm", "21:00"], ["12 am", "00:00"], ["12:15 PM", "12:15"], ["24:00", null], ["noon", null], ["", null], ["13pm", null],
    ["2:05 p. m.", "14:05"], ["2:05\u202fp.\u00a0m.", "14:05"],
  ])("%s is %s", (typed, time) => expect(parseTime(typed)).toBe(time));
});
