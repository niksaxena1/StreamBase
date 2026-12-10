"use client";

import { useMemo, useState, type FocusEvent } from "react";
import {
  CartesianGrid, DefaultZIndexes, Line, LineChart, ReferenceLine, ResponsiveContainer,
  Tooltip, XAxis, YAxis, ZIndexLayer, getNiceTickValues, usePlotArea,
} from "recharts";

import { weekdayOf } from "@/components/charts/aggregateSeries";
import { computePaddedDomain, formatKmbTick } from "@/components/charts/chartUtils";
import { GLASS_TOOLTIP_SURFACE, getChartAxisStyle, useThemeColors } from "@/components/charts/useThemeColors";
import { ViewportAwareTooltip } from "@/components/charts/ViewportAwareTooltip";
import { isOwnCatalogLabelKey, ownCatalogAccentCssColor } from "@/lib/competitors/ownCatalog";
import { formatDisplayDate, formatDisplayDayMonth, formatInt } from "@/lib/format";

import { INDEX_BASELINE, nudgeEndLabelPositions, percentChange, prepareCompetitorTrend, type TrendDate } from "./competitorTrend";
import {
  COMPETITOR_CHART_EMPTY_MESSAGE, COMPETITOR_CHART_MIN_HEIGHT,
  type CompareView, type CompetitorTrendMode, type LabelDailyPoint,
} from "./competitorsTypes";
import { ALL_COMPETITORS_LABEL_KEY, ALL_COMPETITORS_NAME } from "./competitorWorkspaceAnalytics";

const END_LABEL_GAP = 16;
const END_LABEL_MARGIN = 186;
const COMBINED_DASH = "6 4";
const FOCUS_OUTLINE = "focus-visible:outline-1 focus-visible:outline-[var(--sb-accent)]";
const CHANGE_TRANSITION = "transition-[opacity,stroke-width,stroke-opacity] duration-150 motion-reduce:transition-none";
const LINE_TRANSITION = "[&_.recharts-line-curve]:transition-[stroke-width,stroke-opacity] [&_.recharts-line-curve]:duration-150 motion-reduce:[&_.recharts-line-curve]:transition-none";

function previewOnKeyboardFocus(event: FocusEvent, preview: () => void) {
  if (event.currentTarget.matches(":focus-visible")) preview();
}

type TrendLine = ReturnType<typeof prepareCompetitorTrend>["lines"][number] & {
  name: string;
  color: string;
  dash?: string;
  width: number;
  opacity: number;
};

function formatChange(change: number) {
  const amount = Math.abs(change).toFixed(1);
  const sign = amount === "0.0" ? "" : change < 0 ? "−" : "+";
  return `${sign}${amount}%`;
}

function truncateName(name: string) {
  const characters = Array.from(name);
  return characters.length > 18 ? `${characters.slice(0, 17).join("")}…` : name;
}

