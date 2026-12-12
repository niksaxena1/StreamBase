import Link from "@/components/shell/RouteLink";
import { redirect } from "next/navigation";
import type { Metadata } from "next";

import { CACHE_TTL_1H } from "@/lib/constants";
import { fetchAllPages } from "@/lib/library/paging";
import { CollectorDefaultRedirect } from "./CollectorDefaultRedirect";
import { cachedQueries, cachedQuery } from "@/lib/supabase/cache";
import { dataDateFromRunDate, SOT_DATA_LAG_DAYS, addDaysISO } from "@/lib/sotDates";
import { capCollectorRangeEnd, isCollectorRangeAfterEnd } from "./collectorsUtils";
import { getRollbackDate, rollbackDataDateToRunDate } from "@/lib/rollback";
import type {
  CollectorSeriesPoint,
  CollectorSummaryRow,
  TopPlaylistRow,
} from "./collectorsTypes";
import { CollectorsPageWrapper } from "./CollectorsPageWrapper";
import {
  deriveCollectors,
  getEffectiveCollectorPlaylists,
  parseCollectorOverlapArtistCells,
  parseCollectorOverlapCells,
  applyStreamsBasis,
  type CollectorPlaylistScopeRow,
} from "./collectorsUtils";
import type { CollectorOverlapArtistCell, CollectorOverlapCell, StreamsBasis } from "./collectorsTypes";
import { getRequestAppContext } from "@/lib/requestAppContext.server";

export const revalidate = 86400; // 24h ISR - data updates daily

export const metadata: Metadata = {
  title: "Collectors",
};

function clampRangeDays(x: unknown) {
  const n = Number(x ?? "30") || 30;
  return Math.max(7, Math.min(365, n));
}

