import { beforeEach, describe, expect, it } from "vitest";
import { setCurrencyDisplay } from "@/lib/format";
import { formatSearchHoverStat, formatSearchRevenueStat, searchResultSubtitle, searchResultsMatchQuery, searchUniverseKey, applyPlaylistTrackCounts } from "./searchBarFormat";

describe("search hover stat formatting", () => {
  beforeEach(() => {
    setCurrencyDisplay("USD");
  });

  it("keeps revenue hover stats on the shared compact money formatter", () => {
    expect(formatSearchRevenueStat(1_234.567)).toBe("$1.23K");
    expect(formatSearchHoverStat("revenue", 1_000_000, 0.004)).toBe("$4.00K");
  });

  it("respects the global AED currency display mode", () => {
    setCurrencyDisplay("AED");

    expect(formatSearchRevenueStat(1_234.567)).toBe("AED 4.53K");
  });

  it("keeps non-revenue hover stats as compact stream counts", () => {
    expect(formatSearchHoverStat("streams", 1_250, 0.004)).toBe("1.3K");
    expect(formatSearchHoverStat("tracks", 500, 0.004)).toBe("500");
  });
});

describe("global search result labels and query freshness", () => {
  it("uses the latest real playlist snapshot count in search results", () => {
    const results = applyPlaylistTrackCounts([{ type: "playlist", id: "p1", trackCount: null }], [{ playlist_key: "p1", track_count: 37 }]);
    expect(results[0]?.trackCount).toBe(37);
  });

  it("shows a real zero count and falls back to the playlist subtitle when count is absent", () => {
    expect(searchResultSubtitle("playlist", 0, "Releases")).toBe("0 tracks");
    expect(searchResultSubtitle("playlist", null, "Releases")).toBe("Releases");
  });

  it("separates transient search state for different competitor labels", () => {
    expect(searchUniverseKey("competitor", "label-a")).not.toBe(searchUniverseKey("competitor", "label-b"));
  });

  it("does not activate completed results while a new query is loading", () => {
    expect(searchResultsMatchQuery("alpha", "Beta")).toBe(false);
    expect(searchResultsMatchQuery("beta", " Beta")).toBe(true);
  });
});
