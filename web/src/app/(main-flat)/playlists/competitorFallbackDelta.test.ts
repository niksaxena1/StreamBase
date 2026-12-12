import { describe, expect, it } from "vitest";
import { COMPETITOR_FALLBACK_STREAMS_SOURCE, competitorFallbackDeltas } from "./competitorFallbackDelta";

describe("corrected competitor playlist fallback deltas", () => {
  it("uses effective corrected totals and preserves missing baselines", () => {
    expect(COMPETITOR_FALLBACK_STREAMS_SOURCE).toBe("track_daily_streams_effective_public");
    expect(competitorFallbackDeltas(
      [{ isrc: "A", streams_cumulative: 140 }, { isrc: "B", streams_cumulative: 2 }],
      [{ isrc: "A", streams_cumulative: 120 }],
    )).toEqual(new Map([["A", 20], ["B", null]]));
  });
});
