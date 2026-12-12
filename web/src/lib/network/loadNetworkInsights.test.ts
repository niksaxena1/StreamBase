import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_ADMIN_APP_ACCESS } from "@/lib/appAccess";
import { DEFAULT_NETWORK_SCOPE, type NetworkScopeState } from "@/app/(main-flat)/network/networkScope";
import type { CollaborationGraph } from "@/app/(main-flat)/network/networkTypes";
import { collaborationAppearanceDay, collaborationVisible, DAY_MS } from "@/app/(main-flat)/network/networkInsights";
import { readNetworkSnapshotDates, readNetworkTrackStreams } from "./effectiveNetworkStreams";
import { loadNetworkInsights, networkIdentifierBatches } from "./loadNetworkInsights";
import type { NetworkPageShell } from "./loadNetworkPage";
type Row = Record<string, unknown>;
type RequestLog = {
  schema: string;
  table: string;
};
function fixtureClient(failSnapshots = false, tableOverrides?: Record<string, Row[]>, delayMs = 0) {
  const requests: RequestLog[] = [];
  let active = 0;
  let peak = 0;
  const tables: Record<string, Row[]> = {
    tracks: [
      { isrc: "shared-1", release_date: "2026-09-01", first_seen: "2026-10-01", spotify_artist_ids: ["a", "b"] },
      { isrc: "shared-2", release_date: null, first_seen: "2026-09-02", spotify_artist_ids: ["a", "b"] },
      { isrc: "solo", release_date: null, first_seen: null, spotify_artist_ids: ["a"] },
      { isrc: "foreign", release_date: null, first_seen: null, spotify_artist_ids: ["a"] },
      { isrc: "missing", release_date: "2026-08-01", first_seen: null, spotify_artist_ids: ["c"] },
    ],
    playlists: [{ playlist_key: "main", label_key: "label", is_active: true }, { playlist_key: "other", label_key: "other-label", is_active: true }],
    playlist_memberships: [
      ...["shared-1", "shared-2", "solo", "missing"].map((isrc) => ({ isrc, playlist_key: "main", valid_from: "2026-01-01", valid_to: null })),
      { isrc: "foreign", playlist_key: "other", valid_from: "2026-01-01", valid_to: null },
      { isrc: "shared-1", playlist_key: "other", valid_from: "2026-01-01", valid_to: null },
    ],
    track_daily_streams_effective_public: [
      ...[["shared-1", 100], ["shared-2", 40], ["solo", 70], ["foreign", 10000]].flatMap(([isrc, daily]) => [
        { isrc, date: "2026-10-10", streams_cumulative: 500 },
        { isrc, date: "2026-10-11", streams_cumulative: 500 + Number(daily) },
      ]),
      { isrc: "missing", date: "2026-10-11", streams_cumulative: 200 },
    ],
  };
  Object.assign(tables, tableOverrides);
  const client = { schema: (schema: string) => ({ from: (table: string) => {
        requests.push({ schema, table });
        let rows = [...(tables[table] ?? [])];
        const query = {
          select: () => query,
          eq: (key: string, value: unknown) => { rows = rows.filter((row) => row[key] === value); return query; },
          in: (key: string, values: unknown[]) => { rows = rows.filter((row) => values.includes(row[key])); return query; },
          overlaps: (key: string, values: unknown[]) => { rows = rows.filter((row) => (row[key] as unknown[]).some((value) => values.includes(value))); return query; },
          lte: (key: string, value: string) => { rows = rows.filter((row) => String(row[key]) <= value); return query; },
          gte: (key: string, value: string) => { rows = rows.filter((row) => String(row[key]) >= value); return query; },
          lt: (key: string, value: string) => { rows = rows.filter((row) => String(row[key]) < value); return query; },
          or: () => { rows = rows.filter((row) => row.valid_to == null); return query; },
          order: (key: string, options?: {
            ascending?: boolean;
          }) => {
            rows.sort((a, b) => (String(a[key]) < String(b[key]) ? -1 : String(a[key]) > String(b[key]) ? 1 : 0) * (options?.ascending === false ? -1 : 1));
            return query;
          },
          range: (start: number, end: number) => { rows = rows.slice(start, end + 1); return query; },
          limit: (count: number) => { rows = rows.slice(0, count); return query; },
          then: async (resolve: (result: {
            data: Row[] | null;
            error: Error | null;
          }) => void) => {
            active++;
            peak = Math.max(peak, active);
            if (delayMs) await new Promise((done) => setTimeout(done, delayMs));
            active--;
            resolve(failSnapshots && table === "track_daily_streams_effective_public" ? { data: null, error: new Error("Unavailable") } : { data: rows, error: null });
          },
        };
        return query;
      } }) };
  return { client: client as unknown as SupabaseClient, requests, peakConcurrency: () => peak };
}
const graph = (): CollaborationGraph => ({
  nodes: ["a", "b", "c"].map((id) => ({ id, name: id, image_url: null, track_count: 1 })),
  edges: [{ source: "a", target: "b", weight: 2, shared_tracks: [{ isrc: "shared-1", name: "One" }, { isrc: "shared-2", name: "Two" }] }],
});
const playlists = [{ playlist_key: "main", display_name: "Main", spotify_playlist_image_url: null }];
const shell = (datasetMode: "own" | "competitor", crossLabel = false): NetworkPageShell => ({ datasetMode, graphMode: crossLabel ? "cross-label" : "artists", competitorLabelKey: datasetMode === "competitor" ? "label" : null, appAccess: DEFAULT_ADMIN_APP_ACCESS });
describe("network insight enrichment", () => {
  it("measures 14 requests with a four-request cap for 1,600 artists/tracks", async () => {
    const nodes = Array.from({ length: 1600 }, (_, index) => ({
      id: `artist-${index}`, name: `Artist ${index}`, track_count: 1, image_url: null,
    }));
    const tracks = nodes.map((node, index) => ({
      isrc: `ISRC${String(index).padStart(8, "0")}`, spotify_artist_ids: [node.id],
      release_date: "2026-01-01", first_seen: "2026-01-01",
    }));
    const snapshots = tracks.flatMap((track) => [
      { isrc: track.isrc, date: "2026-10-10", streams_cumulative: 500 },
      { isrc: track.isrc, date: "2026-10-11", streams_cumulative: 510 },
    ]);
    const { client, requests, peakConcurrency } = fixtureClient(false, {
      tracks, track_daily_streams_effective_public: snapshots,
    }, 1);
    const result = await loadNetworkInsights(client, { nodes, edges: [] }, shell("own"), DEFAULT_NETWORK_SCOPE, []);
    expect(result.nodes.every((node) => node.daily_streams === 10)).toBe(true);
    expect(requests.filter((request) => request.table === "tracks")).toHaveLength(8);
    expect(requests.filter((request) => request.table === "track_daily_streams_effective_public")).toHaveLength(6);
    expect(requests).toHaveLength(14);
    expect(peakConcurrency()).toBe(4);
  });
  it("uses 500-ISRC batches but splits longer encoded filters", () => {
    const isrcs = Array.from({ length: 1600 }, (_, index) => `ISRC${String(index).padStart(8, "0")}`);
    expect(networkIdentifierBatches(isrcs).map((batch) => batch.length)).toEqual([500, 500, 500, 100]);
    const long = Array.from({ length: 510 }, (_, index) => `${index}-${"x".repeat(100)}`);
    const batches = networkIdentifierBatches(long);
    expect(batches.flat()).toEqual(long);
    expect(batches.every((batch) => batch.length < 500)).toBe(true);
    expect(batches.every((batch) => batch.reduce((bytes, value) => bytes + encodeURIComponent(value).length + 3, 0) <= 7600)).toBe(true);
  });
  it("uses public metadata/two snapshots and sums each shared track once", async () => {
    const { client, requests } = fixtureClient();
    const input = graph();
    const result = await loadNetworkInsights(client, input, shell("own"), DEFAULT_NETWORK_SCOPE, playlists);
    expect(result.nodes[0].daily_streams).toBe(10210);
    expect(result.nodes[1].daily_streams).toBe(140);
    expect(result.nodes[2].daily_streams).toBeNull();
    expect(result.edges[0].daily_streams).toBe(140);
    expect(result.edges[0].shared_tracks[0].release_date).toBe("2026-09-01");
    expect(result.edges[0].shared_tracks[1].first_seen).toBe("2026-09-02");
    expect(requests.every((request) => request.schema === "public")).toBe(true);
    expect(input.nodes[0].daily_streams).toBeUndefined();
  });
  it("keeps competitor reads and artist streams inside the selected label's memberships", async () => {
    const { client, requests } = fixtureClient();
    const result = await loadNetworkInsights(client, graph(), shell("competitor"), DEFAULT_NETWORK_SCOPE, playlists);
    expect(result.nodes[0].daily_streams).toBe(210);
    expect(result.nodes[1].daily_streams).toBe(140);
    expect(result.edges[0].daily_streams).toBe(140);
    expect(requests.every((request) => request.schema === "competitor")).toBe(true);
  });
  it("deduplicates shared ISRC metrics", async () => {
    const { client } = fixtureClient();
    const input = graph();
    input.edges[0].shared_tracks.push({ ...input.edges[0].shared_tracks[0] });
    const result = await loadNetworkInsights(client, input, shell("own"), DEFAULT_NETWORK_SCOPE, playlists);
    expect(result.edges[0].daily_streams).toBe(140);
  });
  it("honors own playlist and custom any/all/none scopes", async () => {
    const scope = (mode: "any" | "all" | "none"): NetworkScopeState => ({ mode: "custom", playlistKey: null, customPlaylistKeys: ["main", "other"], customPlaylistMode: mode });
    const expected = { any: 10210, all: 100, none: null };
    for (const mode of ["any", "all", "none"] as const) {
      const { client } = fixtureClient();
      const result = await loadNetworkInsights(client, graph(), shell("own"), scope(mode), playlists);
      expect(result.nodes[0].daily_streams).toBe(expected[mode]);
    }
    const { client } = fixtureClient();
    const result = await loadNetworkInsights(client, graph(), shell("own"), { ...DEFAULT_NETWORK_SCOPE, mode: "playlist", playlistKey: "main" }, playlists);
    expect(result.nodes[0].daily_streams).toBe(210);
  });
  it("uses label memberships for cross-label node metrics", async () => {
    const { client, requests } = fixtureClient();
    const input: CollaborationGraph = { nodes: ["label", "other-label"].map((id) => ({ id, name: id, image_url: null, track_count: 1 })), edges: [{ source: "label", target: "other-label", weight: 1, shared_tracks: [{ isrc: "shared-1", name: "One" }] }] };
    const result = await loadNetworkInsights(client, input, shell("competitor", true), DEFAULT_NETWORK_SCOPE, []);
    expect(result.nodes[0].daily_streams).toBe(210);
    expect(result.nodes[1].daily_streams).toBe(10100);
    expect(result.edges[0].daily_streams).toBe(100);
    expect(requests.every((request) => request.schema === "competitor")).toBe(true);
  });
  it("keeps usable dates when stream metrics are unavailable", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => { });
    try {
      const { client } = fixtureClient(true);
      const result = await loadNetworkInsights(client, graph(), shell("own"), DEFAULT_NETWORK_SCOPE, playlists);
      expect(result.nodes.every((node) => node.daily_streams == null)).toBe(true);
      expect(result.edges[0].daily_streams).toBeNull();
      expect(result.edges[0].shared_tracks[0].release_date).toBe("2026-09-01");
    }
    finally {
      spy.mockRestore();
    }
  });
});

