import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";

import { cachedQuery } from "@/lib/supabase/cache";
import { catalogTrackLabel } from "./catalogDirection";
import { defaultCatalogIsrc } from "./catalogDefaults";
import { computeDailyRollingAvg7, dailyFromCumulativeAsc } from "@/components/charts/chartUtils";
import { dataDateFromRunDate } from "@/lib/sotDates";
import { getRollbackDate, rollbackDataDateToRunDate } from "@/lib/rollback";
import { Alert } from "@/components/ui/Alert";
import { CACHE_TTL_1H } from "@/lib/constants";
import { logError } from "@/lib/logger";
import { ALL_COMPETITORS_KEY, resolveCompetitorLabelKey } from "@/lib/competitorContext";
import type { RequestAppContext } from "@/lib/requestAppContext.server";
import { resolveCatalogTrackSelection } from "@/lib/catalogSelection";
import { fetchCompleteCatalogPages } from "./catalogPaging";
import { chunk } from "@/lib/competitorLabelScope";

import { CatalogPageClient } from "./CatalogPageClient";
import { CatalogArtistUnavailable, CatalogTrackUnavailable } from "./CatalogUnavailable";
import { fetchCompetitorArtistSeries, fetchCompetitorTrackDay } from "./catalogPageQueries";
import {
  MA7_LOOKBACK_DAYS,
  addDays,
  catalogSelectionHref,
  deriveArtists,
  sumLastNDays,
  catalogRunBounds,
  exactDayValue,
  type CatalogArtistSeriesRow,
  type CatalogSearchParams,
  type TrackRow,
} from "./catalogPageUtils";

/**
 * Competitor Mode branch of the catalog page. Reads the isolated `competitor`
 * schema for the selected competitor label. Awaited inside the page's
 * try/catch so errors and redirects behave exactly like the own-catalog path.
 */
