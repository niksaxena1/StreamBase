"use client";

import { useSearchParams } from "next/navigation";
import { GRANULARITIES } from "./collectorsTypes";
import type { Granularity } from "@/components/ui/GranularitySelect";
import { useSharedGranularity } from "@/lib/useSharedGranularity";
import { CollectorsPageHeader } from "./CollectorsPageHeader";
import { CollectorsClient } from "./CollectorsClient";
import type { CollectorDailyData } from "@/components/charts/CollectorComparisonChart";
import type {
  CollectorOverlapArtistCell,
  CollectorOverlapCell,
  CollectorSeriesPoint,
  CollectorSummaryRow,
  StreamsBasis,
  TopPlaylistRow,
} from "./collectorsTypes";

export function CollectorsPageWrapper(props: {
  selectedCollector: string;
  rangeDays: number;
  streamsBasis: StreamsBasis;
  latestDataDate: string | null;
  latestDate: string | null;
  visibleStartDate: string | null;
  latestRunDate: string;
  useEntityPlaylistsForTotals: boolean;
  overlapCells: CollectorOverlapCell[];
  overlapArtistCells: CollectorOverlapArtistCell[];
  summary: CollectorSummaryRow[];
  seriesDesc: CollectorSeriesPoint[];
  seriesWarmupDesc?: CollectorSeriesPoint[];
  seriesAllTime: CollectorSeriesPoint[];
  topPlaylists: TopPlaylistRow[];
  selectedPlaylistsMeta: Array<{
    playlist_key: string;
    display_name: string;
    spotify_playlist_image_url: string | null;
  }>;
  allCollectorsSeries: CollectorDailyData[];
  allCollectorsAllTime: CollectorDailyData[];
}) {
  const searchParams = useSearchParams();
  const [storedGranularity, setGranularity] = useSharedGranularity("sb:collectors:granularity");
  const urlGranularity = searchParams.get("granularity");
  const granularity = GRANULARITIES.includes(urlGranularity as Granularity)
    ? urlGranularity as Granularity : storedGranularity;

  return (
    <div className="space-y-4">
      <CollectorsPageHeader
        selectedCollector={props.selectedCollector}
        rangeDays={props.rangeDays}
        streamsBasis={props.streamsBasis}
        latestDataDate={props.latestDataDate}
        granularity={granularity}
        onGranularityChange={setGranularity}
      />
      <CollectorsClient
        latestDate={props.latestDate}
        visibleStartDate={props.visibleStartDate}
        latestRunDate={props.latestRunDate}
        useEntityPlaylistsForTotals={props.useEntityPlaylistsForTotals}
        overlapCells={props.overlapCells}
        overlapArtistCells={props.overlapArtistCells}
        selectedCollector={props.selectedCollector}
        rangeDays={props.rangeDays}
        streamsBasis={props.streamsBasis}
        granularity={granularity}
        summary={props.summary}
        seriesDesc={props.seriesDesc}
        seriesWarmupDesc={props.seriesWarmupDesc}
        seriesAllTime={props.seriesAllTime}
        topPlaylists={props.topPlaylists}
        selectedPlaylistsMeta={props.selectedPlaylistsMeta}
        allCollectorsSeries={props.allCollectorsSeries}
        allCollectorsAllTime={props.allCollectorsAllTime}
      />
    </div>
  );
}
