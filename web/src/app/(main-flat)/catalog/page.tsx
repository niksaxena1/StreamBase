import { Suspense } from "react";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import CatalogLoading from "./loading";
import type { SupabaseClient } from "@supabase/supabase-js";

import { fetchPagesUpTo } from "@/lib/library/paging";
import { cachedQuery } from "@/lib/supabase/cache";
import { getArtistsCached } from "@/lib/spotify";
import { catalogTrackLabel } from "./catalogDirection";
import { defaultCatalogArtistId, defaultCatalogIsrc } from "./catalogDefaults";
import { RememberedCatalogEmptyEntry } from "./RememberedCatalogEmptyEntry";
import { CatalogPageClient } from "./CatalogPageClient";
import { computeDailyRollingAvg7, dailyFromCumulativeAsc } from "@/components/charts/chartUtils";
import { dataDateFromRunDate } from "@/lib/sotDates";
import { getRollbackDate, rollbackDataDateToRunDate } from "@/lib/rollback";
import { Alert } from "@/components/ui/Alert";
import { CACHE_TTL_1H, API_LOOKUP_DROPDOWN_MAX, API_LOOKUP_THUMBNAILS_MAX, API_LOOKUP_TRACK_MAX } from "@/lib/constants";
import { logError, logWarn } from "@/lib/logger";
import { normalizeDatasetMode } from "@/lib/datasetMode";
import { getRequestAppContext } from "@/lib/requestAppContext.server";
import { timedServerStep } from "@/lib/serverTiming";
import { cachedSpotifyMarketsForIsrc } from "@/lib/health/spotifyMarketAvailability";
import type { SpotifyTrackMarkets } from "@/lib/health/spotifyMarketAvailability";
import { resolveCatalogTrackSelection } from "@/lib/catalogSelection";
import { CatalogArtistUnavailable, CatalogTrackUnavailable } from "./CatalogUnavailable";
import { renderCompetitorCatalogContent } from "./competitorCatalogContent";
import {
  fetchAllTrackSeries,
  fetchCatalogTopTrackRanking,
  fetchArtistOverrideAnnotations,
  fetchCatalogArtistSeries,
  fetchSelectedTrackPlaylistMemberships,
  fetchTopTrackDistroPlaylists,
} from "./catalogPageQueries";
import {
  MA7_LOOKBACK_DAYS,
  ARTIST_RECENT_FIRST_DAYS,
  addDays,
  artistNameFor,
  catalogSelectionHref,
  clampRangeDays,
  CATALOG_ALL_HISTORY_DAYS,
  sumLastNDays,
  catalogRunBounds,
  exactDayValue,
  type CatalogArtistSeriesRow,
  type CatalogSearchParams,
  type CatalogTopTrackRow,
  type ManualOverrideAnnotation,
  type PlaylistDailyStatsRow,
  type TrackOverrideRow,
  type TrackRow,
  lastStreamGainRunDate,
  resolveTrackTakedown,
  takedownNeedsStreamEstimate,
  type TrackAvailabilityRow,
} from "./catalogPageUtils";
import type { SelectedTrack } from "./catalogTypes";

const CATALOG_ARTIST_DROPDOWN_MAX_TRACKS = API_LOOKUP_DROPDOWN_MAX;
const CATALOG_ARTIST_THUMBNAILS_MAX = API_LOOKUP_THUMBNAILS_MAX;

// Uses Supabase session cookies; this route must be dynamic in Next 16.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Catalog",
};

async function fetchRecentTracksMetaForArtists(sb: SupabaseClient, maxRows = 2000): Promise<TrackRow[]> {
  // Intentionally bounded: we only need a "recent artists" dropdown list.
  // For full discovery, the global search (`/api/search`) is the scalable path.
  return await fetchPagesUpTo<TrackRow>(maxRows, (from, to) => sb
    .from("tracks")
    .select("isrc,name,spotify_artist_ids,spotify_artist_names,spotify_album_image_url,spotify_not_found_since")
    .not("spotify_artist_ids", "is", null)
    .order("last_seen", { ascending: false }).order("isrc", { ascending: true }).range(from, to));

}

export default function CatalogPage(props: {
  searchParams?: Promise<CatalogSearchParams>;
}) {
  // Stream: the shell (and the route skeleton) render immediately while the
  // data-heavy content resolves — including on same-route param navigations
  // (artist/track selection) where loading.tsx alone doesn't apply.
  return (
    <Suspense fallback={<CatalogLoading />}>
      <CatalogPageTimed {...props} />
    </Suspense>
  );
}

async function CatalogPageTimed(props: {
  searchParams?: Promise<CatalogSearchParams>;
}) {
  return timedServerStep("page.catalog", () => CatalogPageContent(props));
}

