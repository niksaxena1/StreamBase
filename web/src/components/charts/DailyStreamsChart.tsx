"use client";

import { useChartEntrance } from "@/lib/home/useChartEntrance";
import {
  Area,
  getNiceTickValues,
  AreaChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { memo, useId, useMemo, type ReactElement } from "react";
import { clipDailySeries, typicalDailyDomain } from "./dailyRange";
import { CappedDailyPoint } from "./DailyRangeControls";
import { DailyChartLabels, UniformYAxisTick } from "./DailyChartLabels";
import { usePhoneChart } from "./usePhoneChart";
import { AdaptiveChartToolbar } from "./AdaptiveChartToolbar";
import { useAdaptiveChart } from "./useAdaptiveChart";
import { YOY_SERIES_KEY } from "./yoyCompare";
import type { ChartViewport } from "./useChartViewport";
import { TouchChartPoint, useTouchChartTooltip } from "./useTouchChartTooltip";
import { formatCompactMoney, formatInt, formatUsd } from "@/lib/format";
import {
  computePaddedDomain,
  computeWeekendDipMap,
  filterDailySeriesFromIsoDate,
  getSundayAccentColor,
  isHighlightDayDateUtc,
  formatKmbTick,
  readableLightChartColor,
  formatXAxisTick,
} from "@/components/charts/chartUtils";
import { useChartCopyToClipboard } from "@/components/charts/useChartCopyToClipboard";
import { getChartColor, useThemeColors } from "@/components/charts/useThemeColors";
import { useWeekHighlight } from "@/components/charts/WeekHighlightContext";
import { useChartStartDate } from "@/components/charts/ChartStartDateContext";
import { useChartAxisZoom } from "@/components/charts/ChartAxisZoomContext";
import { useWeekendDip } from "@/components/charts/WeekendDipContext";
import { DailySeriesTooltip } from "@/components/charts/DailySeriesTooltip";
import { makeHighlightDayDotRenderers } from "@/components/charts/rechartsRenderers";
import { SectionPerformance } from "@/components/performance/PerformanceMonitor";

type DataPoint = {
  date: string;
  value: number | null;
  ma7?: number | null;
  _isPartial?: boolean;
  _bucketDays?: number;
  /** Playlist Watch: companion metrics for dual-metric tooltip + copy */
  _followersTotal?: number;
  _followersDaily?: number;
  _isBaselineDay?: boolean;
};

type ManualOverrideAnnotation = {
  date: string;
  note: string;
  title?: string;
  imageUrl?: string | null;
};

type ValueFormat = "int" | "usd";
type YTickFormat = "k" | "int" | "usd_compact";

type TooltipPayload = {
  name: string;
  value: number | string;
  dataKey: string;
};

export const DailyStreamsChart = memo(function DailyStreamsChart({
  data,
  valueLabel = "Streams",
  valueFormat = "int",
  yTickFormat = "k",
  color,
  maColor,
  heightPx = 220,
  showMA7 = false,
  isCumulative = false,
  annotations,
  typicalRange = false,
  ghost = false,
  showPercentageLabels = true,
  adaptiveView,
  firstLiveDateIso,
  onNeedMoreData,
  adaptiveRootLabel,
}: {
  data: DataPoint[];
  valueLabel?: string;
  valueFormat?: ValueFormat;
  yTickFormat?: YTickFormat;
  color?: string;
  maColor?: string;
  heightPx?: number;
  showMA7?: boolean;
  isCumulative?: boolean;
  annotations?: ManualOverrideAnnotation[];
  /** Opt in only for daily streams on Home, Playlists, and Catalog. */
  typicalRange?: boolean;
  /** Faded backdrop layer (no tooltip, hidden axis labels). */
  ghost?: boolean;
  /** Hide on-chart dip percentages while preserving their tooltip data. */
  showPercentageLabels?: boolean;
  /**
   * Opt-in zoom / granularity / archived-boundary behaviour. Create it with `useChartViewport` in the host.
   * Ignored when the data is already bucketed by the page-level granularity control.
   */
  adaptiveView?: ChartViewport;
  /** First day of live snapshots; earlier days are shaded and tagged as archived. */
  firstLiveDateIso?: string | null;
  /** Go-to-date asked for data older than what is loaded: update the URL range so the server loads it. */
  onNeedMoreData?: (dateIso: string) => boolean | void;
  adaptiveRootLabel?: string;
}) {
  const gid = useId();
  const typical = typicalRange && !isCumulative && !ghost;
  const themeColors = useThemeColors();
  const phone = usePhoneChart();
  const negativeColor = "var(--sb-negative, var(--sb-error))";
  const labelColor = themeColors.isDark ? "var(--sb-muted)" : "var(--sb-chart-label)";
  const { containerProps, setTooltipValues, copyModal } = useChartCopyToClipboard({ valueLabel });
  const { weekHighlightDayUtc } = useWeekHighlight();
  const { chartStartDateIso } = useChartStartDate();
  const { zoomDailyYAxis } = useChartAxisZoom();
  const { showWeekendDip } = useWeekendDip();
  const view = ghost ? undefined : adaptiveView;
  const viewMode = view?.mode;
  const viewWindow = view?.window;
  const touchKey = useMemo(
    () => ({ data, typical, chartStartDateIso, viewMode, viewWindow }),
    [data, typical, chartStartDateIso, viewMode, viewWindow],
  );
  const { setContainer: touchContainerRef, pinned, touch, onPointerDownCapture, onPointerUpCapture, onPointerCancelCapture, onPointerMoveCapture } = useTouchChartTooltip(touchKey);

  const filteredData = useMemo(
    () => filterDailySeriesFromIsoDate(data ?? [], chartStartDateIso),
    [data, chartStartDateIso],
  );
  const adaptive = useAdaptiveChart({
    view,
    rows: filteredData,
    valueKey: "value",
    isCumulative,
    firstLiveDateIso,
    phone,
    touch,
    onNeedMoreData,
  });

  // Weekend dip applies to daily (non-cumulative) charts, except Tracks. Adaptive views only keep it for short daily spans.
  const enableWeekendDip = showWeekendDip && !isCumulative && valueLabel !== "Tracks" && adaptive.dailyDetail;

  // Use theme-aware colors from CSS variables
  const requestedColor = color ?? getChartColor("streams", themeColors);
  const effectiveColor = themeColors.isDark ? requestedColor : readableLightChartColor(requestedColor, themeColors.bg);
  const requestedMaColor = maColor ?? (themeColors.isDark ? "#ffffff" : "var(--sb-chart-ma)");
  const effectiveMaColor = themeColors.isDark ? requestedMaColor : readableLightChartColor(requestedMaColor, themeColors.bg);
  const sundayColor = getSundayAccentColor(effectiveColor, { isDark: themeColors.isDark, bgColor: themeColors.bg });

  const annItemsByDate = new Map<string, ManualOverrideAnnotation[]>();
  for (const a of annotations ?? []) {
    if (!a?.date) continue;
    const arr = annItemsByDate.get(a.date) ?? [];
    arr.push(a);
    annItemsByDate.set(a.date, arr);
  }

  // Memoized: at 1,000+ points this chain must not rerun on unrelated state changes (drag selection, pinned tooltip).
  const { chartData, rawChartData, typicalDomain } = useMemo(() => {
    const sourceRows = adaptive.rowsDesc;
    // Reverse data if it's in descending order (newest first) -> charts usually need ascending
    // Compute weekend dip % when enabled (daily charts, not Tracks)
    const weekendDipMap = enableWeekendDip ? computeWeekendDipMap(sourceRows) : null;
    const raw = [...sourceRows].reverse().map((d) => ({
      ...d,
      _overrideItems: (annItemsByDate.get(d.date) ?? null)?.map((a) => ({
        note: a.note,
        title: a.title,
        imageUrl: a.imageUrl ?? null,
      })) ?? null,
      _weekendDipPct: weekendDipMap?.get(d.date) ?? null,
    }));
    const domain = typical ? typicalDailyDomain(raw.map((d) => d.value)) : undefined;
    const dailyClips = domain ? clipDailySeries(raw.map((d) => d.value), domain) : null;
    const maClips = domain ? clipDailySeries(raw.map((d) => d.ma7), domain) : null;
    const rows = raw.map((d, index) => ({
      ...d,
      _rangeValue: dailyClips ? dailyClips[index].value : d.value,
      _rangeEdge: dailyClips?.[index].clipped ?? null,
      _rangeLabel: dailyClips?.[index].showLabel ?? false,
      _rangeMa7: maClips ? maClips[index].value : d.ma7,
      _rangeMaEdge: maClips?.[index].clipped ?? null,
      _rangeMaLabel: maClips?.[index].showLabel ?? false,
    }));
    return { chartData: rows, rawChartData: raw, typicalDomain: domain };
    // annItemsByDate is derived from `annotations` below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adaptive.rowsDesc, annotations, enableWeekendDip, typical]);
  const animateEntrance = useChartEntrance(!ghost && chartData.some(d => d.value != null && Number.isFinite(d.value)));
  const hasMA7 = showMA7 && rawChartData.some((d) => d.ma7 !== null && d.ma7 !== undefined);
  // Zoomed out past the daily limit with an explicit "Daily": the 7-day average is the bold line, daily values faint dots.
  const faintDaily = adaptive.forcedDaily && hasMA7;
  const chartDates = new Set(chartData.map((d) => d.date));
  const annotationDates = [...annItemsByDate.keys()].filter((d) => chartDates.has(d));
  const highlightDates = adaptive.dailyDetail
    ? chartData.filter((d) => isHighlightDayDateUtc(d.date, weekHighlightDayUtc)).map((d) => d.date)
    : [];
  const partialDate = chartData.length > 0 && chartData[chartData.length - 1]._isPartial
    ? chartData[chartData.length - 1].date
    : null;

  // Calculate Y-axis domain:
  // - Cumulative: exact min/max (fills chart, avoids wasted space).
  // - Daily: "zoomed" domain around min/max with padding (improves at-a-glance deltas).
  // - Daily with negatives: always compute domain so negatives are visible (never clamped at 0).
  const v = chartData.map((d) => d.value);
  const ma = hasMA7 ? chartData.map((d) => d.ma7) : [];
  // The previous-year overlay shares the y axis, so it must be inside the domain.
  const prevYear = adaptive.compareOn ? chartData.map((d) => (d as { _prevValue?: number | null })._prevValue) : [];
  const hasNegatives = !isCumulative && [...v, ...ma].some(
    (x) => typeof x === "number" && Number.isFinite(x) && (x as number) < 0,
  );
  const allNonNegativeDaily = !isCumulative && !hasNegatives;

  const yAxisDomain = (() => {
    if (typicalDomain) return typicalDomain;
    if (chartData.length === 0) return undefined;
    if (isCumulative) {
      const values = [...v, ...prevYear].filter((x): x is number => typeof x === "number" && Number.isFinite(x));
      if (!values.length) return undefined;
      return [Math.min(...values), Math.max(...values)] as [number, number];
    }
    if (!zoomDailyYAxis && !hasNegatives) return undefined;
    return computePaddedDomain([...v, ...ma, ...prevYear], {
      clampMinToZero: allNonNegativeDaily,
      padRatio: 0.10,
      minAbsPad: 1,
    });
  })();

  const finiteValues = [...(typical ? chartData.map((d) => d._rangeValue) : v), ...(typical ? chartData.map((d) => d._rangeMa7) : ma), ...prevYear].filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  const dataMax = finiteValues.length ? Math.max(...finiteValues) : 0;
  const dataMin = finiteValues.length ? Math.min(...finiteValues) : 0;
  // Match Recharts' default nice domain, then supply numeric bounds so label
  // placement and every tick use exactly the same scale.
  const fallbackTicks = yAxisDomain ? [] : getNiceTickValues([0, Math.max(1, dataMax)], 5);
  const resolvedYAxisDomain: [number, number] = yAxisDomain ?? [fallbackTicks[0], fallbackTicks[fallbackTicks.length - 1]];
  const domainIncludesZero =
    !isCumulative &&
    (hasNegatives ||
      allNonNegativeDaily ||
      (yAxisDomain != null && yAxisDomain[0] <= 0 && yAxisDomain[1] >= 0));
  const strokeZeroOffset = hasNegatives && dataMax > 0 && dataMin < 0
    ? `${(dataMax / (dataMax - dataMin) * 100).toFixed(2)}%`
    : null;
  // Fill BB spans [dataMax → dataMin] — same as the stroke path.
  const fillZeroOffset = strokeZeroOffset;

  const fmtValue = (n: number) =>
    valueFormat === "usd" ? formatUsd(n) : formatInt(n);

  const fmtYTick = (n: number) => {
    if (yTickFormat === "int") return formatInt(n);
    if (yTickFormat === "usd_compact") return formatCompactMoney(n, formatUsd);
    return formatKmbTick(n);
  };

  const ChartComponent = hasMA7 || adaptive.compareOn ? ComposedChart : AreaChart;
  const { dot: baseDot, activeDot: baseActiveDot } = makeHighlightDayDotRenderers({
    baseColor: effectiveColor,
    highlightColor: sundayColor,
    highlightWeekdayUtc: weekHighlightDayUtc,
    showWeekendDipLabels: false,
    enabled: adaptive.dailyDetail,
    isDark: themeColors.isDark,
  });

  // Hollow point = partial bucket (gaps, unfinished week/month); faint dot = daily value behind a bold 7-day line.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const adaptiveDot = (props: any, radius: number): ReactElement | null => {
    const payload = props?.payload as Record<string, unknown> | undefined;
    const x = Number(props?.cx), y = Number(props?.cy);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (payload?._partialBucket && typeof payload.value === "number") {
      return <circle cx={x} cy={y} r={radius + 0.5} fill="var(--sb-bg)" stroke={effectiveColor} strokeWidth={2} strokeDasharray="2 2" />;
    }
    if (faintDaily && typeof payload?.value === "number" && payload.value >= 0) {
      return <circle cx={x} cy={y} r={radius - 1.5} fill={effectiveColor} fillOpacity={0.35} />;
    }
    return null;
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const renderDot = (props: any) => {
    const val = (props?.payload as Record<string, unknown>)?.value;
    const edge = props?.payload?._rangeEdge;
    if (adaptive.active) {
      const special = adaptiveDot(props, 3);
      if (special) return special;
    }
    if (typical && typeof val === "number" && (edge === "low" || edge === "high")) {
      return <CappedDailyPoint cx={Number(props.cx)} cy={Number(props.cy)} formattedValue={fmtYTick(val)} showLabel={false} edge={edge} color={val < 0 ? negativeColor : effectiveColor} index={Number(props.index)} count={chartData.length} />;
    }
    if (typeof val === "number" && val < 0) {
      const x = Number(props?.cx), y = Number(props?.cy);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      return <circle cx={x} cy={y} r={3} fill={negativeColor} stroke="var(--sb-bg)" strokeWidth={1.5} />;
    }
    return baseDot(props);
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dot = (props: any) => <TouchChartPoint cx={Number(props.cx)} cy={Number(props.cy)} index={Number(props.index)}>{renderDot(props)}</TouchChartPoint>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const activeDot = (props: any) => {
    const val = (props?.payload as Record<string, unknown>)?.value;
    const edge = props?.payload?._rangeEdge;
    if (adaptive.active && props?.payload?._partialBucket && typeof val === "number") {
      return adaptiveDot(props, 4.5);
    }
    if (typical && typeof val === "number" && (edge === "low" || edge === "high")) {
      return <CappedDailyPoint cx={Number(props.cx)} cy={Number(props.cy)} formattedValue={fmtYTick(val)} showLabel={false} edge={edge} color={val < 0 ? negativeColor : effectiveColor} index={Number(props.index)} count={chartData.length} />;
    }
    if (typeof val === "number" && val < 0) {
      const x = Number(props?.cx), y = Number(props?.cy);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      return <circle cx={x} cy={y} r={4} fill={negativeColor} stroke="var(--sb-bg)" strokeWidth={1.5} />;
    }
    return baseActiveDot(props);
  };

  const maDot = (props: { cx?: number; cy?: number; index?: number; payload?: { ma7?: number | null; _rangeMaEdge?: "low" | "high" | null; _rangeMaLabel?: boolean } }) => {
    const val = props.payload?.ma7;
    const edge = props.payload?._rangeMaEdge;
    if (typeof val !== "number") return <g />;
    return <TouchChartPoint cx={Number(props.cx)} cy={Number(props.cy)} index={Number(props.index)}>{!typical || !edge ? <circle cx={props.cx} cy={props.cy} r={3} fill="transparent" pointerEvents="none" /> : <CappedDailyPoint cx={Number(props.cx)} cy={Number(props.cy)} formattedValue={fmtYTick(val)} showLabel={false} edge={edge} color={effectiveMaColor} index={Number(props.index)} count={chartData.length} />}</TouchChartPoint>;
  };

  const pinnedPoint = pinned ? chartData[pinned.index] : undefined;

  return (
    <SectionPerformance name={`daily-series:${valueLabel}`}>
    {adaptive.active && view ? (
      <AdaptiveChartToolbar
        view={view}
        granularity={adaptive.granularity}
        forcedDaily={faintDaily}
        isCumulative={isCumulative}
        bounds={adaptive.bounds}
        phone={phone}
        rootLabel={adaptiveRootLabel}
        onNeedMoreData={onNeedMoreData}
        compareAvailable={adaptive.compareAvailable}
        compareOn={adaptive.compareOn}
        compareColor={effectiveColor}
      />
    ) : null}
    <div
      className="relative w-full overflow-visible outline-none"
      ref={touchContainerRef}
      onPointerDownCapture={onPointerDownCapture}
      onPointerUpCapture={(event) => { containerProps.onPointerUp(); onPointerUpCapture(event); }}
      onPointerCancelCapture={() => { containerProps.onPointerCancel(); onPointerCancelCapture(); }}
      onPointerMoveCapture={onPointerMoveCapture}
      {...(ghost ? {} : { ...containerProps, onClick: adaptive.guardCopyClick(containerProps.onClick) })}
    >
      <ResponsiveContainer width="100%" height={heightPx} minWidth={0} style={{ overflow: "visible" }}>
        <ChartComponent
          data={chartData}
          margin={{ top: 6, right: 6, left: 0, bottom: 0 }}
          style={{ outline: "none" }}
          {...adaptive.chartHandlers}
        >
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              {fillZeroOffset ? (
                <>
                  <stop offset="0%" stopColor={effectiveColor} stopOpacity={0.3} />
                  <stop offset={fillZeroOffset} stopColor={effectiveColor} stopOpacity={0.05} />
                  <stop offset={fillZeroOffset} stopColor={negativeColor} stopOpacity={0.15} />
                  <stop offset="100%" stopColor={negativeColor} stopOpacity={0.4} />
                </>
              ) : (
                <>
                  <stop offset="5%" stopColor={effectiveColor} stopOpacity={0.3} />
                  <stop offset="95%" stopColor={effectiveColor} stopOpacity={0} />
                </>
              )}
            </linearGradient>
            {strokeZeroOffset && (
              <linearGradient id={`${gid}-stroke`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={effectiveColor} stopOpacity={1} />
                <stop offset={strokeZeroOffset} stopColor={effectiveColor} stopOpacity={1} />
                <stop offset={strokeZeroOffset} stopColor={negativeColor} stopOpacity={1} />
                <stop offset="100%" stopColor={negativeColor} stopOpacity={1} />
              </linearGradient>
            )}
          </defs>
          {!ghost ? (
            <CartesianGrid
              strokeDasharray="3 3"
              vertical={false}
              stroke={themeColors.isDark ? "var(--sb-border)" : "var(--sb-chart-grid)"}
            />
          ) : null}
          <XAxis
            dataKey="date"
            tickFormatter={adaptive.active ? adaptive.tickFormatter : formatXAxisTick}
            stroke={labelColor}
            fontSize={10}
            tickLine={false}
            axisLine={false}
            tickMargin={6}
            hide={ghost}
          />
          <YAxis
            stroke={labelColor}
            fontSize={10}
            tickLine={false}
            axisLine={false}
            tick={ghost ? false : <UniformYAxisTick money={yTickFormat === "usd_compact"} isDark={themeColors.isDark} />}
            width={phone ? 40 : 60}
            domain={resolvedYAxisDomain}
            allowDataOverflow={typical}
          />
          {!ghost ? (
            <Tooltip
              active={touch ? false : undefined}
              allowEscapeViewBox={{ x: true, y: true }}
              wrapperStyle={{ zIndex: 10000 }}
              content={({ active, label, payload }) => (
                <DailySeriesTooltip
                  active={active}
                  label={label as string}
                  payload={payload?.filter((entry) => entry.dataKey !== YOY_SERIES_KEY).map((entry) => entry.dataKey === "_rangeValue"
                    ? { ...entry, dataKey: "value", value: entry.payload?.value }
                    : entry.dataKey === "_rangeMa7" ? { ...entry, dataKey: "ma7", value: entry.payload?.ma7 } : entry) as TooltipPayload[]}
                  valueLabel={valueLabel}
                  fmtValue={fmtValue}
                  isDark={themeColors.isDark}
                  chartColor={effectiveColor}
                  isCumulative={isCumulative}
                  formatDate={adaptive.active ? adaptive.formatDate : undefined}
                  onValuesFormatted={(v) => {
                    setTooltipValues(v);
                  }}
                />
              )}
              cursor={{
                stroke: effectiveColor,
                strokeWidth: 1.5,
                strokeDasharray: "5 5",
                opacity: 0.8
              }}
            />
          ) : null}
          {/* Archived history (before the first live snapshot): subtle shading with a label */}
          {adaptive.active && adaptive.archiveShade ? (
            <ReferenceArea
              x1={adaptive.archiveShade.x1}
              x2={adaptive.archiveShade.x2}
              fill={themeColors.isDark ? "#ffffff" : "#000000"}
              fillOpacity={themeColors.isDark ? 0.045 : 0.05}
              stroke="none"
              ifOverflow="hidden"
              label={{ value: "Archived history", position: "insideTopLeft", fontSize: 10, fill: labelColor }}
            />
          ) : null}
          {adaptive.dragArea ? (
            <ReferenceArea
              x1={adaptive.dragArea.x1}
              x2={adaptive.dragArea.x2}
              fill={effectiveColor}
              fillOpacity={0.15}
              stroke={effectiveColor}
              strokeOpacity={0.45}
              ifOverflow="visible"
            />
          ) : null}
          {adaptive.gotoDate ? (
            <ReferenceLine
              x={adaptive.gotoDate}
              stroke={effectiveColor}
              strokeWidth={2}
              strokeDasharray="2 3"
              ifOverflow="visible"
            />
          ) : null}
          {/* Subtle highlight-day indicator (daily charts) */}
          {highlightDates.map((d) => (
            <ReferenceLine
              key={`highlight-${d}`}
              x={d}
              stroke={themeColors.isDark ? sundayColor : "var(--sb-chart-weekend)"}
              strokeOpacity={themeColors.isDark ? 0.10 : 0.14}
              strokeWidth={10}
              strokeDasharray="0"
              ifOverflow="hidden"
            />
          ))}
          {annotationDates.map((d) => (
            <ReferenceLine
              key={`override-${d}`}
              x={d}
              stroke={themeColors.warning}
              strokeOpacity={themeColors.isDark ? 0.35 : 1}
              strokeWidth={2}
              strokeDasharray="4 4"
              ifOverflow="hidden"
            />
          ))}
          {partialDate && (
            <ReferenceLine
              x={partialDate}
              stroke={labelColor}
              strokeOpacity={themeColors.isDark ? 0.5 : 1}
              strokeWidth={1.5}
              strokeDasharray="3 3"
              ifOverflow="hidden"
            />
          )}
          {domainIncludesZero && (
            <ReferenceLine
              y={0}
              stroke={hasNegatives ? negativeColor : "var(--sb-muted)"}
              strokeOpacity={themeColors.isDark ? (hasNegatives ? 0.45 : 0.5) : 1}
              strokeWidth={hasNegatives ? 1 : 1.25}
              strokeDasharray="4 4"
              ifOverflow="hidden"
            />
          )}
          {adaptive.compareOn ? (
            <Line
              type="monotone"
              dataKey={YOY_SERIES_KEY}
              name="Previous year"
              stroke="var(--sb-muted)"
              strokeOpacity={0.85}
              strokeWidth={1.75}
              dot={false}
              activeDot={false}
              isAnimationActive={false}
              connectNulls={false}
            />
          ) : null}
          <Area
            type="monotone"
            dataKey={typical ? "_rangeValue" : "value"}
            name="value"
            stroke={faintDaily ? "transparent" : strokeZeroOffset ? `url(#${gid}-stroke)` : effectiveColor}
            strokeWidth={ghost ? 1.6 : 2}
            fillOpacity={faintDaily ? 0.5 : 1}
            fill={`url(#${gid})`}
            connectNulls={false}
            dot={ghost ? false : dot}
            activeDot={ghost ? false : activeDot}
            isAnimationActive={animateEntrance}
            animationDuration={220}
            animationEasing="ease-out"
          />
          {hasMA7 && (
            <Line
              type="monotone"
              dataKey={typical ? "_rangeMa7" : "ma7"}
              stroke={faintDaily ? effectiveColor : effectiveMaColor}
              strokeWidth={faintDaily ? 2.5 : 3}
              dot={maDot}
              activeDot={typical ? maDot : undefined}
              isAnimationActive={false}
              strokeDasharray={faintDaily ? undefined : "6 4"}
              connectNulls={false}
              name="ma7"
            />
          )}
          {!ghost && <DailyChartLabels phone={phone} showDips={enableWeekendDip && showPercentageLabels} isDark={themeColors.isDark}
            points={chartData.map(d => ({ date: d.date, value: d._rangeValue, ma7: d._rangeMa7, dip: d._weekendDipPct,
              edge: d._rangeEdge, maEdge: d._rangeMaEdge, partial: d.date === partialDate,
              capColor: (d.value ?? 0) < 0 ? negativeColor : effectiveColor, maCapColor: effectiveMaColor,
              capLabel: typical && d._rangeLabel && d.value != null ? fmtYTick(d.value) : undefined,
              maCapLabel: hasMA7 && typical && d._rangeMaLabel && d.ma7 != null ? fmtYTick(d.ma7) : undefined,
            }))} />}
        </ChartComponent>
      </ResponsiveContainer>
      {pinnedPoint && pinned && !ghost ? (
        <div data-sb-pinned-tooltip style={{ position: "absolute", left: pinned.x + 12,
          top: Math.max(0, Math.min(heightPx - 100, pinned.y)), zIndex: 10000 }}>
          <DailySeriesTooltip active label={pinnedPoint.date}
            payload={[
              ...(pinnedPoint.value != null ? [{ dataKey: "value", value: pinnedPoint.value, payload: pinnedPoint }] : []),
              ...(pinnedPoint.ma7 != null && hasMA7 ? [{ dataKey: "ma7", value: pinnedPoint.ma7, payload: pinnedPoint }] : []),
            ]}
            valueLabel={valueLabel} fmtValue={fmtValue} isDark={themeColors.isDark}
            chartColor={effectiveColor} onValuesFormatted={setTooltipValues} isCumulative={isCumulative}
            formatDate={adaptive.active ? adaptive.formatDate : undefined}
            onZoomHere={adaptive.active && adaptive.granularity !== "daily" ? () => adaptive.drillInto(pinnedPoint.date) : undefined} />
        </div>
      ) : null}
      {ghost ? null : copyModal}
    </div>
    </SectionPerformance>
  );
});
