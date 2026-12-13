import { formatDisplayDayMonth } from "@/lib/format";

export type ManualOverrideTooltipItem = {
  note: string;
  title?: string;
  imageUrl?: string | null;
};

export const DEFAULT_CHART_START_DATE_ISO = "2026-01-28";

export function isIsoDateString(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function isoDateToNoonUtc(dateString: string): Date {
  // Using noon UTC avoids local timezone shifting the calendar date.
  const [y, m, d] = dateString.split("-").map((x) => Number(x));
  return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1, 12, 0, 0));
}

export function normalizeIsoDateOrNull(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  if (!isIsoDateString(s)) return null;
  return s;
}

/**
 * Filter a daily time series by an inclusive start date (YYYY-MM-DD).
 * Keeps the original order of `data` (newest-first or oldest-first).
 */
export function filterDailySeriesFromIsoDate<T extends { date: string }>(
  data: T[],
  startDateIso?: string | null,
): T[] {
  const start = normalizeIsoDateOrNull(startDateIso) ?? null;
  if (!start) return data;

  // Fast path: ISO date strings can be compared lexicographically.
  return (data ?? []).filter((d) => {
    const ds = String(d?.date ?? "");
    if (isIsoDateString(ds)) return ds >= start;
    const dt = new Date(ds);
    if (!Number.isFinite(dt.getTime())) return true; // don't drop unknown formats
    const startDt = isoDateToNoonUtc(start);
    return dt.getTime() >= startDt.getTime();
  });
}

/**
 * Filter a monthly series (`YYYY-MM`) using a daily start date (`YYYY-MM-DD`).
 * Includes the month containing the start date (e.g. start=2026-01-28 includes 2026-01).
 */
export function filterMonthlySeriesFromIsoDate<T extends { month: string }>(
  data: T[],
  startDateIso?: string | null,
): T[] {
  const start = normalizeIsoDateOrNull(startDateIso) ?? null;
  if (!start) return data;
  const startMonth = start.slice(0, 7); // YYYY-MM
  if (!/^\d{4}-\d{2}$/.test(startMonth)) return data;

  return (data ?? []).filter((d) => {
    const m = String(d?.month ?? "").trim();
    return /^\d{4}-\d{2}$/.test(m) ? m >= startMonth : true;
  });
}

export type ChartBucketGranularity = "daily" | "weekly" | "monthly" | "quarterly" | "yearly";

export function computePaddedDomain(values: Array<number | null | undefined>, opts?: {
  /** Padding as a fraction of (max-min). Default: 0.08 (8%). */
  padRatio?: number;
  /** If true, clamps the domain min to 0 (useful for strictly-nonnegative series). Default: false. */
  clampMinToZero?: boolean;
  /** Minimum absolute padding to apply when range is tiny. Default: 1. */
  minAbsPad?: number;
}): [number, number] | undefined {
  const cleaned = (values ?? []).map((v) => (v == null ? null : Number(v))).filter((v): v is number => v !== null && Number.isFinite(v));
  if (!cleaned.length) return undefined;
  if (cleaned.length === 1) {
    const v = cleaned[0];
    const pad = Math.max(opts?.minAbsPad ?? 1, Math.abs(v) * 0.05);
    const mn = (opts?.clampMinToZero ?? false) ? Math.max(0, v - pad) : v - pad;
    return [mn, v + pad];
  }

  const min = Math.min(...cleaned);
  const max = Math.max(...cleaned);
  const range = Math.max(0, max - min);
  const padRatio = opts?.padRatio ?? 0.08;
  const minAbsPad = opts?.minAbsPad ?? 1;
  const pad = Math.max(minAbsPad, range * padRatio, Math.max(Math.abs(min), Math.abs(max)) * 0.002);

  const mn = (opts?.clampMinToZero ?? false) ? Math.max(0, min - pad) : (min - pad);
  const mx = max + pad;
  if (!Number.isFinite(mn) || !Number.isFinite(mx)) return undefined;
  if (mn === mx) return [mn - minAbsPad, mx + minAbsPad];
  return [mn, mx];
}