async function CatalogPageContent({
  searchParams,
}: {
  searchParams?: Promise<CatalogSearchParams>;
}) {
  try {
    const sp = (await searchParams) ?? {};
    
    // Backwards-compat: old query-driven list view
    if ((sp.view ?? "").trim().toLowerCase() === "list") {
      redirect("/catalog/config");
    }

    let rangeDays = clampRangeDays(sp.range);
    if (sp.start && sp.end) {
      const start = new Date(`${sp.start}T00:00:00Z`);
      const end = new Date(`${sp.end}T00:00:00Z`);
      const calculatedDays = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
      rangeDays = Math.max(1, Math.min(CATALOG_ALL_HISTORY_DAYS, calculatedDays));
    }
    const { svc, user, isAdmin, settings: datasetSettings } = await getRequestAppContext();
    if (!user) redirect("/login");

    if (!isAdmin) redirect("/");

    // IMPORTANT: Core analytics tables are admin-only via RLS. If we cache queries using
    // a request-scoped Supabase client, revalidation can run without cookies and fail,
    // leaving stale cached data. Use the service-role client for all data reads here;
    // access is still gated above.
    const datasetMode = normalizeDatasetMode(datasetSettings?.dataset_mode);

    if (datasetMode === "competitor") {
      return await renderCompetitorCatalogContent({ sp, rangeDays: Math.min(365, rangeDays), svc, datasetSettings });
    }

    // Settings come from the request context (already fetched once per request).
    const wantsHide = Boolean(datasetSettings?.hide_stale_override_annotations);
    const excludeCatalog = Boolean(datasetSettings?.hide_stale_annotations_exclude_catalog);
    const hideStaleAnnotations = wantsHide && !excludeCatalog;

    // Rollback caps the latest-run lookup; neither depends on artist metadata.
    const latestRunPromise = (async () => {
      // Global time-rollback: if active, cap all queries at this date.
      const rollbackDate = await getRollbackDate();
      const rollbackRunDate = rollbackDate ? rollbackDataDateToRunDate(rollbackDate) : null;

      // Canonical latest RUN date (DB snapshot date) - cached, capped by rollback
      return cachedQuery(
        async () => {
          let q = svc
            .from("playlist_daily_stats")
            .select("date")
            .eq("playlist_key", "all_catalog");
          if (rollbackRunDate) q = q.lte("date", rollbackRunDate);
          return await q
            .order("date", { ascending: false })
            .limit(1)
            .maybeSingle();
        },
        `latest-date-all-catalog-rb${rollbackDate ?? "live"}`,
        CACHE_TTL_1H,
      );
    })();
    // Observe early failures; the original promise is still awaited below.
    void latestRunPromise.catch(() => {});

    // Cache-buster: include count + max(id) in cache keys so both additions AND
    // removals of overrides invalidate stale catalog aggregate caches.
    const overrideBusterPromise = (async () => {
      let overrideBuster = "0";
      try {
        // Single fast index-only aggregate (max id + count) computed in Postgres.
        const { data: version } = await svc.rpc("spotibase_override_version");
        if (typeof version === "string" && version) overrideBuster = version;
      } catch {
        // ignore (function may not exist yet)
      }
      return overrideBuster;
    })();

    let artistId = (sp.artist_id ?? "").trim();
    const requestedIsrc = (sp.isrc ?? "").trim();
    // Track-only view: the requested track has no Spotify artist on record (usually taken down before
    // enrichment ever matched it). Its stream history still opens; artist-scoped reads are skipped.
    let trackOnlyRow: TrackRow | null = null;

    // If a track is specified without an artist, prefer the track's primary (first) artist.
    // This makes "click a track → open Catalog" land on the correct artist automatically.
    if (!artistId && requestedIsrc) {
      const { data: trackRow, error: trackError } = await cachedQuery(
        async () =>
          await svc
            .from("tracks")
            .select("isrc,name,spotify_artist_ids,spotify_artist_names,spotify_album_image_url,spotify_not_found_since,release_date")
            .eq("isrc", requestedIsrc)
            .maybeSingle(),
        `catalog-isrc-primary-artist-v2-${requestedIsrc}`,
        CACHE_TTL_1H,
      );

      if (trackError) {
        logError("Error resolving requested catalog track", trackError);
        return (
          <Alert variant="error" title="Error resolving track">
            {trackError.message}
          </Alert>
        );
      }

      const typed = (trackRow ?? null) as TrackRow | null;
      const primaryArtistId = Array.isArray(typed?.spotify_artist_ids)
        ? String(typed?.spotify_artist_ids?.[0] ?? "").trim()
        : "";

      if (primaryArtistId) {
        redirect(catalogSelectionHref(sp, primaryArtistId, requestedIsrc));
      }

      if (!typed) {
        return <CatalogTrackUnavailable datasetMode="own" isrc={requestedIsrc} reason="not_found" />;
      }
      trackOnlyRow = typed;
    }

    if (!artistId && !trackOnlyRow) {
      // Scalable default: pick the most recently seen track's first artist (no "scan 5k tracks").
      const { data: recent } = await cachedQuery(
        async () =>
          await svc
            .from("tracks")
            .select("spotify_artist_ids")
            .not("spotify_artist_ids", "is", null)
            .order("last_seen", { ascending: false })
            .limit(1)
            .maybeSingle(),
        "catalog-default-artist-v1",
        CACHE_TTL_1H,
      );

      artistId = defaultCatalogArtistId(recent as { spotify_artist_ids?: string[] | null } | null);
      if (!artistId) return <RememberedCatalogEmptyEntry />;
    }

    // We don't have an artists table; the distinct-artist dropdown is computed in
    // Postgres (catalog_artist_options) instead of paging thousands of track rows
    // to the web server and deriving it in JS.
    // Note: This is intentionally capped for performance. For long-tail discovery, use the global search bar.
    const { data: artistOptionsResult, error: artistOptionsError } = await cachedQuery(
      async () => {
        const rows = await fetchPagesUpTo<{ id: string; name: string }>(CATALOG_ARTIST_DROPDOWN_MAX_TRACKS,
          (from, to) => svc.rpc("catalog_artist_options", { max_tracks: CATALOG_ARTIST_DROPDOWN_MAX_TRACKS })
            .order("name").order("id").range(from, to));
        return { data: rows, error: null };
      },
      `catalog-artist-options-paged-v2-${CATALOG_ARTIST_DROPDOWN_MAX_TRACKS}`,
      CACHE_TTL_1H,
    );
    const recentArtists = Boolean(artistOptionsError);
    let artistOptionRows = artistOptionsResult;
    if (recentArtists) {
      const recent = await fetchRecentTracksMetaForArtists(svc, CATALOG_ARTIST_DROPDOWN_MAX_TRACKS);
      const byId = new Map<string, { id: string; name: string }>();
      for (const track of recent) track.spotify_artist_ids?.forEach((id, i) => {
        if (id && !byId.has(id)) byId.set(id, { id, name: track.spotify_artist_names?.[i] ?? id });
      });
      artistOptionRows = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
    }
    let artists = ((artistOptionRows ?? []) as Array<{ id: string; name: string }>).filter(
      (a) => a.id && a.name,
    );
    if (artistId && !artists.some((artist) => artist.id === artistId)) {
      // The dropdown is intentionally built from a capped set of recent tracks, so a
      // valid long-tail artist found by global search may not be present in it. Verify
      // the requested artist against the source table before treating it as invalid.
      const { data: selectedArtistTrack, error: selectedArtistError } = await cachedQuery(
        async () =>
          await svc
            .from("tracks")
            .select("isrc,name,spotify_artist_ids,spotify_artist_names,spotify_album_image_url,spotify_not_found_since,release_date")
            .contains("spotify_artist_ids", [artistId])
            .order("last_seen", { ascending: false })
            .limit(1)
            .maybeSingle(),
        `catalog-selected-artist-option-v1-${artistId}`,
        CACHE_TTL_1H,
      );

      if (selectedArtistError) {
        logError("Error resolving requested catalog artist", selectedArtistError);
        return (
          <Alert variant="error" title="Error resolving artist">
            {selectedArtistError.message}
          </Alert>
        );
      }

      const selectedArtistTrackRow = (selectedArtistTrack ?? null) as TrackRow | null;
      if (selectedArtistTrackRow) {
        artists = [
          ...artists,
          {
            id: artistId,
            name: artistNameFor([selectedArtistTrackRow], artistId) ?? artistId,
          },
        ].sort((a, b) => a.name.localeCompare(b.name));
      } else if (!requestedIsrc) {
        return (
          <CatalogArtistUnavailable
            datasetMode="own"
            artistId={artistId}
            fallbackHref={artists[0]?.id ? `/catalog?artist_id=${encodeURIComponent(artists[0].id)}` : null}
          />
        );
      }
    }

  // Track list for this artist (cached for 1 hour)
  const artistTracksPromise = trackOnlyRow
    ? Promise.resolve({ data: [trackOnlyRow], error: null })
    : cachedQuery(
    async () =>
      await svc
        .from("tracks")
        .select("isrc,name,spotify_artist_ids,spotify_artist_names,spotify_album_image_url,spotify_not_found_since,release_date")
        .contains("spotify_artist_ids", [artistId])
        .order("last_seen", { ascending: false }).order("isrc", { ascending: true })
        .limit(800),
    // Bump cache version when selected columns change (release_date added).
    `artist-tracks-v4-${artistId}`,
    CACHE_TTL_1H,
  );
  void artistTracksPromise.catch(() => {});
  const artistTrackCountPromise = trackOnlyRow ? Promise.resolve({ data: 1, error: null }) : cachedQuery(
    async () => {
      const result = await svc.from("tracks").select("isrc", { count: "exact", head: true }).contains("spotify_artist_ids", [artistId]);
      return { data: result.count, error: result.error };
    }, `artist-track-count-v1-${artistId}`, CACHE_TTL_1H,
  );
  void artistTrackCountPromise.catch(() => {});

  const { data: tracks, error: tracksError } = await artistTracksPromise;

  if (tracksError) {
    logError("Error fetching artist tracks", tracksError);
    // Return error state instead of crashing
    return (
      <div className="space-y-4">
        <Alert variant="error" title="Error loading artist data">
          {tracksError.message}
        </Alert>
      </div>
    );
  }

  const { data: exactTrackCount, error: trackCountError } = await artistTrackCountPromise;
  if (trackCountError) logWarn("catalog.artist_track_count_failed", trackCountError);
  const trackChoicesCapped = (tracks?.length ?? 0) >= 800 && (exactTrackCount == null || exactTrackCount > 800);
  let artistTracks = (tracks ?? []) as TrackRow[];

  if (requestedIsrc && !artistTracks.some((track) => track.isrc === requestedIsrc)) {
    const { data: requestedTrack, error: requestedTrackError } = await cachedQuery(
      async () =>
        await svc
          .from("tracks")
          .select("isrc,name,spotify_artist_ids,spotify_artist_names,spotify_album_image_url,spotify_not_found_since,release_date")
          .eq("isrc", requestedIsrc)
          .maybeSingle(),
      `catalog-requested-track-v1-${requestedIsrc}`,
      CACHE_TTL_1H,
    );

    if (requestedTrackError) {
      logError("Error resolving requested catalog track", requestedTrackError);
      return (
        <Alert variant="error" title="Error resolving track">
          {requestedTrackError.message}
        </Alert>
      );
    }

    const resolvedRequestedTrack = (requestedTrack ?? null) as TrackRow | null;
    const selection = resolveCatalogTrackSelection({
      requestedArtistId: artistId,
      requestedIsrc,
      artistTracks,
      resolvedTrack: resolvedRequestedTrack,
      resolvedTrackIsActiveInScope: true,
    });

    if (selection.kind === "redirect") {
      redirect(catalogSelectionHref(sp, selection.artistId, selection.isrc));
    }
    if (selection.kind === "unavailable" && selection.reason === "missing_artist_metadata") {
      // Drop the unrelated artist_id; the no-artist branch above opens the track-only view.
      const href = new URL(catalogSelectionHref(sp, "", requestedIsrc), "https://streambase.invalid");
      href.searchParams.delete("artist_id");
      redirect(href.pathname + href.search);
    }
    if (selection.kind === "unavailable") {
      return (
        <CatalogTrackUnavailable
          datasetMode="own"
          isrc={requestedIsrc}
          reason={selection.reason}
          spotifyNotFoundSince={resolvedRequestedTrack?.spotify_not_found_since}
          albumImageUrl={resolvedRequestedTrack?.spotify_album_image_url}
        />
      );
    }
    if (selection.shouldInject) {
      artistTracks = [selection.track, ...artistTracks];
    }
  }

  const isrcs = artistTracks.map((t) => t.isrc);

  const artistName = trackOnlyRow
    ? "No artist on record"
    : artists.find((a) => a.id === artistId)?.name ??
    artistNameFor(artistTracks, artistId) ??
    artistId;

  const { data: latestRun } = await latestRunPromise;

  const latestRunDateRaw = (latestRun as PlaylistDailyStatsRow | null)?.date ?? null;
  const { startRunDate, endRunDate: latestRunDate } = catalogRunBounds(latestRunDateRaw, rangeDays, sp.start, sp.end);
  const maPaddedStartRunDate =
    latestRunDate && startRunDate ? addDays(startRunDate, -MA7_LOOKBACK_DAYS) : null;

  // Artist "All history": the cold artist aggregate takes seconds for large artists (measured ~26 s for the biggest),
  // so the page renders the recent year first and the client fills the older part from /api/catalog/artist-history.
  // Tracks stay single-shot (about 0.15 s even cold). Both parts are cachedQuery'd for an hour.
  const artistRecentFirst = !trackOnlyRow && !!latestRunDate && !!startRunDate && rangeDays > ARTIST_RECENT_FIRST_DAYS;
  const artistStartRunDate = artistRecentFirst && latestRunDate ? addDays(latestRunDate, -ARTIST_RECENT_FIRST_DAYS) : startRunDate;
  const artistMaPaddedStartRunDate =
    artistStartRunDate ? addDays(artistStartRunDate, -MA7_LOOKBACK_DAYS) : null;
  const olderArtistHistory =
    artistRecentFirst && startRunDate && artistStartRunDate
      ? { artistId: artistId, startRunDate, endRunDate: addDays(artistStartRunDate, -1) }
      : null;

  const isrc = defaultCatalogIsrc(requestedIsrc || null, artistTracks, "own");

  // Selected track playlist memberships (active as-of latestRunDate)
  const selectedTrackPlaylistMembershipsPromise = fetchSelectedTrackPlaylistMemberships(svc, { isrc, latestRunDate });
  void selectedTrackPlaylistMembershipsPromise.catch(() => {});

  const overrideBuster = await overrideBusterPromise;

  // Artist-wide override annotations for the top charts.
  // Overrides are stored per-track per-run-date; annotate the artist charts for any track override.
  const artistOverrideAnnotationsPromise: Promise<ManualOverrideAnnotation[]> = trackOnlyRow ? Promise.resolve([]) : fetchArtistOverrideAnnotations(svc, {
    artistId,
    artistTracks,
    isrcs,
    startRunDate,
    latestRunDate,
    hideStaleAnnotations,
    overrideBuster,
  });
  void artistOverrideAnnotationsPromise.catch(() => {});

  const selectedAndSomeArtistIds = Array.from(
    new Set([artistId, ...artists.slice(0, CATALOG_ARTIST_THUMBNAILS_MAX).map((a) => a.id)].filter(Boolean)),
  );
  const artistDataPromise = getArtistsCached(svc, selectedAndSomeArtistIds, { maxAgeDays: 31 });
  void artistDataPromise.catch(() => {});

  const selectedTrackPromise = isrc
    ? cachedQuery(
        async () => await svc.from("tracks")
          .select("name,spotify_album_image_url,spotify_not_found_since,spotify_track_id,spotify_artist_names,spotify_artist_ids,release_date")
          .eq("isrc", isrc).maybeSingle(),
        `track-selected-${isrc}`,
        CACHE_TTL_1H,
      )
    : Promise.resolve({ data: null, error: null });
  void selectedTrackPromise.catch(() => {});

  // Artist series + top tracks are computed in Postgres (scales to large tables).
  // The selected track series and image metadata do not depend on those aggregates.
  const trackSeriesPromise = isrc && latestRunDate && startRunDate && maPaddedStartRunDate
    ? cachedQuery(
        async () => ({
          data: await fetchAllTrackSeries(svc, {
            isrc,
            startDate: maPaddedStartRunDate,
            endDate: latestRunDate,
            maxRows: API_LOOKUP_TRACK_MAX,
          }),
          error: null,
        }),
        `catalog-track-series-${isrc}-${maPaddedStartRunDate}-${latestRunDate}-ov${overrideBuster}`,
        CACHE_TTL_1H,
      )
    : Promise.resolve({ data: [] as Array<{ date: string; streams_cumulative: number | null }>, error: null });
  const trackOverridesPromise = isrc && latestRunDate && startRunDate
    ? cachedQuery(
        async () => {
          let q = svc.from("track_daily_stream_overrides").select("date,note")
            .eq("isrc", isrc).gte("date", startRunDate).lte("date", latestRunDate);
          if (hideStaleAnnotations) q = q.not("note", "like", "stale-fix:%");
          return await q.order("date", { ascending: false });
        },
        `track-overrides-${isrc}-${startRunDate}-${latestRunDate}-ov${overrideBuster}-stale${hideStaleAnnotations ? "1" : "0"}`,
        CACHE_TTL_1H,
      )
    : Promise.resolve({ data: [], error: null });
  // Observe failures immediately even while independent metadata is loading.
  void trackSeriesPromise.catch(() => {});
  void trackOverridesPromise.catch(() => {});
  const [{ data: seriesRows, error: artistHistoryError }, { data: topTotalRows, error: topTotalError }, { data: topDailyRows, error: topDailyError }] = await Promise.all([
    !trackOnlyRow && latestRunDate && startRunDate && artistMaPaddedStartRunDate
      ? cachedQuery(
          async () =>
            await fetchCatalogArtistSeries(svc, {
              artistId,
              startDate: artistMaPaddedStartRunDate,
              endDate: latestRunDate,
            }),
          `catalog-artist-series-paged-v4-${artistId}-${artistMaPaddedStartRunDate}-${latestRunDate}-ov${overrideBuster}`,
          CACHE_TTL_1H,
        )
      : Promise.resolve({ data: [] as CatalogArtistSeriesRow[], error: null }),
    !trackOnlyRow && latestRunDate
      ? cachedQuery(
          async () => ({ data: await fetchCatalogTopTrackRanking<CatalogTopTrackRow>((from, to) => svc.rpc("catalog_artist_top_tracks_total", {
              artist_id: artistId,
              run_date: latestRunDate,
              limit_rows: Math.max(isrcs.length, 100000),
            }, { count: "exact" }).range(from, to)), error: null }),
          `catalog-artist-top-total-v3-${artistId}-${latestRunDate}-ov${overrideBuster}`,
          CACHE_TTL_1H,
        )
      : Promise.resolve({ data: [] as CatalogTopTrackRow[], error: null }),
    !trackOnlyRow && latestRunDate
      ? cachedQuery(
          async () => ({ data: await fetchCatalogTopTrackRanking<CatalogTopTrackRow>((from, to) => svc.rpc("catalog_artist_top_tracks_daily", {
              artist_id: artistId,
              run_date: latestRunDate,
              limit_rows: Math.max(isrcs.length, 100000),
            }, { count: "exact" }).range(from, to)), error: null }),
          `catalog-artist-top-daily-v3-${artistId}-${latestRunDate}-ov${overrideBuster}`,
          CACHE_TTL_1H,
        )
      : Promise.resolve({ data: [] as CatalogTopTrackRow[], error: null }),
  ]);

  if (artistHistoryError) throw new Error(`Artist history unavailable: ${artistHistoryError.message}`);
  if (topTotalError || topDailyError) throw new Error(`Artist track rankings unavailable: ${(topTotalError ?? topDailyError)?.message}`);

  const cumSeriesAscRunFull = ((seriesRows ?? []) as CatalogArtistSeriesRow[])
    .filter((r) => r.streams_cumulative != null && Number.isFinite(r.streams_cumulative))
    .map((r) => ({ date: r.date, value: Number(r.streams_cumulative ?? 0) }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const cumSeriesAscRun = artistStartRunDate
    ? cumSeriesAscRunFull.filter((p) => p.date >= artistStartRunDate)
    : cumSeriesAscRunFull;

  // Keep dates as RUN dates in server payload; UI shifts to "data date" for display.
  const cumSeriesAsc = cumSeriesAscRun;

  const latestCum = cumSeriesAscRun.find((p) => p.date === latestRunDate)?.value ?? null;

  const dailyArtistAscRunFull = dailyFromCumulativeAsc(cumSeriesAscRunFull);
  const dailyArtistDescFull = [...dailyArtistAscRunFull].reverse();
  const dailyArtistDesc = artistStartRunDate
    ? computeDailyRollingAvg7(dailyArtistDescFull).filter((p) => p.date >= artistStartRunDate)
    : computeDailyRollingAvg7(dailyArtistDescFull);

  const artist24h = exactDayValue(dailyArtistDesc, latestRunDate);
  const artist7d = sumLastNDays(dailyArtistDesc, 7);
  const artist28d = sumLastNDays(dailyArtistDesc, 28);
  const artist30d = sumLastNDays(dailyArtistDesc, 30);

  const trackMetaByIsrc = new Map<string, TrackRow>();
  for (const t of artistTracks) trackMetaByIsrc.set(t.isrc, t);

  // Ensure top-track rows have artist metadata (even if the artist track list is capped).
  const topIsrcs = new Set<string>();
  for (const r of (topTotalRows ?? []) as CatalogTopTrackRow[]) topIsrcs.add(r.isrc);
  for (const r of (topDailyRows ?? []) as CatalogTopTrackRow[]) topIsrcs.add(r.isrc);
  const distroByIsrcPromise = trackOnlyRow
    ? Promise.resolve(new Map<string, { name: string; imageUrl: string | null }>())
    : fetchTopTrackDistroPlaylists(svc, { artistId, latestRunDate, topIsrcs });
  void distroByIsrcPromise.catch(() => {});
  const missingTopIsrcs = Array.from(topIsrcs).filter((x) => x && !trackMetaByIsrc.has(x));
  if (missingTopIsrcs.length) {
    const { data: metaRows, error } = await svc
      .from("tracks")
      .select("isrc,spotify_artist_ids,spotify_artist_names,spotify_not_found_since,release_date")
      .in("isrc", missingTopIsrcs);
    if (error) {
      logWarn("Error fetching top-track artist metadata", error);
    } else {
      for (const r of (metaRows ?? []) as Array<{
        isrc: string;
        spotify_not_found_since: string | null;
        spotify_artist_ids: string[] | null;
        spotify_artist_names: string[] | null;
        release_date: string | null;
      }>) {
        if (!r?.isrc) continue;
        trackMetaByIsrc.set(r.isrc, {
          isrc: r.isrc,
          name: null,
          spotify_artist_ids: r.spotify_artist_ids ?? null,
          spotify_artist_names: r.spotify_artist_names ?? null,
          spotify_album_image_url: null,
          spotify_not_found_since: r.spotify_not_found_since ?? null,
          release_date: r.release_date ?? null,
        });
      }
    }
  }

  // Batch-fetch the distro playlist (playlist_type = 'Distro') for every top-track ISRC.
  const distroByIsrc = await distroByIsrcPromise;

  const topByCumulative = ((topTotalRows ?? []) as CatalogTopTrackRow[]).map((r) => {
    const meta = trackMetaByIsrc.get(r.isrc) ?? null;
    const distro = distroByIsrc.get(r.isrc) ?? null;
    return {
      isrc: r.isrc,
      total: r.total ?? null,
      daily: null,
      name: r.name ?? null,
      albumImageUrl: r.album_image_url ?? null,
      spotifyNotFoundSince: meta?.spotify_not_found_since ?? null,
      artistNames: meta?.spotify_artist_names ?? null,
      artistIds: meta?.spotify_artist_ids ?? null,
      releaseDate: (meta?.release_date ?? "").trim() || null,
      distroPlaylistName: distro?.name ?? null,
      distroPlaylistImageUrl: distro?.imageUrl ?? null,
    };
  });

  const topByDaily = ((topDailyRows ?? []) as CatalogTopTrackRow[]).map((r) => {
    const meta = trackMetaByIsrc.get(r.isrc) ?? null;
    const distro = distroByIsrc.get(r.isrc) ?? null;
    return {
      isrc: r.isrc,
      daily: r.daily ?? null,
      total: r.total ?? null,
      name: r.name ?? null,
      albumImageUrl: r.album_image_url ?? null,
      spotifyNotFoundSince: meta?.spotify_not_found_since ?? null,
      artistNames: meta?.spotify_artist_names ?? null,
      artistIds: meta?.spotify_artist_ids ?? null,
      releaseDate: (meta?.release_date ?? "").trim() || null,
      distroPlaylistName: distro?.name ?? null,
      distroPlaylistImageUrl: distro?.imageUrl ?? null,
    };
  });

  // Selected track panels (optional). Wrap in cachedQuery: series data only changes
  // when a new ingestion run completes (daily), but can include many paginated rows.
  const { data: trackSeries, error: trackSeriesError } = await trackSeriesPromise;
  if (trackSeriesError) throw new Error(`Track history unavailable: ${trackSeriesError.message}`);
  const { data: trackOverrideAnnotations, error: trackOverrideError } = await trackOverridesPromise;
  if (trackOverrideError) throw new Error(`Track annotations unavailable: ${trackOverrideError.message}`);

  const trackOverrideAnnotationsDataDate = ((trackOverrideAnnotations ?? []) as TrackOverrideRow[])
    .filter((r) => !!r?.date)
    .map((r) => ({
      date: dataDateFromRunDate(r.date),
      note: (r.note ?? "").trim() || `Manual override (ISRC: ${isrc})`,
    }));

  const trackSeriesInRange = startRunDate
    ? (trackSeries ?? []).filter((r) => r.date >= startRunDate)
    : (trackSeries ?? []);

  const trackCumDesc = trackSeriesInRange.filter((r) => r.streams_cumulative != null && Number.isFinite(r.streams_cumulative)).map((r) => ({
    date: r.date,
    value: Number(r.streams_cumulative ?? 0),
  }));
  // Compute daily deltas based on RUN ordering but display DATA dates (include pad before range for MA7).
  const trackCumDescRun = (trackSeries ?? []).filter((r) => r.streams_cumulative != null && Number.isFinite(r.streams_cumulative)).map((r) => ({
    date: r.date,
    value: Number(r.streams_cumulative ?? 0),
  }));
  const trackCumAscRun = [...trackCumDescRun].reverse();
  const trackDailyAsc = dailyFromCumulativeAsc(trackCumAscRun);
  const trackDailyDescFull = [...trackDailyAsc].reverse().map((p) => ({ ...p }));
  const trackDailyWithMaDesc = startRunDate
    ? computeDailyRollingAvg7(trackDailyDescFull).filter((p) => p.date >= startRunDate)
    : computeDailyRollingAvg7(trackDailyDescFull);
  const track24h = exactDayValue(trackDailyWithMaDesc, latestRunDate);
  const track7d = sumLastNDays(trackDailyWithMaDesc, 7);
  const track28d = sumLastNDays(trackDailyWithMaDesc, 28);
  const track30d = sumLastNDays(trackDailyWithMaDesc, 30);

  const trackOptions = artistTracks
    .map((t) => ({ 
      isrc: t.isrc, 
      name: catalogTrackLabel({ ...t, artistNames: t.spotify_artist_names }),
      albumImageUrl: t.spotify_album_image_url ?? null,
      spotifyNotFoundSince: t.spotify_not_found_since ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const artistOverrideAnnotationsDataDate: ManualOverrideAnnotation[] = await artistOverrideAnnotationsPromise;

  // Artist images for dropdown + header. Use the cached path to avoid hammering Spotify on every request.
  // We cap thumbnails to avoid very large, cold-cache Spotify fetches.
  const artistDataMap = await artistDataPromise;
  const selectedArtistImageUrl = artistDataMap.get(artistId)?.imageUrl ?? null;
  const artistsWithImages = artists.map((a) => ({
    ...a,
    imageUrl: artistDataMap.get(a.id)?.imageUrl ?? null,
  }));

  // Fetch selected track details if isrc is available
  let selectedTrack: SelectedTrack | null = null;
  if (isrc) {
    const { data: trackData } = await selectedTrackPromise;
    if (trackData) {
      const track = trackData as {
        name: string | null;
        spotify_album_image_url: string | null;
        spotify_not_found_since: string | null;
        spotify_track_id: string | null;
        spotify_artist_names: string[] | null;
        spotify_artist_ids: string[] | null;
        release_date: string | null;
      };
      selectedTrack = {
        name: track.name ?? null,
        albumImageUrl: track.spotify_album_image_url ?? null,
        spotifyNotFoundSince: track.spotify_not_found_since ?? null,
        spotifyTrackId: track.spotify_track_id ?? null,
        artistNames: track.spotify_artist_names ?? null,
        artistIds: track.spotify_artist_ids ?? null,
        releaseDate: (track.release_date ?? "").trim() || null,
      };
      // Takedown banner. The daily availability check (one primary-key read) gives the exact day for tracks it
      // saw go down; otherwise the date is estimated from the last day the total rose (All-history bounded read,
      // only for tracks that are gone).
      let availability: TrackAvailabilityRow | null = null;
      try {
        const { data: availabilityRow } = await cachedQuery(
          async () =>
            await svc
              .from("spotify_track_availability")
              .select("status,unavailable_since,last_available_at")
              .eq("isrc", isrc)
              .maybeSingle(),
          `catalog-track-availability-${isrc}`,
          CACHE_TTL_1H,
        );
        availability = (availabilityRow ?? null) as TrackAvailabilityRow | null;
      } catch (error) {
        logWarn("catalog.track_availability_failed", error);
      }
      let lastStreamGainDate: string | null = null;
      if (latestRunDate && takedownNeedsStreamEstimate(availability, track.spotify_not_found_since)) {
        const allHistoryStart = addDays(latestRunDate, -CATALOG_ALL_HISTORY_DAYS);
        try {
          const { data: fullSeries } = await cachedQuery(
            async () => ({
              data: await fetchAllTrackSeries(svc, {
                isrc,
                startDate: allHistoryStart,
                endDate: latestRunDate,
                maxRows: API_LOOKUP_TRACK_MAX,
              }),
              error: null,
            }),
            `catalog-track-last-gain-${isrc}-${allHistoryStart}-${latestRunDate}-ov${overrideBuster}`,
            CACHE_TTL_1H,
          );
          const gainRunDate = lastStreamGainRunDate(fullSeries ?? []);
          lastStreamGainDate = gainRunDate ? dataDateFromRunDate(gainRunDate) : null;
        } catch (error) {
          logWarn("catalog.track_last_gain_failed", error);
        }
      }
      selectedTrack.takedown = resolveTrackTakedown({
        availability,
        spotifyNotFoundSince: track.spotify_not_found_since,
        lastStreamGainDate,
      });
    }
  }

  const selectedTrackPlaylistMemberships = await selectedTrackPlaylistMembershipsPromise;

  // Daily territory scan: one cached primary-key lookup (+ that ISRC's recent events), own catalog only (this branch
  // is already admin-gated). Never blocks or breaks the page; null when never scanned.
  let selectedTrackMarkets: SpotifyTrackMarkets | null = null;
  if (isrc) {
    try {
      const { data: markets } = await cachedSpotifyMarketsForIsrc(isrc);
      selectedTrackMarkets = markets ?? null;
    } catch {
      selectedTrackMarkets = null;
    }
  }

  return (
    <div className="space-y-4">
      <CatalogPageClient
        latestCum={latestCum}
        latestDate={latestRunDate}
        latestDataDate={latestRunDate ? dataDateFromRunDate(latestRunDate) : null}
        rangeDays={rangeDays}
        cumSeriesAsc={cumSeriesAsc}
        olderArtistHistory={olderArtistHistory}
        dailyArtistDesc={dailyArtistDesc}
        artist24h={artist24h}
        artist7d={artist7d}
        artist28d={artist28d}
        artist30d={artist30d}
        trackCount={exactTrackCount ?? null}
        recentArtists={recentArtists}
        trackChoicesCapped={trackChoicesCapped}
        artists={artistsWithImages}
        artistId={artistId}
        trackOnly={!!trackOnlyRow}
        tracks={trackOptions}
        isrc={isrc}
        artistName={artistName}
        artistImageUrl={selectedArtistImageUrl}
        topByCumulative={topByCumulative}
        topByDaily={topByDaily}
        selectedTrack={selectedTrack}
        trackCumDesc={trackCumDesc}
        trackDailyWithMaDesc={trackDailyWithMaDesc}
        trackOverrideAnnotations={trackOverrideAnnotationsDataDate}
        artistOverrideAnnotations={artistOverrideAnnotationsDataDate}
        track24h={track24h}
        track7d={track7d}
        track28d={track28d}
        track30d={track30d}
        selectedTrackPlaylistMemberships={selectedTrackPlaylistMemberships}
        selectedTrackMarkets={selectedTrackMarkets}
      />
    </div>
  );
  } catch (error) {
    // Re-throw redirect errors - they should not be caught
    if (error && typeof error === "object" && "digest" in error) {
      const digest = String((error as { digest?: string }).digest);
      if (digest.startsWith("NEXT_REDIRECT")) {
        throw error;
      }
    }
    logError("Error in CatalogPage", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return (
      <div className="space-y-4">
        <Alert variant="error" title="Error loading catalog page">
          {errorMessage}
        </Alert>
      </div>
    );
  }
}
