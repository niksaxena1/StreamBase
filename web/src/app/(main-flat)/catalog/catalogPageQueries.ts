// Server-side Supabase reads for the catalog page (`page.tsx`). Callers gate access
// (admin-only) before invoking these with the service-role client.
import type { SupabaseClient } from "@supabase/supabase-js";

import { cachedQuery } from "@/lib/supabase/cache";
import { fetchCompleteCatalogPages } from "./catalogPaging";
import { fetchOrderedPages } from "@/lib/supabase/orderedPages";
import { addDaysISO, dataDateFromRunDate } from "@/lib/sotDates";
import { CACHE_TTL_1H, API_LOOKUP_PAGE_SIZE, API_LOOKUP_TRACK_MAX, API_LOOKUP_LIMIT_500 } from "@/lib/constants";
import { logWarn } from "@/lib/logger";
import { recentStreamFloor } from "@/lib/streamHistoryBounds";
import { isMissingPostgresFunctionError } from "@/lib/supabase/rpcErrors";
import type { RequestAppContext } from "@/lib/requestAppContext.server";

import {
  chunk,
  type CatalogArtistSeriesRow,
  type ManualOverrideAnnotation,
  type PlaylistMembershipRow,
  type PlaylistMetaRow,
  type TrackOverrideRowWithIsrc,
  type TrackRow,
} from "./catalogPageUtils";

type CatalogServiceClient = RequestAppContext["svc"];

/** Single exact competitor date; one row per ISRC, including genuine null observations. */
export async function fetchCompetitorTrackDay(sb: SupabaseClient, isrcs: string[], date: string) {
  const batches = await Promise.all(chunk(isrcs, 200).map(async (keys) => {
    const result = await sb.from("track_daily_streams_effective_public")
      .select("isrc,streams_cumulative").in("isrc", keys).eq("date", date).order("isrc").limit(200);
    if (result.error) throw new Error(result.error.message);
    return result.data ?? [];
  }));
  return { data: batches.flat() as Array<{ isrc: string; streams_cumulative: number | null }>, error: null };
}

/**
 * First date still served by the compact/daily tiers (`stream_compact_from()`). Older dates were archived to R2, which
 * is far too slow to read interactively (about 8 s per monthly file), so they are read from the small cold serving copy
 * (`track_streams_monthly_cold`) with the service role. Returns null when it cannot be determined.
 */
async function fetchCompactFrom(sb: SupabaseClient): Promise<string | null> {
  const { data, error } = await sb.rpc("stream_compact_from");
  if (error) throw new Error(`Could not load compact stream history boundary: ${error.message}`);
  return typeof data === "string" ? data.slice(0, 10) : null;
}

export async function fetchAllTrackSeries(
  sb: SupabaseClient,
  args: { isrc: string; startDate: string; endDate: string; maxRows?: number },
) {
  const recent = await fetchOrderedPages<{ date: string; streams_cumulative: number | null }>({
    pageSize: API_LOOKUP_PAGE_SIZE,
    maxRows: args.maxRows ?? API_LOOKUP_TRACK_MAX,
    fetchPage: async (from, withCount) => {
      const query = sb
      .from("track_daily_streams_effective_public")
      .select("date,streams_cumulative")
      .eq("isrc", args.isrc)
      .gte("date", args.startDate)
      .lte("date", args.endDate)
      .order("date", { ascending: false })
      .range(from, from + API_LOOKUP_PAGE_SIZE - 1);
      const result = await (withCount ? query.setHeader("Prefer", "count=exact") : query);
      if (result.data == null && !result.error) throw new Error("Track history returned no page data; please retry.");
      return result;
    },
  });
  let compactFrom: string | null;
  try {
    compactFrom = await fetchCompactFrom(sb);
  } catch (error) {
    if (args.startDate >= recentStreamFloor()) return recent;
    throw error;
  }
  if (!compactFrom && args.startDate < recentStreamFloor()) throw new Error("Could not determine compact stream history boundary; please retry.");
  if (!compactFrom || args.startDate >= compactFrom) return recent;
  const cold = await sb.rpc("stream_cold_range", {
    p_start: args.startDate,
    p_end: args.endDate,
    p_isrcs: [args.isrc],
  });
  if (cold.error) {
    throw new Error(`Cold track history unavailable: ${cold.error.message}`);
  }
  if (!Array.isArray(cold.data)) throw new Error("Cold track history returned no data; please retry.");
  const older = ((cold.data ?? []) as Array<{ date: string; streams_cumulative: number | null }>)
    .map((r) => ({ date: r.date, streams_cumulative: r.streams_cumulative }))
    .sort((a, b) => b.date.localeCompare(a.date));
  return [...recent, ...older];
}

