import { bucketStartIso } from "@/components/charts/aggregateSeries";
import { filterDailySeriesFromIsoDate } from "@/components/charts/chartUtils";
import { isOwnCatalogLabelKey } from "@/lib/competitors/ownCatalog";
import { addDaysISO } from "@/lib/sotDates";

import { buildWeeklyLabelBuckets, flagAnomalousDays, smoothTrendSeriesMa7 } from "./competitorMa7";
import type { CompareView, CompetitorTrendMode, LabelDailyPoint } from "./competitorsTypes";
import { ALL_COMPETITORS_LABEL_KEY, buildAllCompetitorsSeries } from "./competitorWorkspaceAnalytics";

export const INDEX_BASELINE = 100;

export function indexVisibleValues(values: (number | null)[]) {
  const baseline = values.find((value) => value != null) ?? null;
  return {
    baseline,
    values: values.map((value) =>
      value == null || baseline == null || baseline === 0 ? null : (value / baseline) * INDEX_BASELINE,
    ),
  };
}

export function percentChange(baseline: number | null, value: number | null): number | null {
  return baseline == null || baseline === 0 || value == null ? null : (value / baseline - 1) * 100;
}

/** Keep the input order, using input order as the tie-breaker when endpoints share a height. */
export function nudgeEndLabelPositions(desired: number[], minGap: number, top: number, bottom: number): number[] {
  if (desired.length === 0) return [];
  const ordered = desired.map((y, index) => ({ y, index })).sort((a, b) => a.y - b.y || a.index - b.index);
  const gap = Math.min(minGap, (bottom - top) / Math.max(1, ordered.length - 1));
  const placed = ordered.map(({ y }) => Math.max(top, Math.min(bottom, y)));

  for (let i = 1; i < placed.length; i++) placed[i] = Math.max(placed[i], placed[i - 1] + gap);
  placed[placed.length - 1] = Math.min(bottom, placed[placed.length - 1]);
  for (let i = placed.length - 2; i >= 0; i--) placed[i] = Math.min(placed[i], placed[i + 1] - gap);

  const result: number[] = [];
  ordered.forEach(({ index }, i) => { result[index] = placed[i]; });
  return result;
}

export type TrendDate = {
  date: string;
  streams: Map<string, number | null>;
  values: Map<string, number | null>;
};

export function prepareCompetitorTrend(
  series: LabelDailyPoint[],
  selected: string[],
  view: CompareView,
  mode: CompetitorTrendMode,
  startDate: string,
) {
  // The own catalog draws on top even after its selection order changes.
  const labels = new Set(selected);
  const competitorKeys = [...labels].filter((key) => !isOwnCatalogLabelKey(key));
  // On an absolute scale the combined total would flatten every single label again.
  const showCombined = mode === "indexed" && competitorKeys.length >= 2;
  const keys = [
    ...competitorKeys,
    ...(showCombined ? [ALL_COMPETITORS_LABEL_KEY] : []),
    ...[...labels].filter(isOwnCatalogLabelKey),
  ];
  const raw = series.filter((point) => labels.has(point.label_key));
  const flagged = flagAnomalousDays(raw);
  const competitorGlitchDates = new Set(competitorKeys.flatMap((key) => [...(flagged.get(key) ?? [])]));
  const combined = buildAllCompetitorsSeries(raw, competitorKeys);
  // One corrupt constituent makes a combined observation unreliable.
  const clean = [...raw, ...combined].map((point) => {
    const glitches = point.label_key === ALL_COMPETITORS_LABEL_KEY ? competitorGlitchDates : flagged.get(point.label_key);
    return {
      ...point,
      daily_streams_net: glitches?.has(point.date) || !Number.isFinite(point.daily_streams_net)
        ? null
        : point.daily_streams_net,
    };
  });
  // A label's first six days only have part of a week behind them, so their averages swing with the weekday mix.
  const firstFullWindow = new Map<string, string>();
  for (const point of clean) {
    const full = addDaysISO(point.date, 6);
    const known = firstFullWindow.get(point.label_key);
    if (!known || full < known) firstFullWindow.set(point.label_key, full);
  }
  const smoothed = view === "ma7"
    ? smoothTrendSeriesMa7(clean).filter((point) => point.date >= firstFullWindow.get(point.label_key)!)
    : clean;
  const visible = filterDailySeriesFromIsoDate(smoothed, startDate);
  const observations = view === "weekly"
    ? buildWeeklyLabelBuckets(visible)
    : visible.map((point) => ({ date: point.date, labelKey: point.label_key, streams: point.daily_streams_net }));

  const byDate = new Map<string, TrendDate>();
  for (const { date, labelKey, streams } of observations) {
    let row = byDate.get(date);
    if (!row) {
      row = { date, streams: new Map(), values: new Map() };
      byDate.set(date, row);
    }
    row.streams.set(labelKey, streams);
  }
  const dates = [...byDate.keys()].sort();
  const rows: TrendDate[] = [];
  for (let date = dates[0]; date && date <= dates[dates.length - 1]; date = addDaysISO(date, view === "weekly" ? 7 : 1)) {
    rows.push(byDate.get(date) ?? { date, streams: new Map(), values: new Map() });
  }
  const lines = keys.map((key) => {
    const streams = rows.map((row) => row.streams.get(key) ?? null);
    const indexed = indexVisibleValues(streams);
    const values = mode === "indexed" ? indexed.values : streams;
    let end: { index: number; value: number } | null = null;
    let pointCount = 0;
    for (const [index, value] of values.entries()) {
      rows[index].values.set(key, value);
      if (value != null) {
        pointCount++;
        end = { index, value };
      }
    }
    const lastStreams = streams.findLast((value) => value != null) ?? null;
    return {
      key,
      baseline: indexed.baseline,
      end,
      pointCount,
      change: percentChange(indexed.baseline, lastStreams),
      valueAt: (row: TrendDate) => row.values.get(key),
    };
  });
  const glitchDates = new Set<string>();
  for (const dates of flagged.values()) {
    for (const date of dates) {
      if (date >= startDate && byDate.has(view === "weekly" ? bucketStartIso(date, "weekly") : date)) {
        glitchDates.add(date);
      }
    }
  }
  return { rows, lines, glitchCount: glitchDates.size };
}
