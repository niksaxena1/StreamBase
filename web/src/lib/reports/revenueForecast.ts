/**
 * "Revenue by month and forecast" report: payload parsing and the derived numbers the page shows.
 * The payload lives in public.shared_reports (service role only); no revenue figure is in the repo.
 */

export const REVENUE_FORECAST_KIND = "revenue-forecast";

export const REVENUE_ENTITY_KEYS = ["tg", "pl", "other"] as const;
export type RevenueEntityKey = (typeof REVENUE_ENTITY_KEYS)[number];
export type RevenueSeriesKey = RevenueEntityKey | "total";

export const REVENUE_PHASES = ["reported", "estimated", "forecast"] as const;
export type RevenuePhase = (typeof REVENUE_PHASES)[number];

export type RevenueMonth = {
  /** First day of the month, YYYY-MM-01. */
  month: string;
  phase: RevenuePhase;
  tg: number;
  pl: number;
  other: number;
  total: number;
  /** Total range, forecast months only. */
  low: number | null;
  high: number | null;
};

export type RevenueEntity = { key: RevenueEntityKey; label: string; short: string };

export type RevenueForecastReport = {
  version: 1;
  title: string;
  subtitle: string;
  /** Date the figures were put together, YYYY-MM-DD. */
  asOf: string;
  entities: RevenueEntity[];
  months: RevenueMonth[];
  /** Plain-language method notes, one per bullet. */
  notes: string[];
};

const DEFAULT_ENTITY_LABELS: Record<RevenueEntityKey, { label: string; short: string }> = {
  tg: { label: "TG", short: "TG" },
  pl: { label: "P", short: "P" },
  other: { label: "Everything else (N)", short: "Other" },
};

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])-01$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns null when the payload is not a usable revenue-forecast report. */
export function parseRevenueForecastReport(raw: unknown): RevenueForecastReport | null {
  if (!isObj(raw) || raw.version !== 1) return null;
  const title = str(raw.title);
  const asOf = str(raw.asOf);
  if (!title || !asOf || !DATE_RE.test(asOf) || !Array.isArray(raw.months)) return null;

  const months: RevenueMonth[] = [];
  for (const m of raw.months) {
    if (!isObj(m)) return null;
    const month = str(m.month);
    const phase = str(m.phase) as RevenuePhase | null;
    const tg = num(m.tg);
    const pl = num(m.pl);
    const other = num(m.other);
    if (!month || !MONTH_RE.test(month) || !phase || !REVENUE_PHASES.includes(phase)) return null;
    if (tg == null || pl == null || other == null) return null;
    const low = num(m.low);
    const high = num(m.high);
    months.push({
      month,
      phase,
      tg,
      pl,
      other,
      total: tg + pl + other,
      low: phase === "forecast" && low != null && high != null ? Math.min(low, high) : null,
      high: phase === "forecast" && low != null && high != null ? Math.max(low, high) : null,
    });
  }
  if (months.length === 0) return null;
  months.sort((a, b) => a.month.localeCompare(b.month));
  for (let i = 1; i < months.length; i++) {
    if (months[i].month === months[i - 1].month) return null;
    // Phases only move forward in time: reported, then estimated, then forecast.
    if (REVENUE_PHASES.indexOf(months[i].phase) < REVENUE_PHASES.indexOf(months[i - 1].phase)) return null;
  }

  const labelsIn = Array.isArray(raw.entities) ? raw.entities.filter(isObj) : [];
  const entities: RevenueEntity[] = REVENUE_ENTITY_KEYS.map((key) => {
    const found = labelsIn.find((e) => e.key === key);
    return {
      key,
      label: str(found?.label) ?? DEFAULT_ENTITY_LABELS[key].label,
      short: str(found?.short) ?? DEFAULT_ENTITY_LABELS[key].short,
    };
  });

  const notes = Array.isArray(raw.notes) ? raw.notes.map(str).filter((n): n is string => n != null) : [];

  return { version: 1, title, subtitle: str(raw.subtitle) ?? "", asOf, entities, months, notes };
}

/** One chart row: the month plus `${series}_${phase}` values, with a bridge point where phases meet. */
export type RevenueChartRow = {
  month: string;
  phase: RevenuePhase;
  range: [number, number] | null;
} & Partial<Record<`${RevenueSeriesKey}_${RevenuePhase}`, number>> &
  Record<RevenueSeriesKey, number>;

