import type { Granularity } from "@/components/ui/GranularitySelect";

/** Parse an ISO date string to noon-UTC to avoid timezone day-shifting. */
function isoToNoonUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
}

function getISOWeek(date: Date): { year: number; week: number } {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year: d.getUTCFullYear(), week: weekNo };
}

function getQuarter(date: Date): { year: number; quarter: number } {
  return { year: date.getUTCFullYear(), quarter: Math.floor(date.getUTCMonth() / 3) + 1 };
}

function dateToBucketKey(dateStr: string, granularity: Granularity): string {
  const date = isoToNoonUtc(dateStr);
  switch (granularity) {
    case "weekly": {
      const { year, week } = getISOWeek(date);
      return `${year}-W${String(week).padStart(2, "0")}`;
    }
    case "monthly":
      return dateStr.substring(0, 7);
    case "quarterly": {
      const { year, quarter } = getQuarter(date);
      return `Q${quarter} ${year}`;
    }
    case "yearly":
      return dateStr.substring(0, 4);
    default:
      return dateStr;
  }
}

function bucketDateBounds(key: string, granularity: Granularity): { start: string; end: string } {
  if (granularity === "weekly") {
    const match = /^(\d{4})-W(\d{2})$/.exec(key);
    if (match) {
      const year = Number(match[1]);
      const week = Number(match[2]);
      const jan4 = new Date(Date.UTC(year, 0, 4));
      const monday = new Date(Date.UTC(year, 0, 4 - ((jan4.getUTCDay() + 6) % 7) + (week - 1) * 7));
      return {
        start: monday.toISOString().slice(0, 10),
        end: new Date(monday.getTime() + 6 * 86400000).toISOString().slice(0, 10),
      };
    }
  }
  if (granularity === "monthly") {
    const [year, month] = key.split("-").map(Number);
    return { start: `${key}-01`, end: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) };
  }
  if (granularity === "quarterly") {
    const match = /^Q([1-4]) (\d{4})$/.exec(key);
    if (match) {
      const month = (Number(match[1]) - 1) * 3;
      const year = Number(match[2]);
      return {
        start: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10),
        end: new Date(Date.UTC(year, month + 3, 0)).toISOString().slice(0, 10),
      };
    }
  }
  if (granularity === "yearly" && /^\d{4}$/.test(key)) {
    return { start: `${key}-01-01`, end: `${key}-12-31` };
  }
  return { start: key, end: key };
}

// ---------------------------------------------------------------------------
// Generic sum-per-bucket aggregator (used by both daily-series and chart-point
// shapes so we don't duplicate the bucket logic).
// ---------------------------------------------------------------------------

function aggregateSumByBucket<T extends { date: string }>(
  data: T[],
  granularity: Granularity,
  getValue: (item: T) => number | null,
  buildResult: (key: string, sum: number | null, isPartial: boolean, bucketDays: number, measuredDays: number) => T,
): T[] {
  if (!data.length) return [];

  const bucketMap = new Map<string, { sum: number; count: number; firstDate: string; lastDate: string }>();
  const bucketOrder: string[] = [];
  const bucketDates = new Map<string, Set<string>>();

  for (const point of data) {
    const key = dateToBucketKey(point.date, granularity);
    const v = getValue(point);
    const existing = bucketMap.get(key);
    if (existing) {
      existing.firstDate = point.date < existing.firstDate ? point.date : existing.firstDate;
      existing.lastDate = point.date > existing.lastDate ? point.date : existing.lastDate;
      if (v != null) {
        existing.sum += v;
        existing.count++;
      }
    } else {
      bucketMap.set(key, { sum: v ?? 0, count: v != null ? 1 : 0, firstDate: point.date, lastDate: point.date });
      bucketOrder.push(key);
    }
    if (!bucketDates.has(key)) bucketDates.set(key, new Set());
    bucketDates.get(key)!.add(point.date.slice(0, 10));
  }

  return bucketOrder.map((key) => {
    const bucket = bucketMap.get(key)!;
    const daysPresent = bucketDates.get(key)?.size ?? 0;
    const bounds = bucketDateBounds(key, granularity);
    const partial = bucket.firstDate > bounds.start || bucket.lastDate < bounds.end;

    return buildResult(
      key,
      bucket.count > 0 ? bucket.sum : null,
      partial,
      daysPresent,
      bucket.count,
    );
  });
}

/**
 * Post-process: add _growthPct to each item by comparing to the next item
 * (data is descending / newest-first, so "previous period" is index + 1).
 */
