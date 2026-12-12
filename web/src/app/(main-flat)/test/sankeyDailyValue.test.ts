import { describe, expect, it } from "vitest";
import { positiveDailyStreamValue } from "./sankeyDailyValue";

describe("daily Sankey values", () => {
  it("never substitutes lifetime totals when daily growth is zero or missing", () => {
    expect(positiveDailyStreamValue(0)).toBe(0);
    expect(positiveDailyStreamValue(null)).toBe(0);
    expect(positiveDailyStreamValue(50)).toBe(50);
  });
});
