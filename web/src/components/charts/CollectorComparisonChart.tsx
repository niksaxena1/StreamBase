"use client";

import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { formatCompactMoney, formatDisplayDate, formatDisplayDayMonth, formatInt, formatUsd2 } from "@/lib/format";
import {
  computePaddedDomain,
  computeRollingAvg7,
  computeWeekendDipMap,
  extractWeekendDipFromRechartsPayload,
  filterBucketedSeriesFromIsoDate,
  trimComparisonSeriesToVisible,
  formatKmbTick,
  getSundayAccentColor,
  isHighlightDayDateUtc,
} from "@/components/charts/chartUtils";
import { usePayoutRate } from "@/components/payout/PayoutRateContext";
import { ViewportAwareTooltip } from "@/components/charts/ViewportAwareTooltip";
import { useThemeColors, getChartColor, GLASS_TOOLTIP_SURFACE } from "@/components/charts/useThemeColors";
import { useWeekHighlight } from "@/components/charts/WeekHighlightContext";
import { useChartStartDate } from "@/components/charts/ChartStartDateContext";
import { useChartAxisZoom } from "@/components/charts/ChartAxisZoomContext";
import { useWeekendDip } from "@/components/charts/WeekendDipContext";
import { makeHighlightDayDotRenderers } from "@/components/charts/rechartsRenderers";
import { useLongPress } from "@/components/charts/useLongPress";

export const COLLECTOR_COLORS: Record<string, string> = {
  A: "var(--sb-tracks)", K: "var(--sb-warning)", N: "var(--sb-negative,var(--sb-error))",
  PL: "var(--sb-info)", TG: "var(--sb-revenue)", NL: "var(--sb-positive)",
};

export function getCollectorColor(collector: string, selectedCollector?: string): string {
  if (collector === selectedCollector) return "var(--sb-accent)";
  const palette = Object.values(COLLECTOR_COLORS);
  const hash = Array.from(collector).reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 0);
  return COLLECTOR_COLORS[collector] ?? palette[hash % palette.length];
}

export type ComparisonMode = "combined" | "individual" | "percentage";
export type ComparisonMetric = "revenue" | "streams" | "tracks";

const MA7_DATA_KEY_PREFIX = "_ma7_";

export type CollectorDailyData = {
  date: string;
  collector: string;
  daily_streams_net: number;
  est_revenue_daily_net: number;
  track_count: number;
  daysWithData?: number;
  daysInBucket?: number;
  prev_track_count?: number; // For calculating daily track change
};

type ChartDataPoint = {
  date: string;
  [key: string]: number | string | null; // collector names or "combined" as keys
};

/** Split observed values at partial edge buckets; never invent or project a value. */
export function buildPartialBucketSeries(points: ChartDataPoint[], keys: string[], granularity: Granularity): ChartDataPoint[] {
  if (granularity !== "weekly" && granularity !== "monthly") return points;
  return points.map((point, index) => {
    const next = { ...point };
    for (const key of keys) {
      const partial = (row: ChartDataPoint) => Number(row[`_days_${key}`]) < Number(row[`_bucketDays_${key}`]);
      const firstPartial = partial(points[0]);
      const lastPartial = partial(points[points.length - 1]);
      const edgePartial = (index === 0 && firstPartial) || (index === points.length - 1 && lastPartial);
      next[`_solid_${key}`] = edgePartial ? null : point[key];
      next[`_start_${key}`] = firstPartial && index < 2 ? point[key] : null;
      // Two-point series use the start segment once when both ends are partial.
      next[`_end_${key}`] = lastPartial && index >= points.length - 2 && !(firstPartial && points.length <= 2) ? point[key] : null;
      next[`_hollow_${key}`] = edgePartial ? 1 : 0;
    }
    return next;
  });
}