function TrendTooltip({ row, lines, mode }: { row: TrendDate; lines: TrendLine[]; mode: CompetitorTrendMode }) {
  return (
    <ViewportAwareTooltip>
      <div
        className="rounded-lg border p-3 text-xs text-[var(--sb-text)] shadow-[var(--sb-shadow-compact)]"
        style={{ ...GLASS_TOOLTIP_SURFACE, borderColor: "var(--sb-border)" }}
      >
        <div className="mb-1.5 font-medium">{formatDisplayDate(row.date)}</div>
        <div className="divide-y divide-[color:var(--sb-border)]">
          {lines.map((line) => {
            const streams = row.streams.get(line.key);
            if (streams == null) return null;
            const index = row.values.get(line.key);
            const change = percentChange(line.baseline, streams);
            return (
              <div key={line.key} className="flex flex-wrap items-baseline justify-between gap-x-4 py-0.5">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: line.color }} />
                  {line.name}
                </span>
                <span className="tabular-nums">
                  {mode === "indexed" && index != null && change != null ? (
                    <><strong>{index.toFixed(1)}</strong> ({formatChange(change)}) · </>
                  ) : null}
                  <span className="text-[var(--sb-muted)]">{formatInt(Math.round(streams))} streams</span>
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </ViewportAwareTooltip>
  );
}

function TrendEndLabels({ lines, rowCount, domain, pinned, preview, pin }: {
  lines: TrendLine[];
  rowCount: number;
  domain: [number, number];
  pinned: string | null;
  preview: (key: string | null, source: "focus" | "hover") => void;
  pin: (key: string) => void;
}) {
  const plot = usePlotArea();
  if (!plot || plot.width <= 0 || plot.height <= 0) return null;
  const plotRight = plot.x + plot.width;
  const endpoints = lines.flatMap((line) => line.end ? [{
    line,
    x: plot.x + line.end.index / (rowCount - 1) * plot.width,
    y: plot.y + (domain[1] - line.end.value) / (domain[1] - domain[0]) * plot.height,
  }] : []);
  const positioned = nudgeEndLabelPositions(endpoints.map(({ y }) => y), END_LABEL_GAP, plot.y + 7, plot.y + plot.height - 7);

  return (
    <ZIndexLayer zIndex={DefaultZIndexes.line + 2}>
      {endpoints.map(({ line, x, y }, index) => {
        const labelY = positioned[index];
        const change = line.change == null ? "" : ` ${formatChange(line.change)}`;
        return (
          <g key={line.key}>
            <path
              d={`M${x},${y} H${plotRight + 3} L${plotRight + 12},${labelY}`}
              fill="none"
              stroke={line.color}
              strokeDasharray={x < plotRight - 1 ? "2 3" : line.dash}
              strokeOpacity={line.opacity * 0.55}
              className={CHANGE_TRANSITION}
              pointerEvents="none"
            />
            <foreignObject
              x={plotRight + 16}
              y={labelY - END_LABEL_GAP / 2}
              width={END_LABEL_MARGIN - 18}
              height={END_LABEL_GAP}
            >
              <button
                type="button"
                aria-pressed={pinned === line.key}
                aria-label={line.name + change}
                title={line.name + change}
                className={`flex h-full max-w-full cursor-pointer select-none items-center gap-1 rounded-sm text-[11px] text-[var(--sb-text)] focus-visible:outline-offset-[-1px] ${FOCUS_OUTLINE} ${CHANGE_TRANSITION}`}
                style={{ fontWeight: line.width === 3 ? 600 : 500, opacity: line.opacity === 0.2 ? 0.2 : 1 }}
                onMouseEnter={() => preview(line.key, "hover")}
                onMouseLeave={() => preview(null, "hover")}
                onFocus={(event) => {
                  event.stopPropagation();
                  previewOnKeyboardFocus(event, () => preview(line.key, "focus"));
                }}
                onBlur={() => preview(null, "focus")}
                onClick={(event) => {
                  event.stopPropagation();
                  pin(line.key);
                }}
                onKeyDown={(event) => event.stopPropagation()}
              >
                <span className="truncate">{truncateName(line.name)}</span>
                {change ? <span className="shrink-0 tabular-nums">{change}</span> : null}
              </button>
            </foreignObject>
          </g>
        );
      })}
    </ZIndexLayer>
  );
}

export function CompetitorTrendChart({
  series, selected, view, mode, startDate, seriesColors, seriesLabels, onDateClick,
}: {
  series: LabelDailyPoint[];
  selected: string[];
  view: CompareView;
  mode: CompetitorTrendMode;
  startDate: string;
  seriesColors: Record<string, string>;
  seriesLabels: Record<string, string>;
  onDateClick?: (date: string) => void;
}) {
  const colors = useThemeColors();
  const { rows, lines: trendLines, glitchCount } = useMemo(
    () => prepareCompetitorTrend(series, selected, view, mode, startDate),
    [series, selected, view, mode, startDate],
  );
  const [wide, setWide] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const active = [hovered, focused, pinned].find((key) => trendLines.some((line) => line.key === key && line.end));
  const preview = (key: string | null, source: "focus" | "hover") => (source === "focus" ? setFocused : setHovered)(key);
  const pin = (key: string) => setPinned((current) => current === key ? null : key);
  const lines = trendLines.map((line): TrendLine => {
    const combined = line.key === ALL_COMPETITORS_LABEL_KEY;
    const own = isOwnCatalogLabelKey(line.key);
    return {
      ...line,
      name: combined ? ALL_COMPETITORS_NAME : seriesLabels[line.key] ?? line.key,
      color: combined ? colors.text : own ? ownCatalogAccentCssColor() : seriesColors[line.key] ?? colors.muted,
      dash: combined ? COMBINED_DASH : undefined,
      width: own || line.key === active ? 3 : combined ? 2.5 : 1.5,
      opacity: active ? (line.key === active ? 1 : 0.2) : own || combined ? 1 : 0.7,
    };
  });
  const indexed = mode === "indexed";
  const weekly = view === "weekly";
  const hasTrend = trendLines.some((line) => line.pointCount >= 2);
  const { domain, indexTicks, thursdays } = useMemo(() => {
    const values = indexed ? [INDEX_BASELINE] : [];
    const thursdays: string[] = [];
    for (const row of rows) {
      if (!weekly && weekdayOf(row.date) === 4) thursdays.push(row.date);
      for (const value of row.values.values()) {
        if (value != null) values.push(value);
      }
    }
    const domain = computePaddedDomain(values, { clampMinToZero: !indexed }) ?? [0, 1] as [number, number];
    const [min, max] = domain;
    const indexTicks = indexed ? [
      INDEX_BASELINE,
      ...getNiceTickValues(domain, 5).filter((tick) =>
        tick >= min && tick <= max && Math.abs(tick - INDEX_BASELINE) > (max - min) / 14,
      ),
    ].sort((a, b) => a - b) : undefined;
    return { domain, indexTicks, thursdays };
  }, [indexed, rows, weekly]);

  const openDate = weekly ? undefined : onDateClick;
  const height = wide
    ? Math.max(COMPETITOR_CHART_MIN_HEIGHT, lines.filter((line) => line.end).length * END_LABEL_GAP + 50)
    : COMPETITOR_CHART_MIN_HEIGHT;
  const emptyMessage = !selected.length ? COMPETITOR_CHART_EMPTY_MESSAGE : "Not enough days yet to draw a trend";

  return (
    <div className="min-w-0 space-y-2">
      {lines.length ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1" role="group" aria-label="Highlight a chart series">
          {lines.map((line) => (
            <button
              key={line.key}
              type="button"
              aria-pressed={pinned === line.key && !!line.end}
              disabled={!line.end}
              className={`inline-flex items-center gap-1.5 rounded-sm text-xs disabled:text-[var(--sb-muted)] ${FOCUS_OUTLINE} ${CHANGE_TRANSITION}`}
              style={{ opacity: active && line.end && active !== line.key ? 0.5 : 1 }}
              onMouseEnter={() => preview(line.key, "hover")}
              onMouseLeave={() => preview(null, "hover")}
              onFocus={(event) => previewOnKeyboardFocus(event, () => preview(line.key, "focus"))}
              onBlur={() => preview(null, "focus")}
              onClick={() => pin(line.key)}
            >
              <svg width={16} height={8} aria-hidden="true">
                <line x1={0} x2={16} y1={4} y2={4} stroke={line.end ? line.color : colors.muted}
                  strokeWidth={line.width} strokeDasharray={line.dash} className={CHANGE_TRANSITION} />
              </svg>
              {line.name}
              {!line.end && (line.baseline === 0 && indexed ? " (zero start)" : " (no data)")}
            </button>
          ))}
        </div>
      ) : null}

      {!hasTrend ? (
        <div className="flex items-center justify-center px-4 text-center text-sm text-[var(--sb-muted)]"
          style={{ height: COMPETITOR_CHART_MIN_HEIGHT }}>
          {emptyMessage}
        </div>
      ) : (
        <div className={openDate ? "cursor-pointer" : undefined}>
          <ResponsiveContainer width="100%" height={height} minWidth={0} onResize={(width) => setWide(width >= 640)}>
            <LineChart
              data={rows}
              margin={{ top: 8, left: 0, right: wide ? END_LABEL_MARGIN : 12, bottom: 0 }}
              onClick={openDate ? ({ activeLabel }) => {
                if (typeof activeLabel === "string") openDate(activeLabel);
              } : undefined}
            >
              <CartesianGrid vertical={false} stroke="var(--sb-border)" />
              <XAxis
                {...getChartAxisStyle(colors)}
                dataKey="date"
                scale="point"
                tickMargin={6}
                interval="preserveStartEnd"
                minTickGap={22}
                tickFormatter={(date: string) => date === rows[0].date || date.slice(5, 7) === "01"
                  ? formatDisplayDate(date)
                  : formatDisplayDayMonth(date)}
              />
              <YAxis
                {...getChartAxisStyle(colors)}
                width={48}
                domain={domain}
                ticks={indexTicks}
                allowDataOverflow
                tickFormatter={indexed ? (value: number) => value.toLocaleString("en", { maximumFractionDigits: 1 }) : formatKmbTick}
              />
              {indexed ? <ReferenceLine y={INDEX_BASELINE} stroke={colors.muted} strokeOpacity={0.45} zIndex={DefaultZIndexes.line - 1} /> : null}
              {thursdays.map((date) => (
                <ReferenceLine
                  key={date} x={date} stroke={colors.muted} strokeOpacity={0.35}
                  strokeDasharray="1 4" strokeLinecap="round" zIndex={DefaultZIndexes.line - 1}
                />
              ))}
              <Tooltip
                active={hovered || focused ? false : undefined}
                cursor={{ stroke: colors.muted, strokeOpacity: 0.65 }}
                content={({ active, label }) => {
                  const row = active ? rows.find(({ date }) => date === label) : undefined;
                  return row && [...row.streams.values()].some((value) => value != null)
                    ? <TrendTooltip row={row} lines={lines} mode={mode} />
                    : null;
                }}
              />
              {lines.filter((line) => line.end).map((line) => (
                <Line
                  key={line.key}
                  name={line.name}
                  dataKey={line.valueAt}
                  stroke={line.color}
                  strokeWidth={line.width}
                  strokeOpacity={line.opacity}
                  strokeDasharray={line.dash}
                  zIndex={DefaultZIndexes.line + (isOwnCatalogLabelKey(line.key) ? 1 : 0)}
                  className={LINE_TRANSITION}
                  dot={false}
                  activeDot={{ r: 3, fill: line.color, stroke: "var(--sb-surface)", opacity: line.opacity }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              ))}
              {wide ? (
                <TrendEndLabels
                  lines={lines} rowCount={rows.length} domain={domain}
                  pinned={pinned} preview={preview} pin={pin}
                />
              ) : null}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {hasTrend && !weekly ? (
        <p className="text-xs text-[var(--sb-muted)]">Dotted lines: Thursdays (weekly report day)</p>
      ) : null}
      {glitchCount > 0 ? (
        <p className="text-xs text-[var(--sb-muted)]">
          {glitchCount === 1 ? "1 day with a count glitch is" : `${glitchCount} days with count glitches are`} left out of the averages.
        </p>
      ) : null}
    </div>
  );
}
