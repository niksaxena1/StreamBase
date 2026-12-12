import type { CollectorDailyData } from "@/components/charts/CollectorComparisonChart";
import { bucketStartIso, weekdayOf } from "@/components/charts/aggregateSeries";
import { isoDateToIsoWeekKey } from "@/components/charts/chartUtils";
import { addDaysISO } from "@/lib/sotDates";

import type { LabelDailyPoint } from "./competitorsTypes";

const MIN_DAYS = 5;
const TREND_MIN_DAYS = 4;

export type LabelStreamDay = Omit<LabelDailyPoint, "daily_streams_net"> & { daily_streams_net: number | null };

function groupLabelDays<T extends LabelStreamDay>(series: T[]): Map<string, Map<string, T>> {
  const byLabel = new Map<string, Map<string, T>>();
  for (const point of series) {
    let days = byLabel.get(point.label_key);
    if (!days) {
      days = new Map();
      byLabel.set(point.label_key, days);
    }
    days.set(point.date, point);
  }
  return byLabel;
}

/** Flag negative counts and unusually low days against the same label's nearby counts. */
export function flagAnomalousDays(series: LabelDailyPoint[]): Map<string, Set<string>> {
  const flagged = new Map<string, Set<string>>();
  for (const [label, days] of groupLabelDays(series)) {
    const dates = new Set<string>();
    for (const [date, point] of days) {
      const value = point.daily_streams_net;
      if (value < 0) {
        dates.add(date);
        continue;
      }
      const neighbours: number[] = [];
      for (let offset = -7; offset <= 7; offset++) {
        if (offset === 0) continue;
        const count = days.get(addDaysISO(date, offset))?.daily_streams_net;
        if (count != null && Number.isFinite(count)) neighbours.push(count);
      }
      if (neighbours.length < 4) continue;
      neighbours.sort((a, b) => a - b);
      const middle = Math.floor(neighbours.length / 2);
      const median = (neighbours[middle] + neighbours[Math.ceil(neighbours.length / 2) - 1]) / 2;
      if (value < median * 0.25) dates.add(date);
    }
    if (dates.size) flagged.set(label, dates);
  }
  return flagged;
}

export type Ma7WeekRow = {
  labelKey: string;
  ma7Now: number | null;
  ma7Prev: number | null;
  pct: number | null;
  vsOursPts: number | null;
};

function meanOrNull(values: Array<number | null>, minDays = MIN_DAYS): number | null {
  const present = values.filter((v): v is number => v != null && Number.isFinite(v));
  if (present.length < minDays) return null;
  return present.reduce((sum, v) => sum + v, 0) / present.length;
}

/** Trailing mean over [i-6, i] of non-null values; null when fewer than 5 are present. */
export function trailingMean7(values: Array<number | null>, minDays = MIN_DAYS): Array<number | null> {
  return values.map((_, i) => meanOrNull(values.slice(Math.max(0, i - 6), i + 1), minDays));
}

/** Replace daily_streams_net with the trailing 7 calendar-day mean, per label. */
export function smoothLabelSeriesMa7(series: LabelDailyPoint[]): LabelDailyPoint[] {
  return smoothStreamDays(series, MIN_DAYS).flatMap(({ daily_streams_net, ...point }) =>
    daily_streams_net == null ? [] : [{ ...point, daily_streams_net }],
  );
}

/** Smooth trend data after invalid counts are replaced by null, keeping unplottable observations. */
export function smoothTrendSeriesMa7(series: LabelStreamDay[]): LabelStreamDay[] {
  return smoothStreamDays(series, TREND_MIN_DAYS);
}

