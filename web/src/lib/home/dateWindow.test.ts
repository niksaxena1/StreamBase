import { describe, expect, it } from "vitest";
import { deriveDateWindowMetrics } from "./dateWindow";

describe("Home date windows", () => {
  it("requires seven consecutive known dates for MA7 and matches WoW by date", () => {
    const rows = [
      { date: "2026-11-01", daily_streams: 700 },
      ...[2, 3, 4, 5, 6].map((day) => ({ date: `2026-11-0${day}`, daily_streams: 100 })),
      { date: "2026-11-08", daily_streams: 0 },
      { date: "2026-11-09", daily_streams: 100 },
    ];
    const result = deriveDateWindowMetrics(rows);
    expect(result[6].moving_avg_7d).toBeNull();
    expect(result[7].wow_growth_pct).toBe(0);
  });
});
