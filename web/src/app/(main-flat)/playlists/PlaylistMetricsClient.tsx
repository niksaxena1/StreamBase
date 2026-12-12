"use client";

import { useMemo } from "react";
import { DailyStreamsChart } from "@/components/charts/DailyStreamsChart";
import { DailyStreamsWithMAChart } from "@/components/charts/DailyStreamsWithMAChart";
import { DailyRangeToggle, useDailyRange } from "@/components/charts/DailyRangeControls";
import { SpotlightCard } from "@/components/ui/SpotlightCard";
import { AnimatedCounter } from "@/components/ui/AnimatedCounter";
import { Activity } from "lucide-react";
import type { Metric } from "./PlaylistMetricSelector";
import { ChartCsvDownloadButton } from "@/components/charts/ChartCsvDownloadButton";
import { computeDailyRollingAvg7 } from "@/components/charts/chartUtils";
import { slugifyForFilename, todayIsoDate } from "@/lib/csv";
import { dataDateFromRunDate } from "@/lib/sotDates";
import { usePayoutRate } from "@/components/payout/PayoutRateContext";
import { granularityLabel } from "@/components/ui/GranularitySelect";
import type { Granularity } from "@/components/ui/GranularitySelect";
import { aggregateCumulativeSeries, aggregateDailySeries } from "@/lib/granularity";
import { getChartColor, getStreamSeriesColor, useThemeColors } from "@/components/charts/useThemeColors";
import { finiteNumber, formatPlaylistDirection, playlistPeriodHeadline } from "./playlistPresentation";
import { playlistDailyDelta } from "./playlistDailyDelta";

type PlaylistDailyStatsRow = {
  date: string;
  track_count: number | null;
  total_streams_cumulative: number | null;
  daily_streams_net: number | null;
  est_revenue_total: number | null;
  est_revenue_daily_net: number | null;
};