function addDaysIso(dateIso: string, deltaDays: number): string {
  const d = new Date(`${dateIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

type PlaylistRow = CollectorPlaylistScopeRow;

export default async function CollectorsPage({
  searchParams,
}: {
  // See note in other pages: keep this as `any` to satisfy Next's generated PageProps typing
  // while avoiding `await searchParams` (which breaks static generation in Next 16).
  searchParams?: any;
}) {
  const sp = (await searchParams ?? {}) as { collector?: string; range?: string; start?: string; end?: string; basis?: string };
  const streamsBasis: StreamsBasis = sp.basis === "organic" ? "organic" : "net";
  const { svc, user, isAdmin } = await getRequestAppContext();
  if (!user) redirect("/login");

  if (!isAdmin) redirect("/");

  // IMPORTANT: These tables are protected by admin-only RLS. Use the service-role client
  // for cached reads; access is still gated above.
  const { data: collectorSettings } = await svc
    .from("user_settings")
    .select("collector_entity_playlist_stats_enabled")
    .eq("user_id", user.id)
    .maybeSingle();
  const useEntityPlaylistsForTotals =
    (collectorSettings as { collector_entity_playlist_stats_enabled?: unknown } | null)
      ?.collector_entity_playlist_stats_enabled === true;
  const collectorAggTable = useEntityPlaylistsForTotals
    ? "collector_daily_agg_entity_playlists"
    : "collector_daily_agg";
  const collectorCompareTable = useEntityPlaylistsForTotals
    ? "collector_daily_compare_entity_playlists"
    : "collector_daily_compare";

  // Cache-buster: include count + max(id) in cache keys so both additions AND
  // removals of overrides invalidate stale collector aggregate caches.
  let overrideBuster = "0";
  try {
    const { count, data: latestOverride } = await svc
      .from("track_daily_stream_overrides")
      .select("id", { count: "exact" })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    const maxId = Number((latestOverride as { id: number } | null)?.id ?? 0);
    const total = Number(count ?? 0);
    overrideBuster = `${total}-${maxId}`;
  } catch {
    // ignore
  }

  const validIsoDate = (value: string | undefined): value is string =>
    Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)));
  const hasCustomRange = validIsoDate(sp.start) && validIsoDate(sp.end) && sp.start <= sp.end;
  // If custom start/end dates are valid, calculate range from them.
  let rangeDays = clampRangeDays(sp.range);
  if (hasCustomRange) {
    const start = new Date(`${sp.start}T00:00:00Z`);
    const end = new Date(`${sp.end}T00:00:00Z`);
    const calculatedDays = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
    rangeDays = Math.max(1, Math.min(365, calculatedDays));
  }
  const { data: playlistRows } = await cachedQuery(
    async () => ({ data: await fetchAllPages<PlaylistRow>((from, to) => svc
      .from("playlists")
      .select("playlist_key,display_name,collector,spotify_playlist_image_url")
      .order("playlist_key", { ascending: true })
      .range(from, to)), error: null }),
    "collectors-playlist-scope-dynamic-v1",
    CACHE_TTL_1H,
  );
  const playlists = playlistRows ?? [];
  const collectors = deriveCollectors(playlists);
  if (!collectors.length) return <div className="sb-card p-4 text-sm">No collectors found yet.</div>;

  const rawCollector = (sp.collector ?? "").trim().toUpperCase();
  const selectedCollector = collectors.includes(rawCollector)
    ? rawCollector
    : null;

  // Global time-rollback: if active, cap all queries at this date.
  const rollbackDate = await getRollbackDate();
  const rollbackRunDate = rollbackDate ? rollbackDataDateToRunDate(rollbackDate) : null;

  if (!selectedCollector) {
    // Fetch latest data to find the collector with highest streams
    const { data: latestRowForDefault } = await cachedQueries(
      {
        latest: async () => {
          let q = svc
            .from("playlist_daily_stats")
            .select("date");
          if (rollbackRunDate) q = q.lte("date", rollbackRunDate);
          return await q
            .order("date", { ascending: false })
            .limit(1)
            .maybeSingle();
        },
      },
      `collectors-latest-for-default-rb${rollbackDate ?? "live"}`,
      CACHE_TTL_1H,
    ).then((r) => r.latest);

    const latestRunDateForDefault = (latestRowForDefault as { date: string } | null)?.date ?? null;

    if (latestRunDateForDefault) {
      const { data: compareRowsForDefault } = await cachedQuery(
        async () => ({ data: await fetchAllPages((from, to) => svc
            .from(collectorCompareTable)
            .select("collector,daily_streams_net")
            .eq("date", latestRunDateForDefault)
            .order("collector", { ascending: true })
            .range(from, to)), error: null }),
        `collectors-compare-for-default-${latestRunDateForDefault}-entity${useEntityPlaylistsForTotals ? 1 : 0}`,
        CACHE_TTL_1H,
      );

      const rows = (compareRowsForDefault ?? []) as Array<{ collector: string; daily_streams_net: number }>;
      if (rows.length > 0) {
        // Find collector with highest streams
        const highestCollector = rows.reduce((max, current) => {
          const currentStreams = Number(current.daily_streams_net ?? 0);
          const maxStreams = Number(max.daily_streams_net ?? 0);
          return currentStreams > maxStreams ? current : max;
        });

        const defaultCollector = String(highestCollector.collector ?? "").toUpperCase();
        if (collectors.includes(defaultCollector)) {
          return (
            <CollectorDefaultRedirect
              collectors={collectors}
              defaultValue={defaultCollector}
              loadingTitle="Opening collector with highest streams…"
              loadingSubtitle="Redirecting to your default collector."
            />
          );
        }
      }
    }

    // Fall back to the first collector currently assigned to a playlist.
    return (
      <CollectorDefaultRedirect
        collectors={collectors}
        defaultValue={collectors[0]}
        loadingTitle="Opening your last collector…"
        loadingSubtitle="Redirecting to the first available collector."
      />
    );
  }

  const { data: latestRow } = await cachedQueries(
    {
      latest: async () => {
        let q = svc
          .from("playlist_daily_stats")
          .select("date");
        if (rollbackRunDate) q = q.lte("date", rollbackRunDate);
        return await q
          .order("date", { ascending: false })
          .limit(1)
          .maybeSingle();
      },
    },
    `collectors-latest-rb${rollbackDate ?? "live"}`,
    600,
  ).then((r) => r.latest);

  const latestRunDate = (latestRow as { date: string } | null)?.date ?? null;
  const latestDataDate = latestRunDate ? dataDateFromRunDate(latestRunDate) : null;
  if (!latestRunDate) {
    return (
      <div className="sb-card p-4 text-sm" style={{ color: "var(--sb-muted)" }}>
        No playlist stats found yet.
      </div>
    );
  }

  const sparkStart = latestRunDate ? addDaysIso(latestRunDate, -13) : null;
  // Use custom start date if provided, otherwise calculate from rangeDays
  const rangeStart = hasCustomRange
    ? addDaysISO(sp.start!, SOT_DATA_LAG_DAYS) // data date -> run date
    : latestRunDate
      ? addDaysIso(latestRunDate, -(rangeDays - 1))
      : null;
  // Use custom end date if provided, otherwise use latestRunDate
  const requestedRangeEnd = hasCustomRange ? addDaysISO(sp.end!, SOT_DATA_LAG_DAYS) : latestRunDate;
  const rangeEnd = latestRunDate
    ? capCollectorRangeEnd(requestedRangeEnd, latestRunDate)
    : null;
  if (isCollectorRangeAfterEnd(rangeStart, rangeEnd)) {
    return <div className="sb-card p-4 text-sm" style={{ color: "var(--sb-muted)" }}>No data in this date range. <Link className="underline" href={`/collectors?collector=${encodeURIComponent(selectedCollector)}`}>Show the latest days</Link></div>;
  }
  // Seed strict trailing MA7 lines with the six points before the visible range.
  const comparisonRangeStart = rangeStart ? addDaysIso(rangeStart, -7) : rangeStart;
  // Daily charts need the day before the range (first delta) plus six more for a full trailing MA7 from day one.
  const seriesWarmStart = rangeStart ? addDaysIso(rangeStart, -7) : rangeStart;

  const results = await cachedQueries(
    {
      compareToday: async () => ({ data: await fetchAllPages((from, to) => svc
          .from(collectorCompareTable)
          .select(
            "collector,date,track_count,total_streams_cumulative,daily_streams_net,est_revenue_total,est_revenue_daily_net,daily_streams_delta_yday,daily_streams_delta_ma7,est_revenue_daily_delta_yday,est_revenue_daily_delta_ma7,track_count_delta_yday,track_count_delta_ma7,daily_streams_ma7_prev,daily_streams_organic_ma7_prev,daily_streams_organic,est_revenue_daily_organic,daily_streams_organic_delta_yday,daily_streams_organic_delta_ma7,est_revenue_daily_organic_delta_yday,est_revenue_daily_organic_delta_ma7",
          )
          .eq("date", latestRunDate)
          .order("collector", { ascending: true })
          .range(from, to)), error: null }),

      artistCounts: async () =>
        useEntityPlaylistsForTotals
          ? await svc.rpc("collector_artist_counts_for_date_scoped", {
              run_date: latestRunDate,
              p_use_entity_playlists: true,
            })
          : await svc.rpc("collector_artist_counts_for_date", {
              run_date: latestRunDate,
            }),

      spark14: async () => ({ data: await fetchAllPages((from, to) => svc
          .from(collectorAggTable)
          .select("collector,date,track_count,daily_streams_net,est_revenue_daily_net,daily_streams_organic,est_revenue_daily_organic")
          .gte("date", sparkStart!)
          .lte("date", latestRunDate!)
          .order("date", { ascending: false })
          .order("collector", { ascending: true })
          .range(from, to)), error: null }),

      series: async () =>
        await svc
          .from(collectorAggTable)
          .select(
            "date,track_count,total_streams_cumulative,daily_streams_net,est_revenue_total,est_revenue_daily_net,daily_streams_organic,est_revenue_daily_organic",
          )
          .eq("collector", selectedCollector)
          .gte("date", seriesWarmStart!)
          .lte("date", rangeEnd!)
          .order("date", { ascending: false }),

      // All-time series for monthly aggregation (not affected by date range selector)
      seriesAllTime: async () => {
        let q = svc
          .from(collectorAggTable)
          .select(
            "date,track_count,total_streams_cumulative,daily_streams_net,est_revenue_total,est_revenue_daily_net,daily_streams_organic,est_revenue_daily_organic",
          )
          .eq("collector", selectedCollector);
        if (rollbackRunDate) q = q.lte("date", rollbackRunDate);
        // Bound to last 365 days instead of all-time to cap payload size.
        const allTimeStart = latestRunDate ? addDaysIso(latestRunDate, -365) : null;
        if (allTimeStart) q = q.gte("date", allTimeStart);
        return await q.order("date", { ascending: false });
      },

      // Fetch all collectors data for comparison chart (date-range filtered for daily view)
      // Paged: all collectors x a long range can exceed PostgREST's 1,000-row cap.
      allCollectorsSeries: async () => ({
        data: await fetchAllPages((from, to) =>
          svc
            .from(collectorAggTable)
            .select(
              "collector,date,track_count,daily_streams_net,est_revenue_daily_net,daily_streams_organic,est_revenue_daily_organic",
            )
            .gte("date", comparisonRangeStart!)
            .lte("date", rangeEnd!)
            .order("date", { ascending: true })
            .order("collector", { ascending: true })
            .range(from, to),
        ),
        error: null,
      }),

      overlapTracks: async () =>
        await svc.rpc("collector_overlap_matrix", {
          p_as_of: latestRunDate,
          p_use_entity_playlists: useEntityPlaylistsForTotals,
        }),

      overlapArtists: async () =>
        await svc.rpc("collector_overlap_artist_matrix", {
          p_as_of: latestRunDate,
          p_use_entity_playlists: useEntityPlaylistsForTotals,
        }),

      // Pre-bucketed aggregation for non-daily granularities (weekly/monthly/quarterly/yearly).
      // Replaces unbounded allCollectorsAllTime fetch + client-side aggregation.
      allCollectorsAllTime: async () => {
        // Fetch daily data bounded by the date range (used when granularity === "daily").
        // For non-daily granularities, the client will call the bucketed RPC on demand.
        // Bound to last 365 days instead of all-time to cap payload size.
        const allTimeStart = latestRunDate ? addDaysIso(latestRunDate, -365) : null;
        // Paged: 365 days x all collectors exceeds PostgREST's 1,000-row cap, which
        // silently dropped the newest months from the monthly chart.
        const data = await fetchAllPages((from, to) => {
          let q = svc
            .from(collectorAggTable)
            .select(
              "collector,date,track_count,daily_streams_net,est_revenue_daily_net,daily_streams_organic,est_revenue_daily_organic",
            );
          if (rollbackRunDate) q = q.lte("date", rollbackRunDate);
          if (allTimeStart) q = q.gte("date", allTimeStart);
          return q
            .order("date", { ascending: true })
            .order("collector", { ascending: true })
            .range(from, to);
        });
        return { data, error: null };
      },

    },
    `collectors-${selectedCollector}-${comparisonRangeStart}-${rangeEnd}-${latestRunDate}-artistsScoped1-org2-entity${useEntityPlaylistsForTotals ? 1 : 0}-ov${overrideBuster}-rb${rollbackDate ?? "live"}`,
    CACHE_TTL_1H,
  );

  if (results.compareToday.error || results.spark14.error || results.artistCounts.error) {
    return <div className="sb-card p-4 text-sm">Could not load collector comparisons.</div>;
  }

  const playlistCountByCollector = new Map<string, number>();
  for (const c of collectors) {
    playlistCountByCollector.set(c, getEffectiveCollectorPlaylists(playlists, c, useEntityPlaylistsForTotals).length);
  }

  const compareRows = ((results.compareToday.data ?? []) as Record<string, unknown>[]).map((r) =>
    applyStreamsBasis(r, streamsBasis),
  );
  const sparkRows = ((results.spark14.data ?? []) as Record<string, unknown>[]).map((r) =>
    applyStreamsBasis(r, streamsBasis),
  );
  const artistCountRows = (results.artistCounts.data ?? []) as Array<{ collector: string; artist_count: number }>;

  const sparkByCollector = new Map<string, { rev: number[]; streams: number[]; tracks: number[] }>();
  for (const c of collectors) sparkByCollector.set(c, { rev: [], streams: [], tracks: [] });
  for (const r of sparkRows) {
    const c = String(r.collector ?? "").toUpperCase();
    const cur = sparkByCollector.get(c);
    if (!cur) continue;
    if (r.est_revenue_daily_net != null) cur.rev.push(Number(r.est_revenue_daily_net));
    if (r.daily_streams_net != null) cur.streams.push(Number(r.daily_streams_net));
    cur.tracks.push(Number(r.track_count ?? 0));
  }

  const artistCountByCollector = new Map<string, number>();
  for (const c of collectors) artistCountByCollector.set(c, 0);
  for (const r of artistCountRows) {
    const c = String(r.collector ?? "").toUpperCase();
    if (!artistCountByCollector.has(c)) continue;
    artistCountByCollector.set(c, Number(r.artist_count ?? 0));
  }

  const summary: CollectorSummaryRow[] = collectors.map((c) => {
    const row = compareRows.find((r) => String(r.collector ?? "").toUpperCase() === c) ?? {};
    const spark = sparkByCollector.get(c)!;
    return {
      collector: c,
      playlists: playlistCountByCollector.get(c) ?? 0,
      artist_count: artistCountByCollector.get(c) ?? 0,
      track_count: Number(row.track_count ?? 0),
      total_streams_cumulative: Number(row.total_streams_cumulative ?? 0),
      daily_streams_net: row.daily_streams_net == null ? null : Number(row.daily_streams_net),
      daily_streams_ma7_prev: row.daily_streams_ma7_prev == null ? null : Number(row.daily_streams_ma7_prev),
      est_revenue_total: Number(row.est_revenue_total ?? 0),
      est_revenue_daily_net: row.est_revenue_daily_net == null ? null : Number(row.est_revenue_daily_net),
      daily_streams_delta_yday: row.daily_streams_delta_yday == null ? null : Number(row.daily_streams_delta_yday),
      daily_streams_delta_ma7: row.daily_streams_delta_ma7 == null ? null : Number(row.daily_streams_delta_ma7),
      est_revenue_daily_delta_yday:
        row.est_revenue_daily_delta_yday == null ? null : Number(row.est_revenue_daily_delta_yday),
      est_revenue_daily_delta_ma7:
        row.est_revenue_daily_delta_ma7 == null ? null : Number(row.est_revenue_daily_delta_ma7),
      track_count_delta_yday: row.track_count_delta_yday == null ? null : Number(row.track_count_delta_yday),
      track_count_delta_ma7: row.track_count_delta_ma7 == null ? null : Number(row.track_count_delta_ma7),
      spark_rev_daily: spark.rev,
      spark_streams_daily: spark.streams,
      spark_tracks: spark.tracks,
    };
  });

  const seriesDescRun = ((results.series.data ?? []) as CollectorSeriesPoint[]).map((p) =>
    applyStreamsBasis(p, streamsBasis),
  );
  const seriesDescWithWarmup = seriesDescRun.map((p) => ({
    ...p,
    date: dataDateFromRunDate(p.date),
  }));
  const visibleStartDate = rangeStart ? dataDateFromRunDate(rangeStart) : null;
  const seriesDesc = visibleStartDate ? seriesDescWithWarmup.filter((p) => p.date >= visibleStartDate) : seriesDescWithWarmup;
  const seriesWarmupDesc = visibleStartDate ? seriesDescWithWarmup.filter((p) => p.date < visibleStartDate) : [];

  // All-time series for monthly chart (not affected by date range)
  const seriesAllTimeRun = ((results.seriesAllTime.data ?? []) as CollectorSeriesPoint[]).map((p) =>
    applyStreamsBasis(p, streamsBasis),
  );
  const seriesAllTime = seriesAllTimeRun.map((p) => ({
    ...p,
    date: dataDateFromRunDate(p.date),
  }));

  // Process all collectors data for comparison chart (date-range filtered)
  const allCollectorsRaw = (results.allCollectorsSeries.data ?? []) as Array<{
    collector: string;
    date: string;
    track_count: number;
    daily_streams_net: number;
    est_revenue_daily_net: number;
  }>;
  const allCollectorsSeries = allCollectorsRaw.map((p) => ({
    ...applyStreamsBasis(p, streamsBasis),
    date: dataDateFromRunDate(p.date),
  }));

  // Process all-time data for non-daily granularities
  const allCollectorsAllTimeRaw = (results.allCollectorsAllTime.data ?? []) as Array<{
    collector: string;
    date: string;
    track_count: number;
    daily_streams_net: number;
    est_revenue_daily_net: number;
  }>;
  const allCollectorsAllTime = allCollectorsAllTimeRaw.map((p) => ({
    ...applyStreamsBasis(p, streamsBasis),
    date: dataDateFromRunDate(p.date),
  }));

  const overlapCells: CollectorOverlapCell[] = results.overlapTracks.error
    ? []
    : parseCollectorOverlapCells(results.overlapTracks.data);
  const overlapArtistCells: CollectorOverlapArtistCell[] = results.overlapArtists.error
    ? []
    : parseCollectorOverlapArtistCells(results.overlapArtists.data);

  const selectedPlaylists = getEffectiveCollectorPlaylists(playlists, selectedCollector, useEntityPlaylistsForTotals);
  const selectedKeys = selectedPlaylists.map((p) => p.playlist_key);
  const nameByKey = new Map(selectedPlaylists.map((p) => [p.playlist_key, p.display_name]));
  const imageByKey = new Map(
    selectedPlaylists.map((p) => [p.playlist_key, p.spotify_playlist_image_url ?? null]),
  );
  const allPlaylistsImageByKey = new Map(
    playlists.map((p) => [p.playlist_key, p.spotify_playlist_image_url ?? null]),
  );

  const topPlaylists: TopPlaylistRow[] = selectedKeys.length
    ? await (async () => {
        const { data: topRows } = await cachedQuery(
          async () =>
            await svc
              .from("playlist_daily_stats")
              .select("playlist_key,est_revenue_daily_net,daily_streams_net,missing_streams_track_count,est_revenue_daily_organic,daily_streams_organic")
          .eq("date", latestRunDate)
              .in("playlist_key", selectedKeys)
              .order(streamsBasis === "organic" ? "est_revenue_daily_organic" : "est_revenue_daily_net", {
                ascending: false,
                nullsFirst: false,
              })
              .limit(15),
          `collectors-top-org1-${streamsBasis}-${selectedCollector}-${latestRunDate}-entity${useEntityPlaylistsForTotals ? 1 : 0}-ov${overrideBuster}`,
          CACHE_TTL_1H,
        );

        return ((topRows ?? []) as Record<string, unknown>[]).map((raw) => applyStreamsBasis(raw, streamsBasis)).map((r) => ({
          playlist_key: String(r.playlist_key),
          display_name: String(nameByKey.get(String(r.playlist_key)) ?? r.playlist_key),
          est_revenue_daily_net: r.est_revenue_daily_net == null ? null : Number(r.est_revenue_daily_net),
          daily_streams_net: r.daily_streams_net == null ? null : Number(r.daily_streams_net),
          missing_streams_track_count: r.missing_streams_track_count == null ? null : Number(r.missing_streams_track_count),
        }));
      })()
    : [];

  // Normalize display names for safety even if we skipped the query
  const normalizedTopPlaylists: TopPlaylistRow[] = topPlaylists.map((r) => ({
    playlist_key: String(r.playlist_key),
    display_name: String(nameByKey.get(String(r.playlist_key)) ?? r.display_name ?? r.playlist_key),
    est_revenue_daily_net: r.est_revenue_daily_net,
    daily_streams_net: r.daily_streams_net,
    missing_streams_track_count: r.missing_streams_track_count,
  }));

  const mapPlaylistKeysToNames = (keys: string[] | null): string[] | null => {
    if (!keys?.length) return keys;
    return keys.map((k) => String(nameByKey.get(String(k)) ?? k));
  };

  return (
    <>
    {[results.series, results.seriesAllTime, results.allCollectorsSeries, results.allCollectorsAllTime].some((result) => result.error) ? (
      <div className="mb-3 rounded-lg border p-3 text-sm" style={{ borderColor: "var(--sb-border)", color: "var(--sb-muted)" }}>
        Some data could not be loaded. Figures below may be incomplete.
      </div>
    ) : null}
    <CollectorsPageWrapper
      selectedCollector={selectedCollector}
      rangeDays={rangeDays}
      streamsBasis={streamsBasis}
      latestDataDate={latestDataDate}
      useEntityPlaylistsForTotals={useEntityPlaylistsForTotals}
      overlapCells={overlapCells}
      overlapArtistCells={overlapArtistCells}
      summary={summary}
      seriesDesc={seriesDesc as CollectorSeriesPoint[]}
      seriesWarmupDesc={seriesWarmupDesc as CollectorSeriesPoint[]}
      seriesAllTime={seriesAllTime as CollectorSeriesPoint[]}
      topPlaylists={normalizedTopPlaylists}
      selectedPlaylistsMeta={selectedPlaylists.map((p) => ({
        playlist_key: p.playlist_key,
        display_name: String(nameByKey.get(p.playlist_key) ?? p.display_name ?? p.playlist_key),
        spotify_playlist_image_url: imageByKey.get(p.playlist_key) ?? null,
      }))}
      allCollectorsSeries={allCollectorsSeries}
      allCollectorsAllTime={allCollectorsAllTime}
      latestDate={latestDataDate}
      visibleStartDate={visibleStartDate}
      latestRunDate={latestRunDate}
    />
    </>
  );
}