export function fetchCatalogTopTrackRanking<T>(
  fetchPage: Parameters<typeof fetchCompleteCatalogPages<T>>[0],
): Promise<T[]> {
  return fetchCompleteCatalogPages(fetchPage);
}

/** Every RPC keeps its original date predicates; HTTP pages never exceed 1,000 dates. */
async function fetchCompleteRpcRows<T extends { date: string }>(sb: SupabaseClient, name: string, args: Record<string, string>) {
  try {
    const data = await fetchCompleteCatalogPages<T>((from, to) =>
      sb.rpc(name, args, { count: "exact" }).order("date", { ascending: true }).range(from, to));
    const dates = new Set(data.map((r) => r.date));
    if (dates.size !== data.length) throw new Error("Duplicate dates in artist history; please retry.");
    return { data, error: null };
  } catch (error) {
    return { data: null, error: { message: error instanceof Error ? error.message : String(error), code: (error as { code?: string })?.code } };
  }
}

function fetchArtistRpcSeries(sb: SupabaseClient, name: string, args: Record<string, string>): Promise<ArtistSeriesResult> {
  return fetchCompleteRpcRows<CatalogArtistSeriesRow>(sb, name, args);
}

type ArtistSeriesResult = { data: CatalogArtistSeriesRow[] | null; error: { message: string; code?: string } | null };

/**
 * Attach how much of each day's change came from tracks not measured on both days (joined or left tracking), so the
 * daily series can leave it out. A failed lookup fails the series: without it, joins read as huge false gains.
 */
async function withSeriesBreaks(
  sb: SupabaseClient,
  rpc: string,
  args: Record<string, string>,
  loadSeries: Promise<ArtistSeriesResult>,
): Promise<ArtistSeriesResult> {
  const [series, breaks] = await Promise.all([loadSeries, fetchCompleteRpcRows<{ date: string; delta: number }>(sb, rpc, args)]);
  if (series.error || !series.data) return series;
  if (breaks.error) return { data: null, error: breaks.error };
  const deltaByDate = new Map((breaks.data ?? []).map((row) => [row.date, Number(row.delta)]));
  if (deltaByDate.size === 0) return series;
  return {
    data: series.data.map((row) => {
      const delta = deltaByDate.get(row.date);
      return delta ? { ...row, break_delta: delta } : row;
    }),
    error: null,
  };
}

export async function fetchCompetitorArtistSeries(
  sb: SupabaseClient,
  args: { artistId: string; labelKey: string; startDate: string; endDate: string },
) {
  const rpcArgs = { artist_id: args.artistId, label_key: args.labelKey, start_date: args.startDate, end_date: args.endDate };
  return withSeriesBreaks(sb, "catalog_artist_series_breaks_for_label", rpcArgs, fetchArtistRpcSeries(sb, "catalog_artist_series_for_label", rpcArgs));
}

type ArtistSeriesArgs = { artistId: string; startDate: string; endDate: string };

function withOwnSeriesBreaks(sb: SupabaseClient, args: ArtistSeriesArgs, loadSeries: Promise<ArtistSeriesResult>) {
  return withSeriesBreaks(sb, "catalog_artist_series_breaks", {
    artist_id: args.artistId, start_date: args.startDate, end_date: args.endDate,
  }, loadSeries);
}

export async function fetchCatalogArtistSeries(sb: SupabaseClient, args: ArtistSeriesArgs) {
  return withOwnSeriesBreaks(sb, args, fetchCatalogArtistTotals(sb, args));
}

/** Archived totals carry a missing track forward for 7 days, so the read starts 8 days early to have its last value. */
const COLD_CARRY_LOOKBACK_DAYS = 8;

async function fetchCatalogArtistTotals(sb: SupabaseClient, args: ArtistSeriesArgs): Promise<ArtistSeriesResult> {
  const compactFrom = await fetchCompactFrom(sb);
  const needsCold = !!compactFrom && args.startDate < compactFrom;
  const baseStart = needsCold && compactFrom ? compactFrom : args.startDate;
  const fast = await fetchArtistRpcSeries(sb, "catalog_artist_series_fast", {
    artist_id: args.artistId, start_date: baseStart, end_date: args.endDate,
  });
  const base = !fast.error || !isMissingPostgresFunctionError(fast.error) ? fast : await fetchArtistRpcSeries(sb, "catalog_artist_series", {
    artist_id: args.artistId, start_date: baseStart, end_date: args.endDate,
  });
  if (!needsCold || base.error) return base;
  const cold = await fetchArtistRpcSeries(sb, "catalog_artist_series_cold", {
    artist_id: args.artistId, start_date: addDaysISO(args.startDate, -COLD_CARRY_LOOKBACK_DAYS), end_date: args.endDate,
  });
  if (cold.error) return cold; // Never present a partial warm result as complete older history.
  const byDate = new Map([...(cold.data ?? []).filter((r) => r.date >= args.startDate), ...(base.data ?? [])].map((r) => [r.date, r]));
  return { data: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)), error: null };
}