function smoothStreamDays(series: LabelStreamDay[], minDays: number): LabelStreamDay[] {
  const out: LabelStreamDay[] = [];
  for (const points of groupLabelDays(series).values()) {
    const dates = [...points.keys()].sort();
    if (!dates.length) continue;
    const grid: string[] = [];
    for (let d = dates[0]; d <= dates[dates.length - 1]; d = addDaysISO(d, 1)) grid.push(d);
    const values = grid.map((d) => points.get(d)?.daily_streams_net ?? null);
    const means = trailingMean7(values, minDays);
    grid.forEach((date, i) => {
      const point = points.get(date);
      if (point) out.push({ ...point, daily_streams_net: means[i] });
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.label_key.localeCompare(b.label_key));
}

export function buildMa7WeekRows(series: LabelDailyPoint[], labelKeys: string[]): Ma7WeekRow[] {
  let latest = "";
  const lookup = new Map<string, Map<string, number>>();
  for (const point of series) {
    if (point.date > latest) latest = point.date;
    const m = lookup.get(point.label_key) ?? new Map<string, number>();
    m.set(point.date, point.daily_streams_net);
    lookup.set(point.label_key, m);
  }

  const window = (labelKey: string, endOffset: number): number | null => {
    if (!latest) return null;
    const m = lookup.get(labelKey);
    if (!m) return null;
    const vals: Array<number | null> = [];
    for (let k = 6; k >= 0; k--) vals.push(m.get(addDaysISO(latest, -(endOffset + k))) ?? null);
    return meanOrNull(vals);
  };

  const base = labelKeys.map((labelKey) => {
    const ma7Now = window(labelKey, 0);
    const ma7Prev = window(labelKey, 7);
    const pct = ma7Now != null && ma7Prev != null && ma7Prev > 0 ? (ma7Now - ma7Prev) / ma7Prev : null;
    return { labelKey, ma7Now, ma7Prev, pct };
  });
  const ownPct = base.find((r) => r.labelKey === "__own_catalog__")?.pct ?? null;
  return base.map((r) => ({
    ...r,
    vsOursPts:
      r.labelKey === "__own_catalog__" || r.pct == null || ownPct == null ? null : (r.pct - ownPct) * 100,
  }));
}

/**
 * Sum each label's daily streams into ISO weeks (Mon–Sun, keys like "2026-W44") for the comparison chart's
 * weekly view. track_count becomes the week's net track change (what the chart expects for non-daily data).
 * Part weeks at either end (series not starting on a Monday / not ending on a Sunday) are dropped so they never read as a dip.
 */
export function bucketLabelSeriesWeekly(series: LabelDailyPoint[]): CollectorDailyData[] {
  return buildWeeklyLabelBuckets(series).map((bucket) => ({
    date: isoDateToIsoWeekKey(bucket.date)!,
    collector: bucket.labelKey,
    daily_streams_net: bucket.streams ?? 0,
    est_revenue_daily_net: bucket.streams ?? 0,
    track_count: bucket.lastTracks - bucket.firstTracks,
    prev_track_count: bucket.firstTracks,
  }));
}

/** Preserve the calendar edges even when individual counts are unavailable. */
export function buildWeeklyLabelBuckets(series: LabelStreamDay[]) {
  if (!series.length) return [];
  const sorted = [...series].sort((a, b) => a.date.localeCompare(b.date) || a.label_key.localeCompare(b.label_key));
  const buckets = new Map<string, { labelKey: string; date: string; streams: number | null; lastTracks: number; firstTracks: number }>();
  const lastTracksByLabel = new Map<string, number>();
  const boundsByLabel = new Map<string, { first: string; last: string }>();
  for (const point of sorted) {
    const bounds = boundsByLabel.get(point.label_key);
    boundsByLabel.set(point.label_key, {
      first: bounds ? (point.date < bounds.first ? point.date : bounds.first) : point.date,
      last: bounds ? (point.date > bounds.last ? point.date : bounds.last) : point.date,
    });
  }
  for (const p of sorted) {
    const week = bucketStartIso(p.date, "weekly");
    const bounds = boundsByLabel.get(p.label_key)!;
    if (week === bucketStartIso(bounds.first, "weekly") && weekdayOf(bounds.first) !== 1) continue;
    if (week === bucketStartIso(bounds.last, "weekly") && weekdayOf(bounds.last) !== 0) continue;
    const key = `${p.label_key}|${week}`;
    let b = buckets.get(key);
    if (!b) {
      const before = lastTracksByLabel.get(p.label_key) ?? p.track_count;
      b = { labelKey: p.label_key, date: week, streams: null, lastTracks: p.track_count, firstTracks: before };
      buckets.set(key, b);
    }
    if (p.daily_streams_net != null) b.streams = (b.streams ?? 0) + p.daily_streams_net;
    b.lastTracks = p.track_count;
    lastTracksByLabel.set(p.label_key, p.track_count);
  }
  return [...buckets.values()].sort((a, b) => a.date.localeCompare(b.date) || a.labelKey.localeCompare(b.labelKey));
}
