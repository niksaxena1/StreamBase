import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(new URL("../../../../../supabase/migrations/20261213120000_catalog_rankings_keep_unknown_and_full_order.sql", import.meta.url), "utf8");

describe("catalog ranking SQL", () => {
  it("keeps missing baselines unknown while preserving a real zero baseline", () => {
    expect(migration).toContain("CASE WHEN p.streams_cumulative IS NULL THEN NULL");
    expect(migration).not.toContain("COALESCE(p.streams_cumulative, 0)");
  });

  it("orders ranking ties deterministically for complete paged results", () => {
    expect(migration.match(/at\.isrc ASC/g)).toHaveLength(2);
    expect(migration).toContain("daily DESC NULLS LAST");
  });
});
