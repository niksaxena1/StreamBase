import { describe, expect, test } from "vitest";

import { aggregateCumulativeSeries } from "./granularity";

describe("calendar-period completeness", () => {
  test("marks December with 28 measured dates as partial", () => {
    const rows = Array.from({ length: 28 }, (_, index) => ({
      date: "2026-12-" + String(index + 1).padStart(2, "0"),
      value: index + 1,
    }));
    expect(aggregateCumulativeSeries(rows, "monthly")[0]).toMatchObject({ date: "2026-12", _isPartial: true, _bucketDays: 28 });
  });

  test("uses the calendar length for a full 90-day quarter", () => {
    const rows = Array.from({ length: 90 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10);
      return { date, value: index };
    });
    expect(aggregateCumulativeSeries(rows, "quarterly")[0]._isPartial).toBe(false);
  });
});
