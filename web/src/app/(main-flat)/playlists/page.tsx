import { defaultPlaylistKey } from "@/components/shell/navigationDefaults";
import PlaylistsLoading from "./loading";
import { perfServerStep } from "@/lib/perfTiming.server";
import { PreviewableArtwork } from "@/components/ui/PreviewableArtwork";
import Link from "@/components/shell/RouteLink";
import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Suspense } from "react";
import { List, ExternalLink, Music } from "lucide-react";
import { redirect } from "next/navigation";
import { LatestDataDate } from "@/components/ui/LatestDataDate";

import { cachedQuery } from "@/lib/supabase/cache";
import { PlaylistDashboardControls } from "@/components/dashboard/PlaylistDashboardControls";
import { RememberParamRedirect } from "@/components/dashboard/RememberParamRedirect";
import { PlaylistPageClient } from "./PlaylistPageClient";
import { dataDateFromRunDate } from "@/lib/sotDates";
import { getRollbackDate, rollbackDataDateToRunDate } from "@/lib/rollback";
import { PlaylistTracksSection } from "./PlaylistTracksSection";
import { PageHeader } from "@/components/shell/PageHeader";
import { Skeleton } from "@/components/ui/Skeleton";
import { PlaylistHistory30dDetails, type PlaylistHistoryRow } from "./PlaylistHistory30dDetails";
import { PlaylistHeaderSelects } from "./PlaylistGranularitySelect";
import { PlaylistMembershipStats } from "@/components/dashboard/PlaylistMembershipStats";
import { DocumentTitle } from "@/components/shell/DocumentTitle";
import { normalizeDatasetMode } from "@/lib/datasetMode";
import { lastPlaylistKeyStorageKey } from "@/lib/datasetSelectionStorage";
import { ALL_COMPETITORS_KEY, resolveCompetitorLabelKey } from "@/lib/competitorContext";
import { CompetitorCurrentTracksTable, type CompetitorCurrentTrackRow } from "./CompetitorCurrentTracksTable";
import { PrefetchPlaylistsConfig } from "./PrefetchPlaylistsConfig";
import { isMissingPostgresFunctionError } from "@/lib/supabase/rpcErrors";
import { getRequestAppContext } from "@/lib/requestAppContext.server";
import { timedServerStep } from "@/lib/serverTiming";
import { chunk } from "@/lib/competitorLabelScope";
import { fetchAllPages, fetchPagesUpTo } from "@/lib/library/paging";
import { requireData } from "@/lib/supabase/requireData";
import { resolvePlaylistHistoryRange } from "./playlistHistoryRange";
import { COMPETITOR_FALLBACK_STREAMS_SOURCE, competitorFallbackDeltas } from "./competitorFallbackDelta";

// Uses Supabase session cookies; this route must be dynamic in Next 16.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Playlists",
};

type PlaylistRow = {
  playlist_key: string;
  display_name: string;
  is_catalog: boolean;
  spotify_playlist_id: string | null;
  spotify_playlist_image_url: string | null;
  spotify_last_fetched_at: string | null;
  track_count?: number | null;
};

type PlaylistDailyStatsRow = {
  date: string;
  track_count: number | null;
  total_streams_cumulative: number | null;
  daily_streams_net: number | null;
  est_revenue_total: number | null;
  est_revenue_daily_net: number | null;
  missing_streams_track_count?: number | null;
  source_run_id?: string | null;
};

type TrackOverrideRow = {
  date: string;
  isrc: string;
  note: string | null;
};

type TrackMetaRow = {
  isrc: string;
  name: string | null;
  spotify_album_image_url: string | null;
  spotify_artist_names: string[] | null;
};

type PlaylistMembershipRow = {
  playlist_key: string;
  isrc: string;
  valid_from: string;
  valid_to: string | null;
};

type ManualOverrideAnnotation = {
  date: string;
  note: string;
  title?: string;
  imageUrl?: string | null;
};

type PlaylistDashboardSummaryRow = {
  distinct_artist_count: number | string | null;
  removed_tracks_count: number | string | null;
};

function clampRangeDays(x: unknown) {
  const n = Number(x ?? "30") || 30;
  return Math.max(7, Math.min(365, n));
}

function isIsoDateInRange(args: { d: string; start: string; end: string }) {
  // ISO date format YYYY-MM-DD can be compared lexicographically.
  return args.d >= args.start && args.d <= args.end;
}

function isMembershipActiveAtDate(m: PlaylistMembershipRow, runDate: string) {
  if (!m.valid_from) return false;
  if (m.valid_from > runDate) return false;
  if (m.valid_to && m.valid_to < runDate) return false;
  return true;
}

