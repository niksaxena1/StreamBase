import { beforeEach, describe, expect, it, vi } from "vitest";
import { recomputeActiveWarningSnapshot } from "./activeWarnings";

const fixture = vi.hoisted(() => ({
  tracks: [] as Array<Record<string, unknown>>,
  warnRows: null as Array<Record<string, unknown>> | null,
  warnReadError: false,
  snapshotWriteError: false,
  queries: [] as Array<{ table: string; filters: Array<[string, ...unknown[]]> }>,
  trackError: false,
  throwTrackError: false,
  warn: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({ logWarn: fixture.warn }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/supabase/service", () => ({
  supabaseService: () => ({
    from: (table: string) => {
      const filters: Array<[string, ...unknown[]]> = [];
      fixture.queries.push({ table, filters });
      const query: Record<string, unknown> = {};
      for (const method of ["select", "eq", "in", "is", "order", "limit", "maybeSingle", "upsert"]) {
        query[method] = (...args: unknown[]) => { filters.push([method, ...args]); return query; };
      }
      query.then = (resolve: (value: unknown) => unknown) => {
        let data: unknown = [];
        if (table === "ingestion_warnings") data = fixture.warnRows ?? [{
          code: "tracks_missing_enrichment", severity: "info", playlist_key: "releases",
          run_date: "2026-10-11", message: "Missing enrichment",
          details_json: { isrc_list: ["MISSING", "REMOVED", "RESTORED"] },
        }];
        if (table === "tracks") {
          if (fixture.throwTrackError) throw new Error("offline");
          data = fixture.tracks.filter((row) => filters.every(([method, key, value]) => {
            if (method === "is") return row[String(key)] == null;
            if (method === "in") return (value as unknown[]).includes(row[String(key)]);
            return true;
          }));
        }
        const error = table === "tracks" && fixture.trackError
          ? new Error("offline")
          : table === "ingestion_warnings" && fixture.warnReadError
            ? new Error("warning read timed out")
            : table === "health_active_warning_snapshots" && fixture.snapshotWriteError
              ? new Error("snapshot write failed")
              : null;
        return resolve({ data, error });
      };
      return query;
    },
    rpc: async () => ({ data: [], error: null }),
  }),
}));

beforeEach(() => {
  fixture.queries.length = 0;
  fixture.tracks = [];
  fixture.warnRows = null;
  fixture.warnReadError = false;
  fixture.snapshotWriteError = false;
  fixture.trackError = false;
  fixture.throwTrackError = false;
  fixture.warn.mockClear();
});

describe("active missing-enrichment warnings", () => {
  it("does not replace a saved warning snapshot after the warning read fails", async () => {
    fixture.warnReadError = true;
    await expect(recomputeActiveWarningSnapshot("2026-10-11")).rejects.toThrow("ingestion warnings");
    expect(fixture.queries.some((q) => q.table === "health_active_warning_snapshots")).toBe(false);
  });

  it("keeps a true empty warning result as a valid all-clear snapshot", async () => {
    fixture.warnRows = [];
    const summary = await recomputeActiveWarningSnapshot("2026-10-11");
    expect(summary.totalCount).toBe(0);
    expect(fixture.queries.some((q) => q.table === "health_active_warning_snapshots")).toBe(true);
  });

  it("surfaces a failed snapshot write instead of reporting a saved refresh", async () => {
    fixture.snapshotWriteError = true;
    await expect(recomputeActiveWarningSnapshot("2026-10-11")).rejects.toThrow("save active Health warning snapshot");
  });

  it("suppresses a warning when remaining unenriched tracks are confirmed absent", async () => {
    fixture.tracks = [
      { isrc: "REMOVED", spotify_artist_ids: null, spotify_not_found_since: "2026-10-01" },
      { isrc: "RESTORED", spotify_artist_ids: ["artist"], spotify_not_found_since: null },
    ];
    const summary = await recomputeActiveWarningSnapshot("2026-10-11");
    expect(summary.warnings).toEqual([]);
    expect(fixture.queries.find((q) => q.table === "tracks")?.filters)
      .toContainEqual(["is", "spotify_not_found_since", null]);
  });

  it("keeps a mixed warning when an ordinary unenriched track remains", async () => {
    fixture.tracks = [
      { isrc: "MISSING", spotify_artist_ids: null, spotify_not_found_since: null },
      { isrc: "REMOVED", spotify_artist_ids: null, spotify_not_found_since: "2026-10-01" },
    ];
    const summary = await recomputeActiveWarningSnapshot("2026-10-11");
    expect(summary.warnings.map((w) => w.code)).toEqual(["tracks_missing_enrichment"]);
  });

  it("keeps the warning on a failed verification", async () => {
    fixture.trackError = true;
    const summary = await recomputeActiveWarningSnapshot("2026-10-11");
    expect(summary.warnings.map((w) => w.code)).toEqual(["tracks_missing_enrichment"]);
  });

  it("logs a failed status read and treats tracks as not excluded", async () => {
    fixture.tracks = [{ isrc: "REMOVED", spotify_artist_ids: null, spotify_not_found_since: "2026-10-01" }];
    fixture.trackError = true;
    const summary = await recomputeActiveWarningSnapshot("2026-10-11");
    expect(summary.warnings.map((w) => w.code)).toEqual(["tracks_missing_enrichment"]);
    expect(fixture.warn).toHaveBeenCalledOnce();
  });

  it("logs a thrown status error without breaking Health", async () => {
    fixture.throwTrackError = true;
    const summary = await recomputeActiveWarningSnapshot("2026-10-11");
    expect(summary.warnings.map((w) => w.code)).toEqual(["tracks_missing_enrichment"]);
    expect(fixture.warn).toHaveBeenCalledOnce();
  });

});