function addGrowthPct<T>(items: T[], getValue: (item: T) => number | null): (T & { _growthPct?: number | null })[] {
  return items.map((item, idx) => {
    const cur = getValue(item);
    const prev = idx < items.length - 1 ? getValue(items[idx + 1]) : null;
    const currentPartial = Boolean((item as T & { _isPartial?: boolean })._isPartial);
    const previousPartial = idx < items.length - 1 && Boolean((items[idx + 1] as T & { _isPartial?: boolean })._isPartial);
    let pct: number | null = null;
    if (!currentPartial && !previousPartial && cur != null && prev != null && prev !== 0) {
      pct = ((cur - prev) / Math.abs(prev)) * 100;
    }
    return { ...item, _growthPct: pct };
  });
}

/**
 * Aggregate a cumulative series by granularity.
 * Takes the last (most recent) value per bucket since cumulative values grow monotonically.
 * Input should be in descending date order (newest first); output preserves that order.
 */
export function aggregateCumulativeSeries(
  data: Array<{ date: string; value: number }>,
  granularity: Granularity,
): Array<{ date: string; value: number; _isPartial?: boolean; _bucketDays?: number }> {
  if (granularity === "daily") return data;
  if (!data.length) return [];

  const bucketMap = new Map<string, { date: string; value: number; firstDate: string; lastDate: string }>();
  const bucketOrder: string[] = [];
  const bucketDates = new Map<string, Set<string>>();

  for (const point of data) {
    const key = dateToBucketKey(point.date, granularity);
    if (!bucketMap.has(key)) {
      bucketMap.set(key, { date: key, value: point.value, firstDate: point.date, lastDate: point.date });
      bucketOrder.push(key);
    } else {
      const entry = bucketMap.get(key)!;
      entry.firstDate = point.date < entry.firstDate ? point.date : entry.firstDate;
      entry.lastDate = point.date > entry.lastDate ? point.date : entry.lastDate;
    }
    if (!bucketDates.has(key)) bucketDates.set(key, new Set());
    bucketDates.get(key)!.add(point.date.slice(0, 10));
  }

  return bucketOrder.map((key) => {
    const entry = bucketMap.get(key)!;
    const daysPresent = bucketDates.get(key)?.size ?? 0;
    const bounds = bucketDateBounds(key, granularity);
    return {
      date: entry.date,
      value: entry.value,
      _isPartial: entry.firstDate > bounds.start || entry.lastDate < bounds.end,
      _bucketDays: daysPresent,
    };
  });
}

/**
 * Aggregate a daily delta series by granularity.
 * Sums daily values within each bucket. MA7 is dropped for non-daily.
 * Input should be in descending date order (newest first); output preserves that order.
 */
export function aggregateDailySeries(
  data: Array<{ date: string; daily: number | null; ma7?: number | null }>,
  granularity: Granularity,
): Array<{ date: string; daily: number | null; ma7?: number | null; daily_avg?: number | null; _isPartial?: boolean; _bucketDays?: number; _measuredDays?: number; _growthPct?: number | null }> {
  if (granularity === "daily") return data;

  const results = aggregateSumByBucket(
    data,
    granularity,
    (item) => item.daily,
    (key, sum, partial, bucketDays, measuredDays) => ({
      date: key,
      daily: sum,
      daily_avg: sum != null && measuredDays > 0 ? Math.round(sum / measuredDays) : null,
      ...(partial ? { _isPartial: true } : {}),
      _bucketDays: bucketDays,
      _measuredDays: measuredDays,
    }),
  );

  return addGrowthPct(results, (r) => r.daily);
}

/**
 * Aggregate ChartPoint-style data ({ date, value }) representing daily deltas.
 * Sums values within each bucket.
 * Input should be in descending date order; output preserves that order.
 */
export function aggregateChartPoints(
  data: Array<{ date: string; value: number | null; ma7?: number | null }>,
  granularity: Granularity,
): Array<{ date: string; value: number | null; ma7?: number | null; daily_avg?: number | null; _isPartial?: boolean; _bucketDays?: number; _measuredDays?: number; _growthPct?: number | null }> {
  if (granularity === "daily") return data;

  const results = aggregateSumByBucket(
    data,
    granularity,
    (item) => item.value,
    (key, sum, partial, bucketDays, measuredDays) => ({
      date: key,
      value: sum,
      daily_avg: sum != null && measuredDays > 0 ? Math.round(sum / measuredDays) : null,
      ...(partial ? { _isPartial: true } : {}),
      _bucketDays: bucketDays,
      _measuredDays: measuredDays,
    }),
  );

  return addGrowthPct(results, (r) => r.value);
}