export function isoDateToIsoWeekKey(dateIso: string): string | null {
  // Returns ISO week key like "2026-W05" (zero-padded).
  if (!isIsoDateString(dateIso)) return null;
  const d = isoDateToNoonUtc(dateIso);
  // ISO week date: set to nearest Thursday.
  const day = d.getUTCDay() || 7; // 1..7 (Mon..Sun)
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1, 12, 0, 0));
  const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  const y = d.getUTCFullYear();
  const w = String(weekNo).padStart(2, "0");
  return `${y}-W${w}`;
}

function isoDateToQuarterKey(dateIso: string): { year: number; q: number } | null {
  if (!isIsoDateString(dateIso)) return null;
  const [y, m] = dateIso.split("-").map((x) => Number(x));
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return null;
  const q = Math.floor((m - 1) / 3) + 1;
  return { year: y, q };
}

export function trimComparisonSeriesToVisible<T extends { date: string }>(rows: T[], visibleStartDate: string): T[] {
  return rows.filter((row) => row.date >= visibleStartDate);
}

export function filterBucketedSeriesFromIsoDate<T extends { date: string }>(
  data: T[],
  granularity: ChartBucketGranularity,
  startDateIso?: string | null,
): T[] {
  const start = normalizeIsoDateOrNull(startDateIso) ?? null;
  if (!start) return data;

  if (granularity === "daily") {
    return filterDailySeriesFromIsoDate(data, start);
  }

  if (granularity === "weekly") {
    const startKey = isoDateToIsoWeekKey(start);
    if (!startKey) return data;
    return (data ?? []).filter((d) => {
      const key = String(d?.date ?? "");
      return /^\d{4}-W\d{2}$/.test(key) ? key >= startKey : true;
    });
  }

  if (granularity === "monthly") {
    const startMonth = start.slice(0, 7);
    return (data ?? []).filter((d) => {
      const key = String(d?.date ?? "");
      return /^\d{4}-\d{2}$/.test(key) ? key >= startMonth : true;
    });
  }

  if (granularity === "yearly") {
    const startYear = Number(start.slice(0, 4));
    if (!Number.isFinite(startYear)) return data;
    return (data ?? []).filter((d) => {
      const key = String(d?.date ?? "");
      const y = Number(key);
      return /^\d{4}$/.test(key) && Number.isFinite(y) ? y >= startYear : true;
    });
  }

  // quarterly: keys like "Q1 2024"
  const sq = isoDateToQuarterKey(start);
  if (!sq) return data;
  return (data ?? []).filter((d) => {
    const key = String(d?.date ?? "");
    const m = key.match(/^Q([1-4])\s+(\d{4})$/);
    if (!m) return true;
    const q = Number(m[1]);
    const y = Number(m[2]);
    if (!Number.isFinite(q) || !Number.isFinite(y)) return true;
    return y > sq.year || (y === sq.year && q >= sq.q);
  });
}

export function formatTooltipDateDaily(dateString: string): string {
  const date = isIsoDateString(dateString) ? new Date(`${dateString}T00:00:00Z`) : new Date(dateString);
  const dayOfWeek = date.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = date.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  const year = date.getUTCFullYear();
  return `${dayOfWeek}, ${day} ${month} ${year}`;
}

