import type { TrackStreamsXYPoint } from "@/components/charts/TrackStreamsXYChart";

export type HomeDashboardSearchParams = {
  scope?: string;
  range?: string;
  daily?: string;
  xy_date?: string;
  start?: string;
  end?: string;
  legacy?: string;
};

export type EntityHistoryRow = {
  date: string;
  name: string;
  daily_streams_net: number | null;
  total_streams_cumulative: number | null;
};

export type PlaylistDailyStatsRow = {
  date: string;
  history_source?: "live" | "archive";
  track_count: number | null;
  total_streams_cumulative: number | null;
  daily_streams_net: number | null;
  missing_streams_track_count?: number | null;
  est_revenue_total?: number | null;
  est_revenue_daily_net?: number | null;
};

export type ManualOverrideAnnotation = {
  date: string;
  note: string;
  title?: string;
  imageUrl?: string | null;
};

export type ChartPoint = { date: string; value: number | null; ma7?: number | null; _isPartial?: boolean };

export type ArtistWeekendDipRow = {
  artist_id: string;
  artist_name: string | null;
  image_url: string | null;
  track_count: number;
  weekday_avg: number;
  sat_streams: number | null;
  sun_streams: number | null;
  sat_dip_pct: number | null;
  sun_dip_pct: number | null;
  avg_dip_pct: number | null;
};

export type TrackWeekendDipRow = {
  isrc: string;
  name: string | null;
  album_image_url: string | null;
  artist_name: string | null;
  weekday_avg: number;
  sat_streams: number | null;
  sun_streams: number | null;
  sat_dip_pct: number | null;
  sun_dip_pct: number | null;
  avg_dip_pct: number | null;
};

export type NegativeDailyStreamsRow = {
  isrc: string;
  name: string;
  artist_names: string[] | null;
  artist_ids: string[] | null;
  album_image_url: string | null;
  date: string;
  daily_streams_delta: number;
  total_streams_cumulative: number;
};

/** Row from `home_artificial_stream_spikes` RPC (run date in `date`). */
export type ArtificialStreamSpikeRow = {
  isrc: string;
  name: string;
  artist_names: string[] | null;
  artist_ids: string[] | null;
  album_image_url: string | null;
  date: string;
  daily_streams: number;
  avg_same_dow: number | null;
  spike_ratio: number | null;
  streams_cumulative: number;
};

/** Props assembled on the server for `HomeDashboardClient`. */
export type HomeConcentrationPlaylistOption = {
  playlist_key: string;
  display_name: string;
  spotify_playlist_image_url: string | null;
};

export type HomeDashboardServerProps = {
  sp: HomeDashboardSearchParams;
  datasetMode: "own" | "competitor";
  competitorLabelKey: string | null;
  competitorPlaylists: HomeConcentrationPlaylistOption[];
  playlistKey: "all_catalog" | "releases" | "ext";
  title: string;
  rangeDays: number;
  legacyHistoryEnabled: boolean;
  legacyHistoryFirstDate: string | null;
  legacyHistoryLastDate: string | null;
  latest: PlaylistDailyStatsRow | null;
  history: PlaylistDailyStatsRow[];
  /** Entity-playlist (TG Total / P Total) history for hero-chart CSV export columns. Own mode only. */
  entityHistory: EntityHistoryRow[];
  playlistImageUrl: string | null;
  historyErrorMessage?: string | null;
  trackScatterPoints: TrackStreamsXYPoint[];
  trackScatterErrorMessage?: string | null;
  trackScatterDataDate: string | null;
  trackScatterDeferred?: boolean;
  latestRunDate: string | null;
  latestDataDate: string | null;
  /** Newest day with data, even when a custom range ends earlier. */
  newestAvailableDataDate?: string | null;
  overrideAnnotations?: ManualOverrideAnnotation[];
  artistWeekendDips: ArtistWeekendDipRow[];
  trackWeekendDips: TrackWeekendDipRow[];
  negativeDailyStreams: NegativeDailyStreamsRow[];
  artificialStreamSpikes: ArtificialStreamSpikeRow[];
  homeDiagnosticsDeferred?: boolean;
  homeDiagnosticsErrorMessage?: string | null;
  artificialStreamSpikeRatio: number;
  artificialMinBaseline: number;
  artificialIncludeWeekends: boolean;
  /** When set (custom Home date range), spike RPC only uses rows in this window. */
  artificialSpikeDateStart: string | null;
  artificialSpikeDateEnd: string | null;
};
