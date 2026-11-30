"use client";
import { DailyRangeToggle, useDailyRange } from "@/components/charts/DailyRangeControls";

import { useSyncCatalogSelection } from "./useSyncCatalogSelection";
import { Fragment } from "react";
import { useMemo, useState, useEffect, useCallback, useRef } from "react";
import Link from "@/components/shell/RouteLink";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useNavigationRouter as useRouter } from "@/components/shell/useNavigationRouter";
import { ExternalLink, Download, List, ChevronRight, User, Loader2 } from "lucide-react";
import { formatDateISO, formatDateOrdinalDMonYYYY, formatDisplayDate, formatInt, formatUsd } from "@/lib/format";
import { GlassTable, TableCell, TableRow, EmptyState } from "@/components/ui/GlassTable";
import { Combobox } from "@/components/ui/Combobox";
import { SilentSortHeader } from "@/components/ui/SilentSortHeader";
import { getChartColor, getStreamSeriesColor, useThemeColors } from "@/components/charts/useThemeColors";
import { catalogDirection, catalogTrackLabel } from "./catalogDirection";
import { AnimatedCounter } from "@/components/ui/AnimatedCounter";
import { CatalogMetricsClient } from "./CatalogMetricsClient";
import { Skeleton } from "@/components/ui/Skeleton";
import { ChartCsvDownloadButton } from "@/components/charts/ChartCsvDownloadButton";
import { downloadCsv, slugifyForFilename, todayIsoDate } from "@/lib/csv";
import { dataDateFromRunDate } from "@/lib/sotDates";
import { ArtistLinks } from "@/components/ui/ArtistLinks";
import { PageHeader } from "@/components/shell/PageHeader";
import { DocumentTitle } from "@/components/shell/DocumentTitle";
import { hrefWithPatchedSearchParams } from "@/lib/searchParams";
import { FilterBar } from "@/components/ui/FilterBar";
import { IconButton } from "@/components/ui/Button";
import { usePayoutRate } from "@/components/payout/PayoutRateContext";
import { useMetric } from "@/components/metrics/MetricContext";
import { CopyableIsrc } from "@/components/ui/CopyableIsrc";
import { SpotifyMarketsBadge } from "@/components/spotify/SpotifyMarketsBadge";
import { SpotifyTerritoryCard } from "@/components/spotify/SpotifyTerritoryCard";
import type { SpotifyTrackMarkets } from "@/lib/health/spotifyMarketTypes";
import { SpotifyNotFoundBadge } from "@/components/ui/SpotifyNotFoundBadge";
import { PreviewableArtwork } from "@/components/ui/PreviewableArtwork";
import { RememberTrackSelection } from "@/components/dashboard/RememberTrackSelection";
import { lastCatalogTrackIsrcStorageKey, writeDatasetSelectionStorage } from "@/lib/datasetSelectionStorage";
import { GranularitySelect, RangeSelect, handleGranularityWithRangeRestore, granularityLabel } from "@/components/ui/GranularitySelect";
import type { Granularity } from "@/components/ui/GranularitySelect";
import { DateRangePicker, type DateRangePickerHandle } from "@/components/ui/DateRangePicker";
import { aggregateCumulativeSeries, aggregateDailySeries } from "@/lib/granularity";
import { useSharedGranularity } from "@/lib/useSharedGranularity";
import { useLongPress } from "@/components/charts/useLongPress";
import type { TrackSeriesPoint, TrackDailyPoint, SelectedTrack, TrackPlaylistMembership, TopTrack, ChartDataPoint, DailyDataPoint, ArtistOption, TrackOption } from "./catalogTypes";
import type { TrackTakedown } from "./catalogPageUtils";
import { Alert } from "@/components/ui/Alert";
import { sortTopTracks, toggleSort, type SortState } from "./catalogUtils";
import { CATALOG_ALL_HISTORY_DAYS } from "./catalogPageUtils";
import { buildDailyExportRows, rangeDaysNeededFor, type ViewWindow } from "@/components/charts/aggregateSeries";
import { useChartViewport } from "@/components/charts/useChartViewport";
import type { OlderArtistHistoryTarget } from "./useOlderArtistHistory";
import { ChartStartDateOverride } from "@/components/charts/ChartStartDateContext";
import { chartClipOverrideIso } from "@/components/charts/chartClip";
import { FreshnessLabel } from "@/components/ui/DataStates";

const DailyStreamsChart = dynamic(
  () => import("@/components/charts/DailyStreamsChart").then((mod) => mod.DailyStreamsChart),
  { loading: () => <Skeleton className="h-[220px] w-full" /> },
);
const DailyStreamsWithMAChart = dynamic(
  () => import("@/components/charts/DailyStreamsWithMAChart").then((mod) => mod.DailyStreamsWithMAChart),
  { loading: () => <Skeleton className="h-[220px] w-full" /> },
);

