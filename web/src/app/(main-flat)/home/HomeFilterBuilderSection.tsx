"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { type TrackStreamsXYPoint } from "@/components/charts/TrackStreamsXYChart";
import { FilterBuilder, type TrackDataPoint, type PlaylistDataPoint, type DateDataPoint } from "@/components/filters";
import { fetchApiJson } from "@/lib/api";
import { addDaysISO, dataDateFromRunDate, SOT_DATA_LAG_DAYS } from "@/lib/sotDates";
import { deriveDateWindowMetrics, rowsForDateScope } from "@/lib/home/dateWindow";
import { usePayoutRate } from "@/components/payout/PayoutRateContext";
import { estimateDateRevenue } from "@/lib/dateRevenue";

const TRACK_ARTIST_STATUS_OPTIONS = [
  { value: "__artist_status:in_house", label: "In-House" },
  { value: "__artist_status:nih", label: "NIH" },
];

export function HomeFilterBuilderSection({
  trackScatterPoints,
  trackScatterDataDate,
  trackScatterLoading = false,
  onRequestScatterData,
  datasetMode = "own",
}: {
  trackScatterPoints: TrackStreamsXYPoint[];
  trackScatterDataDate: string | null;
  trackScatterLoading?: boolean;
  onRequestScatterData?: () => void;
  datasetMode?: "own" | "competitor";
}) {
  const { streamPayoutPerStreamUsd, error: payoutRateError } = usePayoutRate();
  const [filterDataRequested, setFilterDataRequested] = useState(false);
  const [playlistOptions, setPlaylistOptions] = useState<
    Array<{ value: string; label: string; imageUrl?: string | null; isAllCatalog?: boolean }>
  >([]);
  const [playlistData, setPlaylistData] = useState<PlaylistDataPoint[]>([]);
  const [dateData, setDateData] = useState<DateDataPoint[]>([]);
  const [loadedDateScope, setLoadedDateScope] = useState<string | null>(null);
  const [dateDataLoading, setDateDataLoading] = useState(false);
  const [dateDataError, setDateDataError] = useState<string | null>(null);
  const [dateRetry, setDateRetry] = useState(0);
  const [dateScopePlaylistKey, setDateScopePlaylistKey] = useState("all_catalog");
  const [artistImagesById, setArtistImagesById] = useState<Map<string, string | null>>(new Map());
  const [inHouseArtistIds, setInHouseArtistIds] = useState<Set<string>>(new Set());
  const [trackDatesMap, setTrackDatesMap] = useState<Map<string, { first_seen: string | null; last_seen: string | null }>>(new Map());
  const [competitorOptions, setCompetitorOptions] = useState<
    Array<{ value: string; label: string; imageUrl?: string | null }>
  >([]);

  const handleFilterOpenChange = useCallback(
    (open: boolean) => {
      if (!open) return;
      setFilterDataRequested(true);
      onRequestScatterData?.();
    },
    [onRequestScatterData],
  );

  useEffect(() => {
    if (!filterDataRequested) return;
    let cancelled = false;
    async function load() {
      if (datasetMode === "competitor") {
        if (!cancelled) setPlaylistOptions([]);
        return;
      }
      try {
        const obj = await fetchApiJson<{ playlists?: unknown[] }>("/api/playlists/options");
        const rows = Array.isArray(obj.playlists) ? obj.playlists : [];
        if (!cancelled) {
          setPlaylistOptions(
            rows.map((r) => {
              const row = r as Record<string, unknown>;
              const key = String(row?.playlist_key ?? "");
              return {
                value: key,
                label: String(row?.display_name ?? row?.playlist_key ?? ""),
                imageUrl: (row?.spotify_playlist_image_url ?? null) as string | null,
                isAllCatalog: key === "all_catalog",
              };
            }),
          );
        }
      } catch {
        // Options are optional here; the filter still works without playlist names.
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [datasetMode, filterDataRequested]);

  useEffect(() => {
    if (!filterDataRequested) return;
    let cancelled = false;
    async function load() {
      if (datasetMode !== "competitor") {
        if (!cancelled) setCompetitorOptions([]);
        return;
      }
      try {
        const obj = await fetchApiJson<{
          labels?: Array<{ value: string; label: string; imageUrl?: string | null }>;
        }>("/api/competitors/labels/options");
        if (!cancelled) {
          setCompetitorOptions(
            (obj.labels ?? []).map((row) => ({
              value: String(row.value ?? ""),
              label: String(row.label ?? row.value ?? ""),
              imageUrl: row.imageUrl ?? null,
            })).filter((row) => row.value),
          );
        }
      } catch {
        if (!cancelled) setCompetitorOptions([]);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [datasetMode, filterDataRequested]);

  useEffect(() => {
    if (!filterDataRequested) return;
    let cancelled = false;
    async function load() {
      if (datasetMode === "competitor") {
        if (!cancelled) setPlaylistData([]);
        return;
      }
      try {
        const obj = await fetchApiJson<{ playlists?: unknown[] }>("/api/playlists/with-stats");
        const rows = Array.isArray(obj.playlists) ? obj.playlists : [];
        if (!cancelled) {
          setPlaylistData(
            rows.map((r) => {
              const row = r as Record<string, unknown>;
              return {
                playlist_key: String(row?.playlist_key ?? ""),
                display_name: String(row?.display_name ?? ""),
                track_count: Number(row?.track_count ?? 0),
                total_streams: Number(row?.total_streams ?? 0),
                daily_streams: row?.daily_streams != null ? Number(row.daily_streams) : null,
                is_catalog: Boolean(row?.is_catalog),
                playlist_type: (row?.playlist_type ?? null) as string | null,
                collector: (row?.collector ?? null) as string | null,
                spotify_playlist_image_url: (row?.spotify_playlist_image_url ?? null) as string | null,
              };
            }),
          );
        }
      } catch {
        // ignore
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [datasetMode, filterDataRequested]);

  useEffect(() => {
    if (!filterDataRequested) return;
    let cancelled = false;
    async function load() {
      setDateData([]);
      setLoadedDateScope(null);
      setDateDataError(null);
      if (datasetMode === "competitor") {
        if (!cancelled) {
          setLoadedDateScope(dateScopePlaylistKey);
          setDateDataLoading(false);
        }
        return;
      }
      setDateDataLoading(true);
      try {
        const url = dateScopePlaylistKey && dateScopePlaylistKey !== "all_catalog"
          ? `/api/dates/catalog-stats?playlist_key=${encodeURIComponent(dateScopePlaylistKey)}`
          : "/api/dates/catalog-stats";
        const obj = await fetchApiJson<{ rows?: unknown[] }>(url);
        if (!Array.isArray(obj.rows)) throw new Error("Dates response is incomplete");
        const rows = obj.rows;
        if (!cancelled) {
          setDateDataError(null);
          // First pass: basic fields (convert run dates to data dates)
          const base = rows.map((r) => {
            const row = r as Record<string, unknown>;
            const runDate = String(row?.date ?? "");
            const dataDate = dataDateFromRunDate(runDate);
            const dayOfWeek = new Date(`${dataDate}T12:00:00Z`).getUTCDay();
            return {
              date: dataDate,
              daily_streams: row?.daily_streams == null ? null : Number(row.daily_streams),
              cumulative_streams: Number(row?.cumulative_streams ?? 0),
              track_count: Number(row?.track_count ?? 0),
              growth_pct: row?.growth_pct != null ? Number(row.growth_pct) : null,
              tracks_added: Number(row?.tracks_added ?? 0),
              day_of_week: dayOfWeek,
              est_daily_revenue: estimateDateRevenue(
                row?.daily_streams != null ? Number(row.daily_streams) : null,
                streamPayoutPerStreamUsd,
                !payoutRateError,
              ),
              missing_streams_count: Number(row?.missing_streams_count ?? 0),
            };
          });

          // Derive windows by calendar date so missing snapshots remain unknown.
          setDateData(
            deriveDateWindowMetrics(base).map((row) => {
              const tc = row.track_count;
              const streamsPerTrack = tc > 0 && row.daily_streams != null ? row.daily_streams / tc : null;
              const isWeekend = row.day_of_week === 0 || row.day_of_week === 6;

              return {
                ...row,
                streams_per_track: streamsPerTrack != null ? Math.round(streamsPerTrack * 100) / 100 : null,
                is_weekend: isWeekend,
              };
            }),
          );
          setLoadedDateScope(dateScopePlaylistKey);
        }
      } catch {
        if (!cancelled) {
          setDateData([]);
          setLoadedDateScope(null);
          setDateDataError("Dates could not be loaded. Retry before filtering date rows.");
        }
      } finally {
        if (!cancelled) setDateDataLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [dateScopePlaylistKey, datasetMode, filterDataRequested, streamPayoutPerStreamUsd, payoutRateError, dateRetry]);

  useEffect(() => {
    if (!filterDataRequested) return;
    let cancelled = false;
    async function load() {
      if (datasetMode === "competitor") {
        if (!cancelled) setTrackDatesMap(new Map());
        return;
      }
      try {
        const obj = await fetchApiJson<{ rows?: unknown[] }>("/api/tracks/dates");
        const rows = Array.isArray(obj.rows) ? obj.rows : [];
        const map = new Map<string, { first_seen: string | null; last_seen: string | null }>();
        for (const r of rows) {
          const row = r as Record<string, unknown>;
          const isrc = String(row?.isrc ?? "");
          if (!isrc) continue;
          map.set(isrc, {
            first_seen: (row?.first_seen ?? null) as string | null,
            last_seen: (row?.last_seen ?? null) as string | null,
          });
        }
        if (!cancelled) setTrackDatesMap(map);
      } catch {
        // ignore
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [datasetMode, filterDataRequested]);

  useEffect(() => {
    if (!filterDataRequested) return;
    let cancelled = false;
    async function load() {
      if (datasetMode === "competitor") {
        if (!cancelled) {
          setArtistImagesById(new Map());
          setInHouseArtistIds(new Set());
        }
        return;
      }
      try {
        const obj = await fetchApiJson<{ artists?: unknown[] }>("/api/artists/options");
        const rows = Array.isArray(obj.artists) ? obj.artists : [];
        const map = new Map<string, string | null>();
        const inHouse = new Set<string>();
        for (const r of rows) {
          const row = r as Record<string, unknown>;
          const id = String(row?.artist_id ?? "");
          if (!id) continue;
          map.set(id, (row?.image_url ?? null) as string | null);
          if (row?.in_house === true) inHouse.add(id);
        }
        if (!cancelled) {
          setArtistImagesById(map);
          setInHouseArtistIds(inHouse);
        }
      } catch {
        // ignore
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [datasetMode, filterDataRequested]);

  // Transform trackScatterPoints to TrackDataPoint format for FilterBuilder
  const trackData: TrackDataPoint[] = useMemo(() => {
    return (trackScatterPoints ?? []).map((p) => {
      const dates = trackDatesMap.get(p.isrc);
      return {
        isrc: p.isrc,
        name: p.name ?? "",
        release_date: p?.release_date ?? null,
        first_seen: dates?.first_seen ?? null,
        last_seen: dates?.last_seen ?? null,
        spotify_artist_names: p.artist_names ?? [],
        spotify_artist_ids: p.artist_ids ?? [],
        total_streams_cumulative: p.total_streams_cumulative,
        daily_streams: p.daily_streams_delta,
        spotify_track_id: p.spotify_track_id ?? ((p.artist_ids?.length ?? 0) > 0 ? "enriched" : null),
        spotify_album_image_url: p.album_image_url,
        playlist_keys: [],
        _in_house_artist_ids: (p.artist_ids ?? []).filter((id) => inHouseArtistIds.has(id)),
        _competitor_label_key: typeof (p as any).competitor_label_key === "string" ? (p as any).competitor_label_key : null,
        _competitor_label_name: typeof (p as any).competitor_label_name === "string" ? (p as any).competitor_label_name : null,
        _competitor_current_playlists: p.memberPlaylists ?? [],
      };
    });
  }, [trackScatterPoints, trackDatesMap, inHouseArtistIds]);

  // Extract unique artists from tracks for the artist selector
  const artistOptions = useMemo(() => {
    const artistMap = new Map<string, { name: string; imageUrl: string | null; trackCount: number }>();

    for (const track of trackScatterPoints ?? []) {
      const ids = track.artist_ids ?? [];
      const names = track.artist_names ?? [];

      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        const name = names[i] ?? "Unknown";
        if (!id) continue;

        const existing = artistMap.get(id);
        if (existing) {
          existing.trackCount++;
        } else {
          artistMap.set(id, { name, imageUrl: null, trackCount: 1 });
        }
      }
    }

    return Array.from(artistMap.entries())
      .map(([value, data]) => ({
        value,
        label: data.name,
        imageUrl: artistImagesById.get(value) ?? data.imageUrl,
        trackCount: data.trackCount,
      }))
      .sort((a, b) => b.trackCount - a.trackCount);
  }, [trackScatterPoints, artistImagesById]);

  const trackArtistOptions = useMemo(
    () => datasetMode === "competitor" ? artistOptions : [...TRACK_ARTIST_STATUS_OPTIONS, ...artistOptions],
    [artistOptions, datasetMode],
  );

  // Build artist images map for aggregation
  const artistImages = useMemo(() => {
    const map = new Map<string, { name: string; image_url: string | null; in_house: boolean }>();
    for (const opt of artistOptions) {
      map.set(opt.value, { name: opt.label, image_url: opt.imageUrl, in_house: inHouseArtistIds.has(opt.value) });
    }
    return map;
  }, [artistOptions, inHouseArtistIds]);

  const asOfRunDate = useMemo(() => {
    if (!trackScatterDataDate) return null;
    return addDaysISO(trackScatterDataDate, SOT_DATA_LAG_DAYS);
  }, [trackScatterDataDate]);

  return (
    <>
    {dateDataError || payoutRateError ? (
      <div className="mb-2 flex items-center gap-2 rounded-lg border p-2 text-xs" role="alert" style={{ borderColor: "var(--sb-border)", color: "var(--sb-error)" }}>
        <span>{dateDataError ?? "Payout rate could not be loaded. Dates revenue is unavailable."}</span>
        {dateDataError ? <button type="button" className="underline" onClick={() => setDateRetry((n) => n + 1)}>Retry</button> : null}
      </div>
    ) : null}
    <FilterBuilder
      trackData={trackData}
      playlistData={playlistData}
      dateData={rowsForDateScope(dateData, loadedDateScope, dateScopePlaylistKey)}
      dateScopePlaylistKey={dateScopePlaylistKey}
      onDateScopeChange={(key) => {
        if (key === dateScopePlaylistKey) return;
        setDateData([]);
        setLoadedDateScope(null);
        setDateDataError(null);
        setDateDataLoading(true);
        setDateScopePlaylistKey(key);
      }}
      dateDataLoading={dateDataLoading}
      dateDataFailed={dateDataError != null}
      artistImages={artistImages}
      artistOptions={artistOptions}
      trackArtistOptions={trackArtistOptions}
      playlistOptions={playlistOptions}
      competitorOptions={competitorOptions}
      asOfRunDate={asOfRunDate}
      trackDataLoading={trackScatterLoading}
      onOpenChange={handleFilterOpenChange}
      datasetMode={datasetMode}
    />
    </>
  );
}