describe("effective Network snapshots", () => {
  it("uses corrected and override-only competitor snapshots", async () => {
    const { client } = fixtureClient(false, {
      track_daily_streams: [
        { isrc: "corrected", date: "2026-10-10", streams_cumulative: 1000 },
        { isrc: "corrected", date: "2026-10-11", streams_cumulative: 1000 },
      ],
      track_daily_streams_effective_public: [
        { isrc: "corrected", date: "2026-10-10", streams_cumulative: 1000 },
        { isrc: "corrected", date: "2026-10-11", streams_cumulative: 1100 },
        { isrc: "only-override", date: "2026-10-11", streams_cumulative: 20 },
        { isrc: "zero", date: "2026-10-10", streams_cumulative: 0 },
        { isrc: "zero", date: "2026-10-11", streams_cumulative: 0 },
      ],
    });
    const db = client.schema("competitor");
    const dates = await readNetworkSnapshotDates(db);
    const details = await readNetworkTrackStreams(db, ["corrected", "only-override", "zero"], dates);
    expect(details.get("corrected")).toEqual({ total: 1100, daily: 100 });
    expect(details.get("only-override")).toEqual({ total: 20, daily: null });
    expect(details.get("zero")).toEqual({ total: 0, daily: 0 });
  });

  it.each(["public", "competitor"] as const)("finds the previous date behind 25,000 latest rows in %s", async (schema) => {
    const { client, requests } = fixtureClient(false, {
      track_daily_streams_effective_public: [
        ...Array.from({ length: 25000 }, (_, index) => ({
          isrc: String(index), date: "2026-10-11", streams_cumulative: 200,
        })),
        { isrc: "1", date: "2026-10-10", streams_cumulative: 100 },
      ],
    });
    const db = client.schema(schema);
    const dates = await readNetworkSnapshotDates(db);
    expect(dates).toEqual({ latest: "2026-10-11", previous: "2026-10-10" });
    const details = await readNetworkTrackStreams(db, ["1"], dates);
    expect(details.get("1")).toEqual({ total: 200, daily: 100 });
    expect(requests).toHaveLength(3);
  });

  it("keeps first-run totals and rejects failed stream reads", async () => {
    const { client } = fixtureClient(false, {
      track_daily_streams_effective_public: [{ isrc: "first", date: "2026-10-11", streams_cumulative: 25 }],
    });
    const db = client.schema("public");
    const dates = await readNetworkSnapshotDates(db);
    expect(dates.previous).toBeNull();
    expect((await readNetworkTrackStreams(db, ["first"], dates)).get("first")).toEqual({ total: 25, daily: null });
    const failed = fixtureClient(true).client.schema("public");
    await expect(readNetworkSnapshotDates(failed)).rejects.toThrow("Unavailable");
    await expect(readNetworkTrackStreams(failed, ["first"], dates)).rejects.toThrow("Unavailable");
  });
});

