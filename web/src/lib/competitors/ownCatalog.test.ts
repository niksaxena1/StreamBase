import { describe, expect, it } from "vitest";

import { buildStatsByDataDate, sumLabelAtDataDate } from "@/app/(main-flat)/competitors/competitorsUtils";
import { mergeCatalogStatsIntoByDataDate } from "@/lib/competitors/ownCatalog";
import { OWN_CATALOG_STATS_KEY } from "./ownCatalog";

describe("own catalog playlist stat scoping", () => {
  it("keeps the own all-catalog snapshot separate from a competitor playlist with the same key", () => {
    const stats = buildStatsByDataDate([{
      playlist_key: "all_catalog", date: "2026-11-10", track_count: 7,
      total_streams_cumulative: 70, missing_streams_track_count: 0, daily_streams_net: 7,
    }]);
    mergeCatalogStatsIntoByDataDate(stats, [{
      playlist_key: OWN_CATALOG_STATS_KEY, date: "2026-11-10", track_count: 500,
      total_streams_cumulative: 5000, missing_streams_track_count: 0, daily_streams_net: 500,
    }]);
    const date = "2026-11-08";
    expect(sumLabelAtDataDate(["all_catalog"], date, stats, "daily_streams_net")).toBe(7);
    expect(sumLabelAtDataDate([OWN_CATALOG_STATS_KEY], date, stats, "daily_streams_net")).toBe(500);
  });
});