async function fetchPlaylistDashboardSummary(
  svc: SupabaseClient,
  args: { playlistKey: string; asOfDate: string | null },
): Promise<PlaylistDashboardSummaryRow | null> {
  const { data, error } = await svc.rpc("playlist_dashboard_summary", {
    playlist_key: args.playlistKey,
    as_of_date: args.asOfDate,
  });
  if (error) {
    if (isMissingPostgresFunctionError(error)) return null;
    return null;
  }
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  return (rows[0] as PlaylistDashboardSummaryRow | undefined) ?? null;
}

export default async function PlaylistsPage(props: {
  searchParams?: Promise<{ playlist_key?: string; range?: string; view?: string; start?: string; end?: string }>;
}) {
  return (
    <Suspense fallback={<PlaylistsLoading />}>
      <PlaylistsData {...props} />
    </Suspense>
  );
}

async function PlaylistsData(props: Parameters<typeof PlaylistsPage>[0]) {
  return timedServerStep("page.playlists", () => perfServerStep("loadPlaylistsPage", () => PlaylistsPageContent(props)));
}

async function PlaylistsPageContent({
  searchParams,
}: {
  searchParams?: Promise<{ playlist_key?: string; range?: string; view?: string; start?: string; end?: string }>;
}) {
  const sp = (await searchParams) ?? {};
  const playlistKey = (sp.playlist_key ?? "").trim();
  let rangeDays = clampRangeDays(sp.range);
  if (sp.start && sp.end) {
    const start = new Date(`${sp.start}T00:00:00Z`);
    const end = new Date(`${sp.end}T00:00:00Z`);
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && start <= end) {
      const calculatedDays = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
      rangeDays = Math.max(1, Math.min(365, calculatedDays));
    }
  }
  const { sb, svc, user, isAdmin, settings: datasetSettings } = await getRequestAppContext();
  if (!user) redirect("/login");

  if (!isAdmin) redirect("/");

  // IMPORTANT: Core analytics tables are admin-only via RLS. Using a request-scoped
  // Supabase client inside Next's cache revalidation can drop cookies, causing
  // revalidation to fail and stale cached data to persist. Use the service role
  // client for cached reads; access is still gated above.
  const datasetMode = normalizeDatasetMode(datasetSettings?.dataset_mode);

  if (datasetMode === "competitor") {
    const comp = svc.schema("competitor");
    const [rollbackDate, { data: activeLabels }] = await Promise.all([
      getRollbackDate(),
      comp.from("labels")
        .select("label_key,display_name")
        .eq("is_active", true)
        .order("display_name", { ascending: true }),
    ]);
    const rollbackRunDate = rollbackDate ? rollbackDataDateToRunDate(rollbackDate) : null;
    const { startRunDate: historyStartRunDate, endRunDate: historyEndRunDate } = resolvePlaylistHistoryRange(sp.start, sp.end, rollbackRunDate);
    const competitorLabelKey = resolveCompetitorLabelKey(datasetSettings?.competitor_label_key, activeLabels ?? []);
    let competitorPlaylistsQuery = comp
      .from("playlists")
      .select("playlist_key,display_name,spotify_playlist_id,spotify_playlist_image_url")
      .eq("is_active", true)
      .order("display_order", { ascending: true, nullsFirst: false })
      .order("display_name", { ascending: true });
    if (competitorLabelKey !== ALL_COMPETITORS_KEY) {
      competitorPlaylistsQuery = competitorPlaylistsQuery.eq("label_key", competitorLabelKey);
    }
    const { data: competitorPlaylists } = await competitorPlaylistsQuery;
    const competitorOptions = (competitorPlaylists ?? []) as PlaylistRow[];
    const effectivePlaylistKey = playlistKey || defaultPlaylistKey({ datasetMode, playlistKeys: competitorOptions.map((p) => p.playlist_key) });
    if (!playlistKey && effectivePlaylistKey) {
      // Client-side param fill (same as own catalog) rather than a server
      // redirect: it renders a loading card immediately instead of a blank
      // screen while a second full server render runs, and it honours the
      // last playlist the user opened in Competitor Mode (already written by
      // PlaylistDashboardControls).
      return (
        <RememberParamRedirect
          param="playlist_key"
          storageKey={lastPlaylistKeyStorageKey("competitor")}
          defaultValue={effectivePlaylistKey}
          loadingTitle="Opening your last playlist…"
          loadingSubtitle="If this is your first time, we’ll start with the first tracked playlist."
        />
      );
    }
    if (playlistKey && !competitorOptions.some((playlist) => playlist.playlist_key === playlistKey)) {
      redirect(
        competitorOptions[0]?.playlist_key
          ? `/playlists?playlist_key=${competitorOptions[0].playlist_key}`
          : "/playlists",
      );
    }
    const [latestResult, prevResult, historyResult, latestCountsResult, removedRowsResult] = await Promise.all([
      (() => {
        let q = comp
          .from("playlist_daily_stats")
          .select("date,track_count,total_streams_cumulative,daily_streams_net,est_revenue_total,est_revenue_daily_net,source_run_id")
          .eq("playlist_key", effectivePlaylistKey);
        if (rollbackRunDate) q = q.lte("date", rollbackRunDate);
        return q.order("date", { ascending: false }).limit(1).maybeSingle();
      })(),
      (() => {
        let q = comp
          .from("playlist_daily_stats")
          .select("date")
          .eq("playlist_key", effectivePlaylistKey);
        if (rollbackRunDate) q = q.lte("date", rollbackRunDate);
        return q.order("date", { ascending: false }).range(1, 1).maybeSingle();
      })(),
      (() => {
        let q = comp
          .from("playlist_daily_stats")
          .select("date,track_count,total_streams_cumulative,daily_streams_net,est_revenue_total,est_revenue_daily_net,missing_streams_track_count")
          .eq("playlist_key", effectivePlaylistKey);
        if (rollbackRunDate) q = q.lte("date", rollbackRunDate);
        if (historyStartRunDate) q = q.gte("date", historyStartRunDate);
        if (historyEndRunDate) q = q.lte("date", historyEndRunDate);
        return q.order("date", { ascending: false }).limit(rangeDays);
      })(),
      comp.rpc("playlists_latest_track_counts", {
        p_keys: competitorOptions.map((p) => p.playlist_key),
      }),
      comp.rpc("playlist_removed_tracks", {
        playlist_key: effectivePlaylistKey,
        limit_rows: 500,
      }),
    ]);
    const latest = requireData(latestResult, "competitor playlist stats");
    const prev = requireData(prevResult, "competitor playlist baseline");
    const history = requireData(historyResult, "competitor playlist history") ?? [];
    const latestCounts = requireData(latestCountsResult, "competitor playlist counts") ?? [];
    const removedRows = requireData(removedRowsResult, "competitor playlist removals") ?? [];
    const statsMap = new Map<string, number | null>(
      (latestCounts ?? []).map((stat: any) => [String(stat.playlist_key), stat.track_count == null ? null : Number(stat.track_count)]),
    );
    const playlistOptions = competitorOptions.map((p) => ({
      ...p,
      is_catalog: true,
      track_count: statsMap.get(p.playlist_key) ?? null,
    }));
    const currentPlaylist = playlistOptions.find((p) => p.playlist_key === effectivePlaylistKey);
    const title = currentPlaylist?.display_name ?? effectivePlaylistKey;
    const playlistImageUrl = currentPlaylist?.spotify_playlist_image_url ?? null;
    const latestDate = (latest as PlaylistDailyStatsRow | null)?.date ?? null;
    const prevDate = (prev as { date: string } | null)?.date ?? null;
    const hist = history as PlaylistDailyStatsRow[];
    const hasOnlyOneSnapshot = hist.length === 1;

    const currentTrackRows = await fetchAllPages((from, to) => comp
      .rpc("playlist_current_tracks", {
        playlist_key: effectivePlaylistKey,
        run_date: latestDate,
      })
      .order("total", { ascending: false, nullsFirst: false })
      .order("name", { ascending: true })
      .order("isrc", { ascending: true })
      .range(from, to)) as CompetitorCurrentTrackRow[];

    // Older deployed versions of playlist_current_tracks predate the `daily`
    // column. Keep the page useful while that migration rolls out by deriving
    // the value from the two latest snapshots when needed.
    if (
      latestDate &&
      prevDate &&
      currentTrackRows.length > 0 &&
      currentTrackRows.every((row) => row.daily == null)
    ) {
      const isrcs = currentTrackRows.map((row) => row.isrc);
      const loadTrackStats = (date: string) => Promise.all(chunk(isrcs, 200).map((part) =>
        fetchAllPages((from, to) => comp.from(COMPETITOR_FALLBACK_STREAMS_SOURCE)
          .select("isrc,streams_cumulative").eq("date", date).in("isrc", part)
          .order("isrc", { ascending: true }).range(from, to))));
      const [latestTrackStatsBatches, prevTrackStatsBatches] = await Promise.all([
        loadTrackStats(latestDate), loadTrackStats(prevDate),
      ]);
      const latestTrackStats = latestTrackStatsBatches.flat();
      const prevTrackStats = prevTrackStatsBatches.flat();
      const dailyByIsrc = competitorFallbackDeltas(latestTrackStats, prevTrackStats);
      for (const row of currentTrackRows) {
        row.daily = dailyByIsrc.get(row.isrc) ?? null;
      }
    }
    if (currentTrackRows.length > 0) {
      const trackMetaBatches = await Promise.all(chunk(currentTrackRows.map((row) => row.isrc), 200).map((part) =>
        fetchAllPages((from, to) => comp.from("tracks")
          .select("isrc,release_date,spotify_artist_ids").in("isrc", part)
          .order("isrc", { ascending: true }).range(from, to))));
      const trackMetaRows = trackMetaBatches.flat();
      const trackMetaByIsrc = new Map(
        (trackMetaRows ?? []).map((row: any) => [
          String(row.isrc),
          {
            release_date: row.release_date == null ? null : String(row.release_date),
            artist_ids: Array.isArray(row.spotify_artist_ids) ? row.spotify_artist_ids.map(String) : null,
          },
        ]),
      );
      for (const row of currentTrackRows) {
        const meta = trackMetaByIsrc.get(row.isrc);
        row.release_date = meta?.release_date ?? null;
        row.artist_ids = row.artist_ids ?? meta?.artist_ids ?? null;
      }
    }
    const removedTracksCount = removedRows.length;
    return (
      <div className="space-y-4">
        <DocumentTitle title={title} />
        <PageHeader
          title={title}
          subtitle={latestDate ? <LatestDataDate date={dataDateFromRunDate(latestDate)} datasetMode="competitor" /> : "No stats found for this playlist yet."}
          icon={
            playlistImageUrl ? (
              <PreviewableArtwork
                src={playlistImageUrl}
                alt={title}
                width={56}
                height={56}
                className="h-14 w-14 rounded-xl object-cover sb-ring"
              />
            ) : (
              <div className="grid h-14 w-14 place-items-center rounded-xl bg-fuchsia-500/10 sb-ring">
                <Music className="h-5 w-5" />
              </div>
            )
          }
        />
        {hasOnlyOneSnapshot ? (
          <div className="sb-card px-4 py-3 text-sm" style={{ color: "var(--sb-muted)" }}>
            Competitor tracking only has one daily snapshot so far. Totals are ready; daily-change charts will become meaningful after the next export lands.
          </div>
        ) : null}
        <PlaylistDashboardControls
          datasetMode="competitor"
          playlists={playlistOptions}
          playlistKey={effectivePlaylistKey}
          trackCount={(latest as PlaylistDailyStatsRow | null)?.track_count ?? null}
          artistCount={null}
        />
        <PlaylistPageClient
          latest={latest as PlaylistDailyStatsRow | null}
          latestDate={latestDate}
          rangeDays={rangeDays}
          history={hist}
          removedTracksCount={removedTracksCount}
          playlistKey={effectivePlaylistKey}
          overrideAnnotations={[]}
          datasetMode="competitor"
        />
        <CompetitorCurrentTracksTable key={effectivePlaylistKey} rows={currentTrackRows} />
        <PlaylistHistory30dDetails rows={hist as unknown as PlaylistHistoryRow[]} />
      </div>
    );
  }

  const isDashboardRequest = Boolean(playlistKey) && (sp.view ?? "").trim().toLowerCase() !== "list";
  const playlistsPromise = isDashboardRequest ? cachedQuery(
    async () =>
      await svc
        .from("playlists")
        .select("playlist_key,display_name,is_catalog,spotify_playlist_id,spotify_playlist_image_url")
        .order("display_order", { ascending: true, nullsFirst: false })
        .order("display_name", { ascending: true }),
    "playlists-list",
    3600,
  ) : Promise.resolve({ data: [], error: null });
  // Fetch latest stats for all playlists in a single query (replaces N+1 pattern).
  const allPlaylistsLatestStatsPromise = isDashboardRequest ? playlistsPromise.then(({ data: playlists }) => cachedQuery(
    async () => {
      const playlistKeys = (playlists ?? []).map((p: any) => p.playlist_key);
      if (playlistKeys.length === 0) return { data: [], error: null };

      return await svc.rpc("playlists_latest_track_counts", {
        p_keys: playlistKeys,
      });
    },
    "playlists-all-latest-stats-v3",
    3600,
  )) : Promise.resolve({ data: [], error: null });

  // Keep early failures observed while settings and rollback are loading.
  void playlistsPromise.catch(() => {});
  void allPlaylistsLatestStatsPromise.catch(() => {});

  const hideStaleAnnotationsPromise = (async () => {
    let hideStaleAnnotations = false;
    try {
      const { data: uSettings } = await sb
        .from("user_settings")
        .select("hide_stale_override_annotations")
        .eq("user_id", user.id)
        .maybeSingle();
      hideStaleAnnotations = Boolean((uSettings as Record<string, unknown> | null)?.hide_stale_override_annotations);
    } catch {
      // graceful fallback
    }

    return hideStaleAnnotations;
  })();

  // Cache-buster: include count + max(id) in cache keys so both additions AND
  // removals of overrides invalidate stale playlist stats caches.
  const overrideBusterPromise = (async () => {
    let overrideBuster = "0";
    try {
      const { count, data: latestOverride } = await svc
        .from("track_daily_stream_overrides")
        .select("id", { count: "exact" })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      const maxId = Number((latestOverride as any)?.id ?? 0);
      const total = Number(count ?? 0);
      overrideBuster = `${total}-${maxId}`;
    } catch {
      // ignore
    }

    return overrideBuster;
  })();
  const [hideStaleAnnotations, overrideBuster, rollbackDate] = await Promise.all([
    hideStaleAnnotationsPromise,
    overrideBusterPromise,
    isDashboardRequest ? getRollbackDate() : Promise.resolve(null),
  ]);

  // Backwards-compat: old query-driven list view
  if ((sp.view ?? "").trim().toLowerCase() === "list") {
    redirect("/playlists/config");
  }

  // Default view: dashboard (if missing playlist_key, auto-open remembered/default)
  if (!playlistKey) {
    return (
      <RememberParamRedirect
        param="playlist_key"
        storageKey={lastPlaylistKeyStorageKey("own")}
        legacyStorageKey="sb:last_playlist_key"
        defaultValue={defaultPlaylistKey({ datasetMode: "own" })}
        loadingTitle="Opening your last playlist…"
        loadingSubtitle="If this is your first time, we’ll start with All Catalog."
      />
    );
  }

  // Global time-rollback: if active, cap all queries at this date.
  const rollbackRunDate = rollbackDate ? rollbackDataDateToRunDate(rollbackDate) : null;
  const { startRunDate: historyStartRunDate, endRunDate: historyEndRunDate } = resolvePlaylistHistoryRange(sp.start, sp.end, rollbackRunDate);

  const dashboardSummaryPromise = playlistsPromise.then(({ data: rows }) => {
    // The original loader skips this RPC when an invalid key redirects.
    if (!(rows ?? []).some((row) => row.playlist_key === playlistKey)) return { data: null, error: null };
    return cachedQuery(
      async () => ({
        data: await fetchPlaylistDashboardSummary(svc, {
          playlistKey,
          asOfDate: rollbackRunDate,
        }),
        error: null,
      }),
      `playlist-dashboard-summary-v1-${playlistKey}-rb${rollbackDate ?? "live"}`,
      3600,
    );
  });

  void dashboardSummaryPromise.catch(() => {});

  const latestPromise = playlistsPromise.then(({ data: rows }) => {
    if (!(rows ?? []).some((row) => row.playlist_key === playlistKey)) return { data: null, error: null };
    return cachedQuery(
      async () => {
        let q = svc
          .from("playlist_daily_stats")
          .select(
            "date,track_count,total_streams_cumulative,daily_streams_net,est_revenue_total,est_revenue_daily_net,source_run_id",
          )
          .eq("playlist_key", playlistKey);
        if (rollbackRunDate) q = q.lte("date", rollbackRunDate);
        return await q
          .order("date", { ascending: false })
          .limit(1)
          .maybeSingle();
      },
      `playlist-latest-v2-${playlistKey}-ov${overrideBuster}-rb${rollbackDate ?? "live"}`,
      3600,
    );
  });

  const prevPromise = playlistsPromise.then(({ data: rows }) => {
    if (!(rows ?? []).some((row) => row.playlist_key === playlistKey)) return { data: null, error: null };
    return cachedQuery(
      async () => {
        let q = svc
          .from("playlist_daily_stats")
          .select("date")
          .eq("playlist_key", playlistKey);
        if (rollbackRunDate) q = q.lte("date", rollbackRunDate);
        return await q
          .order("date", { ascending: false })
          .range(1, 1)
          .maybeSingle();
      },
      `playlist-prev-v2-${playlistKey}-ov${overrideBuster}-rb${rollbackDate ?? "live"}`,
      3600,
    );
  });

  const historyPromise = playlistsPromise.then(({ data: rows }) => {
    if (!(rows ?? []).some((row) => row.playlist_key === playlistKey)) return { data: null, error: null };
    return cachedQuery(
      async () => {
        let q = svc
          .from("playlist_daily_stats")
          .select(
            "date,track_count,total_streams_cumulative,daily_streams_net,est_revenue_total,est_revenue_daily_net,missing_streams_track_count",
          )
          .eq("playlist_key", playlistKey);
        if (historyStartRunDate) q = q.gte("date", historyStartRunDate);
        if (historyEndRunDate) q = q.lte("date", historyEndRunDate);
        return await q
          .order("date", { ascending: false })
          .limit(rangeDays);
      },
      `playlist-history-v3-${playlistKey}-${rangeDays}-${historyStartRunDate ?? "start"}-${historyEndRunDate ?? "end"}-ov${overrideBuster}-rb${rollbackDate ?? "live"}`,
      3600,
    );
  });

  function parseRpcBigint(v: unknown): number | null {
    if (v == null) return null;
    if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
    if (typeof v === "string" && v.trim() !== "") {
      const n = Number(v);
      return Number.isFinite(n) ? Math.trunc(n) : null;
    }
    return null;
  }

  const membershipCountsPromise = Promise.all([playlistsPromise, latestPromise, dashboardSummaryPromise]).then(
    async ([{ data: playlists }, { data: latest }, { data: dashboardSummary }]) => {
      if (!(playlists ?? []).some((row) => row.playlist_key === playlistKey)) {
        return { playlistArtistCount: null, removedTracksCount: null };
      }
      const latestDate = (latest as PlaylistDailyStatsRow | null)?.date ?? null;
      const latestSourceRunId = (latest as PlaylistDailyStatsRow | null)?.source_run_id ?? null;
      const summaryArtistCount = parseRpcBigint((dashboardSummary as PlaylistDashboardSummaryRow | null)?.distinct_artist_count);
      const summaryRemovedTracksCount = parseRpcBigint((dashboardSummary as PlaylistDashboardSummaryRow | null)?.removed_tracks_count);

      const playlistArtistCountPromise = summaryArtistCount == null ? cachedQuery(
        async () => {
          if (!latestDate) return { data: null, error: null };
          return await svc.rpc("playlist_distinct_artist_count", {
            playlist_key: playlistKey,
            run_date: latestDate,
          });
        },
        `playlist-distinct-artist-count-v1-${playlistKey}-${latestDate}-rb${rollbackDate ?? "live"}`,
        3600,
      ) : { data: null };

      const removedRowsPromise = summaryRemovedTracksCount == null && latestDate ? cachedQuery(
        async () =>
          await svc.rpc("playlist_removed_tracks_as_of", {
            playlist_key: playlistKey,
            as_of_date: latestDate,
            limit_rows: 500,
          }),
        `playlist-removed-rows-v2-${playlistKey}-${latestDate ?? "none"}-${latestSourceRunId ?? "none"}`,
        86400,
      ) : { data: null };

      // Removed count is displayed in the metrics panel; we cap at 500 (same as UI table).
      const [{ data: playlistArtistCountRaw }, { data: removedRows }] = await Promise.all([playlistArtistCountPromise, removedRowsPromise]);
      const playlistArtistCount = summaryArtistCount ?? parseRpcBigint(playlistArtistCountRaw);
      const removedTracksCount = summaryRemovedTracksCount ?? (removedRows == null ? null : Array.isArray(removedRows) ? removedRows.length : null);

      return { playlistArtistCount, removedTracksCount };
    },
  );
  void membershipCountsPromise.catch(() => {});

  // Manual stream override annotations for charts (run-date scoped; UI shows data-date).
  const overrideAnnotationsPromise = Promise.all([playlistsPromise, historyPromise]).then(
    async ([{ data: playlists }, { data: history }]): Promise<ManualOverrideAnnotation[]> => {
      const hist = (history ?? []) as PlaylistDailyStatsRow[];
      if (!(playlists ?? []).some((row) => row.playlist_key === playlistKey)) return [];
      if (!hist.length) return [];
      const endRunDate = (hist[0]?.date ?? "").trim();
      const startRunDate = (hist[hist.length - 1]?.date ?? "").trim();
      if (!startRunDate || !endRunDate) return [];

      const { data: overrideRowsRaw } = await cachedQuery(
        async () => {
          let q = svc
            .from("track_daily_stream_overrides")
            .select("date,isrc,note")
            .gte("date", startRunDate)
            .lte("date", endRunDate);
          if (hideStaleAnnotations) q = q.not("note", "like", "stale-fix:%");
          return await q.order("date", { ascending: false }).limit(500);
        },
        `playlist-overrides-range-${startRunDate}-${endRunDate}-stale${hideStaleAnnotations ? "1" : "0"}`,
        3600,
      );

      const overrideRows = (overrideRowsRaw ?? []) as TrackOverrideRow[];
      const isrcs = Array.from(
        new Set(overrideRows.map((r) => (r?.isrc ?? "").trim()).filter(Boolean)),
      );
      if (!isrcs.length) return [];

      const trackMetaPromise = Promise.all(chunk(isrcs, 200).map((part) => cachedQuery(
        // Each chunk has at most 200 ISRCs, so one request returns all of its rows.
        async () => await svc
          .from("tracks")
          .select("isrc,name,spotify_album_image_url,spotify_artist_names")
          .in("isrc", part),
        `playlist-overrides-track-meta-v3-${[...part].sort().join(",")}`,
        3600,
      )));
      const membershipPlaylistKeys =
        playlistKey === "all_catalog" ? (["releases", "ext"] as const) : ([playlistKey] as const);

      const membershipPromise = Promise.all(chunk(isrcs, 200).map((part) => cachedQuery(
        async () => ({ data: await fetchPagesUpTo(5000, (from, to) => svc
          .from("playlist_memberships")
          .select("playlist_key,isrc,valid_from,valid_to")
          .in("playlist_key", [...membershipPlaylistKeys])
          .in("isrc", part)
          .lte("valid_from", endRunDate)
          .or(`valid_to.is.null,valid_to.gte.${startRunDate}`)
          .order("playlist_key", { ascending: true })
          .order("isrc", { ascending: true })
          .order("valid_from", { ascending: true })
          .order("valid_to", { ascending: true, nullsFirst: true })
          .range(from, to)), error: null }),
        `playlist-memberships-for-overrides-${playlistKey}-${startRunDate}-${endRunDate}-${part.length}-${part[0]}-${part[part.length - 1]}`,
        3600,
      )));

      const [trackMetaResults, membershipResults] = await Promise.all([trackMetaPromise, membershipPromise]);
      const trackMeta = trackMetaResults.flatMap(({ data }) => (data ?? []) as TrackMetaRow[]);
      const metaByIsrc = new Map<string, TrackMetaRow>();
      for (const m of trackMeta) {
        const key = (m?.isrc ?? "").trim();
        if (!key) continue;
        if (!metaByIsrc.has(key)) metaByIsrc.set(key, m);
      }

      const membershipRows = membershipResults.flatMap(({ data }) => (data ?? []) as PlaylistMembershipRow[]);
      const membershipsByIsrc = new Map<string, PlaylistMembershipRow[]>();
      for (const m of membershipRows) {
        const key = (m?.isrc ?? "").trim();
        if (!key) continue;
        const arr = membershipsByIsrc.get(key) ?? [];
        arr.push(m);
        membershipsByIsrc.set(key, arr);
      }

      const out: ManualOverrideAnnotation[] = [];
      for (const o of overrideRows) {
        const d = (o?.date ?? "").trim();
        const isrc = (o?.isrc ?? "").trim();
        if (!d || !isrc) continue;
        if (!isIsoDateInRange({ d, start: startRunDate, end: endRunDate })) continue;

        const memberships = membershipsByIsrc.get(isrc) ?? [];
        const isActive = memberships.some((m) => isMembershipActiveAtDate(m, d));
        if (!isActive) continue;

        const meta = metaByIsrc.get(isrc) ?? null;
        const artist = meta?.spotify_artist_names?.[0] ?? null;
        const trackName = meta?.name ?? null;
        const title =
          artist && trackName
            ? `${artist} - ${trackName}`
            : trackName
            ? trackName
            : artist
            ? artist
            : isrc;

        out.push({
          date: dataDateFromRunDate(d),
          title,
          imageUrl: meta?.spotify_album_image_url ?? null,
          note: (o.note ?? "").trim() || `Manual override (ISRC: ${isrc})`,
        });
      }

      return out;
    },
  );
  void overrideAnnotationsPromise.catch(() => {});

  // Dashboard view - show analytics for selected playlist (cached for 1 hour)
  const [
    { data: playlists },
    { data: latest },
    { data: prev },
    historyResult,
  ] = await Promise.all([
    playlistsPromise,
    latestPromise,
    prevPromise,
    historyPromise,
  ]);

  const latestDate = (latest as PlaylistDailyStatsRow | null)?.date ?? null;
  const latestSourceRunId = (latest as PlaylistDailyStatsRow | null)?.source_run_id ?? null;
  const prevDate = (prev as { date: string } | null)?.date ?? null;

  const history = requireData(historyResult, "playlist history");
  const hist = (history ?? []) as PlaylistDailyStatsRow[];

  const { data: allPlaylistsLatestStats } = await allPlaylistsLatestStatsPromise;

  const statsMap = new Map(
    (allPlaylistsLatestStats ?? []).map((stat: any) => [stat.playlist_key, stat.track_count])
  );

  const playlistOptions = (playlists ?? []).map((p) => ({
    ...p,
    spotify_playlist_image_url: p.spotify_playlist_image_url,
    track_count: statsMap.get(p.playlist_key) ?? null,
  })) as PlaylistRow[];
  if (playlistKey && !playlistOptions.some((p) => p.playlist_key === playlistKey)) {
    const fallbackKey = playlistOptions[0]?.playlist_key ?? "all_catalog";
    redirect(`/playlists?playlist_key=${encodeURIComponent(fallbackKey)}`);
  }
  const currentPlaylist = playlistOptions.find((p) => p.playlist_key === playlistKey);
  const title = currentPlaylist?.display_name ?? playlistKey;
  const playlistImageUrl = currentPlaylist?.spotify_playlist_image_url ?? null;
  const spotifyPlaylistId = currentPlaylist?.spotify_playlist_id ?? null;
  const spotifyUrl = spotifyPlaylistId
    ? `https://open.spotify.com/playlist/${spotifyPlaylistId}`
    : null;

  const playlistTrackCountDisplay =
    (latest as PlaylistDailyStatsRow | null)?.track_count ??
    statsMap.get(playlistKey) ??
    null;

  const [{ playlistArtistCount, removedTracksCount }, overrideAnnotations] = await Promise.all([
    membershipCountsPromise,
    overrideAnnotationsPromise,
  ]);

  const playlistTrackCountNumeric =
    playlistTrackCountDisplay != null ? Number(playlistTrackCountDisplay) : null;

  return (
    <div className="space-y-4">
      <DocumentTitle title={title} />
      <PrefetchPlaylistsConfig />
      <PageHeader
        icon={
          playlistKey === "all_catalog" ? (
            <div
              className="sb-ring flex h-12 w-12 items-center justify-center rounded-lg"
              style={{ background: "var(--sb-accent)" }}
            >
              <Music className="h-6 w-6" style={{ color: "black" }} />
            </div>
          ) : playlistImageUrl ? (
            <PreviewableArtwork
              src={playlistImageUrl}
              alt="Playlist cover"
              width={48}
              height={48}
              className="h-12 w-12 rounded-lg object-cover sb-ring opacity-100"
            />
          ) : (
            <div className="h-12 w-12 rounded-lg sb-ring bg-white/60" />
          )
        }
        title={
          <div className="flex items-center gap-2">
            <span>{title}</span>
            {spotifyUrl && (
              <Link
                href={spotifyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center rounded-full p-1.5 transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                title="Open on Spotify"
                style={{ color: "var(--sb-muted)" }}
              >
                <ExternalLink className="h-4 w-4" />
              </Link>
            )}
          </div>
        }
        subtitle={
          latestDate ? (
            <LatestDataDate date={dataDateFromRunDate(latestDate)} datasetMode="own" />
          ) : (
            "No stats found for this playlist yet."
          )
        }
        actions={
          <div className="flex w-full min-w-0 items-center gap-2 lg:w-auto">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <PlaylistHeaderSelects
                rangeDays={rangeDays}
                latestDataDate={latestDate ? dataDateFromRunDate(latestDate) : null}
              />
              <Link
                href="/playlists/config"
                className="sb-ring grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/70 text-xs font-medium transition hover:bg-white dark:bg-white/10 dark:hover:bg-white/15"
                aria-label="Playlist config"
                title="Playlist config"
              >
                <List className="h-4 w-4" style={{ color: "var(--sb-text)" }} />
              </Link>
            </div>
            <PlaylistMembershipStats
              trackCount={playlistTrackCountNumeric}
              artistCount={playlistArtistCount}
              className="ml-auto shrink-0 lg:hidden"
            />
          </div>
        }
      />

        <PlaylistDashboardControls
          datasetMode="own"
          playlists={playlistOptions}
          playlistKey={playlistKey}
          trackCount={playlistTrackCountNumeric}
          artistCount={playlistArtistCount}
        />

        <PlaylistPageClient
          latest={latest as PlaylistDailyStatsRow | null}
          latestDate={latestDate}
          rangeDays={rangeDays}
          history={hist}
          removedTracksCount={removedTracksCount}
          playlistKey={playlistKey}
          overrideAnnotations={overrideAnnotations}
          datasetMode="own"
        />

        <Suspense
          fallback={
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              <div className="sb-card p-4">
                <div className="flex items-center justify-between">
                  <Skeleton className="h-3 w-28" />
                  <Skeleton className="h-3 w-20" />
                </div>
                <div className="mt-3 space-y-2">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <Skeleton className="h-8 w-8 rounded-lg" />
                      <div className="min-w-0 flex-1">
                        <Skeleton className="h-3 w-2/3" />
                        <Skeleton className="mt-1 h-3 w-1/3" />
                      </div>
                      <Skeleton className="h-3 w-10" />
                    </div>
                  ))}
                </div>
              </div>
              <div className="sb-card p-4">
                <div className="flex items-center justify-between">
                  <Skeleton className="h-3 w-28" />
                  <Skeleton className="h-3 w-20" />
                </div>
                <div className="mt-3 space-y-2">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className="flex items-center justify-between gap-3">
                      <Skeleton className="h-3 w-2/3" />
                      <Skeleton className="h-3 w-16" />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          }
        >
          <PlaylistTracksSection
            playlistKey={playlistKey}
            membershipCount={playlistTrackCountNumeric}
            latestRunDate={latestDate}
            prevRunDate={prevDate}
            cacheBuster={latestSourceRunId}
          />
        </Suspense>

        <PlaylistHistory30dDetails rows={hist as unknown as PlaylistHistoryRow[]} />
    </div>
  );
}
