import { describe, expect, it } from "vitest";
import { fetchCompleteCatalogPages } from "./catalogPaging";
import { fetchCatalogTopTrackRanking } from "./catalogPageQueries";

describe("fetchCompleteCatalogPages", () => {
  it("pages beyond 1,000 without widening the bounded query", async () => {
    const rows = Array.from({ length: 2405 }, (_, n) => ({ id: n }));
    const ranges: number[][] = [];
    const out = await fetchCompleteCatalogPages(async (from, to) => {
      ranges.push([from, to]);
      return { data: rows.slice(from, to + 1), count: rows.length, error: null };
    });
    expect(out).toEqual(rows);
    expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });
  it("rejects silently capped responses and errors on later pages", async () => {
    await expect(fetchCompleteCatalogPages(async () => ({ data: [1], count: 1200, error: null }))).rejects.toThrow("Incomplete");
    await expect(fetchCompleteCatalogPages(async (from) => from === 0
      ? { data: Array(1000).fill(1), count: 1001, error: null }
      : { data: null, count: null, error: { message: "page failed" } })).rejects.toThrow("page failed");
  });
  it("requires an exact count to verify completeness", async () => {
    await expect(fetchCompleteCatalogPages(async () => ({ data: [1], error: null }))).rejects.toThrow("exact count unavailable");
  });
});

it("pages complete catalog artist rankings past the PostgREST 1,000 row limit", async () => {
  const rows = Array.from({ length: 1001 }, (_, i) => ({ isrc: `ISRC-${i}` }));
  const result = await fetchCatalogTopTrackRanking(async (from, to) => ({
    data: rows.slice(from, to + 1), count: rows.length, error: null,
  }));
  expect(result).toHaveLength(1001);
  expect(result[1000].isrc).toBe("ISRC-1000");
});
