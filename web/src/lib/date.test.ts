import { describe, expect, it } from "vitest";
import { monthCursor, previousMonthRange, shiftMonthCursor } from "./date";

describe("calendar date helpers", () => {
  it("keeps previous-month navigation on the prior month from a month-end selection", () => {
    const selected = new Date(2026, 2, 31);
    expect(shiftMonthCursor(selected, -1)).toEqual(new Date(2026, 1, 1));
    expect(monthCursor(selected)).toEqual(new Date(2026, 2, 1));
  });

  it("ends Last month on the final day before the latest data month", () => {
    const range = previousMonthRange(new Date(2026, 11, 10));
    expect(range).toEqual({ from: new Date(2026, 10, 1), to: new Date(2026, 10, 30) });
  });

  it("handles January by returning the full prior December", () => {
    const range = previousMonthRange(new Date(2026, 0, 10));
    expect(range).toEqual({ from: new Date(2025, 11, 1), to: new Date(2025, 11, 31) });
  });
});