export function PlaylistMetricsClient(props: {
  latest: PlaylistDailyStatsRow | null;
  latestDate: string | null;
  rangeDays: number;
  history: PlaylistDailyStatsRow[];
  removedTracksCount: number | null;
  playlistKey: string;
  overrideAnnotations: Array<{ date: string; note: string }>;
  metric: Metric;
  granularity: Granularity;
  datasetMode: "own" | "competitor";
}) {
  const { streamPayoutPerStreamUsd } = usePayoutRate();
  const colors = useThemeColors();
  const dailyRange = useDailyRange("sb:chart-range:playlist-daily-streams");

  const cumulativeSeriesRaw = useMemo(() => props.history.flatMap((r) => {
    const value = finiteNumber(props.metric === "tracks" ? r.track_count : r.total_streams_cumulative);
    if (value == null) return [];
    return [{ date: dataDateFromRunDate(r.date), value: props.metric === "revenue" ? value * streamPayoutPerStreamUsd : value }];
  }), [props.history, props.metric, streamPayoutPerStreamUsd]);

  // Keep competitor's membership-aware stored delta; own catalog compares
  // measured cumulative totals on consecutive dates without inventing a baseline.
  const dailyStreamValues = useMemo(
    () => props.history.map((row, index) => props.datasetMode === "competitor"
      ? finiteNumber(row.daily_streams_net)
      : playlistDailyDelta(
        { date: row.date, value: row.total_streams_cumulative },
        props.history[index + 1] ? { date: props.history[index + 1].date, value: props.history[index + 1].total_streams_cumulative } : null,
      )),
    [props.history, props.datasetMode],
  );

  const dailyDescRaw = useMemo(() => props.history.map((r, idx) => {
    const date = dataDateFromRunDate(r.date);

    if (props.metric === "tracks") {
      const prev = idx < props.history.length - 1 ? props.history[idx + 1] : null;
      const daily = playlistDailyDelta(
        { date: r.date, value: r.track_count },
        prev ? { date: prev.date, value: prev.track_count } : null,
      );
      return { date, daily };
    }

    const dailyStreams = dailyStreamValues[idx];
    if (dailyStreams == null) return { date, daily: null };
    return {
      date,
      daily: props.metric === "revenue" ? dailyStreams * streamPayoutPerStreamUsd : dailyStreams,
    };
  }), [props.history, props.metric, streamPayoutPerStreamUsd, dailyStreamValues]);

  const cumulativeSeries = useMemo(
    () => aggregateCumulativeSeries(cumulativeSeriesRaw, props.granularity),
    [cumulativeSeriesRaw, props.granularity],
  );
  const dailyWithMaDesc = useMemo(() => {
    if (props.granularity === "daily") return computeDailyRollingAvg7(dailyDescRaw);
    return aggregateDailySeries(dailyDescRaw, props.granularity);
  }, [dailyDescRaw, props.granularity]);

  const gl = granularityLabel(props.granularity).toLowerCase();
  const cumulativeLabel = props.metric === "revenue" ? "Est. revenue (cumulative)" : props.metric === "streams" ? "Total streams" : "Track count";
  const dailyLabel = props.metric === "revenue" ? `Est. revenue (${gl})` : props.metric === "streams" ? `${granularityLabel(props.granularity)} streams` : `Track change (${gl})`;
  
  const valueFormat = props.metric === "revenue" ? "usd" : "int";
  const yTickFormat = props.metric === "revenue" ? "usd_compact" : props.metric === "streams" ? "k" : "int";

  // Use first item from history (newest-first) as latest, similar to collectors page
  // This ensures we have revenue fields even if the separate latest query is cached
  const latestFromHistory = props.history[0] ?? null;
  const effectiveLatest = latestFromHistory ?? props.latest;

  const latestMeasured = finiteNumber(props.metric === "tracks" ? effectiveLatest?.track_count : effectiveLatest?.total_streams_cumulative);
  const latestValue = latestMeasured == null ? null : props.metric === "revenue" ? latestMeasured * streamPayoutPerStreamUsd : latestMeasured;

  const latestDaily = playlistPeriodHeadline(dailyWithMaDesc[0]?.daily);
  const dailyDisplay = formatPlaylistDirection(latestDaily);

  const chartColor = props.metric === "streams"
    ? getStreamSeriesColor(colors, { datasetMode: props.datasetMode })
    : getChartColor(props.metric, colors);
  const chartAnnotations = props.metric === "tracks" ? [] : props.overrideAnnotations;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        <SpotlightCard className="lg:col-span-6 p-3 overflow-visible">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider opacity-60">
                <Activity className="h-3.5 w-3.5" />
                {cumulativeLabel}
              </div>
              <div className="mt-1 font-display text-3xl font-bold tracking-tight">
                {latestValue == null ? "—" : <AnimatedCounter value={latestValue} format={valueFormat} />}
              </div>
            </div>
            <ChartCsvDownloadButton
              rows={cumulativeSeries as unknown as Array<Record<string, unknown>>}
              filename={`playlist-${slugifyForFilename(cumulativeLabel)}-${props.rangeDays}d-${todayIsoDate()}.csv`}
              title="Download CSV"
            />
          </div>
          <div className="mt-2 min-h-[200px]">
            <DailyStreamsChart
              data={cumulativeSeries}
              valueLabel={cumulativeLabel}
              valueFormat={valueFormat}
              yTickFormat={yTickFormat}
              heightPx={220}
              isCumulative={true}
              color={chartColor}
              annotations={chartAnnotations}
            />
          </div>
        </SpotlightCard>

        <SpotlightCard className="lg:col-span-6 p-3 overflow-visible">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wider opacity-60">
                {dailyLabel}
              </div>
              <div className="mt-1 font-display text-3xl font-bold tracking-tight" style={{ color: dailyDisplay.color }}>
                {latestDaily == null || latestDaily === 0 ? "—" : <AnimatedCounter value={latestDaily} format={valueFormat} />}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {props.metric === "streams" ? <DailyRangeToggle {...dailyRange} /> : null}
              <ChartCsvDownloadButton
                rows={dailyWithMaDesc as unknown as Array<Record<string, unknown>>}
                filename={`playlist-${slugifyForFilename(dailyLabel)}-${props.rangeDays}d-${todayIsoDate()}.csv`}
                title="Download CSV"
              />
            </div>
          </div>
          <div className="mt-2 min-h-[200px]">
            <DailyStreamsWithMAChart
              typicalRange={props.metric === "streams" && dailyRange.typical}
              data={dailyWithMaDesc}
              valueLabel={dailyLabel}
              valueFormat={valueFormat}
              yTickFormat={yTickFormat}
              heightPx={220}
              dailyColor={chartColor}
              annotations={chartAnnotations}
            />
          </div>
        </SpotlightCard>
      </div>
    </div>
  );
}
