import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../../../supabase/migrations/20261212214056_fix_catalog_playlist_as_of_membership.sql", import.meta.url),
  "utf8",
);

describe("historical playlist totals membership", () => {
  it("derives all-catalog membership from releases and ext at the requested date", () => {
    expect(migration.match(/m\.playlist_key IN \('releases', 'ext'\)/g)).toHaveLength(2);
    expect(migration.match(/m\.valid_from <= \$2/g)).toHaveLength(4);
    expect(migration.match(/m\.valid_to IS NULL OR m\.valid_to >= \$2/g)).toHaveLength(4);
  });

  it("deduplicates catalog members and retains the real empty total as zero", () => {
    expect(migration.match(/SELECT m\.isrc[\s\S]*?UNION[\s\S]*?SELECT m\.isrc/g)).toHaveLength(2);
    expect(migration).toContain("COALESCE(SUM(COALESCE(s.streams_cumulative, 0)), 0)::bigint");
  });
});