function formatTooltipDate(dateString: string, granularity: Granularity = "daily"): string {
  // For non-daily granularities, the dateString is a bucket key, not a date
  if (granularity === "weekly") {
    // Format: "2024-W01" -> "Week 1, 2024"
    const match = dateString.match(/(\d{4})-W(\d{2})/);
    if (match) return `Week ${parseInt(match[2], 10)}, ${match[1]}`;
    return dateString;
  }
  if (granularity === "monthly") {
    // Format: "2024-01" -> "January 2024"
    const [year, month] = dateString.split("-");
    const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    return `${monthNames[parseInt(month, 10) - 1]} ${year}`;
  }
  if (granularity === "quarterly") {
    // Format: "Q1 2024" -> "Q1 2024"
    return dateString;
  }
  if (granularity === "yearly") {
    // Format: "2024" -> "2024"
    return dateString;
  }

  return formatDisplayDate(dateString);
}

function usePrefersReducedMotion(): boolean {
  const [reduce, setReduce] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduce(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduce;
}

function CustomTooltip({
  active,
  label,
  payload,
  mode,
  metric,
  granularity = "daily",
  showWeekendDip = false,
  onActiveDate,
  seriesLabels,
}: {
  active?: boolean;
  label?: string;
  payload?: Array<{ name: string; value: number; dataKey: string; color: string; payload?: Record<string, any> }>;
  mode: ComparisonMode;
  metric: ComparisonMetric;
  granularity?: Granularity;
  showWeekendDip?: boolean;
  onActiveDate?: (date: string | null) => void;
  seriesLabels?: Record<string, string>;
}) {
  const dateStr = active && label ? String(label) : null;
  useEffect(() => {
    onActiveDate?.(dateStr);
  }, [dateStr, onActiveDate]);

  if (!active || !payload || payload.length === 0) return null;

  const formatValue = (n: number) => {
    if (mode === "percentage") return `${n.toFixed(1)}%`;
    if (metric === "revenue") return formatUsd2(n);
    return formatInt(n);
  };

  const formatAbsValue = (n: number) => {
    if (metric === "revenue") return formatUsd2(n);
    return formatInt(n);
  };

  const weekendDipPct = showWeekendDip ? extractWeekendDipFromRechartsPayload(payload) : null;
  const dataPoint = payload[0]?.payload;
  const coverageSuffix = (key: string) => {
    if (granularity !== "weekly" && granularity !== "monthly") return null;
    const days = Number(dataPoint?.[`_days_${key}`]);
    const bucketDays = Number(dataPoint?.[`_bucketDays_${key}`]);
    return days < bucketDays ? <span className="ml-1" style={{ color: "var(--sb-text-muted,var(--sb-muted))" }}>({days} of {bucketDays} days)</span> : null;
  };
  const isPercentageMode = mode === "percentage" && !!dataPoint;
  const isAnomaly = isPercentageMode && dataPoint?._anomaly === 1;

  return (
    <ViewportAwareTooltip>
      <div
        className="rounded-lg border p-3"
        style={{
          ...GLASS_TOOLTIP_SURFACE,
          borderColor: isAnomaly ? "var(--sb-warning)" : "var(--sb-border)",
          boxShadow: "var(--sb-shadow-compact)",
          color: "var(--sb-text)",
        }}
      >
        {label && (
          <div className="mb-2 text-xs font-medium">
            {formatTooltipDate(label, granularity)}
            {isAnomaly && (
              <span className="ml-2 text-[10px] font-semibold" style={{ color: "var(--sb-warning)" }}>
                Anomaly
              </span>
            )}
          </div>
        )}
        {payload.map((entry, index) => {
          const isMA7 = entry.dataKey.startsWith(MA7_DATA_KEY_PREFIX);
          const seriesKey = isMA7 ? entry.dataKey.slice(MA7_DATA_KEY_PREFIX.length) : entry.dataKey;
          const collectorName =
            seriesKey === "combined"
              ? "Combined Total"
              : (seriesLabels?.[seriesKey] ?? seriesKey);
          const displayName = isMA7 ? `${collectorName} MA7` : collectorName;
          const color = entry.color || COLLECTOR_COLORS[seriesKey] || "var(--sb-text-muted,var(--sb-muted))";

          if (isPercentageMode) {
            const absValue = Number(dataPoint[`_abs_${entry.dataKey}`] ?? 0);
            const rawAverage = dataPoint[`_avg7_${entry.dataKey}`];
            const avg7Value = rawAverage == null ? null : Number(rawAverage);
            const deltaPct = avg7Value != null && avg7Value > 0 ? ((absValue - avg7Value) / avg7Value) * 100 : null;

            return (
              <div key={index} className="text-xs mb-1.5 last:mb-0">
                <div className="flex items-center gap-2">
                  <span
                    className="inline-block w-2 h-2 rounded-full flex-shrink-0"
                    style={{ backgroundColor: color }}
                  />
                  <span style={{ color: "var(--sb-text)" }}>
                    {collectorName}:{" "}
                    <span className="font-bold" style={{ color }}>
                      {Number(entry.value ?? 0).toFixed(1)}%
                    </span>
                    {coverageSuffix(seriesKey)}
                    <span className="ml-1 opacity-60">
                      ({formatAbsValue(absValue)})
                    </span>
                  </span>
                </div>
                {deltaPct != null && avg7Value != null && (
                  <div className="ml-4 text-[10px]" style={{ color: "var(--sb-muted)" }}>
                    <span
                      className="font-medium"
                      style={{ color: deltaPct >= 0 ? "var(--sb-positive)" : "var(--sb-negative,var(--sb-error))" }}
                    >
                      {deltaPct >= 0 ? "+" : ""}
                      {deltaPct.toFixed(1)}%
                    </span>
                    {" vs 7d avg "}
                    <span className="opacity-70">({formatAbsValue(avg7Value)})</span>
                  </div>
                )}
              </div>
            );
          }

          const rawValue = Number(entry.value ?? 0);
          return (
            <div key={index} className="text-xs flex items-center gap-2">
              <span
                className="inline-block w-2 h-2 rounded-full"
                style={{ backgroundColor: color }}
              />
              <span style={{ color: "var(--sb-text)" }}>
                {displayName}:{" "}
                <span className="font-bold" style={{ color }}>
                  {formatValue(metric === "revenue" ? rawValue : Math.round(rawValue))}
                </span>
                {coverageSuffix(seriesKey)}
              </span>
            </div>
          );
        })}
        {weekendDipPct != null && (
          <div
            className="text-xs mt-1.5 pt-1.5 border-t"
            style={{ borderColor: "var(--sb-border)" }}
          >
            <span style={{ color: "var(--sb-muted)" }}>
              vs weekday avg:{" "}
              <span className="font-semibold" style={{ color: "var(--sb-muted)" }}>
                {weekendDipPct > 0 ? "+" : ""}
                {weekendDipPct.toFixed(1)}%
              </span>
            </span>
          </div>
        )}
      </div>
    </ViewportAwareTooltip>
  );
}

export type Granularity = "daily" | "weekly" | "monthly" | "quarterly" | "yearly";

export function CollectorComparisonChart({
  data,
  selectedCollectors,
  mode,
  metric,
  heightPx = 300,
  granularity = "daily",
  showMA7 = false,
  visibleStartDate,
  onDateClick,
  seriesColors,
  seriesLabels,
  emptyStateMessage = "Select at least one collector to view the chart",
}: {
  data: CollectorDailyData[];
  selectedCollectors: string[];
  mode: ComparisonMode;
  metric: ComparisonMetric;
  heightPx?: number;
  granularity?: Granularity;
  showMA7?: boolean;
  visibleStartDate?: string | null;
  onDateClick?: (date: string) => void;
  /** Override default collector colors (e.g. competitor label accent_hex). */
  seriesColors?: Record<string, string>;
  /** Human-readable names for series keys (e.g. label display_name). */
  seriesLabels?: Record<string, string>;
  emptyStateMessage?: string;
}) {
  const gid = useId();
  const reduceMotion = usePrefersReducedMotion();
  const [isFirstRender, setIsFirstRender] = useState(true);
  useEffect(() => {
    const timer = window.setTimeout(() => setIsFirstRender(false), 400);
    return () => window.clearTimeout(timer);
  }, []);
  const { streamPayoutPerStreamUsd } = usePayoutRate();
  const themeColors = useThemeColors();
  const { weekHighlightDayUtc } = useWeekHighlight();
  const { chartStartDateIso } = useChartStartDate();
  const { zoomDailyYAxis, zoomDailyYAxisCollectorComparison } = useChartAxisZoom();
  const { showWeekendDip } = useWeekendDip();

  // Weekend dip: only for daily granularity, non-percentage, non-tracks
  const enableWeekendDip = showWeekendDip && granularity === "daily" && mode !== "percentage" && metric !== "tracks";

  // Process data into chart format
  const chartData = useMemo(() => {
    if (!data.length || !selectedCollectors.length) return [];

    // Group data by date
    const byDate = new Map<string, Map<string, CollectorDailyData>>();
    
    // Sort data by date ascending first to calculate track deltas
    const sortedData = [...data].sort((a, b) => a.date.localeCompare(b.date));
    
    // Track previous track counts per collector for delta calculation (only needed for daily)
    const prevTrackCounts = new Map<string, number>();
    
    for (const row of sortedData) {
      if (!selectedCollectors.includes(row.collector)) continue;
      
      if (!byDate.has(row.date)) {
        byDate.set(row.date, new Map());
      }
      
      // Calculate track delta (only for daily granularity)
      let prevCount = row.track_count;
      if (granularity === "daily") {
        prevCount = prevTrackCounts.get(row.collector) ?? row.track_count;
        prevTrackCounts.set(row.collector, row.track_count);
      }
      
      byDate.get(row.date)!.set(row.collector, {
        ...row,
        prev_track_count: prevCount,
      });
    }

    // Convert to chart data points
    const dates = Array.from(byDate.keys()).sort();
    const result: ChartDataPoint[] = [];

    for (const date of dates) {
      const collectors = byDate.get(date)!;
      const point: ChartDataPoint = { date };

      // Get raw values for each selected collector
      const values: Record<string, number> = {};
      let total = 0;

      for (const collector of selectedCollectors) {
        const collectorData = collectors.get(collector);
        let value = 0;

        if (collectorData) {
          if (metric === "revenue") {
            value = Number(collectorData.daily_streams_net ?? 0) * streamPayoutPerStreamUsd;
          } else if (metric === "streams") {
            value = Number(collectorData.daily_streams_net ?? 0);
          } else if (metric === "tracks") {
            if (granularity === "daily") {
              // Daily track change - calculate delta
              const prev = collectorData.prev_track_count ?? collectorData.track_count;
              value = collectorData.track_count - prev;
            } else {
              // For aggregated data, track_count already contains the net change
              value = Number(collectorData.track_count ?? 0);
            }
          }
        }

        if (collectorData?.daysInBucket != null) {
          point[`_days_${collector}`] = collectorData.daysWithData ?? 0;
          point[`_bucketDays_${collector}`] = collectorData.daysInBucket;
        }
        values[collector] = value;
        total += value;
      }

      if (mode === "combined") {
        point["combined"] = total;
        const bucketDays = Math.max(...selectedCollectors.map((key) => Number(point[`_bucketDays_${key}`] ?? 0)));
        if (bucketDays > 0) {
          point._days_combined = Math.min(...selectedCollectors.map((key) => Number(point[`_days_${key}`] ?? 0)));
          point._bucketDays_combined = bucketDays;
        }
      } else if (mode === "individual") {
        for (const collector of selectedCollectors) {
          point[collector] = values[collector];
        }
      } else if (mode === "percentage") {
        const nonNegativeTotal = selectedCollectors.reduce((sum, collector) => sum + Math.max(0, values[collector]), 0);
        for (const collector of selectedCollectors) {
          const nonNegativeValue = Math.max(0, values[collector]);
          point[collector] = nonNegativeTotal <= 0 ? 0 : (nonNegativeValue / nonNegativeTotal) * 100;
          point[`_abs_${collector}`] = nonNegativeValue;
        }
      }

      result.push(point);
    }

    return result;
  }, [data, selectedCollectors, mode, metric, granularity, streamPayoutPerStreamUsd]);

  const visibleChartData = useMemo(
    () => filterBucketedSeriesFromIsoDate(
      visibleStartDate && granularity === "daily" ? trimComparisonSeriesToVisible(chartData, visibleStartDate) : chartData,
      granularity,
      chartStartDateIso,
    ),
    [chartData, chartStartDateIso, granularity, visibleStartDate],
  );

  // Enrich chart data: percentage mode gets 7d averages + anomaly detection;
  // non-percentage modes get weekend dip enrichment.
  const enrichedChartData = useMemo(() => {
    if (!visibleChartData.length) return visibleChartData;

    if (mode === "percentage") {
      const ANOMALY_LOOKBACK = 14;
      const detectAnomalies = metric !== "tracks";
      return visibleChartData.map((point, i) => {
        const enriched = { ...point } as Record<string, any>;

        for (const collector of selectedCollectors) {
          const windowStart = Math.max(0, i - 7);
          const window = visibleChartData.slice(windowStart, i);
          const absValues = window.map((d) => Number(d[`_abs_${collector}`] ?? 0));
          enriched[`_avg7_${collector}`] =
            absValues.length ? absValues.reduce((s, v) => s + v, 0) / absValues.length : null;
        }

        if (!detectAnomalies) {
          enriched._anomaly = 0;
          return enriched as ChartDataPoint;
        }

        const lookStart = Math.max(0, i - ANOMALY_LOOKBACK);
        const prevPoints = visibleChartData.slice(lookStart, i);
        let isAnomaly = false;

        if (prevPoints.length >= 5) {
          for (const collector of selectedCollectors) {
            const pctValues = prevPoints.map((d) => Number(d[collector] ?? 0));

            // Use MAD (median absolute deviation) — robust to prior outliers
            const sorted = [...pctValues].sort((a, b) => a - b);
            const mid = Math.floor(sorted.length / 2);
            const median =
              sorted.length % 2 === 1
                ? sorted[mid]
                : (sorted[mid - 1] + sorted[mid]) / 2;

            const absDevs = pctValues
              .map((v) => Math.abs(v - median))
              .sort((a, b) => a - b);
            const midD = Math.floor(absDevs.length / 2);
            const mad =
              absDevs.length % 2 === 1
                ? absDevs[midD]
                : (absDevs[midD - 1] + absDevs[midD]) / 2;

            const scaledMad = Math.max(1.4826 * mad, 1);
            const deviation = Math.abs(Number(point[collector] ?? 0) - median);
            if (deviation > Math.max(2 * scaledMad, 8)) {
              isAnomaly = true;
              break;
            }
          }
        }

        enriched._anomaly = isAnomaly ? 1 : 0;
        return enriched as ChartDataPoint;
      });
    }

    if (!enableWeekendDip) return visibleChartData;

    const dipSource = visibleChartData.map((d) => {
      let val: number;
      if (mode === "combined") {
        val = Number(d["combined"] ?? 0);
      } else {
        val = selectedCollectors.reduce((sum, c) => sum + Number(d[c] ?? 0), 0);
      }
      return { date: d.date, value: val };
    });
    const dipMap = computeWeekendDipMap(dipSource);

    return visibleChartData.map((d) => ({
      ...d,
      _weekendDipPct: dipMap.get(d.date) ?? null,
    }));
  }, [visibleChartData, enableWeekendDip, metric, mode, selectedCollectors]);

  const showMA7Lines = showMA7 && granularity === "daily" && mode !== "percentage";
  const ma7SeriesKeys = useMemo(
    () => (mode === "combined" ? ["combined"] : selectedCollectors),
    [mode, selectedCollectors],
  );
  const averagedChartData = useMemo(() => {
    if (!showMA7Lines) return enrichedChartData;

    const ma7BySeries = new Map<string, Map<string, number | null>>();
    for (const key of ma7SeriesKeys) {
      const desc = [...chartData].reverse().map((point) => ({
        date: String(point.date),
        value: Number(point[key] ?? 0),
      }));
      ma7BySeries.set(
        key,
        new Map(computeRollingAvg7(desc).map((point) => [point.date, point.ma7] as const)),
      );
    }

    return enrichedChartData.map((point) => {
      const next: ChartDataPoint = { ...point };
      for (const key of ma7SeriesKeys) {
        next[`${MA7_DATA_KEY_PREFIX}${key}`] = ma7BySeries.get(key)?.get(String(point.date)) ?? null;
      }
      return next;
    });
  }, [chartData, enrichedChartData, ma7SeriesKeys, showMA7Lines]);

  const displayedChartData = useMemo(
    () => buildPartialBucketSeries(averagedChartData, ma7SeriesKeys, granularity),
    [averagedChartData, ma7SeriesKeys, granularity],
  );
  const showPartialBuckets = granularity === "weekly" || granularity === "monthly";

  const formatYTick = (n: number) => {
    if (mode === "percentage") return `${n.toFixed(0)}%`;
    if (metric === "revenue") return formatCompactMoney(n, formatUsd2);
    return formatKmbTick(n);
  };

  const yDomain = mode === "percentage" ? [0, 100] : undefined;
  const yTicks = mode === "percentage" ? [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100] : undefined;

  // For daily (non-percentage) charts, zoom the Y domain so changes are easier to see.
  const zoomedDailyDomain = useMemo(() => {
    if (mode === "percentage") return undefined;
    if (granularity !== "daily") return undefined;
    if (!zoomDailyYAxis) return undefined;
    if (!zoomDailyYAxisCollectorComparison) return undefined;
    if (!visibleChartData.length) return undefined;

    const keys = mode === "combined" ? ["combined"] : selectedCollectors;
    const vals: Array<number | null> = [];
    for (const row of visibleChartData as any[]) {
      for (const k of keys) {
        const n = Number((row as any)?.[k]);
        vals.push(Number.isFinite(n) ? n : null);
      }
    }
    return computePaddedDomain(vals, { clampMinToZero: false, padRatio: 0.12, minAbsPad: 1 });
  }, [visibleChartData, granularity, mode, selectedCollectors, zoomDailyYAxis, zoomDailyYAxisCollectorComparison]);

  // Determine which lines to render
  const lineKeys = mode === "combined" ? ["combined"] : selectedCollectors;
  const combinedColor = getChartColor(metric, themeColors);

  const getLineColor = (key: string) => {
    if (key === "combined") return combinedColor;
    return seriesColors?.[key] ?? getCollectorColor(key);
  };

  // Match the Home hero chart vibe: a single subtle area fill when there's a single series.
  const areaKey =
    mode !== "percentage" && (mode === "combined" || selectedCollectors.length === 1)
      ? mode === "combined"
        ? "combined"
        : selectedCollectors[0]
      : null;

  const highlightDates = useMemo(() => {
    if (granularity !== "daily") return [];
    return visibleChartData
      .filter((d) => isHighlightDayDateUtc(String(d.date ?? ""), weekHighlightDayUtc))
      .map((d) => String(d.date));
  }, [visibleChartData, granularity, weekHighlightDayUtc]);

  const sundayBandColor = getSundayAccentColor(
    areaKey ? getLineColor(areaKey) : combinedColor,
    { isDark: themeColors.isDark, bgColor: themeColors.bg },
  );

  const areaDotRenderers = (() => {
    if (!areaKey) return null;
    const base = getLineColor(areaKey);
    const highlight = getSundayAccentColor(base, { isDark: themeColors.isDark, bgColor: themeColors.bg });
    return makeHighlightDayDotRenderers({
      baseColor: base,
      highlightColor: highlight,
      highlightWeekdayUtc: weekHighlightDayUtc,
      enabled: granularity === "daily",
      showWeekendDipLabels: enableWeekendDip,
    });
  })();

  const isClickable = !!onDateClick && granularity === "daily";

  const activeDateRef = useRef<string | null>(null);
  const handleActiveDate = useCallback((date: string | null) => {
    activeDateRef.current = date;
  }, []);

  const onLongPress = useCallback(() => {
    if (!isClickable) return;
    const date = activeDateRef.current;
    if (date) onDateClick!(date);
  }, [isClickable, onDateClick]);

  const {
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
    onPointerUp: handlePointerUp,
    onPointerCancel: handlePointerCancel,
    lastPointerTypeRef,
  } = useLongPress({
    enabled: isClickable,
    onLongPress,
  });

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  const handleChartClick = () => {
    if (!isClickable) return;
    if (lastPointerTypeRef.current === "touch" || lastPointerTypeRef.current === "pen") return;
    const date = activeDateRef.current;
    if (date) onDateClick!(date);
  };

  if (!displayedChartData.length) {
    return (
      <div
        className="flex items-center justify-center text-sm"
        style={{ height: heightPx, color: "var(--sb-muted)" }}
      >
        {emptyStateMessage}
      </div>
    );
  }

  return (
    <div
      className="w-full overflow-visible outline-none"
      style={{
        outline: "none",
        WebkitTapHighlightColor: "transparent",
        WebkitUserSelect: "none",
        userSelect: "none",
        ...(isClickable ? { cursor: "pointer" } : {}),
      }}
      onMouseDown={handleMouseDown}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onClick={handleChartClick}
    >
      <ResponsiveContainer width="100%" height={heightPx} minWidth={0}>
        <ComposedChart
          data={displayedChartData}
          margin={{ top: 6, right: 6, left: 0, bottom: 0 }}
          style={{ outline: "none" }}
        >
          <defs>
            {areaKey ? (
              <linearGradient id={`${gid}-area`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={getLineColor(areaKey)} stopOpacity={0.3} />
                <stop offset="95%" stopColor={getLineColor(areaKey)} stopOpacity={0} />
              </linearGradient>
            ) : null}
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--sb-border)" />
          <XAxis
            dataKey="date"
            tickFormatter={(value) => {
              // For non-daily granularities, the "date" is already a formatted bucket key
              if (granularity === "weekly") {
                // Format: "2024-W01" -> "W01"
                return value.split("-")[1] || value;
              }
              if (granularity === "monthly") {
                // Format: "2024-01" -> "Jan '24"
                const [year, month] = value.split("-");
                const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
                return `${monthNames[parseInt(month, 10) - 1]} '${year.slice(2)}`;
              }
              if (granularity === "quarterly") {
                // Format: "Q1 2024" -> "Q1 '24"
                const match = value.match(/Q(\d) (\d{4})/);
                if (match) return `Q${match[1]} '${match[2].slice(2)}`;
                return value;
              }
              if (granularity === "yearly") {
                // Format: "2024" -> "2024"
                return value;
              }
              // Daily: show the year at the first tick and whenever the year changes.
              const pointIndex = displayedChartData.findIndex((point) => point.date === value);
              const year = String(value).slice(0, 4);
              const previousYear = pointIndex > 0 ? String(displayedChartData[pointIndex - 1].date).slice(0, 4) : null;
              if (pointIndex === 0) return formatDisplayDate(value);
              if (previousYear && previousYear !== year) {
                return new Date(`${value}T00:00:00Z`).toLocaleDateString("en-US", {
                  month: "short",
                  year: "numeric",
                  timeZone: "UTC",
                });
              }
              return formatDisplayDayMonth(value);
            }}
            stroke="var(--sb-muted)"
            fontSize={10}
            tickLine={false}
            axisLine={false}
            tickMargin={6}
          />
          <YAxis
            stroke="var(--sb-muted)"
            fontSize={10}
            tickLine={false}
            axisLine={false}
            tickFormatter={formatYTick}
            domain={zoomedDailyDomain ?? yDomain}
            ticks={yTicks}
          />
          {mode === "percentage" ? (
            <ReferenceLine
              y={50}
              stroke="var(--sb-border)"
              strokeWidth={1.5}
              strokeDasharray="0"
              ifOverflow="extendDomain"
            />
          ) : null}
          <Tooltip
            content={({ active, label, payload }) => (
              <CustomTooltip
                active={active}
                label={label as string}
                payload={payload as any}
                mode={mode}
                metric={metric}
                granularity={granularity}
                showWeekendDip={enableWeekendDip}
                onActiveDate={handleActiveDate}
                seriesLabels={seriesLabels}
              />
            )}
            cursor={{
              stroke: areaKey ? getLineColor(areaKey) : combinedColor,
              strokeWidth: 1.5,
              strokeDasharray: "5 5",
              opacity: 0.8,
            }}
          />

          {/* Subtle highlight-day indicator (daily only) */}
          {granularity === "daily"
            ? highlightDates.map((d) => (
                <ReferenceLine
                  key={`highlight-${d}`}
                  x={d}
                  stroke={sundayBandColor}
                  strokeOpacity={themeColors.isDark ? 0.10 : 0.07}
                  strokeWidth={10}
                  strokeDasharray="0"
                  ifOverflow="hidden"
                />
              ))
            : null}

          {areaKey ? (
            <Area
              type="monotone"
              dataKey={areaKey}
              stroke={showPartialBuckets ? "none" : getLineColor(areaKey)}
              tooltipType={showPartialBuckets ? "none" : undefined}
              strokeWidth={2}
              fillOpacity={1}
              fill={`url(#${gid}-area)`}
              dot={showPartialBuckets ? false : areaDotRenderers?.dot}
              activeDot={showPartialBuckets ? false : areaDotRenderers?.activeDot}
              isAnimationActive={isFirstRender && !reduceMotion}
              animationDuration={220}
              animationEasing="ease-out"
            />
          ) : null}

          {lineKeys.map((key) => {
            if (areaKey && key === areaKey && !showPartialBuckets) return null;
            if (showPartialBuckets) {
              const color = getLineColor(key);
              const hollowDot = ({ cx, cy, payload: point }: { cx?: number; cy?: number; payload?: ChartDataPoint }) =>
                point?.[`_hollow_${key}`] === 1 && cx != null && cy != null
                  ? <circle cx={cx} cy={cy} r={4} fill="var(--sb-surface)" stroke={color} strokeWidth={2} />
                  : <g />;
              return [
                // Original values supply one tooltip entry even where the visible solid line stops.
                <Line key={`${key}-tooltip`} dataKey={key} stroke={color} strokeOpacity={0} dot={false} activeDot={false} isAnimationActive={false} />,
                <Line key={`${key}-solid`} type="linear" dataKey={`_solid_${key}`} stroke={color} strokeWidth={2} tooltipType="none" legendType="none" dot={false} activeDot={false} connectNulls={false} isAnimationActive={false} />,
                ...(["start", "end"] as const).map((edge) => (
                  <Line key={`${key}-${edge}`} type="linear" dataKey={`_${edge}_${key}`} stroke={color} strokeWidth={2} strokeDasharray="4 4" tooltipType="none" legendType="none" dot={hollowDot} activeDot={false} connectNulls={false} isAnimationActive={false} />
                )),
              ];
            }

            const color = getLineColor(key);
            const sunday = getSundayAccentColor(color, { isDark: themeColors.isDark, bgColor: themeColors.bg });

            const isPercentageDaily = mode === "percentage" && granularity === "daily";

            let dotFn: any;
            let activeDotFn: any;

            if (isPercentageDaily) {
              const makeAnomalyDot = (baseR: number) => function AnomalyDot(props: any) {
                const { cx, cy, payload: pl } = props ?? {};
                const x = Number(cx);
                const y = Number(cy);
                if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

                if (pl?._anomaly === 1) {
                  return (
                    <g>
                      <circle cx={x} cy={y} r={baseR + 3} fill="none" stroke="var(--sb-warning)" strokeWidth={1.5} strokeOpacity={0.5} />
                      <circle cx={x} cy={y} r={baseR} fill="var(--sb-warning)" fillOpacity={0.85} stroke="var(--sb-bg)" strokeWidth={1.5} />
                    </g>
                  );
                }

                return (
                  <circle cx={x} cy={y} r={baseR} fill={color} stroke="var(--sb-bg)" strokeWidth={1.5} />
                );
              };
              dotFn = makeAnomalyDot(3);
              activeDotFn = makeAnomalyDot(4);
            } else {
              const r = makeHighlightDayDotRenderers({
                baseColor: color,
                highlightColor: sunday,
                highlightWeekdayUtc: weekHighlightDayUtc,
                enabled: granularity === "daily",
              });
              dotFn = r.dot;
              activeDotFn = r.activeDot;
            }

            return (
              <Line
                key={key}
                type="monotone"
                dataKey={key}
                stroke={color}
                strokeWidth={2}
                dot={dotFn}
                activeDot={activeDotFn}
                isAnimationActive={isFirstRender && !reduceMotion}
                animationDuration={220}
                animationEasing="ease-out"
              />
            );
          })}

          {showMA7Lines
            ? lineKeys.map((key) => (
                <Line
                  key={`${MA7_DATA_KEY_PREFIX}${key}`}
                  type="monotone"
                  dataKey={`${MA7_DATA_KEY_PREFIX}${key}`}
                  stroke={
                    mode === "combined" ? themeColors.text : getLineColor(key)
                  }
                  strokeWidth={1.75}
                  strokeDasharray="5 5"
                  strokeOpacity={0.5}
                  dot={false}
                  activeDot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              ))
            : null}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
