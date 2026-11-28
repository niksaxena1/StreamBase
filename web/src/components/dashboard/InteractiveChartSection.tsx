"use client";

import { useEffect, useMemo, useState } from "react";
import { Activity } from "lucide-react";
import { StatCard } from "@/components/StatCard";
import { SpotlightCard } from "@/components/ui/SpotlightCard";
import { DailyStreamsChart } from "@/components/charts/DailyStreamsChart";
import { DailyRangeToggle, useDailyRange } from "@/components/charts/DailyRangeControls";
import { AnimatedCounter } from "@/components/ui/AnimatedCounter";
import { ChartCsvDownloadButton } from "@/components/charts/ChartCsvDownloadButton";
import { slugifyForFilename, todayIsoDate } from "@/lib/csv";
import { getChartColor, inferChartMetricFromLabels, useThemeColors } from "@/components/charts/useThemeColors";
import { useChartStartDate } from "@/components/charts/ChartStartDateContext";
import { filterDailySeriesFromIsoDate, downsampleSeries } from "@/components/charts/chartUtils";
import { buildDailyExportRows } from "@/components/charts/aggregateSeries";
import { useChartViewport } from "@/components/charts/useChartViewport";

import { directionColor } from "@/lib/directionFormat";
import { continuousSparklineValues } from "@/lib/home/sparklineSeries";

type ChartData = {
  date: string;
  value: number | null;
  ma7?: number | null;
};

type ManualOverrideAnnotation = {
  date: string;
  note: string;
  title?: string;
  imageUrl?: string | null;
};

type InteractiveChartSectionProps = {
  dailyStreamsData: ChartData[];
  totalStreamsData: ChartData[];
  dailyStreamsValue: number | null;
  totalStreamsValue: number | null;
  rangeDays: number;
  dailyTitle?: string;
  totalTitle?: string;
  dailyValueLabel?: string;
  totalValueLabel?: string;
  valueFormat?: "int" | "usd";
  yTickFormat?: "k" | "int" | "usd_compact";
  color?: string;
  accentColor?: string; // Stat card ring when aligned with chart metric (revenue/tracks)
  /** Competitor chrome for stat selection ring (streams in competitor mode); chart stays semantic. */
  statAccentColor?: string;
  annotations?: ManualOverrideAnnotation[];
  /**
   * Optional controlled mode for which chart is selected.
   * If omitted, the component manages its own state.
   */
  selectedChart?: ChartType;
  onSelectChart?: (next: ChartType) => void;
  /**
   * Extra CSV-only columns keyed by chart date (e.g. entity-playlist series).
   * Merged into the download rows; the rendered chart is unaffected.
   */
  csvExtraByDate?: Record<string, Record<string, number | null>>;
  onPrimaryContentReady?: () => void;
  dailyRangeStorageKey?: string;
  /** Archived history is loaded: enable zoom, adaptive granularity and the archived boundary. */
  adaptiveHistory?: boolean;
  /** First live day (data-date basis); earlier days are archived. */
  firstLiveDateIso?: string | null;
  onNeedMoreData?: (dateIso: string) => boolean | void;
};

type ChartType = "daily" | "total";