/** The precomputed table is refreshed over this many trailing days; newer dates are always computed on demand. */
export const PRECOMPUTED_ARTIST_SERIES_STABLE_DAYS = 45;

/**
 * Older part of an artist's All-history series. Reads the precomputed per-artist monthly table
 * (`catalog_artist_series_precomputed`, same rows as the on-demand readers) and falls back to the on-demand
 * computation when the table has nothing for the artist, errors, or the range touches the recently-changing window.
 */
export async function fetchOlderCatalogArtistSeries(
  sb: SupabaseClient,
  args: ArtistSeriesArgs & { todayIso?: string },
) {
  return withOwnSeriesBreaks(sb, args, fetchOlderCatalogArtistTotals(sb, args));
}

async function fetchOlderCatalogArtistTotals(
  sb: SupabaseClient,
  args: ArtistSeriesArgs & { todayIso?: string },
): Promise<ArtistSeriesResult> {
  const today = args.todayIso ?? new Date().toISOString().slice(0, 10);
  const stableUntil = new Date(Date.parse(`${today}T00:00:00Z`) - PRECOMPUTED_ARTIST_SERIES_STABLE_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  if (args.endDate <= stableUntil) {
    const pre = await fetchArtistRpcSeries(sb, "catalog_artist_series_precomputed", {
      p_artist: args.artistId,
      p_start: args.startDate,
      p_end: args.endDate,
    });
    if (!pre.error && Array.isArray(pre.data) && pre.data.length > 0) return pre;
    if (pre.error && !isMissingPostgresFunctionError(pre.error)) {
      logWarn("catalog.artist_series.precomputed_failed", { message: pre.error.message });
    }
  }
  return await fetchCatalogArtistTotals(sb, args);
}

/** Batch-fetch the distro playlist (playlist_type = 'Distro') for every top-track ISRC. */
export async function fetchTopTrackDistroPlaylists(
  svc: CatalogServiceClient,
  args: { artistId: string; latestRunDate: string | null; topIsrcs: Set<string> },
) {
  const { artistId, latestRunDate, topIsrcs } = args;
  const distroByIsrc = new Map<string, { name: string; imageUrl: string | null }>();
  if (latestRunDate && topIsrcs.size > 0) {
    const allTopIsrcs = Array.from(topIsrcs).filter(Boolean);
    const { data: distroMemRows, error: membershipError } = await cachedQuery(
      async () => ({ data: (await Promise.all(chunk(allTopIsrcs, 200).map((isrcs) =>
        fetchCompleteCatalogPages<{ isrc: string; playlist_key: string; valid_to: string | null }>((from, to) => svc
          .from("playlist_memberships").select("isrc,playlist_key,valid_to", { count: "exact" })
          .in("isrc", isrcs).lte("valid_from", latestRunDate)
          .or(`valid_to.is.null,valid_to.gte.${latestRunDate}`)
          .order("playlist_key").order("isrc").order("valid_from").order("valid_to", { nullsFirst: false }).range(from, to))
      ))).flat(), error: null }),
      `catalog-top-distro-memberships-v2-${artistId}-${latestRunDate}-${allTopIsrcs.sort().join(",")}`,
      CACHE_TTL_1H,
    );
    if (membershipError) throw new Error(membershipError.message);
    const activeMemRows = distroMemRows ?? [];
    const uniquePlaylistKeys = [...new Set(activeMemRows.map((r) => r.playlist_key))];
    if (uniquePlaylistKeys.length) {
      const { data: distroPlaylistRows, error: playlistError } = await cachedQuery(
        async () => {
          const results = await Promise.all(chunk(uniquePlaylistKeys, 200).map((keys) => svc.from("playlists")
            .select("playlist_key,display_name,spotify_playlist_image_url").in("playlist_key", keys).eq("playlist_type", "Distro")));
          const failed = results.find((r) => r.error);
          return { data: results.flatMap((r) => r.data ?? []), error: failed?.error ?? null };
        },
        `catalog-top-distro-playlists-v2-${artistId}-${latestRunDate}-${uniquePlaylistKeys.sort().join(",")}`,
        CACHE_TTL_1H,
      );
      if (playlistError) throw new Error(playlistError.message);
      const distroPlaylistMap = new Map(
        ((distroPlaylistRows ?? []) as Array<{ playlist_key: string; display_name: string | null; spotify_playlist_image_url: string | null }>)
          .map((p) => [p.playlist_key, { name: p.display_name ?? p.playlist_key, imageUrl: p.spotify_playlist_image_url ?? null }]),
      );
      for (const r of activeMemRows) {
        const info = distroPlaylistMap.get(r.playlist_key);
        if (info && !distroByIsrc.has(r.isrc)) distroByIsrc.set(r.isrc, info);
      }
    }
  }
  return distroByIsrc;
}

/**
 * Artist-wide override annotations for the top charts.
 * Overrides are stored per-track per-run-date; annotate the artist charts for any track override.
 */
export async function fetchArtistOverrideAnnotations(
  svc: CatalogServiceClient,
  args: {
    artistId: string;
    artistTracks: TrackRow[];
    isrcs: string[];
    startRunDate: string | null;
    latestRunDate: string | null;
    hideStaleAnnotations: boolean;
    overrideBuster: string;
  },
): Promise<ManualOverrideAnnotation[]> {
  const { artistId, artistTracks, isrcs, startRunDate, latestRunDate, hideStaleAnnotations, overrideBuster } = args;
  if (!latestRunDate || !startRunDate) return [];
  if (!isrcs.length) return [];

  const metaByIsrc = new Map<string, TrackRow>();
  for (const t of artistTracks) {
    if (!t?.isrc) continue;
    metaByIsrc.set(t.isrc, t);
  }

  const chunks = chunk(isrcs, 200);

  // Fetch all chunks in parallel — each is independently cached.
  const chunkResults = await Promise.all(
    chunks.map((isrcChunk, i) =>
      cachedQuery(
        async () => {
          let q = svc
            .from("track_daily_stream_overrides")
            .select("date,isrc,note")
            .in("isrc", isrcChunk)
            .gte("date", startRunDate)
            .lte("date", latestRunDate);
          if (hideStaleAnnotations) q = q.not("note", "like", "stale-fix:%");
          return await q.order("date", { ascending: false }).limit(API_LOOKUP_LIMIT_500);
        },
        `catalog-artist-overrides-${artistId}-${startRunDate}-${latestRunDate}-c${i}-ov${overrideBuster}-stale${hideStaleAnnotations ? "1" : "0"}`,
        CACHE_TTL_1H,
      ),
    ),
  );

  const rowsAll: TrackOverrideRowWithIsrc[] = chunkResults.flatMap(
    ({ data: rowsRaw }) => (rowsRaw ?? []) as TrackOverrideRowWithIsrc[],
  );

  const deduped: TrackOverrideRowWithIsrc[] = [];
  const seen = new Set<string>();
  for (const r of rowsAll) {
    const d = (r?.date ?? "").trim();
    const isrc = (r?.isrc ?? "").trim();
    if (!d || !isrc) continue;
    const key = `${d}||${isrc}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push({ date: d, isrc, note: r.note ?? null });
  }

  deduped.sort((a, b) => {
    const d = b.date.localeCompare(a.date);
    if (d !== 0) return d;
    return a.isrc.localeCompare(b.isrc);
  });

  return deduped.slice(0, 500).map((o) => {
    const t = metaByIsrc.get(o.isrc) ?? null;
    const artist = t?.spotify_artist_names?.[0] ?? null;
    const trackName = t?.name ?? null;
    const title =
      artist && trackName
        ? `${artist} - ${trackName}`
        : trackName
          ? trackName
          : artist
            ? artist
            : o.isrc;

    return {
      date: dataDateFromRunDate(o.date),
      title,
      imageUrl: t?.spotify_album_image_url ?? null,
      note: (o.note ?? "").trim() || `Manual override (ISRC: ${o.isrc})`,
    };
  });
}

/** Selected track playlist memberships (active as-of latestRunDate). */
export async function fetchSelectedTrackPlaylistMemberships(
  svc: CatalogServiceClient,
  args: { isrc: string | null; latestRunDate: string | null },
) {
  const { isrc, latestRunDate } = args;
  if (!isrc || !latestRunDate) return [];

  const { data: membershipRows, error: membershipErr } = await cachedQuery(
    async () => ({ data: await fetchCompleteCatalogPages<PlaylistMembershipRow>((from, to) => svc
        .from("playlist_memberships")
        .select("playlist_key,valid_from,valid_to", { count: "exact" })
        .eq("isrc", isrc).lte("valid_from", latestRunDate)
        .order("playlist_key", { ascending: true }).order("isrc", { ascending: true })
        .order("valid_from", { ascending: false }).order("valid_to", { nullsFirst: false }).range(from, to)), error: null }),
    `catalog-track-playlist-memberships-v2-${isrc}-${latestRunDate}`,
    CACHE_TTL_1H,
  );

  if (membershipErr) {
    throw new Error(`Error fetching track playlist memberships: ${membershipErr.message}`);
  }

  const latestByPlaylist = new Map<string, PlaylistMembershipRow>();
  for (const r of (membershipRows ?? []) as PlaylistMembershipRow[]) {
    const key = String(r?.playlist_key ?? "").trim();
    if (!key) continue;
    if (!latestByPlaylist.has(key)) latestByPlaylist.set(key, r);
  }

  const latestRows = Array.from(latestByPlaylist.values());
  const playlistKeys = latestRows
    .map((r) => String(r.playlist_key ?? "").trim())
    .filter(Boolean);
  if (!playlistKeys.length) return [];

  // Fetch playlist metadata. Playlist config changes rarely (display_name, type, image);
  // cache for 1h so repeated track selections don't re-query on every page load.
  // Also provide a fallback if `playlist_type`/`display_order` columns don't exist yet.
  let playlistMetaRows: unknown[] = [];
  {
    const { data: cachedMeta, error: metadataError } = await cachedQuery(
      async () => {
        const results = await Promise.all(chunk(playlistKeys, 200).map(async (keys) => {
          const res = await svc
            .from("playlists")
            .select(
              "playlist_key,display_name,is_catalog,playlist_type,display_order,spotify_playlist_id,spotify_playlist_image_url",
            )
            .in("playlist_key", keys);

          if (
            res.error &&
            (String(res.error.message ?? "").includes("playlist_type") ||
              String(res.error.message ?? "").includes("display_order"))
          ) {
            return svc
              .from("playlists")
              .select("playlist_key,display_name,is_catalog,spotify_playlist_id,spotify_playlist_image_url")
              .in("playlist_key", keys);
          }

          return res;
        }));
        return { data: results.flatMap((r) => r.data ?? []), error: results.find((r) => r.error)?.error ?? null };
      },
      `catalog-track-playlist-meta-${[...playlistKeys].sort().join(",")}`,
      CACHE_TTL_1H,
    );
    if (metadataError) throw new Error(`Error fetching playlist metadata: ${metadataError.message}`);
    playlistMetaRows = (cachedMeta ?? []) as unknown[];
  }

  const metaByKey = new Map<string, PlaylistMetaRow>();
  for (const r of (playlistMetaRows ?? []) as PlaylistMetaRow[]) {
    const key = String(r?.playlist_key ?? "").trim();
    if (!key) continue;
    metaByKey.set(key, r);
  }

  const out = latestRows.map((r) => {
    const key = String(r.playlist_key ?? "").trim();
    const meta = metaByKey.get(key) ?? null;
    const playlistTypeRaw = (meta?.playlist_type ?? "").trim();
    const playlistType =
      playlistTypeRaw || (meta?.is_catalog ? "Catalog" : "Standard");
    return {
      playlistKey: key,
      playlistName: (meta?.display_name ?? "").trim() || key,
      playlistType,
      displayOrder: typeof meta?.display_order === "number" ? meta.display_order : null,
      addedRunDate: String(r.valid_from).slice(0, 10),
      removedRunDate: r.valid_to ? String(r.valid_to).slice(0, 10) : null,
      spotifyPlaylistId: meta?.spotify_playlist_id ?? null,
      spotifyPlaylistImageUrl: meta?.spotify_playlist_image_url ?? null,
      isCatalog: Boolean(meta?.is_catalog),
    };
  });

  out.sort((a, b) => {
    // Match /playlists/config ordering:
    // 1) display_order ASC (NULLS LAST)
    // 2) is_catalog DESC
    // 3) display_name ASC
    const ao = a.displayOrder;
    const bo = b.displayOrder;
    const aHas = ao != null && Number.isFinite(ao);
    const bHas = bo != null && Number.isFinite(bo);
    if (aHas && bHas && ao !== bo) return ao - bo;
    if (aHas !== bHas) return aHas ? -1 : 1;

    const ac = a.isCatalog ? 1 : 0;
    const bc = b.isCatalog ? 1 : 0;
    if (ac !== bc) return bc - ac;

    const n = a.playlistName.localeCompare(b.playlistName);
    if (n !== 0) return n;
    return a.playlistKey.localeCompare(b.playlistKey);
  });
  return out;
}
