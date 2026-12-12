import { describe, expect, it } from "vitest";
import { computeBucketData } from "./DailyStreamsDistributionChart";

describe("daily stream distribution buckets", () => {
  it("omits an unknown first-day delta while counting a true zero", () => {
    const buckets = [{ min: 0, max: 100, label: "0-100" }];
    const result = computeBucketData([
      { isrc: "UNKNOWN", daily_streams: null },
      { isrc: "ZERO", daily_streams: 0 },
    ], buckets, "tracks", "exclusive");
    expect(result[0].unique_tracks).toBe(1);
  });
});