// ---------------------------------------------------------------------------
// Smart date formatters that auto-detect granularity from the date string
// ---------------------------------------------------------------------------

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Detect the granularity bucket format from a date string value. */
function detectBucketFormat(v: string): "weekly" | "monthly" | "quarterly" | "yearly" | "daily" {
  if (/^\d{4}-W\d{2}$/.test(v)) return "weekly";
  if (/^Q\d \d{4}$/.test(v)) return "quarterly";
  if (/^\d{4}$/.test(v)) return "yearly";
  if (/^\d{4}-\d{2}$/.test(v) && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return "monthly";
  return "daily";
}

/** Format a chart date string for X-axis tick labels. Auto-detects granularity. */
export function formatXAxisTick(value: string): string {
  const fmt = detectBucketFormat(value);
  switch (fmt) {
    case "weekly": {
      const w = value.split("-W")[1];
      return `W${w}`;
    }
    case "monthly": {
      const [y, m] = value.split("-");
      return `${MONTHS_SHORT[Number(m) - 1]} '${y.slice(2)}`;
    }
    case "quarterly":
      return value.replace(/^(Q\d) (\d{4})$/, "$1 '$2").replace(/'(\d{4})/, (_, y) => `'${y.slice(2)}`);
    case "yearly":
      return value;
    default: {
      return formatDisplayDayMonth(value);
    }
  }
}

/** Return the Monday (UTC) of a given ISO week. */
function isoWeekToMonday(year: number, week: number): Date {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const dayOfWeek = jan4.getUTCDay() || 7; // Mon=1 … Sun=7
  const mon1 = new Date(jan4);
  mon1.setUTCDate(jan4.getUTCDate() - dayOfWeek + 1); // Monday of week 1
  const target = new Date(mon1);
  target.setUTCDate(mon1.getUTCDate() + (week - 1) * 7);
  return target;
}

/** Format a chart date string for tooltip headers. Auto-detects granularity. */
export function formatTooltipDateSmart(value: string): string {
  const fmt = detectBucketFormat(value);
  switch (fmt) {
    case "weekly": {
      const [y, w] = value.split("-W");
      const weekNum = Number(w);
      const year = Number(y);
      const mon = isoWeekToMonday(year, weekNum);
      const sun = new Date(mon);
      sun.setUTCDate(sun.getUTCDate() + 6);
      const fmtShort = (d: Date) =>
        `${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS_SHORT[d.getUTCMonth()]}`;
      return `Week ${weekNum}, ${y} (${fmtShort(mon)} – ${fmtShort(sun)})`;
    }
    case "monthly": {
      const [y, m] = value.split("-");
      return `${MONTHS_LONG[Number(m) - 1]} ${y}`;
    }
    case "quarterly":
      return value;
    case "yearly":
      return value;
    default:
      return formatTooltipDateDaily(value);
  }
}

export function formatKmbTick(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1000000000) {
    const billions = n / 1000000000;
    return `${billions % 1 === 0 ? billions.toFixed(0) : billions.toFixed(1)}B`;
  } else if (abs >= 1000000) {
    const millions = n / 1000000;
    return `${millions % 1 === 0 ? millions.toFixed(0) : millions.toFixed(1)}M`;
  } else if (abs >= 1000) {
    const thousands = n / 1000;
    return `${thousands % 1 === 0 ? thousands.toFixed(0) : thousands.toFixed(1)}k`;
  }
  return new Intl.NumberFormat("en-US").format(Math.round(n));
}

/** One unit for the entire axis, with at most three significant digits. */
export function createAxisTickFormatter(ticks: readonly number[], scale = 1): (value: number) => string {
  const largest = ticks.reduce((max, value) => Number.isFinite(value) ? Math.max(max, Math.abs(value * scale)) : max, 0);
  const [divisor, unit] = largest >= 1e9 ? [1e9, "B"] : largest >= 1e6 ? [1e6, "M"] : largest >= 1e3 ? [1e3, "k"] : [1, ""];
  // Narrow domains (e.g. cumulative totals 1.381B–1.389B) need extra decimals or every tick reads the same.
  const finite = ticks.filter(Number.isFinite);
  const span = finite.length > 1 ? (Math.max(...finite) - Math.min(...finite)) * scale / Number(divisor) : 0;
  const spanDecimals = span > 0 ? Math.min(8, Math.max(0, Math.ceil(-Math.log10(span / 4)))) : 0;
  return (value) => {
    if (!Number.isFinite(value)) return "";
    const scaled = value * scale / Number(divisor);
    const baseDecimals = Math.abs(scaled) >= 100 ? 0 : Math.abs(scaled) >= 10 ? 1 : unit ? 1 : 2;
    const decimals = Math.max(baseDecimals, spanDecimals);
    const rounded = Number(scaled.toFixed(decimals));
    return `${Object.is(rounded, -0) ? 0 : rounded}${unit}`;
  };
}

export type ChartLabel = { id: string; x: number; y: number; text: string; priority: number };

/** Greedy placement by magnitude: a smaller change never displaces a larger one. */
export function placeChartLabels<T extends ChartLabel>(labels: readonly T[], limit = Infinity): T[] {
  const placed: T[] = [];
  for (const label of [...labels].sort((a, b) => Math.abs(b.priority) - Math.abs(a.priority))) {
    if (placed.length >= limit) break;
    const overlaps = placed.some(other => Math.abs(label.y - other.y) < 14 &&
      Math.abs(label.x - other.x) < (label.text.length + other.text.length) * 3 + 6);
    if (!overlaps) placed.push(label);
  }
  return placed;
}

export function showCopiedToast(message: string) {
  try {
    const existing = document.getElementById("sb-copied-toast");
    if (existing) existing.remove();

    const notification = document.createElement("div");
    notification.id = "sb-copied-toast";
    notification.textContent = message;
    notification.style.cssText = `
      position: fixed;
      top: 20px;
      right: 20px;
      background-color: #22c55e;
      color: white;
      padding: 12px 16px;
      border-radius: 8px;
      font-size: 14px;
      z-index: 9999;
      box-shadow: 0 10px 25px rgba(0,0,0,0.25);
    `;
    document.body.appendChild(notification);
    setTimeout(() => notification.remove(), 2000);
  } catch {
    // ignore toast failures
  }
}

export function extractOverrideItemsFromRechartsPayload(payload: unknown): ManualOverrideTooltipItem[] | null {
  if (!Array.isArray(payload) || payload.length === 0) return null;
  const first = payload[0];
  if (!first || typeof first !== "object") return null;
  const firstObj = first as Record<string, unknown>;
  const inner = firstObj.payload;
  if (!inner || typeof inner !== "object") return null;
  const innerObj = inner as Record<string, unknown>;
  const items = innerObj._overrideItems;
  if (!Array.isArray(items) || items.length === 0) return null;

  return items
    .filter((it) => it && typeof it === "object" && typeof (it as Record<string, unknown>).note === "string")
    .map((it) => {
      const obj = it as Record<string, unknown>;
      return {
        note: String(obj.note),
        title: obj.title ? String(obj.title) : undefined,
        imageUrl:
          obj.imageUrl === null || typeof obj.imageUrl === "string"
            ? (obj.imageUrl as string | null)
            : null,
      };
    });
}

// ============================================================================
// Weekend Dip % (vs preceding Mon–Fri average)
// ============================================================================

/**
 * For every Saturday/Sunday data point, compute the percentage change
 * relative to the average of the preceding Mon–Fri values in the same
 * ISO week.
 *
 *   dipPct = ((weekendValue – weekdayAvg) / weekdayAvg) × 100
 *
 * Returns a Map keyed by ISO date string → dipPct.
 * Points with fewer than 3 available weekday values are omitted to
 * avoid misleading averages from partial weeks.
 */
export function computeWeekendDipMap(
  data: { date: string; value?: number | null | undefined; daily?: number | null | undefined }[],
): Map<string, number> {
  // Build fast lookup: date → value (supports both `value` and `daily` fields)
  const valMap = new Map<string, number>();
  for (const d of data) {
    const raw = d.value ?? d.daily;
    if (raw == null) continue;
    const v = Number(raw);
    if (Number.isFinite(v)) valMap.set(d.date, v);
  }

  const dipMap = new Map<string, number>();

  for (const d of data) {
    const dt = isIsoDateString(d.date) ? isoDateToNoonUtc(d.date) : new Date(d.date);
    const dow = dt.getUTCDay(); // 0 = Sun, 6 = Sat
    if (dow !== 0 && dow !== 6) continue;

    const val = valMap.get(d.date);
    if (val == null) continue;

    // Find the Monday of the same ISO week.
    // Sat (6): Monday is 5 days back.  Sun (0): Monday is 6 days back.
    const daysToMon = dow === 6 ? 5 : 6;
    const mon = new Date(dt);
    mon.setUTCDate(mon.getUTCDate() - daysToMon);

    // Collect Mon–Fri values
    const weekdayVals: number[] = [];
    for (let i = 0; i < 5; i++) {
      const wd = new Date(mon);
      wd.setUTCDate(wd.getUTCDate() + i);
      const key = wd.toISOString().slice(0, 10);
      const wv = valMap.get(key);
      if (wv != null && Number.isFinite(wv)) weekdayVals.push(wv);
    }

    // Need at least 3 weekday values for a meaningful average
    if (weekdayVals.length < 3) continue;

    const avg = weekdayVals.reduce((a, b) => a + b, 0) / weekdayVals.length;
    if (avg <= 0) continue;

    dipMap.set(d.date, ((val - avg) / avg) * 100);
  }

  return dipMap;
}

/**
 * Extract `_weekendDipPct` from a Recharts tooltip payload entry.
 * Returns the dip percentage or null if the hovered point isn't a weekend.
 */
export function extractWeekendDipFromRechartsPayload(payload: unknown): number | null {
  if (!Array.isArray(payload) || payload.length === 0) return null;
  const first = payload[0];
  if (!first || typeof first !== "object") return null;
  const inner = (first as Record<string, unknown>).payload;
  if (!inner || typeof inner !== "object") return null;
  const dip = (inner as Record<string, unknown>)._weekendDipPct;
  return typeof dip === "number" && Number.isFinite(dip) ? dip : null;
}

// ============================================================================
// Chart Downsampling (for long date ranges)
// ============================================================================

/**
 * Downsample a daily chart series to keep the total point count manageable.
 * Preserves first/last points and min/max within each bucket so visual
 * peaks and valleys are never hidden.
 *
 * Strategy:
 *   - ≤ maxPoints  → pass through unchanged
 *   - > maxPoints  → bucket into `maxPoints` windows; pick the point with
 *     the largest absolute `value` (or `daily`) in each bucket plus the
 *     bucket boundaries, then dedupe.
 *
 * Works on both ascending and descending arrays.
 * The output preserves the original ordering.
 */
export function downsampleSeries<T extends { date: string; value?: number | null; daily?: number | null }>(
  data: T[],
  maxPoints = 400,
): T[] {
  if (!data || data.length <= maxPoints) return data;

  const bucketSize = data.length / maxPoints;
  const kept = new Set<number>(); // indices to keep
  kept.add(0);
  kept.add(data.length - 1);

  for (let b = 0; b < maxPoints; b++) {
    const start = Math.floor(b * bucketSize);
    const end = Math.min(Math.floor((b + 1) * bucketSize), data.length);

    let bestIdx = start;
    let bestAbs = -1;
    for (let i = start; i < end; i++) {
      const v = Math.abs(Number(data[i].value ?? data[i].daily ?? 0));
      if (v > bestAbs) {
        bestAbs = v;
        bestIdx = i;
      }
    }
    kept.add(start); // bucket boundary
    kept.add(bestIdx); // peak within bucket
  }

  const sortedIndices = Array.from(kept).sort((a, b) => a - b);
  return sortedIndices.map((i) => data[i]);
}

// ============================================================================
// Rolling Average Utilities
// ============================================================================

/**
 * Compute 7-day rolling average for time series data.
 * Input: array in descending order (newest first) with { date, value }.
 * Output: array in descending order with { date, value, ma7 }.
 */
export function computeRollingAvg7<T extends { date: string; value: number | null | undefined }>(
  desc: T[]
): Array<T & { ma7: number | null }> {
  const asc = [...desc].reverse();
  const outAsc: Array<T & { ma7: number | null }> = [];
  
  for (let i = 0; i < asc.length; i++) {
    const windowStart = Math.max(0, i - 6);
    let sum = 0;
    let count = 0;
    for (let j = windowStart; j <= i; j++) {
      // Rows are one per day; if days are missing the window would reach further back than a week, so a window that
      // spans a gap is skipped rather than averaged across it.
      if (isIsoDateString(asc[i].date) && isIsoDateString(asc[j].date) && isoDayNumber(asc[i].date) - isoDayNumber(asc[j].date) > 6) continue;
      const raw = (asc[j] as any).value;
      if (raw == null) continue; // gaps are not zero-stream days (Number(null) would be 0)
      const v = Number(raw);
      if (!Number.isFinite(v)) continue;
      sum += v;
      count += 1;
    }
    // Strict MA7: only show once we have a full 7 valid points.
    outAsc.push({ ...asc[i], ma7: count === 7 ? sum / 7 : null });
  }
  
  return outAsc.reverse();
}

function isoDayNumber(iso: string): number {
  return Math.round(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000);
}

/**
 * Daily value from consecutive cumulative points (ascending by date).
 * The first point has no predecessor, and a predecessor more than one calendar day earlier means the points span
 * missing data (e.g. the 22 Dec 2025 .. 24 Jan 2026 gap): that difference is several days of streams, so it is
 * returned as null (a gap) instead of being drawn as one day.
 *
 * `breakDelta` is the part of a total's change that came from tracks not measured on both days (a track joining with
 * its lifetime count, or leaving). It is not streams of that day, so it is taken out. When it is most of the total,
 * too little was measured on both days to state a figure, so the day is a gap.
 */
export function dailyFromCumulativeAsc(
  asc: Array<{ date: string; value: number; breakDelta?: number }>,
): Array<{ date: string; daily: number | null }> {
  return asc.map((p, idx) => {
    if (idx === 0) return { date: p.date, daily: null };
    const prev = asc[idx - 1];
    if (isoDayNumber(p.date) - isoDayNumber(prev.date) !== 1) return { date: p.date, daily: null };
    const breakDelta = p.breakDelta ?? 0;
    if (Math.abs(breakDelta) > Math.max(p.value, prev.value) / 2) return { date: p.date, daily: null };
    return { date: p.date, daily: p.value - prev.value - breakDelta };
  });
}

/**
 * Compute 7-day rolling average for daily data (using 'daily' field).
 * Input: array in descending order (newest first) with { date, daily }.
 * Output: array in descending order with { date, daily, ma7 }.
 */
export function computeDailyRollingAvg7<T extends { date: string; daily: number | null | undefined }>(
  desc: T[]
): Array<T & { ma7: number | null }> {
  const asc = [...desc].reverse();
  const outAsc: Array<T & { ma7: number | null }> = [];
  
  for (let i = 0; i < asc.length; i++) {
    const windowStart = Math.max(0, i - 6);
    let sum = 0;
    let count = 0;
    for (let j = windowStart; j <= i; j++) {
      const raw = (asc[j] as any).daily;
      if (raw == null) continue; // gaps / first point: not a zero-stream day
      const v = Number(raw);
      if (!Number.isFinite(v)) continue;
      sum += v;
      count += 1;
    }
    // Strict MA7: only show once we have a full 7 valid points.
    outAsc.push({ ...asc[i], ma7: count === 7 ? sum / 7 : null });
  }
  
  return outAsc.reverse();
}

// ============================================================================
// Calendar / Styling helpers (e.g. Sunday highlighting)
// ============================================================================

export type WeekdayIndexUtc = 0 | 1 | 2 | 3 | 4 | 5 | 6;

function normalizeWeekdayIndexUtc(n: unknown, fallback: WeekdayIndexUtc): WeekdayIndexUtc {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  const i = Math.trunc(v);
  if (i === 0 || i === 1 || i === 2 || i === 3 || i === 4 || i === 5 || i === 6) return i;
  return fallback;
}

export function isWeekdayDateUtc(dateString: string, weekdayUtc: WeekdayIndexUtc): boolean {
  const date = isIsoDateString(dateString) ? isoDateToNoonUtc(dateString) : new Date(dateString);
  // getUTCDay is stable for noon UTC dates, and avoids local TZ surprises.
  return date.getUTCDay() === weekdayUtc;
}

export function isSundayDate(dateString: string): boolean {
  return isWeekdayDateUtc(dateString, 0);
}

/**
 * “Highlight day” helper for charts. Defaults to Sunday (0) for backwards compatibility.
 */
export function isHighlightDayDateUtc(dateString: string, highlightWeekdayUtc?: unknown): boolean {
  const weekday = normalizeWeekdayIndexUtc(highlightWeekdayUtc, 0);
  return isWeekdayDateUtc(dateString, weekday);
}

type RGBA = { r: number; g: number; b: number; a: number };

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

function clamp255(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(255, Math.max(0, Math.round(n)));
}

function parseCssColor(input: string): RGBA | null {
  const s = String(input ?? "").trim();
  if (!s) return null;

  // #rgb, #rrggbb, #rrggbbaa
  if (s.startsWith("#")) {
    const h = s.slice(1);
    if (h.length === 3) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      if ([r, g, b].some((n) => Number.isNaN(n))) return null;
      return { r, g, b, a: 1 };
    }
    if (h.length === 6 || h.length === 8) {
      const r = parseInt(h.slice(0, 2), 16);
      const g = parseInt(h.slice(2, 4), 16);
      const b = parseInt(h.slice(4, 6), 16);
      if ([r, g, b].some((n) => Number.isNaN(n))) return null;
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return { r, g, b, a: clamp01(a) };
    }
    return null;
  }

  // rgb(...) / rgba(...)
  const m = s.match(
    /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/i,
  );
  if (m) {
    const r = Number(m[1]);
    const g = Number(m[2]);
    const b = Number(m[3]);
    const a = m[4] == null ? 1 : Number(m[4]);
    if (![r, g, b, a].every((n) => Number.isFinite(n))) return null;
    return { r: clamp255(r), g: clamp255(g), b: clamp255(b), a: clamp01(a) };
  }

  // Unknown formats (e.g. named colors) — return null so callers can fall back.
  return null;
}

function rgbaToCss({ r, g, b, a }: RGBA): string {
  const rr = clamp255(r);
  const gg = clamp255(g);
  const bb = clamp255(b);
  const aa = clamp01(a);
  return `rgba(${rr}, ${gg}, ${bb}, ${aa})`;
}

function mixRgb(a: RGBA, b: RGBA, t: number): RGBA {
  const tt = clamp01(t);
  return {
    r: a.r + (b.r - a.r) * tt,
    g: a.g + (b.g - a.g) * tt,
    b: a.b + (b.b - a.b) * tt,
    a: 1,
  };
}

/** Darken only failing light series colors, retaining the hue of custom accents. */
export function readableLightChartColor(color: string, background: string, minimum = 3): string {
  const resolved = color.startsWith("var(") && typeof document !== "undefined"
    ? getComputedStyle(document.documentElement).getPropertyValue(color.slice(4, -1)).trim() : color;
  const base = parseCssColor(resolved);
  const bg = parseCssColor(background);
  if (!base || !bg) return color;
  const luminance = (c: RGBA) => [c.r, c.g, c.b].map(v => v / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (c: RGBA) => {
    const composited = mixRgb(bg, c, c.a);
    const a = luminance(composited), b = luminance(bg);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };
  if (contrast(base) >= minimum) return color;
  for (let step = 1; step <= 100; step++) {
    const darker = mixRgb(base, { r: 0, g: 0, b: 0, a: 1 }, step / 100);
    if (contrast(darker) >= minimum + 0.05) return rgbaToCss(darker);
  }
  return "#000000";
}

/**
 * Given a base series color, produce a subtly "faded/darker" variant to use on Sundays.
 * This is designed to follow metric toggles (streams/revenue/tracks) automatically.
 */
export function getSundayAccentColor(
  baseColor: string,
  opts?: { isDark?: boolean; bgColor?: string }
): string {
  const base = parseCssColor(baseColor);
  if (!base) return baseColor;

  const isDark = Boolean(opts?.isDark);
  const bgParsed = opts?.bgColor ? parseCssColor(opts.bgColor) : null;

  // In dark mode, mixing toward the actual background reads as "faded".
  // In light mode, mixing toward black reads as "slightly darker".
  const mixTarget = isDark ? (bgParsed ?? { r: 0, g: 0, b: 0, a: 1 }) : { r: 0, g: 0, b: 0, a: 1 };
  const t = isDark ? 0.42 : 0.22;
  const mixed = mixRgb(base, mixTarget, t);
  return rgbaToCss(mixed);
}