export function InteractiveChartSection({
  dailyStreamsData,
  totalStreamsData,
  dailyStreamsValue,
  totalStreamsValue,
  rangeDays,
  dailyTitle = "Daily Streams",
  totalTitle = "Total Streams",
  dailyValueLabel = "Streams",
  totalValueLabel = "Total Streams",
  valueFormat = "int",
  yTickFormat = "k",
  color,
  accentColor,
  statAccentColor,
  annotations,
  selectedChart: selectedChartProp,
  onSelectChart,
  csvExtraByDate,
  onPrimaryContentReady,
  dailyRangeStorageKey,
  adaptiveHistory = false,
  firstLiveDateIso,
  onNeedMoreData,
}: InteractiveChartSectionProps) {
  const dailyView = useChartViewport("home-daily");
  const totalView = useChartViewport("home-total");
  useEffect(() => { onPrimaryContentReady?.(); }, [onPrimaryContentReady]);
  const [selectedChartState, setSelectedChartState] =
    useState<ChartType>("daily");
  const selectedChart = selectedChartProp ?? selectedChartState;
  const setSelectedChart = onSelectChart ?? setSelectedChartState;
  const { chartStartDateIso } = useChartStartDate();
  
  // Use theme-aware chart color if none specified
  const themeColors = useThemeColors();
  const chartMetric = inferChartMetricFromLabels(valueFormat, dailyValueLabel);
  const dailyRange = useDailyRange(dailyRangeStorageKey);
  const effectiveColor =
    color ?? (statAccentColor && chartMetric === "streams" ? statAccentColor : getChartColor(chartMetric, themeColors));
  const statRingColor = statAccentColor ?? accentColor;
  const sparklineColor = effectiveColor;

  // Adaptive history aggregates real daily points itself; peak-picking downsampling would bias the averages.
  const dailyFiltered = useMemo(() => {
    const filtered = filterDailySeriesFromIsoDate(dailyStreamsData ?? [], chartStartDateIso);
    return adaptiveHistory ? filtered : downsampleSeries(filtered);
  }, [dailyStreamsData, chartStartDateIso, adaptiveHistory]);
  const totalFiltered = useMemo(() => {
    const filtered = filterDailySeriesFromIsoDate(totalStreamsData ?? [], chartStartDateIso);
    return adaptiveHistory ? filtered : downsampleSeries(filtered);
  }, [totalStreamsData, chartStartDateIso, adaptiveHistory]);

  const totalTrend = useMemo(
    () => continuousSparklineValues(totalFiltered),
    [totalFiltered],
  );

  const dailyTrend = useMemo(
    () => continuousSparklineValues(dailyFiltered),
    [dailyFiltered],
  );

  const chartConfigs = {
    daily: {
      title: dailyTitle,
      data: dailyFiltered,
      valueLabel: dailyValueLabel,
    },
    total: {
      title: totalTitle,
      data: totalFiltered,
      valueLabel: totalValueLabel,
    },
  };

  const currentChart = chartConfigs[selectedChart];
  const currentView = selectedChart === "daily" ? dailyView : totalView;

  const csvRows = useMemo(() => {
    const rows: Array<Record<string, unknown>> = adaptiveHistory
      ? // Visible range at daily resolution: date, total, daily, archived.
        buildDailyExportRows({
          dailyRows: dailyFiltered,
          dailyKey: "value",
          totalRows: totalFiltered,
          totalKey: "value",
          window: currentView.window,
          firstLiveIso: firstLiveDateIso ?? undefined,
        })
      : (currentChart.data as Array<Record<string, unknown>>);
    return rows.map((r) => (csvExtraByDate ? { ...r, ...(csvExtraByDate[String(r.date)] ?? {}) } : r));
  }, [adaptiveHistory, dailyFiltered, totalFiltered, currentView.window, firstLiveDateIso, currentChart.data, csvExtraByDate]);

  return (
    <>
      {/* KPI Row */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <button
          aria-pressed={selectedChart === "total"}
          onClick={() => setSelectedChart("total")}
          className="w-full rounded-[var(--sb-radius)] text-left hover:opacity-80 active:scale-[0.99] motion-reduce:active:scale-100 transition-transform duration-[140ms] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sb-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--sb-bg)]"
          type="button"
        >
          <StatCard
            title={totalTitle}
            value={totalStreamsValue != null && Number.isFinite(totalStreamsValue) ? <AnimatedCounter value={totalStreamsValue} format={valueFormat} /> : <span style={{ color: "var(--sb-muted)" }}>—</span>}
            subtitle="Lifetime"
            accent={selectedChart === "total"}
            accentColor={statRingColor}
            sparklineColor={sparklineColor}
            trendData={totalTrend}
          />
        </button>
        <button
          aria-pressed={selectedChart === "daily"}
          onClick={() => setSelectedChart("daily")}
          className="w-full rounded-[var(--sb-radius)] text-left hover:opacity-80 active:scale-[0.99] motion-reduce:active:scale-100 transition-transform duration-[140ms] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sb-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--sb-bg)]"
          type="button"
        >
          <StatCard
            title={dailyTitle}
            value={<span style={{ color: directionColor(dailyStreamsValue) }}>{dailyStreamsValue != null && Number.isFinite(dailyStreamsValue) && dailyStreamsValue !== 0 ? <AnimatedCounter value={dailyStreamsValue} format={valueFormat} /> : "—"}</span>}
            subtitle={`${rangeDays}d view`}
            accent={selectedChart === "daily"}
            accentColor={statRingColor}
            sparklineColor={sparklineColor}
            trendData={dailyTrend}
          />
        </button>
      </div>

      {/* Chart */}
      <SpotlightCard className="relative p-3 overflow-visible">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-3.5 w-3.5 opacity-60" />
            <div className="text-xs font-medium uppercase tracking-wide opacity-70">
              {currentChart.title}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {dailyRangeStorageKey && chartMetric === "streams" && selectedChart === "daily" ? <DailyRangeToggle {...dailyRange} /> : null}
            <ChartCsvDownloadButton
              rows={csvRows}
              filename={`home-${slugifyForFilename(currentChart.title)}-${rangeDays}d-${todayIsoDate()}.csv`}
              title="Download CSV"
            />
          </div>
        </div>

        <div className="mt-2">
          <DailyStreamsChart
            typicalRange={chartMetric === "streams" && selectedChart === "daily" && dailyRange.typical}
            data={currentChart.data}
            valueLabel={currentChart.valueLabel}
            valueFormat={valueFormat}
            yTickFormat={yTickFormat}
            color={effectiveColor}
            heightPx={220}
            showMA7={selectedChart === "daily"}
            isCumulative={selectedChart === "total"}
            annotations={annotations}
            adaptiveView={adaptiveHistory ? currentView : undefined}
            firstLiveDateIso={firstLiveDateIso}
            adaptiveRootLabel="Loaded history"
            onNeedMoreData={onNeedMoreData}
          />
        </div>
      </SpotlightCard>
    </>
  );
}
