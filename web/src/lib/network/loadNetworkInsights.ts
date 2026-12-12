import { trackAppearanceDay } from "@/app/(main-flat)/network/networkInsights";
import { readNetworkSnapshotDates, readNetworkTrackStreams } from "./effectiveNetworkStreams";
import { fetchAllPages } from "@/lib/library/paging";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CollaborationGraph, NetworkPlaylistOption } from "@/app/(main-flat)/network/networkTypes";
import type { NetworkScopeState } from "@/app/(main-flat)/network/networkScope";
import type { NetworkPageShell } from "./loadNetworkPage";

type Track = { isrc: string; release_date: string | null; first_seen: string | null; spotify_artist_ids: string[] | null };
const PAGE = 1000;
const ARTIST_BATCH = 200;
const ISRC_BATCH = 500;
const FILTER_URL_BUDGET = 7600;

/** Reserve URL headroom for the path, selected columns, dates and PostgREST syntax. */
export function networkIdentifierBatches(values: string[], maximum = ISRC_BATCH): string[][] {
  const batches: string[][] = [];
  let batch: string[] = [];
  let bytes = 0;
  for (const value of values) {
    const encodedBytes = encodeURIComponent(value).length + 3 + (/[(),:"]/.test(value) ? 6 : 0);
    if (batch.length && (batch.length === maximum || bytes + encodedBytes > FILTER_URL_BUDGET)) {
      batches.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(value);
    bytes += encodedBytes;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

/** A single limiter covers every pipeline stage, including concurrently loading snapshot dates. */
function queryLimiter() {
  let active = 0;
  const pending: Array<() => void> = [];
  const pump = () => {
    while (active < 4 && pending.length) pending.shift()!();
  };
  return <T,>(task: () => PromiseLike<T>): Promise<T> => new Promise((resolve, reject) => {
    pending.push(() => {
      active++;
      Promise.resolve().then(task).then(resolve, reject).finally(() => { active--; pump(); });
    });
    pump();
  });
}

/** Cached enrichment only. 1,600 artists/one track each: 8 metadata + 2 date + 4 snapshot
 * requests = 14 round trips in roughly four waves at concurrency 4; scoped membership
 * pagination adds its own reads. 500 ISRCs × 2 dates stays within the 1,000-row API limit. */
export async function loadNetworkInsights(
  svc: SupabaseClient, graph: CollaborationGraph, shell: NetworkPageShell,
  scope: NetworkScopeState, playlists: NetworkPlaylistOption[],
  { failOnReadError = false, hideNonPrimary = false } = {},
): Promise<CollaborationGraph> {
  if (!graph.nodes.length) return graph;
  const db = svc.schema(shell.datasetMode === "competitor" ? "competitor" : "public");
  const query = queryLimiter();
  const crossLabel = shell.graphMode === "cross-label";
  const today = new Date().toISOString().slice(0, 10);
  const tracks = new Map<string, Track>();
  const labelsByIsrc = new Map<string, Set<string>>();

  async function readSnapshotDates() {
    try {
      return await readNetworkSnapshotDates(db, query);
    } catch (error) {
      if (failOnReadError) throw error;
      console.error("network insight stream snapshot dates failed:", error);
      return { latest: null, previous: null };
    }
  }

  async function readTrackMetadata() {
    let scopedIsrcs: Set<string> | null = null;
    let excludedIsrcs: Set<string> | null = null;
    if (shell.datasetMode === "competitor" || scope.mode !== "catalog") {
      let playlistLabels = new Map(playlists.map((p) => [p.playlist_key, shell.competitorLabelKey ?? ""]));
      if (crossLabel || (shell.datasetMode === "competitor" &&
        (scope.mode === "catalog" || scope.customPlaylistMode === "none"))) {
        const rows = await fetchAllPages((from, to) => query(() => {
          const read = db.from("playlists").select("playlist_key,label_key");
          return (crossLabel ? read.eq("is_active", true) : read.eq("label_key", shell.competitorLabelKey!))
            .order("playlist_key").range(from, to);
        }));
        playlistLabels = new Map(rows.map((row) => [row.playlist_key, row.label_key]));
      }
      const keys = shell.datasetMode === "competitor" ? [...playlistLabels.keys()]
        : scope.mode === "playlist" ? [scope.playlistKey!] : scope.customPlaylistKeys;
      const membershipKeys = new Map<string, Set<string>>();
      await Promise.all(networkIdentifierBatches(keys, ARTIST_BATCH).map(async (part) => {
        // Page n+1 depends on page n; independent playlist batches share the same four slots.
        for (let offset = 0; ; offset += PAGE) {
          const { data, error } = await query(() => db.from("playlist_memberships")
            .select("isrc,playlist_key").in("playlist_key", part)
            .lte("valid_from", today).or(`valid_to.is.null,valid_to.gte.${today}`)
            .order("isrc").order("playlist_key").order("valid_from").range(offset, offset + PAGE - 1));
          if (error) throw error;
          for (const row of data ?? []) {
            if (!membershipKeys.has(row.isrc)) membershipKeys.set(row.isrc, new Set());
            membershipKeys.get(row.isrc)!.add(row.playlist_key);
            if (crossLabel) {
              if (!labelsByIsrc.has(row.isrc)) labelsByIsrc.set(row.isrc, new Set());
              const label = playlistLabels.get(row.playlist_key);
              if (label) labelsByIsrc.get(row.isrc)!.add(label);
            }
          }
          if ((data ?? []).length < PAGE) break;
        }
      }));
      const selected = scope.mode === "playlist" ? [scope.playlistKey!] : scope.customPlaylistKeys;
      scopedIsrcs = new Set([...membershipKeys].filter(([, memberKeys]) => {
        if (crossLabel || scope.mode === "catalog" || !selected.length) return true;
        if (scope.mode === "playlist") return memberKeys.has(scope.playlistKey!);
        if (scope.customPlaylistMode === "all") return selected.every((key) => memberKeys.has(key));
        if (scope.customPlaylistMode === "none") return selected.every((key) => !memberKeys.has(key));
        return selected.some((key) => memberKeys.has(key));
      }).map(([isrc]) => isrc));
      // Own-catalog exclusion (or empty custom scope) starts from the whole catalog.
      if (shell.datasetMode === "own" && scope.mode === "custom" &&
          (scope.customPlaylistMode === "none" || !selected.length)) {
        scopedIsrcs = null;
        excludedIsrcs = new Set(membershipKeys.keys());
      }
    }
    if (scopedIsrcs) {
      await Promise.all(networkIdentifierBatches([...scopedIsrcs]).map(async (part) => {
        const { data, error } = await query(() => db.from("tracks")
          .select("isrc,release_date,first_seen,spotify_artist_ids").in("isrc", part));
        if (error) throw error;
        for (const row of (data ?? []) as Track[]) tracks.set(row.isrc, row);
      }));
    } else {
      const ids = graph.nodes.map((node) => node.id);
      await Promise.all(networkIdentifierBatches(ids, ARTIST_BATCH).map(async (part) => {
        for (let offset = 0; ; offset += PAGE) {
          const { data, error } = await query(() => db.from("tracks")
            .select("isrc,release_date,first_seen,spotify_artist_ids")
            .overlaps("spotify_artist_ids", part).order("isrc").range(offset, offset + PAGE - 1));
          if (error) throw error;
          for (const row of (data ?? []) as Track[]) {
            if (!excludedIsrcs?.has(row.isrc)) tracks.set(row.isrc, row);
          }
          if ((data ?? []).length < PAGE) break;
        }
      }));
    }
  }

  try {
    const [dates] = await Promise.all([readSnapshotDates(), readTrackMetadata()]);
    const dailyByIsrc = new Map<string, number>();
    if (dates.previous) {
      try {
        const batchMetrics = await Promise.all(networkIdentifierBatches([...tracks.keys()]).map(
          (part) => readNetworkTrackStreams(db, part, dates, query),
        ));
        for (const metrics of batchMetrics) {
          for (const [isrc, { daily }] of metrics) {
            if (daily != null) dailyByIsrc.set(isrc, daily);
          }
        }
      } catch (error) {
        if (failOnReadError) throw error;
        console.error("network insight stream snapshots failed:", error);
      }
    }
    const dailyByNode = new Map<string, number>();
    const overlapByPair = new Map<string, { daily: number | null; day: number | null }>();
    const pairKey = (a: string, b: string) => JSON.stringify([a, b].sort());
    for (const [isrc, track] of tracks) {
      const daily = dailyByIsrc.get(isrc);
      const credits = track.spotify_artist_ids ?? [];
      const ids = crossLabel ? [...(labelsByIsrc.get(isrc) ?? [])] : [...new Set(hideNonPrimary ? credits.slice(0, 1) : credits)];
      if (daily != null) {
        for (const id of ids) dailyByNode.set(id, (dailyByNode.get(id) ?? 0) + daily);
      }
      if (!crossLabel || ids.length < 2) continue;
      const day = trackAppearanceDay({ ...track, name: null });
      for (const [index, source] of ids.entries()) {
        for (const target of ids.slice(index + 1)) {
          const key = pairKey(source, target);
          const overlap = overlapByPair.get(key) ?? { daily: null, day: null };
          if (daily != null) overlap.daily = (overlap.daily ?? 0) + daily;
          if (day != null) overlap.day = Math.min(overlap.day ?? day, day);
          overlapByPair.set(key, overlap);
        }
      }
    }
    return {
      nodes: graph.nodes.map((node) => ({ ...node, daily_streams: dailyByNode.get(node.id) ?? null })),
      edges: graph.edges.map((edge) => {
        const shared = edge.shared_tracks.map((track) => ({
          ...track, release_date: tracks.get(track.isrc)?.release_date ?? null,
          first_seen: tracks.get(track.isrc)?.first_seen ?? null,
          daily_streams: dailyByIsrc.get(track.isrc) ?? null,
        }));
        if (crossLabel) {
          const overlap = overlapByPair.get(pairKey(edge.source, edge.target));
          return { ...edge, shared_tracks: shared, daily_streams: overlap?.daily ?? null, appearance_day: overlap?.day ?? null };
        }
        const known = [...new Map(shared.map((track) => [track.isrc, track])).values()]
          .filter((track) => track.daily_streams != null);
        return {
          ...edge, shared_tracks: shared,
          daily_streams: known.length ? known.reduce((sum, track) => sum + track.daily_streams!, 0) : null,
        };
      }),
    };
  } catch (error) {
    if (failOnReadError) throw error;
    console.error("network insight enrichment failed:", error);
    return graph;
  }
}
