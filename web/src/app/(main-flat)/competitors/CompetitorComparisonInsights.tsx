"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { Chip, ChipGroup } from "@/components/ui/Chip";
import { formatKmbTick } from "@/components/charts/chartUtils";
import { getChartTooltipStyle, useThemeColors } from "@/components/charts/useThemeColors";
import { formatInt } from "@/lib/format";
import { isOwnCatalogLabelKey } from "@/lib/competitors/ownCatalog";
import { readStoredString, writeStoredString } from "@/lib/storage";

import {
  ALL_COMPETITORS_LABEL_KEY,
  ALL_COMPETITORS_NAME,
  buildAllCompetitorsSeries,
  buildBenchmarkRows,
  buildShareRows,
  type BenchmarkMode,
} from "./competitorWorkspaceAnalytics";
import { smoothLabelSeriesMa7 } from "./competitorMa7";
import type { LabelDailyPoint, LabelRow } from "./competitorsTypes";
import { labelColor } from "./competitorsUtils";
import { hasSelectedHistoryError, parseComparisonSelection } from "./competitorComparisonAdapter";
import { SectionErrorState } from "@/components/ui/DataStates";
import { useNavigationRouter as useRouter } from "@/components/shell/useNavigationRouter";

const BENCHMARK_MA7_STORAGE = "sb:competitors-benchmark-ma7";

const MODE_LABEL: Record<BenchmarkMode, string> = {
  absolute: "Absolute",
  indexed: "Indexed 100",
  per_track: "Per track",
  median_growth: "Growth vs median",
};

function formatBenchmarkValue(value: number, mode: BenchmarkMode): string {
  if (mode === "absolute") return formatInt(Math.round(value));
  if (mode === "per_track") return `${formatInt(Math.round(value))} / track`;
  if (mode === "indexed") return value.toFixed(1);
  return `${value >= 0 ? "+" : ""}${value.toFixed(1)} pp`;
}