export async function renderCompetitorCatalogContent({
  sp,
  rangeDays,
  svc,
  datasetSettings,
}: {
  sp: CatalogSearchParams;
  rangeDays: number;
  svc: RequestAppContext["svc"];
  datasetSettings: RequestAppContext["settings"];
}) {
  const rollbackDate = await getRollbackDate();
  const rollbackRunDate = rollbackDate ? rollbackDataDateToRunDate(rollbackDate) : null;
  const comp = svc.schema("competitor");
  let competitorOverrideVersion = "0";
  try {
    const { data } = await comp.rpc("spotibase_override_version");
    if (typeof data === "string" && data) competitorOverrideVersion = data;
  } catch {
    // The generic revalidation tag remains a fallback during migration rollout.
  }
  let competitorLabelKey =
    typeof datasetSettings?.competitor_label_key === "string" && datasetSettings.competitor_label_key.trim()
      ? datasetSettings.competitor_label_key.trim()
      : null;
  if (!competitorLabelKey) {
    const labels = await fetchCompleteCatalogPages<{ label_key: string; display_name: string }>((from, to) => comp
      .from("labels").select("label_key,display_name", { count: "exact" }).eq("is_active", true)
      .order("display_name").order("label_key").range(from, to));
    competitorLabelKey = resolveCompetitorLabelKey(
      null,
      (labels ?? []) as Array<{ label_key: string; display_name: string }>,
    );
  }
  const artistId = (sp.artist_id ?? "").trim();
  const requestedIsrc = (sp.isrc ?? "").trim();

  // The whole label context (playlists → latest date → memberships → tracks)
  // is identical for every request within a label, so fetch it once per hour
  // per label (this path previously had no caching at all — every catalog
  // render in competitor mode was a full cold ~6-query read).
  type CompCatalogContext = {
    competitorPlaylistRows: Array<{
      playlist_key: string;
      display_name: string | null;
      display_order: number | null;
      spotify_playlist_id: string | null;
      spotify_playlist_image_url: string | null;
    }>;
    latestRunDate: string | null;
    hasOnlyOneSnapshot: boolean;
    activeMemberships: Array<{ isrc: string; playlist_key: string; valid_from: string }>;
    competitorTracks: TrackRow[];
  };
  const { data: compContext, error: contextError } = await cachedQuery<CompCatalogContext>(
    async () => {
      const competitorPlaylistRows = competitorLabelKey
        ? await fetchCompleteCatalogPages<CompCatalogContext["competitorPlaylistRows"][number]>((from, to) => {
            let query = comp.from("playlists")
              .select("playlist_key,display_name,display_order,spotify_playlist_id,spotify_playlist_image_url", { count: "exact" })
              .eq("is_active", true);
            if (competitorLabelKey !== ALL_COMPETITORS_KEY) query = query.eq("label_key", competitorLabelKey);
            return query.order("playlist_key").range(from, to);
          })
        : [];
      const competitorPlaylistKeys = competitorPlaylistRows
        .map((p) => p.playlist_key)
        .filter(Boolean);
      // One latest and one previous date per small playlist chunk is enough to
      // distinguish a genuinely new dataset without loading unbounded history.
      const latestDates = await Promise.all(chunk(competitorPlaylistKeys, 200).map(async (keys) => {
        let query = comp.from("playlist_daily_stats").select("date").in("playlist_key", keys);
        if (rollbackRunDate) query = query.lte("date", rollbackRunDate);
        const result = await query.order("date", { ascending: false }).limit(1).maybeSingle();
        if (result.error) throw new Error(result.error.message);
        return result.data?.date ?? null;
      }));
      const latestRunDate = latestDates.filter((date): date is string => !!date).sort().at(-1) ?? null;
      const previousDates = latestRunDate ? await Promise.all(chunk(competitorPlaylistKeys, 200).map(async (keys) => {
        const result = await comp.from("playlist_daily_stats").select("date").in("playlist_key", keys)
          .gte("date", addDays(latestRunDate, -rangeDays)).lt("date", latestRunDate).order("date", { ascending: false }).limit(1).maybeSingle();
        if (result.error) throw new Error(result.error.message);
        return result.data?.date ?? null;
      })) : [];
      const hasOnlyOneSnapshot = !previousDates.some(Boolean);
      const { data: activeMemberships } =
        latestRunDate && competitorPlaylistKeys.length
          ? await Promise.all(chunk(competitorPlaylistKeys, 200).map((keys) => fetchCompleteCatalogPages<CompCatalogContext["activeMemberships"][number]>((from, to) => comp
              .from("playlist_memberships")
              .select("isrc,playlist_key,valid_from", { count: "exact" })
              .in("playlist_key", keys)
              .lte("valid_from", latestRunDate)
              .or(`valid_to.is.null,valid_to.gte.${latestRunDate}`)
              .order("playlist_key", { ascending: true })
              .order("isrc", { ascending: true }).order("valid_from", { ascending: true })
              .range(from, to)))).then((parts) => parts.flat())
              .then((rows) => ({ data: rows, error: null }))
          : { data: [] as CompCatalogContext["activeMemberships"] };
      const competitorIsrcs = [
        ...new Set(
          ((activeMemberships ?? []) as Array<{ isrc: string }>).map((r) => r.isrc).filter(Boolean),
        ),
      ];
      const { data: recentTracks } = competitorIsrcs.length
        ? { data: await (async () => {
            const results = await Promise.all(chunk(competitorIsrcs, 200).map((isrcChunk) => comp
            .from("tracks")
            .select("isrc,name,spotify_artist_ids,spotify_artist_names,spotify_album_image_url,spotify_not_found_since,release_date,last_seen")
            .in("isrc", isrcChunk)
            .not("spotify_artist_ids", "is", null)));
            const failed = results.find((result) => result.error);
            if (failed?.error) throw failed.error;
            return results.flatMap((result) => result.data ?? [])
              .sort((a, b) => String((b as { last_seen?: string }).last_seen ?? "").localeCompare(String((a as { last_seen?: string }).last_seen ?? "")));
          })() }
        : { data: [] as TrackRow[] };
      return {
        data: {
          competitorPlaylistRows,
          latestRunDate,
          hasOnlyOneSnapshot,
          activeMemberships: (activeMemberships ?? []) as CompCatalogContext["activeMemberships"],
          competitorTracks: (recentTracks ?? []) as TrackRow[],
        },
        error: null,
      };
    },
    `catalog-comp-context-v3-${competitorLabelKey ?? "none"}-rb${rollbackDate ?? "live"}-${rangeDays}d`,
    CACHE_TTL_1H,
  );
  if (contextError) throw new Error(`Competitor catalog context unavailable: ${contextError.message}`);
  const competitorPlaylistRows = compContext?.competitorPlaylistRows ?? [];
  const latestRunDate = compContext?.latestRunDate ?? null;
  const hasOnlyOneSnapshot = compContext?.hasOnlyOneSnapshot ?? true;
  const activeMemberships = compContext?.activeMemberships ?? [];
  let competitorTracks = compContext?.competitorTracks ?? [];
  const competitorPlaylistMetaByKey = new Map(competitorPlaylistRows.map((p) => [p.playlist_key, p]));

  if (requestedIsrc) {
    const requestedTrackInScope = competitorTracks.find((track) => track.isrc === requestedIsrc) ?? null;
    let resolvedTrack = requestedTrackInScope;
    let resolvedTrackIsActiveInScope = Boolean(
      requestedTrackInScope || activeMemberships.some((membership) => membership.isrc === requestedIsrc),
    );

    if (!resolvedTrack) {
      const { data: trackRow, error: trackError } = await cachedQuery(
        async () =>
          await comp
            .from("tracks")
            .select("isrc,name,spotify_artist_ids,spotify_artist_names,spotify_album_image_url,spotify_not_found_since,release_date")
            .eq("isrc", requestedIsrc)
            .maybeSingle(),
        `catalog-comp-requested-track-v1-${requestedIsrc}`,
        CACHE_TTL_1H,
      );
      if (trackError) {
        logError("Error resolving requested competitor track", trackError);
        return (
          <Alert variant="error" title="Error resolving track">
            {trackError.message}
          </Alert>
        );
      }
      resolvedTrack = (trackRow ?? null) as TrackRow | null;
    }

    if (
      resolvedTrack &&
      !resolvedTrackIsActiveInScope &&
      latestRunDate &&
      competitorPlaylistRows.length > 0
    ) {
      const playlistKeys = competitorPlaylistRows.map((playlist) => playlist.playlist_key);
      const { data: activeMembership, error: membershipError } = await cachedQuery(
        async () => {
          for (const keys of chunk(playlistKeys, 200)) {
            const result = await comp.from("playlist_memberships").select("isrc").eq("isrc", requestedIsrc)
              .in("playlist_key", keys).lte("valid_from", latestRunDate)
              .or(`valid_to.is.null,valid_to.gte.${latestRunDate}`).limit(1).maybeSingle();
            if (result.error || result.data) return result;
          }
          return { data: null, error: null };
        },
        `catalog-comp-requested-track-active-v2-${competitorLabelKey ?? "none"}-${requestedIsrc}-${latestRunDate}`,
        CACHE_TTL_1H,
      );
      if (membershipError) {
        logError("Error resolving requested competitor track membership", membershipError);
        return (
          <Alert variant="error" title="Error resolving track availability">
            {membershipError.message}
          </Alert>
        );
      }
      resolvedTrackIsActiveInScope = Boolean(activeMembership);
    }

    const selection = resolveCatalogTrackSelection({
      requestedArtistId: artistId,
      requestedIsrc,
      artistTracks: artistId
        ? competitorTracks.filter((track) =>
            (track.spotify_artist_ids ?? []).includes(artistId),
          )
        : [],
      resolvedTrack,
      resolvedTrackIsActiveInScope,
    });

    if (selection.kind === "redirect") {
      redirect(catalogSelectionHref(sp, selection.artistId, selection.isrc));
    }
    if (selection.kind === "unavailable") {
      return (
        <CatalogTrackUnavailable
          datasetMode="competitor"
          isrc={requestedIsrc}
          reason={selection.reason}
          spotifyNotFoundSince={resolvedTrack?.spotify_not_found_since}
          albumImageUrl={resolvedTrack?.spotify_album_image_url}
        />
      );
    }
    if (selection.shouldInject) {
      competitorTracks = [selection.track, ...competitorTracks];
    }
  }

  const artists = deriveArtists(competitorTracks);
  const effectiveArtistId = artistId || artists[0]?.id || "";
  if (
    artistId &&
    !artists.some((artist) => artist.id === artistId)
  ) {
    return (
      <CatalogArtistUnavailable
        datasetMode="competitor"
        artistId={artistId}
        fallbackHref={artists[0]?.id ? `/catalog?artist_id=${encodeURIComponent(artists[0].id)}` : null}
      />
    );
  }
  const artistTracks = competitorTracks.filter((t) => (t.spotify_artist_ids ?? []).includes(effectiveArtistId));
  const selectedIsrc = defaultCatalogIsrc(requestedIsrc || null, artistTracks, "competitor");
  const { startRunDate, endRunDate: chartEndRunDate } = catalogRunBounds(latestRunDate, rangeDays, sp.start, sp.end);
  const maPaddedStartRunDate = startRunDate ? addDays(startRunDate, -MA7_LOOKBACK_DAYS) : null;
  const artistIsrcs = artistTracks.map((t) => t.isrc);
  const compArtistCacheKey = `catalog-comp-artist-v3-${competitorLabelKey ?? "none"}-${effectiveArtistId}-${startRunDate ?? "none"}-${chartEndRunDate ?? "none"}-ov${competitorOverrideVersion}`;
  const [{ data: artistSeriesRaw, error: artistSeriesError }, { data: todayRowsRaw, error: todayError }, { data: prevRowsRaw, error: prevError }] = await Promise.all([
    latestRunDate && maPaddedStartRunDate && artistIsrcs.length
      ? cachedQuery(
          async () =>
            await fetchCompetitorArtistSeries(comp as unknown as SupabaseClient, {
              labelKey: competitorLabelKey!,
              artistId: effectiveArtistId,
              startDate: maPaddedStartRunDate,
              endDate: chartEndRunDate!,
            }),
          `${compArtistCacheKey}-series`,
          CACHE_TTL_1H,
        )
      : Promise.resolve({ data: [], error: null }),
    latestRunDate && artistIsrcs.length
      ? cachedQuery(
          async () => fetchCompetitorTrackDay(comp as unknown as SupabaseClient, artistIsrcs, chartEndRunDate!),
          `${compArtistCacheKey}-today`,
          CACHE_TTL_1H,
        )
      : Promise.resolve({ data: [], error: null }),
    latestRunDate && artistIsrcs.length
      ? cachedQuery(
          async () => fetchCompetitorTrackDay(comp as unknown as SupabaseClient, artistIsrcs, addDays(chartEndRunDate!, -1)),
          `${compArtistCacheKey}-prev`,
          CACHE_TTL_1H,
        )
      : Promise.resolve({ data: [], error: null }),
  ]);
  const readError = artistSeriesError ?? todayError ?? prevError;
  if (readError) throw new Error(`Competitor catalog data unavailable: ${readError.message}`);
  const seriesRows = artistSeriesRaw ?? [];
  const todayByIsrc = new Map((todayRowsRaw ?? []).map((r) => [r.isrc, r.streams_cumulative]));
  const prevByIsrc = new Map((prevRowsRaw ?? []).map((r) => [r.isrc, r.streams_cumulative]));
  const topRows = artistTracks.map((t) => ({
    isrc: t.isrc,
    name: t.name,
    artistNames: t.spotify_artist_names,
    artistIds: t.spotify_artist_ids,
    releaseDate: t.release_date,
    albumImageUrl: t.spotify_album_image_url,
    spotifyNotFoundSince: t.spotify_not_found_since ?? null,
    total: todayByIsrc.has(t.isrc) ? todayByIsrc.get(t.isrc)! : null,
    daily:
      todayByIsrc.get(t.isrc) != null && prevByIsrc.get(t.isrc) != null &&
      Number.isFinite(todayByIsrc.get(t.isrc)) && Number.isFinite(prevByIsrc.get(t.isrc))
        ? todayByIsrc.get(t.isrc)! - prevByIsrc.get(t.isrc)!
        : null,
  }));
  const topTotalRows = [...topRows].sort((a, b) => Number(b.total ?? -Infinity) - Number(a.total ?? -Infinity));
  const topDailyRows = [...topRows].sort((a, b) => Number(b.daily ?? -Infinity) - Number(a.daily ?? -Infinity));
  const cumSeriesAscRunFull = ((seriesRows ?? []) as CatalogArtistSeriesRow[])
    .filter((r) => r.streams_cumulative != null && Number.isFinite(r.streams_cumulative))
    .map((r) => ({ date: r.date, value: r.streams_cumulative! }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const cumSeriesAscRun = startRunDate ? cumSeriesAscRunFull.filter((p) => p.date >= startRunDate && p.date <= (chartEndRunDate ?? p.date)) : cumSeriesAscRunFull;
  const dailyArtistAscRunFull = dailyFromCumulativeAsc(cumSeriesAscRunFull);
  const dailyArtistDesc = computeDailyRollingAvg7([...dailyArtistAscRunFull].reverse())
    .filter((p) => (!startRunDate || p.date >= startRunDate) && (!chartEndRunDate || p.date <= chartEndRunDate));
  const trackSeriesResult =
    selectedIsrc && latestRunDate && maPaddedStartRunDate
      ? await cachedQuery(
            async () => ({ data: await fetchCompleteCatalogPages<{ date: string; streams_cumulative: number | null }>((from, to) => comp
                .from("track_daily_streams_effective_public")
                .select("date,streams_cumulative", { count: "exact" })
                .eq("isrc", selectedIsrc)
                .gte("date", maPaddedStartRunDate)
                .lte("date", chartEndRunDate!)
                .order("date", { ascending: false }).range(from, to)), error: null }),
            `catalog-comp-track-series-v3-${selectedIsrc}-${maPaddedStartRunDate}-${chartEndRunDate}-ov${competitorOverrideVersion}`,
            CACHE_TTL_1H,
          )
      : { data: [], error: null };
  if (trackSeriesResult.error) throw new Error(`Competitor track history unavailable: ${trackSeriesResult.error.message}`);
  const trackCumDesc = (trackSeriesResult.data ?? [])
    .filter((r) => r.date <= (chartEndRunDate ?? r.date))
    .filter((r) => r.streams_cumulative != null && Number.isFinite(r.streams_cumulative))
    .map((r) => ({ date: r.date, value: r.streams_cumulative! }));
  const trackDailyAsc = dailyFromCumulativeAsc([...trackCumDesc].reverse());
  const trackDailyWithMaDesc = computeDailyRollingAvg7([...trackDailyAsc].reverse());
  const artistName = artists.find((a) => a.id === effectiveArtistId)?.name ?? effectiveArtistId;
  const selectedTrackRow = artistTracks.find((t) => t.isrc === selectedIsrc) ?? null;
  const selectedTrackPlaylistMemberships =
    selectedIsrc && latestRunDate
      ? ((activeMemberships ?? []) as Array<{ isrc: string; playlist_key: string; valid_from: string }>)
          .filter((m) => m.isrc === selectedIsrc)
          .map((m) => {
            const meta = competitorPlaylistMetaByKey.get(m.playlist_key) ?? null;
            return {
              playlistKey: m.playlist_key,
              playlistName: meta?.display_name ?? m.playlist_key,
              playlistType: "Competitor",
              displayOrder: meta?.display_order ?? null,
              addedRunDate: m.valid_from,
              removedRunDate: null,
              spotifyPlaylistId: meta?.spotify_playlist_id ?? null,
              spotifyPlaylistImageUrl: meta?.spotify_playlist_image_url ?? null,
              isCatalog: false,
            };
          })
      : [];
  return (
    <div className="space-y-4">
      <CatalogPageClient
        mode="competitor"
        membershipView="current"
        competitorLabelKey={competitorLabelKey}
        hasOnlyOneSnapshot={hasOnlyOneSnapshot}
        latestCum={cumSeriesAscRun.find((point) => point.date === chartEndRunDate)?.value ?? null}
        latestDate={chartEndRunDate}
        latestDataDate={chartEndRunDate ? dataDateFromRunDate(chartEndRunDate) : null}
        rangeDays={rangeDays}
        cumSeriesAsc={cumSeriesAscRun}
        dailyArtistDesc={dailyArtistDesc}
        artist24h={exactDayValue(dailyArtistDesc, chartEndRunDate)}
        artist7d={sumLastNDays(dailyArtistDesc, 7)}
        artist28d={sumLastNDays(dailyArtistDesc, 28)}
        artist30d={sumLastNDays(dailyArtistDesc, 30)}
        trackCount={artistTracks.length}
        artists={artists.map((a) => ({ ...a, imageUrl: null }))}
        artistId={effectiveArtistId}
        tracks={artistTracks.map((t) => ({ isrc: t.isrc, name: catalogTrackLabel({ ...t, artistNames: t.spotify_artist_names }), albumImageUrl: t.spotify_album_image_url ?? null, spotifyNotFoundSince: t.spotify_not_found_since ?? null }))}
        isrc={selectedIsrc}
        artistName={artistName}
        artistImageUrl={null}
        topByCumulative={topTotalRows}
        topByDaily={topDailyRows}
        selectedTrack={
          selectedTrackRow
            ? {
                name: selectedTrackRow.name,
                albumImageUrl: selectedTrackRow.spotify_album_image_url ?? null,
                spotifyNotFoundSince: selectedTrackRow.spotify_not_found_since ?? null,
                spotifyTrackId: null,
                artistNames: selectedTrackRow.spotify_artist_names ?? null,
                artistIds: selectedTrackRow.spotify_artist_ids ?? null,
                releaseDate: selectedTrackRow.release_date ?? null,
              }
            : null
        }
        trackCumDesc={trackCumDesc}
        trackDailyWithMaDesc={trackDailyWithMaDesc}
        trackOverrideAnnotations={[]}
        artistOverrideAnnotations={[]}
        track24h={exactDayValue(trackDailyWithMaDesc, chartEndRunDate)}
        track7d={sumLastNDays(trackDailyWithMaDesc, 7)}
        track28d={sumLastNDays(trackDailyWithMaDesc, 28)}
        track30d={sumLastNDays(trackDailyWithMaDesc, 30)}
        selectedTrackPlaylistMemberships={selectedTrackPlaylistMemberships}
      />
    </div>
  );
}
