import { describe, expect, it } from "vitest";
import { aggregateChartPoints, aggregateDailySeries } from "./granularity";

describe("period coverage and measured averages", () => {
  it("marks a month incomplete until its actual last calendar day is present", () => {
    const rows = [
      ...Array.from({ length: 28 }, (_, i) => ({ date: `2026-10-${String(28 - i).padStart(2, "0")}`, value: 100 })),
      ...Array.from({ length: 30 }, (_, i) => ({ date: `2026-09-${String(30 - i).padStart(2, "0")}`, value: 100 })),
    ];
    const [october, september] = aggregateChartPoints(rows, "monthly");
    expect(october).toMatchObject({ date: "2026-10", value: 2800, _isPartial: true, _growthPct: null });
    expect(september).toMatchObject({ date: "2026-09", value: 3000 });
    expect(september._isPartial).not.toBe(true);
  });

  it("averages only measured daily deltas while retaining the seven-day calendar bucket", () => {
    const rows = [
      { date: "2026-10-25", daily: 100 },
      { date: "2026-10-24", daily: 100 },
      { date: "2026-10-23", daily: 100 },
      { date: "2026-10-22", daily: 100 },
      { date: "2026-10-21", daily: 100 },
      { date: "2026-10-20", daily: 100 },
      { date: "2026-10-19", daily: null },
    ];
    expect(aggregateDailySeries(rows, "weekly")[0]).toMatchObject({
      date: "2026-W43",
      daily: 600,
      daily_avg: 100,
      _bucketDays: 7,
      _measuredDays: 6,
    });
    expect(aggregateDailySeries(rows, "weekly")[0]._isPartial).not.toBe(true);
  });

  it("marks a week partial when the final calendar date has no row", () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({ date: `2026-10-${String(30 - i).padStart(2, "0")}`, value: 100 }));
    expect(aggregateChartPoints(rows, "weekly")[0]._isPartial).toBe(true);
  });

  it("uses real quarter and leap-year end dates", () => {
    const quarter = aggregateChartPoints([
      { date: "2026-04-01", value: 1 },
      { date: "2026-03-31", value: 1 },
      { date: "2026-01-01", value: 1 },
    ], "quarterly");
    expect(quarter.find((row) => row.date === "Q1 2026")?._isPartial).toBeUndefined();
    expect(quarter.find((row) => row.date === "Q2 2026")?._isPartial).toBe(true);

    const year = aggregateChartPoints([
      { date: "2024-12-30", value: 1 },
      { date: "2024-01-01", value: 1 },
    ], "yearly");
    expect(year[0]._isPartial).toBe(true);
  });
});
