import { describe, expect, it } from "vitest";
import { aggregateChartPoints } from "@/lib/granularity";
import { homePeriodCardTitle, homePeriodCardValue } from "./homePeriodCard";

describe("Home period cards", () => {
  it("shows a weekly total and labels an unfinished week", () => {
    const buckets = aggregateChartPoints([
      { date: "2026-12-10", value: 100 },
      { date: "2026-12-09", value: 100 },
      { date: "2026-12-08", value: 100 },
      { date: "2026-12-07", value: 100 },
    ], "weekly");
    expect(homePeriodCardValue("weekly", 100, buckets[0])).toBe(400);
    expect(homePeriodCardTitle("Weekly Streams", "weekly", buckets[0])).toBe("Weekly Streams (partial)");
  });
});