export function CatalogPageClient(props: {
  mode?: "own" | "competitor";
  competitorLabelKey?: string | null;
  hasOnlyOneSnapshot?: boolean;
  latestCum: number | null;
  latestDate: string | null;
  latestDataDate?: string | null;
  rangeDays: number;
  cumSeriesAsc: ChartDataPoint[];
  /** Artist All history: the older part is fetched after the recent year renders. */
  olderArtistHistory?: OlderArtistHistoryTarget | null;
  dailyArtistDesc: DailyDataPoint[];
  artist24h: number | null;
  artist7d: number;
  artist28d: number;
  artist30d: number;
  trackCount: number | null;
  recentArtists?: boolean;
  trackChoicesCapped?: boolean;
  membershipView?: "current" | "history";
  artistOverrideAnnotations: Array<{ date: string; note: string; title?: string; imageUrl?: string | null }>;
  artists: ArtistOption[];
  artistId: string;
  /** Own catalog: the selected track has no Spotify artist, so only track panels render. */
  trackOnly?: boolean;
  tracks: TrackOption[];
  isrc: string | null;
  artistName: string;
  artistImageUrl: string | null;
  topByCumulative: TopTrack[];
  topByDaily: TopTrack[];
  selectedTrack: SelectedTrack | null;
  trackCumDesc: TrackSeriesPoint[];
  trackDailyWithMaDesc: TrackDailyPoint[];
  trackOverrideAnnotations: Array<{ date: string; note: string }>;
  track24h: number;
  track7d: number;
  track28d: number;
  track30d: number;
  selectedTrackPlaylistMemberships: TrackPlaylistMembership[];
  /** Own catalog only: daily Spotify territory availability summary (and recent changes) for the selected track. */
  selectedTrackMarkets?: SpotifyTrackMarkets | null;
}) {
  useSyncCatalogSelection(props.artistId, props.isrc, props.mode ?? "own", props.competitorLabelKey, props.artists);
  const mode = props.mode ?? "own";
  const isCompetitorMode = mode === "competitor";
  const { metric } = useMetric();
  const colors = useThemeColors();
  const currentMemberships = props.membershipView === "current";
  const trackDailyRange = useDailyRange("sb:chart-range:catalog-track-daily-streams");
  const [isArtistExpanded, setIsArtistExpanded] = useState(true);
  const [configPending, setConfigPending] = useState(false);
  const router = useRouter();
  const sp = useSearchParams();
  const { streamPayoutPerStreamUsd } = usePayoutRate();
  const pageTitle = props.selectedTrack?.name ?? props.artistName ?? "Catalog";
  const [granularity, setGranularityRaw] = useSharedGranularity("sb:catalog:granularity");
  const datePickerRef = useRef<DateRangePickerHandle>(null);
  const hasCustomRange = Boolean(sp?.get("start") && sp?.get("end"));
  const pushRange = useCallback(
    (range: number) => router.push(hrefWithPatchedSearchParams(sp, { range: String(range), start: null, end: null })),
    [router, sp],
  );
  // Zoom / adaptive granularity is an own-catalog feature; competitor mode keeps its existing charts.
  const adaptiveCharts = mode === "own";
  const trackTotalView = useChartViewport("catalog-track-total");
  const trackDailyView = useChartViewport("catalog-track-daily");
  const chartRootLabel = "Loaded history";
  // "Go to date" before the loaded data: widen the URL range so the server loads it (always past 365 days so the
  // global chart start date no longer clips it).
  const handleNeedMoreData = useCallback(
    (dateIso: string): boolean => {
      if (!props.latestDataDate) return false;
      const range = Math.max(366, rangeDaysNeededFor(props.latestDataDate, dateIso, CATALOG_ALL_HISTORY_DAYS));
      // Already loaded this far back (the chart simply has no earlier data): nothing more to request.
      if (props.rangeDays >= range) return false;
      pushRange(range);
      return true;
    },
    [props.latestDataDate, props.rangeDays, pushRange],
  );
  const handleGranularityChange = useCallback(
    (g: Granularity) =>
      handleGranularityWithRangeRestore(g, props.rangeDays, "catalog", setGranularityRaw, pushRange),
    [props.rangeDays, setGranularityRaw, pushRange],
  );

  useEffect(() => {
    router.prefetch("/catalog/config");
  }, [router]);

  useEffect(() => {
    if (props.isrc) {
      writeDatasetSelectionStorage(lastCatalogTrackIsrcStorageKey(mode), props.isrc);
    }
  }, [mode, props.isrc]);

  // Pre-compute track chart series data. This is O(n) over the time series length
  // (which grows daily), so memoize to avoid re-running on unrelated state changes.
  const trackChartData = useMemo(() => {
    if (!props.isrc) return null;
    // For track panels, "Tracks" metric doesn't apply (always 1 track), so treat as streams.
    const trackMode: "revenue" | "streams" = metric === "revenue" ? "revenue" : "streams";
    const valueFormat = trackMode === "revenue" ? ("usd" as const) : ("int" as const);
    const yTickFormat = trackMode === "revenue" ? ("usd_compact" as const) : ("k" as const);

    const cumSeriesRaw = trackMode === "revenue"
      ? props.trackCumDesc.map((p) => ({ date: dataDateFromRunDate(p.date), value: p.value * streamPayoutPerStreamUsd }))
      : props.trackCumDesc.map((p) => ({ date: dataDateFromRunDate(p.date), value: p.value }));
    const cumSeries = aggregateCumulativeSeries(cumSeriesRaw, granularity);

    const dailySeriesRaw = trackMode === "revenue"
      ? props.trackDailyWithMaDesc.map((p) => ({
          date: dataDateFromRunDate(p.date),
          daily: p.daily == null ? null : p.daily * streamPayoutPerStreamUsd,
          ma7: p.ma7 == null ? p.ma7 : p.ma7 * streamPayoutPerStreamUsd,
        }))
      : props.trackDailyWithMaDesc.map((p) => ({
          date: dataDateFromRunDate(p.date),
          daily: p.daily,
          ma7: p.ma7,
        }));
    const dailySeries = granularity === "daily"
      ? dailySeriesRaw
      : aggregateDailySeries(dailySeriesRaw, granularity);

    const trackOverrideAnnotations =
      trackMode === "revenue"
        ? props.trackOverrideAnnotations.map((a) => ({
            ...a,
            note: `${a.note} (applies to revenue via payout model)`,
          }))
        : props.trackOverrideAnnotations;

    const glTrack = granularityLabel(granularity).toLowerCase();
    const trackChartColor = trackMode === "revenue" ? getChartColor("revenue", colors) : getStreamSeriesColor(colors, { datasetMode: mode });

    return {
      trackMode,
      valueFormat,
      yTickFormat,
      cumSeries,
      dailySeries,
      cumSeriesRaw,
      dailySeriesRaw,
      trackOverrideAnnotations,
      cumulativeTitle: trackMode === "revenue" ? "Track total revenue" : "Track total streams",
      dailyTitle: trackMode === "revenue" ? `Track ${glTrack} revenue` : `Track ${glTrack} streams`,
      dailyLabel: trackMode === "revenue" ? `${granularityLabel(granularity)} revenue` : `${granularityLabel(granularity)} streams`,
      totalLabel: trackMode === "revenue" ? "Total revenue" : "Total streams",
      trackChartColor,
    };
  }, [props.isrc, props.trackCumDesc, props.trackDailyWithMaDesc, metric, granularity, streamPayoutPerStreamUsd, props.trackOverrideAnnotations, colors, mode]);

  // CSV exports the visible range at daily resolution (date, total, daily, archived) whatever the chart granularity.
  const trackExportRows = (window: ViewWindow | null) =>
    trackChartData
      ? buildDailyExportRows({
          dailyRows: trackChartData.dailySeriesRaw,
          dailyKey: "daily",
          totalRows: trackChartData.cumSeriesRaw,
          totalKey: "value",
          window,
        })
      : [];

  // Top-track tables only make sense for streams/revenue; treat "tracks" as streams.
  const topTracksMode: "streams" | "revenue" = metric === "revenue" ? "revenue" : "streams";
  const topTracksNumberStyle = { color: "var(--sb-text)" };
  const concentrationDividerChrome = isCompetitorMode && topTracksMode === "streams"
    ? colors.accent : getChartColor(topTracksMode, colors);


  const [topTotalSort, setTopTotalSort] = useState<SortState>(null);
  const [topDailySort, setTopDailySort] = useState<SortState>(null);


  const topByCumulativeSorted = useMemo(
    () => sortTopTracks(props.topByCumulative, topTotalSort, "total"),
    [props.topByCumulative, topTotalSort],
  );
  const topByDailySorted = useMemo(
    () => sortTopTracks(props.topByDaily, topDailySort, "daily"),
    [props.topByDaily, topDailySort],
  );

  // Concentration analysis — N tracks = 50% of streams
  const concentrationTotal = useMemo(() => {
    const sorted = [...props.topByCumulative].sort((a, b) => (b.total ?? 0) - (a.total ?? 0));
    const grandTotal = sorted.reduce((s, t) => s + (t.total ?? 0), 0);
    if (!grandTotal) return { grandTotal: 0, nThreshold: 0, pctByIsrc: new Map<string, number>(), thresholdIsrc: null as string | null };
    let cum = 0;
    let nThreshold = 0;
    let thresholdIsrc: string | null = null;
    const pctByIsrc = new Map<string, number>();
    for (const t of sorted) {
      const pct = ((t.total ?? 0) / grandTotal) * 100;
      pctByIsrc.set(t.isrc, pct);
      cum += pct;
      nThreshold++;
      if (cum >= 50 && !thresholdIsrc) thresholdIsrc = t.isrc;
    }
    return { grandTotal, nThreshold, pctByIsrc, thresholdIsrc };
  }, [props.topByCumulative]);

  const concentrationDaily = useMemo(() => {
    const sorted = [...props.topByDaily].sort((a, b) => (b.daily ?? 0) - (a.daily ?? 0));
    const grandTotal = sorted.reduce((s, t) => s + (t.daily ?? 0), 0);
    if (!grandTotal) return { grandTotal: 0, nThreshold: 0, pctByIsrc: new Map<string, number>(), thresholdIsrc: null as string | null };
    let cum = 0;
    let nThreshold = 0;
    let thresholdIsrc: string | null = null;
    const pctByIsrc = new Map<string, number>();
    for (const t of sorted) {
      const pct = ((t.daily ?? 0) / grandTotal) * 100;
      pctByIsrc.set(t.isrc, pct);
      cum += pct;
      nThreshold++;
      if (cum >= 50 && !thresholdIsrc) thresholdIsrc = t.isrc;
    }
    return { grandTotal, nThreshold, pctByIsrc, thresholdIsrc };
  }, [props.topByDaily]);

  // Memoize Combobox options so inline `.map()` calls don't produce new array
  // references on every render, which would invalidate the Combobox's internal
  // filtered useMemo even when the underlying data hasn't changed.
  const artistComboboxOptions = useMemo(
    () => props.artists.map((a) => ({ value: a.id, label: a.name, imageUrl: a.imageUrl })),
    [props.artists],
  );
  const trackComboboxOptions = useMemo(
    () => props.tracks.map((t) => ({ value: t.isrc, label: t.name, imageUrl: t.albumImageUrl })),
    [props.tracks],
  );

  // Pre-compute per-row hrefs for the top-track tables so hrefWithPatchedSearchParams
  // (which parses/serializes URL params) isn't called for every row on every render.
  const topCumulativeHrefs = useMemo(
    () => new Map(topByCumulativeSorted.map((t) => [t.isrc, hrefWithPatchedSearchParams(sp, { isrc: t.isrc })])),
    [topByCumulativeSorted, sp],
  );
  const topDailyHrefs = useMemo(
    () => new Map(topByDailySorted.map((t) => [t.isrc, hrefWithPatchedSearchParams(sp, { isrc: t.isrc })])),
    [topByDailySorted, sp],
  );

  // Distro/ISRC column toggle (default: show distro)
  const [showIsrcInDistroCol, setShowIsrcInDistroCol] = useState(false);

  // On mobile, ISRC column is hidden and the Release column toggles
  // between Release date and ISRC via long press.
  const [showIsrcOnMobile, setShowIsrcOnMobile] = useState(false);
  const lpFiredRef = useRef(false);

  const toggleIsrcRelease = useCallback(() => {
    setShowIsrcOnMobile((prev) => !prev);
    lpFiredRef.current = true;
  }, []);

  const {
    onPointerDown: releaseLpDown,
    onPointerMove: releaseLpMove,
    onPointerUp: releaseLpUp,
    onPointerCancel: releaseLpCancel,
  } = useLongPress({ onLongPress: toggleIsrcRelease });

  function downloadTopTracksAsCsv(data: TopTrack[], filename: string, isDaily: boolean, pctByIsrc: Map<string, number>) {
    const isRevMode = topTracksMode === "revenue";
    const valueLabel = isRevMode
      ? (isDaily ? "daily_revenue_usd" : "total_revenue_usd")
      : (isDaily ? "daily_streams" : "total_streams");
    downloadCsv({
      filename,
      rows: data.map((t) => {
        const raw = isDaily ? t.daily : t.total;
        return {
          track: t.name ?? t.isrc,
          isrc: t.isrc,
          artists: (t.artistNames ?? []).join(", "),
          release_date: t.releaseDate ?? "",
          ...(isCompetitorMode ? {} : { distro_playlist: t.distroPlaylistName ?? "" }),
          [valueLabel]: raw == null ? null : isRevMode ? Number(raw) * streamPayoutPerStreamUsd : raw,
          share_pct: pctByIsrc.get(t.isrc)?.toFixed(2) ?? "",
        };
      }) as Array<Record<string, unknown>>,
      headers: isCompetitorMode
        ? ["track", "isrc", "artists", "release_date", valueLabel, "share_pct"]
        : ["track", "isrc", "artists", "release_date", "distro_playlist", valueLabel, "share_pct"],
      sortForExport: false,
    });
  }

  return (
    <ChartStartDateOverride iso={mode === "own" ? chartClipOverrideIso({ rangeDays: props.rangeDays }) : null}>
      <DocumentTitle title={pageTitle} />
      <RememberTrackSelection datasetMode={mode} artistId={props.artistId} hasTrack={!!props.isrc} />
      <PageHeader
        title="Catalog"
        subtitle={
          props.latestDate ? (
            <FreshnessLabel date={dataDateFromRunDate(props.latestDate)} />
          ) : (
            "No ingestion date found yet."
          )
        }
        actions={
          <>
            {granularity === "daily" && (
              <>
                <RangeSelect
                  value={props.rangeDays}
                  onChange={pushRange}
                  onCustom={() => datePickerRef.current?.open()}
                  customActive={hasCustomRange}
                  customStart={sp?.get("start") ?? null}
                  customEnd={sp?.get("end") ?? null}
                  {...(mode === "own" ? { archiveRangeDays: CATALOG_ALL_HISTORY_DAYS, archiveRangeLabel: "All history" } : {})}
                />
                <DateRangePicker ref={datePickerRef} latestDate={props.latestDataDate ?? null} currentRangeDays={props.rangeDays} headless maxRangeDays={mode === "own" ? CATALOG_ALL_HISTORY_DAYS : 365} />
              </>
            )}
            <GranularitySelect value={granularity} onChange={handleGranularityChange} />
            <IconButton
              variant="secondary"
              aria-label="Catalog config"
              title={configPending ? "Opening catalog config" : "Catalog config"}
              asChild
            >
              <Link
                href="/catalog/config"
                prefetch
                className="grid place-items-center"
                onClick={() => setConfigPending(true)}
              >
                {configPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" style={{ color: "var(--sb-text)" }} />
                ) : (
                  <List className="h-4 w-4" style={{ color: "var(--sb-text)" }} />
                )}
              </Link>
            </IconButton>
          </>
        }
      />
      {props.hasOnlyOneSnapshot ? (
        <div className="sb-card px-4 py-3 text-sm" style={{ color: "var(--sb-muted)" }}>
          Competitor tracking only has one daily snapshot so far. Artist and track totals are ready; daily deltas will become useful after the next export lands.
        </div>
      ) : null}

      <FilterBar
        left={
          <div className="flex items-center gap-2">
            {!props.trackOnly && (
            <IconButton
              aria-label={isArtistExpanded ? "Collapse artist info" : "Expand artist info"}
              title={isArtistExpanded ? "Collapse artist info" : "Expand artist info"}
              variant="ghost"
              className="rounded"
              onClick={() => setIsArtistExpanded(!isArtistExpanded)}
            >
              <ChevronRight
                className={`h-3.5 w-3.5 transition-transform duration-200 ${isArtistExpanded ? "rotate-90" : ""}`}
              />
            </IconButton>
            )}
            <div className="flex-1 min-w-0">
              <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="flex min-w-0 items-center gap-2">
                    <div className="text-xs font-medium">{props.recentArtists ? "Recent artists" : "Artist"}</div>
                    <div className="sb-ring rounded-xl bg-black/10 px-2.5 py-1.5 dark:bg-white/10 min-w-0 sm:min-w-[280px] w-full max-w-[400px]">
                      <Combobox
                        ariaLabel="Select artist"
                        value={props.artistId}
                        options={artistComboboxOptions}
                        placeholder="Type an artist…"
                        onChange={(id) => {
                          router.push(hrefWithPatchedSearchParams(sp, { artist_id: id, isrc: null }));
                        }}
                      />
                    </div>
                  </div>

                  <div className="flex min-w-0 items-center gap-2">
                    <div className="text-xs font-medium">Track{props.trackChoicesCapped ? ` (${props.tracks.length} loaded)` : ""}</div>
                    <div className="sb-ring rounded-xl bg-black/10 px-2.5 py-1.5 dark:bg-white/10 min-w-0 sm:min-w-[280px] w-full max-w-[400px]">
                      <Combobox
                        ariaLabel="Select track"
                        value={props.isrc ?? null}
                        options={trackComboboxOptions}
                        placeholder="Type a track…"
                        onChange={(isrc) => {
                          router.push(hrefWithPatchedSearchParams(sp, { isrc: isrc || null }));
                        }}
                        imageShape="square"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        }
      />

      {props.trackOnly ? (
        <div className="sb-card px-4 py-3 text-sm" style={{ color: "var(--sb-muted)" }}>
          No artist on record for this track (Spotify never matched its ISRC), so artist totals and the
          artist&apos;s other tracks are not shown. The track&apos;s own streams are below.
        </div>
      ) : (
      <div
        className={`transition-all duration-300 ease-in-out ${
          isArtistExpanded
            ? "overflow-visible max-h-[5000px] opacity-100"
            : "overflow-hidden max-h-0 opacity-0"
        }`}
      >
        <div className="space-y-4 pt-2">
          <div className="flex items-center gap-4">
            {props.artistImageUrl ? (
              <PreviewableArtwork
                src={props.artistImageUrl}
                alt={props.artistName}
                width={64}
                height={64}
                className="h-16 w-16 rounded-full object-cover sb-ring"
              />
            ) : (
              <div className="h-16 w-16 rounded-full sb-ring bg-white/60 flex items-center justify-center">
                <User className="h-8 w-8 opacity-40" />
              </div>
            )}
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-display text-2xl font-semibold tracking-tight">
                  {props.artistName}
                </h1>
                <Link
                  href={`https://open.spotify.com/artist/${props.artistId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center rounded-full p-1.5 transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                  title="Open on Spotify"
                  style={{ color: "var(--sb-muted)" }}
                >
                  <ExternalLink className="h-4 w-4" />
                </Link>
              </div>
              <div className="mt-1 text-xs" style={{ color: "var(--sb-muted)" }}>
                {props.trackCount == null ? "\u2014" : formatInt(props.trackCount)} {props.trackCount === 1 ? "current track" : "current tracks"}
              </div>
            </div>
          </div>

          <CatalogMetricsClient
            latestCum={props.latestCum}
            latestDate={props.latestDate}
            rangeDays={props.rangeDays}
            cumSeriesAsc={props.cumSeriesAsc}
            olderArtistHistory={props.olderArtistHistory}
            dailyArtistDesc={props.dailyArtistDesc}
            artist24h={props.artist24h}
            artist7d={props.artist7d}
            artist28d={props.artist28d}
            artist30d={props.artist30d}
            trackCount={props.trackCount}
            mode={mode}
            overrideAnnotations={props.artistOverrideAnnotations}
            granularity={granularity}
            adaptive={adaptiveCharts}
            onNeedMoreData={handleNeedMoreData}
          />

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <div className="min-w-0 space-y-3">
              <div className="flex items-end justify-between px-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold">Tracks (total)</h2>
                  <IconButton
                    variant="ghost"
                    aria-label="Download tracks as CSV"
                    onClick={() => downloadTopTracksAsCsv(
                      topByCumulativeSorted,
                      `tracks-total-${slugifyForFilename(props.artistName)}-${todayIsoDate()}.csv`,
                      false,
                      concentrationTotal.pctByIsrc
                    )}
                    className="h-7 w-7 pointer-coarse:h-9 pointer-coarse:w-9"
                    title="Download as CSV"
                    style={{ color: "var(--sb-muted)" }}
                  >
                    <Download className="h-3.5 w-3.5" />
                  </IconButton>
                </div>
                <div className="text-[11px] text-right" style={{ color: "var(--sb-muted)" }}>
                  {props.topByCumulative.length} tracks
                  {concentrationTotal.nThreshold > 0 && concentrationTotal.nThreshold < props.topByCumulative.length && (
                    <> · top {concentrationTotal.nThreshold} = 50%</>
                  )}
                </div>
              </div>
              <GlassTable
                headers={[
                  "",
                  {
                    label: (
                      <SilentSortHeader
                        label="TRACK"
                        onClick={() => toggleSort(setTopTotalSort, topTotalSort, "name")}
                      />
                    ),
                  },
                  {
                    label: isCompetitorMode ? (
                      "ISRC"
                    ) : (
                      <button
                        type="button"
                        aria-label="Show ISRC instead of distributor"
                        aria-pressed={showIsrcInDistroCol}
                        onClick={() => setShowIsrcInDistroCol((v) => !v)}
                        className="flex items-center gap-1 uppercase tracking-wider text-[11px] font-medium opacity-60 hover:opacity-100 active:scale-[0.97] motion-reduce:active:scale-100 transition-transform duration-[140ms] focus-visible:ring-2 focus-visible:ring-[var(--sb-accent)]"
                        title={showIsrcInDistroCol ? "Show distro playlist" : "Show ISRC"}
                      >
                        {showIsrcInDistroCol ? "ISRC" : "DISTRO"}
                        <span className="opacity-50 text-[9px]">⇄</span>
                      </button>
                    ),
                    className: "hidden sm:table-cell",
                  },
                  {
                    label: (
                      <div
                        onPointerDown={releaseLpDown}
                        onPointerMove={releaseLpMove}
                        onPointerUp={releaseLpUp}
                        onPointerCancel={releaseLpCancel}
                      >
                        <SilentSortHeader
                          label={
                            <>
                              <span className="sm:hidden">{showIsrcOnMobile ? "ISRC" : "RELEASE"}</span>
                              <span className="hidden sm:inline">RELEASE</span>
                            </>
                          }
                          onClick={() => {
                            if (lpFiredRef.current) { lpFiredRef.current = false; return; }
                            toggleSort(setTopTotalSort, topTotalSort, "release");
                          }}
                        />
                      </div>
                    ),
                  },
                  {
                    label: (
                      <SilentSortHeader
                        align="right"
                        label={topTracksMode === "revenue" ? "TOTAL REVENUE" : "TOTAL STREAMS"}
                        onClick={() => toggleSort(setTopTotalSort, topTotalSort, "total")}
                      />
                    ),
                    align: "right",
                  },
                  { label: "SHARE", align: "right" },
                ]}
                maxBodyHeightClassName="max-h-56"
                bodyClassName="overflow-x-auto"
              >
                {topByCumulativeSorted.map((t) => {
                  const isThreshold = t.isrc === concentrationTotal.thresholdIsrc;
                  const pct = concentrationTotal.pctByIsrc.get(t.isrc);
                  return (
                    <Fragment key={t.isrc}>
                      <TableRow>
                        <TableCell>
                          {t.albumImageUrl ? (
                            <PreviewableArtwork
                              src={t.albumImageUrl}
                              alt="Album cover"
                              width={32}
                              height={32}
                              className="h-8 w-8 rounded-lg object-cover sb-ring"
                            />
                          ) : (
                            <div className="h-8 w-8 rounded-lg sb-ring bg-white/60" />
                          )}
                        </TableCell>
                        <TableCell className="max-w-[28rem]">
                          <div className="min-w-0">
                            <Link
                              href={topCumulativeHrefs.get(t.isrc) ?? "#"}
                              className="block max-w-[28rem] truncate font-medium transition-colors sb-link-hover"
                              title={catalogTrackLabel({ ...t, artistNames: t.artistNames ?? [props.artistName] })}
                            >
                              {catalogTrackLabel({ ...t, artistNames: t.artistNames ?? [props.artistName] })}
                            </Link>
                            <SpotifyNotFoundBadge since={t.spotifyNotFoundSince} imageUrl={t.albumImageUrl} />
                            {t.artistNames?.length ? (
                              <div className="mt-0.5 truncate text-xs" style={{ color: "var(--sb-muted)" }}>
                                <ArtistLinks
                                  artistNames={t.artistNames}
                                  artistIds={t.artistIds}
                                  className="inline"
                                />
                              </div>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="hidden sm:table-cell">
                          {isCompetitorMode || showIsrcInDistroCol ? (
                            <CopyableIsrc
                              isrc={t.isrc}
                              className="font-mono text-xs opacity-40"
                              style={{ color: "var(--sb-muted)" }}
                            />
                          ) : t.distroPlaylistName ? (
                            <div className="flex items-center gap-1.5 min-w-0">
                              {t.distroPlaylistImageUrl ? (
                                <PreviewableArtwork src={t.distroPlaylistImageUrl} alt={t.distroPlaylistName} width={20} height={20} className="h-5 w-5 rounded flex-shrink-0 object-cover" />
                              ) : (
                                <div className="h-5 w-5 rounded flex-shrink-0 bg-orange-400/20" />
                              )}
                              <span className="truncate text-xs" style={{ color: "var(--sb-muted)" }}>{t.distroPlaylistName}</span>
                            </div>
                          ) : (
                            <span className="text-xs opacity-30" style={{ color: "var(--sb-muted)" }}>—</span>
                          )}
                        </TableCell>
                        <TableCell mono className="text-xs" style={{ color: "var(--sb-muted)" }}>
                          {showIsrcOnMobile ? (
                            <CopyableIsrc isrc={t.isrc} className="text-xs" style={{ color: "var(--sb-muted)" }} />
                          ) : t.releaseDate ? (
                            formatDateISO(t.releaseDate)
                          ) : null}
                        </TableCell>
                        <TableCell numeric className="font-medium" style={topTracksNumberStyle}>
                          {t.total == null
                            ? "\u2014"
                            : topTracksMode === "revenue"
                              ? formatUsd(t.total * streamPayoutPerStreamUsd)
                              : formatInt(t.total)}
                        </TableCell>
                        <TableCell numeric className="text-xs font-mono" style={{ color: "var(--sb-muted)", opacity: 0.7 }}>
                          {pct != null ? `${pct.toFixed(1)}%` : null}
                        </TableCell>
                      </TableRow>
                      {isThreshold && (
                        <tr key={`${t.isrc}-divider`} aria-hidden>
                          <td colSpan={6} className="px-2 py-0">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 border-t" style={{ borderColor: concentrationDividerChrome, opacity: 0.4 }} />
                              <span className="text-[10px] font-medium" style={{ color: concentrationDividerChrome, opacity: 0.7 }}>50% of streams above</span>
                              <div className="flex-1 border-t" style={{ borderColor: concentrationDividerChrome, opacity: 0.4 }} />
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
                {!props.topByCumulative.length && (
                  <EmptyState colSpan={6} message="No track totals found" />
                )}
              </GlassTable>
            </div>

            <div className="min-w-0 space-y-3">
              <div className="flex items-end justify-between px-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold">Tracks (daily)</h2>
                  <IconButton
                    variant="ghost"
                    aria-label="Download tracks as CSV"
                    onClick={() => downloadTopTracksAsCsv(
                      topByDailySorted,
                      `tracks-daily-${slugifyForFilename(props.artistName)}-${todayIsoDate()}.csv`,
                      true,
                      concentrationDaily.pctByIsrc
                    )}
                    className="h-7 w-7 pointer-coarse:h-9 pointer-coarse:w-9"
                    title="Download as CSV"
                    style={{ color: "var(--sb-muted)" }}
                  >
                    <Download className="h-3.5 w-3.5" />
                  </IconButton>
                </div>
                <div className="text-[11px] text-right" style={{ color: "var(--sb-muted)" }}>
                  {props.topByDaily.length} tracks
                  {concentrationDaily.nThreshold > 0 && concentrationDaily.nThreshold < props.topByDaily.length && (
                    <> · top {concentrationDaily.nThreshold} = 50%</>
                  )}
                </div>
              </div>
              <GlassTable
                headers={[
                  "",
                  {
                    label: (
                      <SilentSortHeader
                        label="TRACK"
                        onClick={() => toggleSort(setTopDailySort, topDailySort, "name")}
                      />
                    ),
                  },
                  {
                    label: isCompetitorMode ? (
                      "ISRC"
                    ) : (
                      <button
                        type="button"
                        aria-label="Show ISRC instead of distributor"
                        aria-pressed={showIsrcInDistroCol}
                        onClick={() => setShowIsrcInDistroCol((v) => !v)}
                        className="flex items-center gap-1 uppercase tracking-wider text-[11px] font-medium opacity-60 hover:opacity-100 active:scale-[0.97] motion-reduce:active:scale-100 transition-transform duration-[140ms] focus-visible:ring-2 focus-visible:ring-[var(--sb-accent)]"
                        title={showIsrcInDistroCol ? "Show distro playlist" : "Show ISRC"}
                      >
                        {showIsrcInDistroCol ? "ISRC" : "DISTRO"}
                        <span className="opacity-50 text-[9px]">⇄</span>
                      </button>
                    ),
                    className: "hidden sm:table-cell",
                  },
                  {
                    label: (
                      <div
                        onPointerDown={releaseLpDown}
                        onPointerMove={releaseLpMove}
                        onPointerUp={releaseLpUp}
                        onPointerCancel={releaseLpCancel}
                      >
                        <SilentSortHeader
                          label={
                            <>
                              <span className="sm:hidden">{showIsrcOnMobile ? "ISRC" : "RELEASE"}</span>
                              <span className="hidden sm:inline">RELEASE</span>
                            </>
                          }
                          onClick={() => {
                            if (lpFiredRef.current) { lpFiredRef.current = false; return; }
                            toggleSort(setTopDailySort, topDailySort, "release");
                          }}
                        />
                      </div>
                    ),
                  },
                  {
                    label: (
                      <SilentSortHeader
                        align="right"
                        label={topTracksMode === "revenue" ? "DAILY REVENUE" : "DAILY STREAMS"}
                        onClick={() => toggleSort(setTopDailySort, topDailySort, "daily")}
                      />
                    ),
                    align: "right",
                  },
                  { label: "SHARE", align: "right" },
                ]}
                maxBodyHeightClassName="max-h-56"
                bodyClassName="overflow-x-auto"
              >
                {topByDailySorted.map((t) => {
                  const isThreshold = t.isrc === concentrationDaily.thresholdIsrc;
                  const pct = concentrationDaily.pctByIsrc.get(t.isrc);
                  return (
                    <Fragment key={t.isrc}>
                      <TableRow>
                        <TableCell>
                          {t.albumImageUrl ? (
                            <PreviewableArtwork
                              src={t.albumImageUrl}
                              alt="Album cover"
                              width={32}
                              height={32}
                              className="h-8 w-8 rounded-lg object-cover sb-ring"
                            />
                          ) : (
                            <div className="h-8 w-8 rounded-lg sb-ring bg-white/60" />
                          )}
                        </TableCell>
                        <TableCell className="max-w-[28rem]">
                          <div className="min-w-0">
                            <Link
                              href={topDailyHrefs.get(t.isrc) ?? "#"}
                              className="block max-w-[28rem] truncate font-medium transition-colors sb-link-hover"
                              title={catalogTrackLabel({ ...t, artistNames: t.artistNames ?? [props.artistName] })}
                            >
                              {catalogTrackLabel({ ...t, artistNames: t.artistNames ?? [props.artistName] })}
                            </Link>
                            <SpotifyNotFoundBadge since={t.spotifyNotFoundSince} imageUrl={t.albumImageUrl} />
                            {t.artistNames?.length ? (
                              <div className="mt-0.5 truncate text-xs" style={{ color: "var(--sb-muted)" }}>
                                <ArtistLinks
                                  artistNames={t.artistNames}
                                  artistIds={t.artistIds}
                                  className="inline"
                                />
                              </div>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="hidden sm:table-cell">
                          {isCompetitorMode || showIsrcInDistroCol ? (
                            <CopyableIsrc
                              isrc={t.isrc}
                              className="font-mono text-xs opacity-40"
                              style={{ color: "var(--sb-muted)" }}
                            />
                          ) : t.distroPlaylistName ? (
                            <div className="flex items-center gap-1.5 min-w-0">
                              {t.distroPlaylistImageUrl ? (
                                <PreviewableArtwork src={t.distroPlaylistImageUrl} alt={t.distroPlaylistName} width={20} height={20} className="h-5 w-5 rounded flex-shrink-0 object-cover" />
                              ) : (
                                <div className="h-5 w-5 rounded flex-shrink-0 bg-orange-400/20" />
                              )}
                              <span className="truncate text-xs" style={{ color: "var(--sb-muted)" }}>{t.distroPlaylistName}</span>
                            </div>
                          ) : (
                            <span className="text-xs opacity-30" style={{ color: "var(--sb-muted)" }}>—</span>
                          )}
                        </TableCell>
                        <TableCell mono className="text-xs" style={{ color: "var(--sb-muted)" }}>
                          {showIsrcOnMobile ? (
                            <CopyableIsrc isrc={t.isrc} className="text-xs" style={{ color: "var(--sb-muted)" }} />
                          ) : t.releaseDate ? (
                            formatDateISO(t.releaseDate)
                          ) : null}
                        </TableCell>
                        <TableCell numeric className="font-medium" style={{ color: catalogDirection(t.daily == null ? null : t.daily * (topTracksMode === "revenue" ? streamPayoutPerStreamUsd : 1), topTracksMode).color }}>
                          {catalogDirection(t.daily == null ? null : t.daily * (topTracksMode === "revenue" ? streamPayoutPerStreamUsd : 1), topTracksMode).text}
                        </TableCell>
                        <TableCell numeric className="text-xs font-mono" style={{ color: "var(--sb-muted)", opacity: 0.7 }}>
                          {pct != null ? `${pct.toFixed(1)}%` : null}
                        </TableCell>
                      </TableRow>
                      {isThreshold && (
                        <tr key={`${t.isrc}-divider`} aria-hidden>
                          <td colSpan={6} className="px-2 py-0">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 border-t" style={{ borderColor: concentrationDividerChrome, opacity: 0.4 }} />
                              <span className="text-[10px] font-medium" style={{ color: concentrationDividerChrome, opacity: 0.7 }}>50% of streams above</span>
                              <div className="flex-1 border-t" style={{ borderColor: concentrationDividerChrome, opacity: 0.4 }} />
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
                {!props.topByDaily.length && (
                  <EmptyState colSpan={6} message="No daily deltas found" />
                )}
              </GlassTable>
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Selected track panels (not part of artist collapse) */}
      <div className="space-y-3 border-t pt-3" style={{ borderColor: "var(--sb-border)" }}>
        {props.selectedTrack?.takedown ? <TakedownBanner takedown={props.selectedTrack.takedown} /> : null}
        {props.isrc && props.selectedTrack ? (
          <div className="flex items-center gap-3">
            {props.selectedTrack.albumImageUrl ? (
              <PreviewableArtwork
                src={props.selectedTrack.albumImageUrl}
                alt="Album cover"
                width={64}
                height={64}
                className="h-16 w-16 rounded-lg object-cover sb-ring"
              />
            ) : (
              <div className="h-16 w-16 rounded-lg sb-ring bg-white/60" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="min-w-0 flex-1 truncate font-display text-2xl font-semibold tracking-tight" title={catalogTrackLabel({ ...props.selectedTrack, isrc: props.isrc })}>
                  {catalogTrackLabel({ ...props.selectedTrack, isrc: props.isrc })}
                </h2>
                <SpotifyNotFoundBadge since={props.selectedTrack.spotifyNotFoundSince} imageUrl={props.selectedTrack.albumImageUrl} />
                {props.selectedTrack.spotifyTrackId && (
                  <Link
                    href={`https://open.spotify.com/track/${props.selectedTrack.spotifyTrackId}`}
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
              <div className="mt-0.5 flex items-center gap-2 text-xs" style={{ color: "var(--sb-muted)" }}>
                {props.selectedTrack.artistNames?.length ? (
                  <>
                    <ArtistLinks
                      artistNames={props.selectedTrack.artistNames}
                      artistIds={props.selectedTrack.artistIds}
                    />
                    <span>•</span>
                  </>
                ) : null}
                {props.selectedTrack.releaseDate ? (
                  <>
                    <span>
                      Released:{" "}
                      <span className="font-medium">
                        {formatDateOrdinalDMonYYYY(props.selectedTrack.releaseDate)}
                      </span>
                    </span>
                    <span>•</span>
                  </>
                ) : null}
                <span className="inline-flex flex-wrap items-center gap-1">
                  ISRC:{" "}
                  <CopyableIsrc isrc={props.isrc} className="font-mono" />
                </span>
              </div>
              {!isCompetitorMode && props.selectedTrackMarkets && props.selectedTrackMarkets.scanned !== false ? (
                <div className="mt-1.5">
                  <SpotifyMarketsBadge
                    markets={props.selectedTrackMarkets}
                    trackLabel={`${props.selectedTrack.artistNames?.length ? `${props.selectedTrack.artistNames.join(", ")} – ` : ""}${props.selectedTrack.name ?? props.isrc} (${props.isrc})`}
                  />
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex items-end justify-between px-1">
            <h2 className="text-sm font-semibold">Selected track</h2>
            <div className="text-xs" style={{ color: "var(--sb-muted)" }}>
              Pick a track to show track-specific panels.
            </div>
          </div>
        )}

        {trackChartData ? (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
            <div className="sb-card lg:col-span-6 p-3 overflow-visible">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wider opacity-60">
                    {trackChartData.cumulativeTitle}
                  </div>
                  <div className="mt-1 font-display text-3xl font-bold tracking-tight">
                    {trackChartData.cumSeries.length > 0 ? (
                      <AnimatedCounter value={trackChartData.cumSeries[0]?.value ?? 0} format={trackChartData.valueFormat} />
                    ) : (
                      "—"
                    )}
                  </div>
                </div>
                <ChartCsvDownloadButton
                  rows={(adaptiveCharts ? trackExportRows(trackTotalView.window) : trackChartData.cumSeries) as unknown as Array<Record<string, unknown>>}
                  filename={`catalog-track-${slugifyForFilename(trackChartData.cumulativeTitle)}-${props.rangeDays}d-${todayIsoDate()}.csv`}
                  title="Download CSV"
                />
              </div>
              <div className="mt-2 min-h-[180px]">
                <DailyStreamsChart
                  data={trackChartData.cumSeries}
                  valueLabel={trackChartData.totalLabel}
                  valueFormat={trackChartData.valueFormat}
                  yTickFormat={trackChartData.yTickFormat}
                  heightPx={220}
                  isCumulative={true}
                  color={trackChartData.trackChartColor}
                  annotations={trackChartData.trackOverrideAnnotations}
                  adaptiveView={adaptiveCharts ? trackTotalView : undefined}
                  adaptiveRootLabel={chartRootLabel}
                  onNeedMoreData={handleNeedMoreData}
                />
              </div>
            </div>

            <div className="sb-card lg:col-span-6 p-3 overflow-visible">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wider opacity-60">
                    {trackChartData.dailyTitle}
                  </div>
                  <div className="mt-1 font-display text-3xl font-bold tracking-tight" style={{ color: catalogDirection(trackChartData.dailySeries[0]?.daily).color }}>
                    {catalogDirection(trackChartData.dailySeries[0]?.daily).value != null ? (
                      <AnimatedCounter value={trackChartData.dailySeries[0].daily!} format={trackChartData.valueFormat} />
                    ) : (
                      "—"
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {metric !== "revenue" ? <DailyRangeToggle {...trackDailyRange} /> : null}
                  <ChartCsvDownloadButton
                    rows={(adaptiveCharts ? trackExportRows(trackDailyView.window) : trackChartData.dailySeries) as unknown as Array<Record<string, unknown>>}
                    filename={`catalog-track-${slugifyForFilename(trackChartData.dailyTitle)}-${props.rangeDays}d-${todayIsoDate()}.csv`}
                    title="Download CSV"
                  />
                </div>
              </div>
              <div className="mt-2 min-h-[180px]">
                <DailyStreamsWithMAChart
                  typicalRange={metric !== "revenue" && trackDailyRange.typical}
                  data={trackChartData.dailySeries}
                  valueLabel={trackChartData.dailyLabel}
                  valueFormat={trackChartData.valueFormat}
                  yTickFormat={trackChartData.yTickFormat}
                  heightPx={220}
                  dailyColor={trackChartData.trackChartColor}
                  annotations={trackChartData.trackOverrideAnnotations}
                  adaptiveView={adaptiveCharts ? trackDailyView : undefined}
                  adaptiveRootLabel={chartRootLabel}
                  onNeedMoreData={handleNeedMoreData}
                />
              </div>
            </div>
          </div>
        ) : null}

        {!isCompetitorMode && props.selectedTrack && props.selectedTrackMarkets ? (
          <SpotifyTerritoryCard markets={props.selectedTrackMarkets} />
        ) : null}
      </div>

      {/* Track playlist memberships (last section) */}
      <div className="space-y-2 pt-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{currentMemberships ? "Current playlist memberships" : "Playlist memberships"}</h2>
          <div className="text-xs text-right" style={{ color: "var(--sb-muted)" }}>
            {props.isrc
              ? currentMemberships ? `Active as of ${formatDisplayDate(props.latestDataDate)}` : "Playlists this track has been in (as of the latest data date)"
              : "Pick a track to see playlist memberships"}
          </div>
        </div>

        <GlassTable headers={["", "PLAYLIST", { label: "KEY", className: "hidden sm:table-cell" }, "TYPE", "ADDED", ...(currentMemberships ? [] : ["REMOVED"])]} maxBodyHeightClassName="max-h-80">
          {(props.isrc ? props.selectedTrackPlaylistMemberships : []).map((m) => (
            <TableRow key={m.playlistKey}>
              <TableCell>
                {m.spotifyPlaylistImageUrl ? (
                  <PreviewableArtwork
                    src={m.spotifyPlaylistImageUrl}
                    alt="Playlist cover"
                    width={32}
                    height={32}
                    className="h-8 w-8 rounded-lg object-cover sb-ring"
                  />
                ) : (
                  <div className="h-8 w-8 rounded-lg sb-ring bg-white/60" />
                )}
              </TableCell>
              <TableCell>
                <div className="min-w-0">
                  <Link
                    href={`/playlists?playlist_key=${encodeURIComponent(String(m.playlistKey))}`}
                    className="block truncate font-medium transition-colors sb-link-hover"
                  >
                    {m.playlistName}
                  </Link>
                </div>
              </TableCell>
              <TableCell mono className="text-[11px] opacity-60 hidden sm:table-cell" style={{ color: "var(--sb-muted)" }}>
                {m.playlistKey}
              </TableCell>
              <TableCell>
                {(() => {
                  const type = (m.playlistType ?? "").trim() || "Standard";
                  if (type === "Catalog") {
                    return (
                      <span
                        className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium"
                        style={{ background: "var(--sb-accent-10)", color: "var(--sb-positive)" }}
                      >
                        Catalog
                      </span>
                    );
                  }
                  const typeColors = {
                    Label: {
                      bg: "bg-blue-400/20",
                      text: "text-blue-800 dark:text-blue-300",
                    },
                    Entity: {
                      bg: "bg-purple-400/20",
                      text: "text-purple-800 dark:text-purple-300",
                    },
                    Distro: {
                      bg: "bg-orange-400/20",
                      text: "text-orange-800 dark:text-orange-300",
                    },
                  } as const;
                  const colors =
                    (typeColors as Record<string, { bg: string; text: string }>)[type] || {
                      bg: "bg-black/10",
                      text: "text-black/80 dark:text-white/60",
                    };
                  return (
                    <span
                      className={`inline-flex items-center rounded-full ${colors.bg} px-2.5 py-0.5 text-xs font-medium ${colors.text}`}
                    >
                      {type}
                    </span>
                  );
                })()}
              </TableCell>
              <TableCell mono className="text-[11px]">
                {formatDateISO(dataDateFromRunDate(m.addedRunDate))}
              </TableCell>
              {!currentMemberships ? <TableCell mono className="text-[11px]">
                {m.removedRunDate ? formatDateISO(dataDateFromRunDate(m.removedRunDate)) : "—"}
              </TableCell> : null}
            </TableRow>
          ))}

          {props.isrc && !props.selectedTrackPlaylistMemberships.length ? (
            <EmptyState colSpan={currentMemberships ? 5 : 6} message="No playlist memberships found for this track." />
          ) : null}
          {!props.isrc ? <EmptyState colSpan={currentMemberships ? 5 : 6} message="Select a track to see memberships." /> : null}
        </GlassTable>
      </div>
    </ChartStartDateOverride>
  );
}

function TakedownBanner({ takedown }: { takedown: TrackTakedown }) {
  if (takedown.precision === "detected") {
    return (
      <Alert variant="error" title={`Taken down from Spotify as of ${formatDisplayDate(takedown.date)}`}>
        The daily takedown check found it unplayable on this day
        {takedown.lastAvailableAt ? `; it was last seen playable on ${formatDisplayDate(takedown.lastAvailableAt)}` : ""}.
      </Alert>
    );
  }
  if (takedown.precision === "estimated") {
    return (
      <Alert variant="error" title={`Taken down from Spotify around ${formatDisplayDate(takedown.date)}`}>
        Estimated from the last day its stream total rose; it was already gone when StreamBase started checking
        {takedown.confirmedMissingSince ? ` (confirmed missing ${formatDisplayDate(takedown.confirmedMissingSince)})` : ""}.
      </Alert>
    );
  }
  return (
    <Alert variant="error" title={`Taken down from Spotify (missing since at least ${formatDisplayDate(takedown.date)})`}>
      There is no stream history to tell when it actually came down.
    </Alert>
  );
}
