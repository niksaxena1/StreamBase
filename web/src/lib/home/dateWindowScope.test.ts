import { describe, expect, it } from "vitest";
import { deriveDateWindowMetrics, rowsForDateScope } from "./dateWindow";

describe("calendar-complete home date statistics", () => {
  it("requires exact calendar dates for weekly comparisons and moving averages", () => {
    const rows = [1, 2, 3, 4, 6, 7, 8, 9].map((day, index) => ({
      date: `2026-11-${String(day).padStart(2, "0")}`,
      daily_streams: (index + 1) * 100,
    }));
    const result = deriveDateWindowMetrics(rows);
    // 9 Nov compares with 2 Nov, found by date even though 5 Nov is missing.
    expect(result[7].wow_growth_pct).toBe(300);
    expect(result[7].moving_avg_7d).toBeNull();
  });

  it("uses a complete calendar week and permits a real zero measurement", () => {
    const rows = Array.from({ length: 8 }, (_, index) => ({
      date: `2026-11-${String(index + 1).padStart(2, "0")}`,
      daily_streams: index === 1 ? 0 : index === 7 ? 50 : 100,
    }));
    const result = deriveDateWindowMetrics(rows);
    expect(result[7].wow_growth_pct).toBe(-50);
    expect(result[7].moving_avg_7d).toBe(78.57);
  });

  it("does not treat a missing stream measurement as zero coverage", () => {
    const rows = Array.from({ length: 7 }, (_, index) => ({
      date: `2026-11-${String(index + 1).padStart(2, "0")}`,
      daily_streams: index === 3 ? null : 100,
    }));
    expect(deriveDateWindowMetrics(rows)[6].moving_avg_7d).toBeNull();
  });

  it("never returns rows loaded for another playlist scope", () => {
    expect(rowsForDateScope([{ date: "2026-11-01" }], "all_catalog", "demo")).toEqual([]);
    expect(rowsForDateScope([{ date: "2026-11-01" }], "demo", "demo")).toHaveLength(1);
  });
});
