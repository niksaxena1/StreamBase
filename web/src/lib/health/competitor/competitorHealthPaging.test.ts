import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migration = readFileSync(fileURLToPath(new URL("../../../../../supabase/migrations/20261213200001_health_scan_freshness_and_competitor_enrichment.sql", import.meta.url)), "utf8");

describe("competitor Health enrichment paging", () => {
  it("excludes confirmed Spotify misses before the page offset and limit", () => {
    const body = migration.slice(migration.indexOf("CREATE OR REPLACE FUNCTION competitor.unenriched_tracks_paged"));
    const where = body.indexOf("WHERE");
    const missFilter = body.indexOf("spotify_not_found_since IS NULL");
    const offset = body.indexOf("OFFSET");
    const limit = body.indexOf("LIMIT");
    expect(where).toBeGreaterThanOrEqual(0);
    expect(missFilter).toBeGreaterThan(where);
    expect(missFilter).toBeLessThan(offset);
    expect(offset).toBeLessThan(limit);
  });
});