export function CompetitorComparisonInsights({
  labels,
  labelSeries,
  labelSeriesErrors,
}: {
  labels: LabelRow[];
  labelSeries: LabelDailyPoint[];
  labelSeriesErrors: { competitors: boolean; ownCatalog: boolean };
}) {
  const router = useRouter();
  const colors = useThemeColors();
  const tooltipStyle = getChartTooltipStyle(colors);
  const searchParams = useSearchParams();
  const [benchmarkMode, setBenchmarkMode] = useState<BenchmarkMode>("indexed");
  const [ma7On, setMa7On] = useState(() => readStoredString(BENCHMARK_MA7_STORAGE) !== "0");
  const toggleMa7 = () => {
    setMa7On((prev) => {
      writeStoredString(BENCHMARK_MA7_STORAGE, prev ? "0" : "1");
      return !prev;
    });
  };
  const activeLabels = useMemo(() => labels.filter((label) => label.is_active !== false), [labels]);
  const selectedLabels = useMemo(() => {
    return parseComparisonSelection(searchParams.get("labels"), new Set(activeLabels.map((label) => label.label_key)))
      ?? activeLabels.map((label) => label.label_key);
  }, [activeLabels, searchParams]);
  const historyUnavailable = hasSelectedHistoryError(selectedLabels, labelSeriesErrors);
  const selectedRows = useMemo(
    () => activeLabels.filter((label) => selectedLabels.includes(label.label_key)),
    [activeLabels, selectedLabels],
  );
  const competitorLabels = useMemo(
    () => selectedRows.filter((label) => !isOwnCatalogLabelKey(label.label_key)),
    [selectedRows],
  );
  const competitorKeys = useMemo(() => competitorLabels.map((label) => label.label_key), [competitorLabels]);
  // Combined line is summed from raw days first, then smoothed, so MA7 gaps match the per-label lines.
  const benchmarkSeries = useMemo(() => {
    const withAll = [...labelSeries, ...buildAllCompetitorsSeries(labelSeries, competitorKeys)];
    return ma7On ? smoothLabelSeriesMa7(withAll) : withAll;
  }, [competitorKeys, labelSeries, ma7On]);
  const showAllCompetitors = competitorKeys.length >= 2;
  const benchmarkRows = useMemo(
    () =>
      buildBenchmarkRows(
        benchmarkSeries,
        showAllCompetitors ? [...selectedLabels, ALL_COMPETITORS_LABEL_KEY] : selectedLabels,
        benchmarkMode,
        competitorKeys,
      ).slice(-60),
    [benchmarkMode, benchmarkSeries, competitorKeys, selectedLabels, showAllCompetitors],
  );
  const shareRows = useMemo(
    () => buildShareRows(benchmarkSeries, competitorKeys, 60),
    [benchmarkSeries, competitorKeys],
  );

  const referenceValue = benchmarkMode === "indexed" ? 100 : benchmarkMode === "median_growth" ? 0 : null;
  const yTick = (value: number) => {
    if (benchmarkMode === "absolute") return formatKmbTick(value);
    if (benchmarkMode === "per_track") return formatKmbTick(value);
    return `${Math.round(value)}${benchmarkMode === "median_growth" ? "pp" : ""}`;
  };

  return (
    <div className="space-y-4">
      {historyUnavailable ? <SectionErrorState title="Stream history is incomplete" message="Some selected stream history could not be loaded." retry={() => router.refresh()} /> : null}
      <section className="sb-card p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold">Own catalog benchmark</h2>
            <p className="mt-1 text-xs" style={{ color: colors.muted }}>
              {benchmarkMode === "median_growth"
                ? "Daily growth gap from the selected competitor median; zero means in line with peers."
                : "Each series is indexed to the mean of its first seven positive days shown, so every line starts near 100 at the left edge."}
            </p>
          </div>
          <div className="flex max-w-full items-center gap-2 overflow-x-auto pb-1">
            <Chip selected={ma7On} onClick={toggleMa7} title="Smooth daily streams with a 7-day average">
              MA7
            </Chip>
            <ChipGroup segmented aria-label="Benchmark mode">
              {(Object.keys(MODE_LABEL) as BenchmarkMode[]).map((mode) => (
                <Chip key={mode} segmented selected={benchmarkMode === mode} onClick={() => setBenchmarkMode(mode)}>
                  {MODE_LABEL[mode]}
                </Chip>
              ))}
            </ChipGroup>
          </div>
        </div>

        {historyUnavailable ? null : !selectedRows.length ? <p className="mt-3 text-sm" style={{ color: colors.muted }}>Select a label to compare stream history.</p> : benchmarkMode === "median_growth" && !competitorKeys.length ? <p className="mt-3 text-sm" style={{ color: colors.muted }}>Select a competitor to compare growth with peers.</p> : <div className="mt-3 h-80 min-w-0">
          <ResponsiveContainer
            width="100%"
            height="100%"
            minWidth={0}
            initialDimension={{ width: 960, height: 320 }}
          >
            <LineChart data={benchmarkRows} margin={{ top: 10, right: 18, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={colors.border} vertical={false} />
              <XAxis dataKey="date" minTickGap={28} tick={{ fill: colors.muted, fontSize: 10 }} tickFormatter={(value) => String(value).slice(5)} />
              <YAxis tick={{ fill: colors.muted, fontSize: 10 }} tickFormatter={yTick} width={52} />
              {referenceValue != null ? <ReferenceLine y={referenceValue} stroke={colors.muted} strokeDasharray="4 4" /> : null}
              <Tooltip
                contentStyle={tooltipStyle}
                formatter={(value, name) => {
                  const label =
                    name === "__median"
                      ? "Competitor median"
                      : name === ALL_COMPETITORS_LABEL_KEY
                        ? ALL_COMPETITORS_NAME
                        : selectedRows.find((row) => row.label_key === name)?.display_name ?? name;
                  return [formatBenchmarkValue(Number(value ?? 0), benchmarkMode), label];
                }}
              />
              {selectedRows.map((label, index) => (
                <Line
                  key={label.label_key}
                  type="monotone"
                  dataKey={label.label_key}
                  name={label.label_key}
                  stroke={labelColor(label, index)}
                  strokeWidth={isOwnCatalogLabelKey(label.label_key) ? 3 : 1.8}
                  strokeDasharray={isOwnCatalogLabelKey(label.label_key) ? undefined : ""}
                  dot={false}
                  activeDot={{ r: 3 }}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
              {showAllCompetitors ? (
                <Line
                  type="monotone"
                  dataKey={ALL_COMPETITORS_LABEL_KEY}
                  name={ALL_COMPETITORS_LABEL_KEY}
                  stroke={colors.text}
                  strokeWidth={3}
                  strokeDasharray="6 4"
                  dot={false}
                  activeDot={{ r: 3 }}
                  connectNulls
                  isAnimationActive={false}
                />
              ) : null}
            </LineChart>
          </ResponsiveContainer>
        </div>}
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {selectedRows.map((label, index) => (
            <span key={label.label_key} className="inline-flex items-center gap-1.5 text-[10px]" style={{ color: colors.muted }}>
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: labelColor(label, index) }} />
              {label.display_name}
            </span>
          ))}
          {showAllCompetitors ? (
            <span className="inline-flex items-center gap-1.5 text-[10px]" style={{ color: colors.muted }}>
              <span className="h-0 w-3 border-t-2 border-dashed" style={{ borderColor: colors.text }} />
              {ALL_COMPETITORS_NAME}
            </span>
          ) : null}
        </div>
      </section>

      <section className="sb-card p-4">
        <div>
          <h2 className="text-sm font-semibold">Tracked stream share</h2>
          <p className="mt-1 text-xs" style={{ color: colors.muted }}>
            Share of selected competitor-label daily streams. Tracks present under multiple labels count in each label.
          </p>
        </div>
        {!selectedRows.length ? <p className="mt-3 text-sm" style={{ color: colors.muted }}>Select a competitor to view tracked stream share.</p> : historyUnavailable ? null : !competitorKeys.length ? <p className="mt-3 text-sm" style={{ color: colors.muted }}>Select a competitor to view tracked stream share.</p> : <div className="mt-3 h-72 min-w-0">
          <ResponsiveContainer
            width="100%"
            height="100%"
            minWidth={0}
            initialDimension={{ width: 960, height: 288 }}
          >
            <AreaChart data={shareRows} margin={{ top: 8, right: 16, bottom: 0, left: -8 }}>
              <CartesianGrid stroke={colors.border} vertical={false} />
              <XAxis dataKey="date" minTickGap={30} tick={{ fill: colors.muted, fontSize: 10 }} tickFormatter={(value) => String(value).slice(5)} />
              <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={{ fill: colors.muted, fontSize: 10 }} tickFormatter={(value) => `${Math.round(value)}%`} />
              <Tooltip
                contentStyle={tooltipStyle}
                formatter={(value, name) => [
                  `${Number(value ?? 0).toFixed(1)}%`,
                  competitorLabels.find((label) => label.label_key === name)?.display_name ?? name,
                ]}
              />
              {competitorLabels.map((label, index) => (
                <Area
                  key={label.label_key}
                  type="monotone"
                  dataKey={label.label_key}
                  name={label.label_key}
                  stackId="share"
                  stroke={labelColor(label, index)}
                  fill={labelColor(label, index)}
                  fillOpacity={0.58}
                  isAnimationActive={false}
                />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        </div>}
      </section>
    </div>
  );
}
