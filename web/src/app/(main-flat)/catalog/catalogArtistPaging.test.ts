import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/cache", () => ({ cachedQuery: async (fn: () => Promise<unknown>) => fn() }));
import { fetchCatalogArtistSeries, fetchCompetitorArtistSeries, fetchOlderCatalogArtistSeries } from "./catalogPageQueries";

import { artistSeriesPointsAsc } from "./catalogPageUtils";
import { dailyFromCumulativeAsc } from "@/components/charts/chartUtils";

type Row = { date: string; streams_cumulative: number | null };
function client(handlers: Record<string, { data: Row[] | string | null; error?: { message: string; code?: string }; count?: number }>) {
  const calls: Array<{ name: string; args: Record<string, string>; range?: number[] }> = [];
  return {
    calls,
    sb: { rpc: (name: string, args: Record<string, string>) => {
      const call = { name, args, range: undefined as number[] | undefined };
      calls.push(call);
      const result = handlers[name] ?? { data: null };
      const query = Object.assign(Promise.resolve({ ...result, error: result.error ?? null }), {
        order: () => query,
        range: (from: number, to: number) => {
          call.range = [from, to];
          const rows = Array.isArray(result.data) ? result.data : [];
          return Promise.resolve({ data: rows.slice(from, to + 1), count: result.count ?? rows.length, error: result.error ?? null });
        },
      });
      return query;
    } } as never,
  };
}

const rows: Row[] = Array.from({ length: 1505 }, (_, i) => ({
  date: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10), streams_cumulative: i,
}));
const bounds = { artistId: "artist", startDate: "2020-01-01", endDate: "2024-12-31" };

describe("catalog artist HTTP paging", () => {
  it("pages fast and deferred precomputed history with unchanged date bounds", async () => {
    for (const name of ["catalog_artist_series_fast", "catalog_artist_series_precomputed"]) {
      const { sb, calls } = client({ [name]: { data: rows } });
      const result = name.endsWith("precomputed")
        ? await fetchOlderCatalogArtistSeries(sb, { ...bounds, todayIso: "2026-11-28" })
        : await fetchCatalogArtistSeries(sb, bounds);
      expect(result.error).toBeNull();
      expect(result.data).toEqual(rows);
      const reads = calls.filter((call) => call.name === name);
      expect(reads.map((call) => call.range)).toEqual([[0, 999], [1000, 1999]]);
      expect(reads[1].args).toEqual(reads[0].args);
      expect(Object.values(reads[0].args)).toContain(bounds.startDate);
      expect(Object.values(reads[0].args)).toContain(bounds.endDate);
    }
  });
  it("uses the selected competitor label on every page, with no broad fallback", async () => {
    const { sb, calls } = client({ catalog_artist_series_for_label: { data: rows } });
    expect((await fetchCompetitorArtistSeries(sb, { ...bounds, labelKey: "label-a" })).data).toEqual(rows);
    expect(new Set(calls.map((call) => call.name))).toEqual(new Set(["catalog_artist_series_for_label", "catalog_artist_series_breaks_for_label"]));
    expect(calls.every((call) => call.args.label_key === "label-a")).toBe(true);
    const missing = client({ catalog_artist_series_for_label: { data: null, error: { message: "missing", code: "PGRST202" } } });
    expect((await fetchCompetitorArtistSeries(missing.sb, { ...bounds, labelKey: "label-a" })).error?.code).toBe("PGRST202");
    expect(missing.calls.filter((call) => call.name === "catalog_artist_series_for_label")).toHaveLength(1);
  });
  it("marks days where tracks joined tracking, and fails instead of showing joins as gains", async () => {
    const series = [
      { date: "2026-01-28", streams_cumulative: 1000 },
      { date: "2026-01-29", streams_cumulative: 1450 },
    ];
    const breaks = [{ date: "2026-01-29", delta: 440 }] as unknown as Row[];
    const range = { artistId: "artist", startDate: "2026-01-28", endDate: "2026-01-29" };
    const own = client({ catalog_artist_series_fast: { data: series }, catalog_artist_series_breaks: { data: breaks } });
    const ownRows = (await fetchCatalogArtistSeries(own.sb, range)).data ?? [];
    expect(ownRows).toEqual([series[0], { ...series[1], break_delta: 440 }]);
    expect(dailyFromCumulativeAsc(artistSeriesPointsAsc(ownRows)).map((p) => p.daily)).toEqual([null, 10]);

    const older = client({ catalog_artist_series_precomputed: { data: series }, catalog_artist_series_breaks: { data: breaks } });
    expect((await fetchOlderCatalogArtistSeries(older.sb, { ...range, todayIso: "2026-12-13" })).data).toEqual(ownRows);
    const comp = client({ catalog_artist_series_for_label: { data: series }, catalog_artist_series_breaks_for_label: { data: breaks } });
    expect((await fetchCompetitorArtistSeries(comp.sb, { ...range, labelKey: "a" })).data).toEqual(ownRows);

    const failed = client({ catalog_artist_series_fast: { data: series }, catalog_artist_series_breaks: { data: null, error: { message: "breaks down" } } });
    expect(await fetchCatalogArtistSeries(failed.sb, range)).toMatchObject({ data: null, error: { message: "breaks down" } });
  });
  it("deduplicates warm/cold dates and surfaces failed or incomplete cold loads", async () => {
    const warm = rows.slice(1000);
    const handlers = { stream_compact_from: { data: warm[0].date }, catalog_artist_series_fast: { data: warm }, catalog_artist_series_cold: { data: rows.slice(0, 1001) } };
    const { sb } = client(handlers);
    expect((await fetchCatalogArtistSeries(sb, bounds)).data).toEqual(rows);
    const failed = client({ ...handlers, catalog_artist_series_cold: { data: null, error: { message: "cold failure" } } });
    expect((await fetchCatalogArtistSeries(failed.sb, bounds)).error?.message).toBe("cold failure");
    const incomplete = client({ ...handlers, catalog_artist_series_cold: { data: rows.slice(0, 1), count: 1200 } });
    expect((await fetchCatalogArtistSeries(incomplete.sb, bounds)).error?.message).toContain("Incomplete");
  });
});
