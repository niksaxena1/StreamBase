import { describe, expect, it } from "vitest";
import { clipHomeCustomRange, homeHistoryEndRunDate, homePresetRangePatch } from "./homeRangeModel";

describe("Home range selection", () => {
  it("bounds custom history at its requested final data date", () => {
    expect(homeHistoryEndRunDate("2026-11-07", null)).toBe("2026-11-09");
  });

  it("caps custom history at rollback and lets a preset replace the custom range", () => {
    expect(homeHistoryEndRunDate("2026-11-07", "2026-11-08")).toBe("2026-11-08");
    expect(homePresetRangePatch(90)).toEqual({ range: "90", start: null, end: null });
  });

  it("clips chart dates to both custom boundaries", () => {
    expect(clipHomeCustomRange([
      { date: "2026-10-31" }, { date: "2026-11-01" }, { date: "2026-11-07" }, { date: "2026-11-08" },
    ], "2026-11-01", "2026-11-07").map((row) => row.date)).toEqual(["2026-11-01", "2026-11-07"]);
  });
});
