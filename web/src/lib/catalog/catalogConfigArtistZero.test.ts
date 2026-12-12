import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(new URL("../../../../supabase/migrations/20261212203905_catalog_config_artist_zero_values.sql", import.meta.url), "utf8");

describe("catalog artist stream aggregation", () => {
  it("preserves measured zero totals while leaving groups with no observations null", () => {
    expect(migration).toContain("SUM(ts.total_streams)::bigint AS total_streams");
    expect(migration).toContain("SUM(ts.daily_streams)::bigint AS daily_streams");
    expect(migration).not.toMatch(/NULLIF\(SUM\(COALESCE\(ts\.(?:total|daily)_streams/);
  });
});