export const REVENUE_SERIES_KEYS: RevenueSeriesKey[] = ["total", ...REVENUE_ENTITY_KEYS];

export function buildRevenueChartRows(months: RevenueMonth[]): RevenueChartRow[] {
  return months.map((m, i) => {
    const next = months[i + 1];
    const row = {
      month: m.month,
      phase: m.phase,
      range: m.low != null && m.high != null ? ([m.low, m.high] as [number, number]) : null,
      total: m.total,
      tg: m.tg,
      pl: m.pl,
      other: m.other,
    } as RevenueChartRow;
    for (const k of REVENUE_SERIES_KEYS) {
      row[`${k}_${m.phase}`] = m[k];
      // The last month of a phase also starts the next phase's line, so the lines join.
      if (next && next.phase !== m.phase) row[`${k}_${next.phase}`] = m[k];
    }
    // The forecast band starts as a point on the last month before the forecast.
    if (next?.phase === "forecast" && m.phase !== "forecast") row.range = [m.total, m.total];
    return row;
  });
}

export type RevenueHighlights = {
  peak: RevenueMonth;
  lastReported: RevenueMonth | null;
  lastEstimated: RevenueMonth | null;
  lastForecast: RevenueMonth | null;
  /** Fractional change against the last reported month (e.g. -0.36). */
  estimatedChange: number | null;
  forecastChange: number | null;
  /** Entity that lost the most between the last reported and the last estimated month. */
  biggestDrop: { key: RevenueEntityKey; from: number; to: number; change: number } | null;
};

function lastOfPhase(months: RevenueMonth[], phase: RevenuePhase) {
  for (let i = months.length - 1; i >= 0; i--) if (months[i].phase === phase) return months[i];
  return null;
}

function change(from: number | undefined, to: number | undefined) {
  if (from == null || to == null || from === 0) return null;
  return to / from - 1;
}

export function revenueHighlights(months: RevenueMonth[]): RevenueHighlights {
  const peak = months.filter((m) => m.phase === "reported").reduce<RevenueMonth | null>(
    (best, m) => (best == null || m.total > best.total ? m : best),
    null,
  ) ?? months[0];
  const lastReported = lastOfPhase(months, "reported");
  const lastEstimated = lastOfPhase(months, "estimated");
  const lastForecast = lastOfPhase(months, "forecast");

  let biggestDrop: RevenueHighlights["biggestDrop"] = null;
  if (lastReported && lastEstimated) {
    for (const key of REVENUE_ENTITY_KEYS) {
      const from = lastReported[key];
      const to = lastEstimated[key];
      const c = change(from, to);
      if (c == null) continue;
      if (!biggestDrop || to - from < biggestDrop.to - biggestDrop.from) biggestDrop = { key, from, to, change: c };
    }
  }

  return {
    peak,
    lastReported,
    lastEstimated,
    lastForecast,
    estimatedChange: change(lastReported?.total, lastEstimated?.total),
    forecastChange: change(lastReported?.total, lastForecast?.total),
    biggestDrop,
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Jun 2026" from "2026-06-01". */
export function formatReportMonth(month: string, opts?: { short?: boolean }): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  if (!Number.isFinite(y) || m < 1 || m > 12) return month;
  return opts?.short ? MONTHS[m - 1] : `${MONTHS[m - 1]} ${y}`;
}

/** "$123.5k" / "$1.2M" for headlines and axes; exact values stay in tooltips and the table. */
export function formatUsdCompact(n: number, opts?: { decimals?: number }): string {
  const sign = n < 0 ? "−" : "";
  const a = Math.abs(n);
  const d = opts?.decimals ?? 1;
  if (a >= 1_000_000) return `${sign}$${(a / 1_000_000).toFixed(d)}M`;
  if (a >= 1_000) return `${sign}$${(a / 1_000).toFixed(a >= 100_000 ? Math.min(d, 1) : d)}k`;
  return `${sign}$${Math.round(a)}`;
}

export function formatUsdWhole(n: number): string {
  const sign = n < 0 ? "−" : "";
  return `${sign}$${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
}

/** "−36%" / "+4%" with a real minus sign. */
export function formatPctChange(c: number | null): string {
  if (c == null || !Number.isFinite(c)) return "—";
  const p = Math.round(c * 100);
  return `${p < 0 ? "−" : p > 0 ? "+" : ""}${Math.abs(p)}%`;
}