it("uses tracks outside the overlap preview for daily streams and the time cutoff", async () => {
  const tracks = Array.from({ length: 51 }, (_, i) => ({
    isrc: String(i), release_date: i === 50 ? "2025-01-01" : "2026-01-01", first_seen: null,
  }));
  const { client } = fixtureClient(false, {
    tracks,
    playlist_memberships: tracks.flatMap(({ isrc }) => ["main", "other"].map((playlist_key) => ({
      isrc, playlist_key, valid_from: "2026-01-01", valid_to: null,
    }))),
    track_daily_streams_effective_public: tracks.flatMap(({ isrc }, i) => [
      { isrc, date: "2026-10-10", streams_cumulative: 100 },
      { isrc, date: "2026-10-11", streams_cumulative: i === 50 ? 1100 : 101 },
    ]),
  });
  const input: CollaborationGraph = {
    nodes: ["label", "other-label"].map((id) => ({ id, name: id, image_url: null, track_count: 51 })),
    edges: [{ source: "label", target: "other-label", weight: 51,
      shared_tracks: tracks.slice(0, 50).map(({ isrc }) => ({ isrc, name: isrc })) }],
  };
  const result = await loadNetworkInsights(client, input, shell("competitor", true), DEFAULT_NETWORK_SCOPE, []);
  expect(result.nodes[0].daily_streams).toBe(1050);
  expect(result.edges[0].daily_streams).toBe(1050);
  expect(result.edges[0].shared_tracks).toHaveLength(50);
  const day = collaborationAppearanceDay(result.edges[0]);
  expect(day).toBe(Date.parse("2025-01-01") / DAY_MS);
  expect(collaborationVisible(day, Date.parse("2025-12-31") / DAY_MS)).toBe(true);
});
