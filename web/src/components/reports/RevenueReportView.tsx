"use client";

import { ChevronDown, Info } from "lucide-react";
import React, { useMemo, useState } from "react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import {
  buildRevenueChartRows,
  formatPctChange,
  formatReportMonth,
  formatUsdCompact,
  formatUsdWhole,
  REVENUE_ENTITY_KEYS,
  REVENUE_PHASES,
  revenueHighlights,
  type RevenueChartRow,
  type RevenueEntityKey,
  type RevenueForecastReport,
  type RevenueMonth,
  type RevenuePhase,
  type RevenueSeriesKey,
} from "@/lib/reports/revenueForecast";

/*
 * Colors: total is the text ink; entities take categorical slots 1-3 (blue, orange, aqua),
 * stepped per theme. Identity never rides on color alone: legend chips, tooltip rows and
 * table columns all carry the name.
 */
const SERIES_VAR: Record<RevenueSeriesKey, string> = {
  total: "var(--rr-total)",
  tg: "var(--rr-tg)",
  pl: "var(--rr-pl)",
  other: "var(--rr-other)",
};

const ALL_SERIES: RevenueSeriesKey[] = ["total", ...REVENUE_ENTITY_KEYS];

const PHASE_LABEL: Record<RevenuePhase, string> = {
  reported: "Reported",
  estimated: "Estimated",
  forecast: "Forecast",
};

const PHASE_HINT: Record<RevenuePhase, string> = {
  reported: "From distributor statements",
  estimated: "Streams already counted, statements not in yet",
  forecast: "Projected streams with the usual seasonal pattern",
};

const PHASE_DASH: Record<RevenuePhase, string | undefined> = {
  reported: undefined,
  estimated: "7 5",
  forecast: "1 6",
};

const THEME_CSS = `
.rr-root{--rr-total:var(--sb-text);--rr-tg:#338ced;--rr-pl:#e76624;--rr-other:#00a888;--rr-band:rgba(255,255,255,.08);--rr-zone-est:rgba(255,255,255,.025);--rr-zone-fc:rgba(255,255,255,.045)}
html[data-theme="light"] .rr-root{--rr-tg:#257de0;--rr-pl:#f47230;--rr-other:#00b894;--rr-band:rgba(0,0,0,.07);--rr-zone-est:rgba(0,0,0,.025);--rr-zone-fc:rgba(0,0,0,.045)}
.rr-card{background:var(--sb-card);border:1px solid var(--sb-border);border-radius:var(--sb-radius-xl,16px);box-shadow:var(--sb-shadow-soft,none)}
.rr-fade{animation:rr-fade .5s var(--sb-ease-out,ease-out) both}
@keyframes rr-fade{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.rr-fade{animation:none}}
`;

type EntityLabels = Record<RevenueEntityKey, { label: string; short: string }>;

type Props = {
  report: RevenueForecastReport;
  /** Shown above the title, e.g. "StreamBase · shared report". */
  eyebrow?: string;
};

export function RevenueReportView({ report, eyebrow }: Props) {
  const rows = useMemo(() => buildRevenueChartRows(report.months), [report.months]);
  const h = useMemo(() => revenueHighlights(report.months), [report.months]);
  const labels = useMemo(
    () => Object.fromEntries(report.entities.map((e) => [e.key, e])) as unknown as EntityLabels,
    [report.entities],
  );
  const seriesLabel = (k: RevenueSeriesKey) => (k === "total" ? "Total" : labels[k].label);

  const firstMonth = report.months[0].month;
  const lastMonth = report.months[report.months.length - 1].month;

  return (
    <div className="rr-root space-y-6">
      <style>{THEME_CSS}</style>

      <header className="rr-fade space-y-2">
        {eyebrow ? (
          <p
            className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em]"
            style={{ color: "var(--sb-muted)" }}
          >
            <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: "var(--sb-accent)" }} />
            {eyebrow}
          </p>
        ) : null}
        <h1
          className="font-display text-3xl font-semibold tracking-tight sm:text-4xl"
          style={{ color: "var(--sb-text)" }}
        >
          {report.title}
        </h1>
        {report.subtitle ? (
          <p className="max-w-3xl text-sm leading-relaxed" style={{ color: "var(--sb-muted)" }}>
            {report.subtitle}
          </p>
        ) : null}
        <p className="text-xs" style={{ color: "var(--sb-muted)" }}>
          {formatReportMonth(firstMonth)} – {formatReportMonth(lastMonth)} · gross revenue in USD · figures as of{" "}
          <span className="tabular-nums">{formatAsOf(report.asOf)}</span>
        </p>
      </header>

      <KpiRow h={h} labels={labels} />

      <MainChart rows={rows} months={report.months} seriesLabel={seriesLabel} />

      <div className="grid gap-6 lg:grid-cols-5">
        <MixChart months={report.months} labels={labels} className="lg:col-span-3" />
        <EntityCards months={report.months} labels={labels} className="lg:col-span-2" />
      </div>

      <MonthTable months={report.months} labels={labels} />

      {report.notes.length > 0 ? <MethodNotes notes={report.notes} /> : null}
    </div>
  );
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatAsOf(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${String(d).padStart(2, "0")} ${MONTH_NAMES[m - 1]} ${y}`;
}

/** "Jun ’26" for compact labels. */
function shortMonthYear(month: string) {
  return `${formatReportMonth(month, { short: true })} ’${month.slice(2, 4)}`;
}

/** Axis ticks: month name, with the year on January. */
function axisMonth(month: string) {
  return month.slice(5, 7) === "01" ? `Jan ’${month.slice(2, 4)}` : formatReportMonth(month, { short: true });
}

/* ───────────────────────────── KPI row ───────────────────────────── */

function KpiRow({ h, labels }: { h: ReturnType<typeof revenueHighlights>; labels: EntityLabels }) {
  const cards: { label: string; value: string; sub: React.ReactNode; phase: RevenuePhase }[] = [
    {
      label: `Peak · ${formatReportMonth(h.peak.month)}`,
      value: formatUsdCompact(h.peak.total),
      sub: "Highest reported month",
      phase: "reported",
    },
  ];
  if (h.lastReported) {
    cards.push({
      label: `Last reported · ${formatReportMonth(h.lastReported.month)}`,
      value: formatUsdCompact(h.lastReported.total),
      sub: (
        <>
          <Delta value={h.peak.total ? h.lastReported.total / h.peak.total - 1 : null} /> vs peak
        </>
      ),
      phase: "reported",
    });
  }
  if (h.lastEstimated) {
    cards.push({
      label: `Estimate · ${formatReportMonth(h.lastEstimated.month)}`,
      value: formatUsdCompact(h.lastEstimated.total),
      sub: h.lastReported ? (
        <>
          <Delta value={h.estimatedChange} /> vs {formatReportMonth(h.lastReported.month, { short: true })}
        </>
      ) : (
        "Estimated"
      ),
      phase: "estimated",
    });
  }
  if (h.lastForecast) {
    cards.push({
      label: `Forecast · ${formatReportMonth(h.lastForecast.month)}`,
      value: formatUsdCompact(h.lastForecast.total),
      sub:
        h.lastForecast.low != null && h.lastForecast.high != null
          ? `Likely ${formatUsdCompact(h.lastForecast.low)} – ${formatUsdCompact(h.lastForecast.high)}`
          : "Forecast",
      phase: "forecast",
    });
  }

  return (
    <section aria-label="Headline figures" className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((c, i) => (
          <div key={c.label} className="rr-card rr-fade p-4 sm:p-5" style={{ animationDelay: `${60 + i * 50}ms` }}>
            <div
              className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider"
              style={{ color: "var(--sb-muted)" }}
            >
              <PhaseSwatch phase={c.phase} />
              <span className="leading-snug">{c.label}</span>
            </div>
            <div
              className="mt-2 font-display text-2xl font-semibold tabular-nums tracking-tight sm:text-3xl"
              style={{ color: "var(--sb-text)" }}
            >
              {c.value}
            </div>
            <div className="mt-1 text-xs tabular-nums" style={{ color: "var(--sb-muted)" }}>
              {c.sub}
            </div>
          </div>
        ))}
      </div>
      {h.biggestDrop && h.lastReported && h.lastEstimated && h.biggestDrop.to < h.biggestDrop.from ? (
        <p className="rr-fade text-xs leading-relaxed" style={{ color: "var(--sb-muted)", animationDelay: "260ms" }}>
          The biggest change is in{" "}
          <strong style={{ color: "var(--sb-text)" }}>{labels[h.biggestDrop.key].label}</strong>:{" "}
          <span className="tabular-nums">
            {formatUsdCompact(h.biggestDrop.from)} → {formatUsdCompact(h.biggestDrop.to)}
          </span>{" "}
          a month (<Delta value={h.biggestDrop.change} />) from {formatReportMonth(h.lastReported.month)} to{" "}
          {formatReportMonth(h.lastEstimated.month)}.
        </p>
      ) : null}
    </section>
  );
}

function Delta({ value }: { value: number | null }) {
  if (value == null || !Number.isFinite(value)) return <span>—</span>;
  const down = value < -0.005;
  const up = value > 0.005;
  const tone = down ? "var(--sb-error, #ef4444)" : up ? "var(--sb-positive)" : "var(--sb-muted)";
  return (
    <span className="font-medium tabular-nums" style={{ color: tone }}>
      {down ? "▾ " : up ? "▴ " : ""}
      {formatPctChange(value)}
    </span>
  );
}

function PhaseSwatch({ phase, color = "var(--sb-muted)" }: { phase: RevenuePhase; color?: string }) {
  return (
    <svg width="18" height="6" aria-hidden="true" className="shrink-0">
      <line
        x1="1"
        y1="3"
        x2="17"
        y2="3"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={phase === "estimated" ? "4 3" : phase === "forecast" ? "0.5 4" : undefined}
      />
    </svg>
  );
}

function PhaseBadge({ phase }: { phase: RevenuePhase }) {
  const tone =
    phase === "reported"
      ? { bg: "var(--sb-panel-hover, var(--sb-panel))", fg: "var(--sb-text)" }
      : phase === "estimated"
        ? { bg: "color-mix(in srgb, var(--sb-warning, #f59e0b) 16%, transparent)", fg: "var(--sb-warning, #f59e0b)" }
        : { bg: "color-mix(in srgb, var(--sb-info, #3b82f6) 18%, transparent)", fg: "var(--sb-info, #3b82f6)" };
  return (
    <span
      className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider"
      style={{ background: tone.bg, color: tone.fg }}
      title={PHASE_HINT[phase]}
    >
      {PHASE_LABEL[phase]}
    </span>
  );
}

const tooltipBoxStyle: React.CSSProperties = {
  background: "var(--sb-card)",
  border: "1px solid var(--sb-border)",
  color: "var(--sb-text)",
};

/* ───────────────────────────── Main chart ───────────────────────────── */

function MainChart({
  rows,
  months,
  seriesLabel,
}: {
  rows: RevenueChartRow[];
  months: RevenueMonth[];
  seriesLabel: (k: RevenueSeriesKey) => string;
}) {
  const [visible, setVisible] = useState<Record<RevenueSeriesKey, boolean>>({
    total: true,
    tg: true,
    pl: true,
    other: true,
  });
  const [focus, setFocus] = useState<RevenueSeriesKey | null>(null);
  const [showBand, setShowBand] = useState(true);

  const phasesPresent = REVENUE_PHASES.filter((p) => months.some((m) => m.phase === p));
  const hasForecast = phasesPresent.includes("forecast");
  const lastOf = (p: RevenuePhase) => [...months].reverse().find((m) => m.phase === p)?.month;
  const lastReported = lastOf("reported");
  const lastEstimated = lastOf("estimated");
  const lastForecast = lastOf("forecast");
  const forecastStart = lastEstimated ?? lastReported;

  const toggle = (k: RevenueSeriesKey) => {
    setVisible((v) => {
      const next = { ...v, [k]: !v[k] };
      // Keep at least one line on screen.
      return Object.values(next).some(Boolean) ? next : v;
    });
    setFocus(null);
  };

  const opacityFor = (k: RevenueSeriesKey) => (focus == null || focus === k ? 1 : 0.15);

  return (
    <section className="rr-card rr-fade p-4 sm:p-6" style={{ animationDelay: "200ms" }} aria-label="Revenue by month">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-semibold tracking-tight" style={{ color: "var(--sb-text)" }}>
            Revenue by month
          </h2>
          <p className="mt-0.5 text-xs" style={{ color: "var(--sb-muted)" }}>
            Hover or tap a month for its breakdown. Click a name to hide or show its line.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]" style={{ color: "var(--sb-muted)" }}>
          {phasesPresent.map((p) => (
            <span key={p} className="inline-flex items-center gap-1.5" title={PHASE_HINT[p]}>
              <PhaseSwatch phase={p} color="var(--sb-text)" />
              {PHASE_LABEL[p]}
            </span>
          ))}
          {hasForecast ? (
            <button
              type="button"
              onClick={() => setShowBand((s) => !s)}
              aria-pressed={showBand}
              className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 transition-opacity"
              style={{ opacity: showBand ? 1 : 0.55, border: "1px solid var(--sb-border)" }}
              title="Shaded area: the likely range of the forecast total"
            >
              <span
                className="inline-block h-2.5 w-3.5 rounded-sm"
                style={{ background: "var(--rr-band)", boxShadow: "inset 0 0 0 1px var(--sb-border)" }}
              />
              Likely range
            </button>
          ) : null}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Lines">
        {ALL_SERIES.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => toggle(k)}
            onMouseEnter={() => visible[k] && setFocus(k)}
            onMouseLeave={() => setFocus(null)}
            onFocus={() => visible[k] && setFocus(k)}
            onBlur={() => setFocus(null)}
            aria-pressed={visible[k]}
            className="inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium transition-[background-color,color,opacity,transform] duration-150 active:scale-[0.97]"
            style={{
              border: "1px solid var(--sb-border)",
              background: visible[k] ? "var(--sb-panel-hover, var(--sb-panel))" : "transparent",
              color: visible[k] ? "var(--sb-text)" : "var(--sb-muted)",
              opacity: visible[k] ? 1 : 0.65,
            }}
          >
            <span
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{
                background: visible[k] ? SERIES_VAR[k] : "transparent",
                boxShadow: `inset 0 0 0 1.5px ${SERIES_VAR[k]}`,
              }}
            />
            {seriesLabel(k)}
          </button>
        ))}
      </div>

      <div className="mt-4 h-[340px] w-full sm:h-[420px]">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 26, right: 12, bottom: 4, left: 4 }}>
            <CartesianGrid vertical={false} stroke="var(--sb-chart-grid)" />
            {lastReported && lastEstimated ? (
              <ReferenceArea
                x1={lastReported}
                x2={lastEstimated}
                fill="var(--rr-zone-est)"
                strokeOpacity={0}
                label={(p: unknown) => <ZoneLabel text="Estimated" {...(p as ZoneLabelProps)} />}
              />
            ) : null}
            {lastForecast && forecastStart ? (
              <ReferenceArea
                x1={forecastStart}
                x2={lastForecast}
                fill="var(--rr-zone-fc)"
                strokeOpacity={0}
                label={(p: unknown) => <ZoneLabel text="Forecast" {...(p as ZoneLabelProps)} />}
              />
            ) : null}
            <XAxis
              dataKey="month"
              tickFormatter={axisMonth}
              tick={{ fill: "var(--sb-chart-label)", fontSize: 11 }}
              tickLine={false}
              axisLine={{ stroke: "var(--sb-chart-grid)" }}
              interval="preserveStartEnd"
              minTickGap={14}
            />
            <YAxis
              tickFormatter={(v: number) => formatUsdCompact(v, { decimals: 0 })}
              tick={{ fill: "var(--sb-chart-label)", fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              width={52}
            />
            <Tooltip
              cursor={{ stroke: "var(--sb-muted)", strokeWidth: 1, strokeDasharray: "3 3" }}
              content={(p) => (
                <RevenueTooltip
                  active={p.active}
                  label={p.label == null ? undefined : String(p.label)}
                  rows={rows}
                  visible={visible}
                  seriesLabel={seriesLabel}
                />
              )}
              wrapperStyle={{ outline: "none", zIndex: 20 }}
              isAnimationActive={false}
            />
            {showBand && hasForecast ? (
              <Area
                type="monotone"
                dataKey="range"
                stroke="none"
                fill="var(--rr-band)"
                fillOpacity={1}
                isAnimationActive={false}
                activeDot={false}
                legendType="none"
              />
            ) : null}
            {ALL_SERIES.flatMap((k) =>
              visible[k]
                ? REVENUE_PHASES.map((phase) => (
                    <Line
                      key={`${k}_${phase}`}
                      type="monotone"
                      dataKey={`${k}_${phase}`}
                      stroke={SERIES_VAR[k]}
                      strokeWidth={k === "total" ? 2.75 : 2}
                      strokeDasharray={PHASE_DASH[phase]}
                      strokeLinecap="round"
                      strokeOpacity={opacityFor(k)}
                      dot={false}
                      activeDot={{
                        r: k === "total" ? 4.5 : 4,
                        stroke: "var(--sb-card)",
                        strokeWidth: 2,
                        fill: SERIES_VAR[k],
                      }}
                      connectNulls={false}
                      animationDuration={700}
                      animationEasing="ease-out"
                      legendType="none"
                    />
                  ))
                : [],
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

type ZoneLabelProps = { viewBox?: { x?: number; y?: number; width?: number } };

/** Zone caption above the shaded area; skipped when the zone is too narrow to hold it. */
function ZoneLabel({ text, viewBox }: ZoneLabelProps & { text: string }) {
  const { x = 0, y = 0, width = 0 } = viewBox ?? {};
  if (width < text.length * 7 + 8) return null;
  return (
    <text x={x + width / 2} y={y - 9} textAnchor="middle" fill="var(--sb-muted)" fontSize={11}>
      {text}
    </text>
  );
}

function RevenueTooltip({
  active,
  label,
  rows,
  visible,
  seriesLabel,
}: {
  active?: boolean;
  label?: string;
  rows: RevenueChartRow[];
  visible: Record<RevenueSeriesKey, boolean>;
  seriesLabel: (k: RevenueSeriesKey) => string;
}) {
  if (!active || !label) return null;
  const i = rows.findIndex((r) => r.month === label);
  if (i < 0) return null;
  const row = rows[i];
  const prev = i > 0 ? rows[i - 1] : null;
  const range = row.phase === "forecast" ? row.range : null;

  return (
    <div className="min-w-[230px] rounded-xl px-3.5 py-3 text-xs shadow-xl" style={tooltipBoxStyle}>
      <div className="flex items-center justify-between gap-3">
        <span className="font-semibold">{formatReportMonth(row.month)}</span>
        <PhaseBadge phase={row.phase} />
      </div>
      <div className="mt-2.5 space-y-1.5">
        {ALL_SERIES.map((k) => {
          const v = row[k];
          const change = prev && prev[k] ? v / prev[k] - 1 : null;
          return (
            <div key={k} className="flex items-center gap-2" style={{ opacity: visible[k] ? 1 : 0.45 }}>
              <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: SERIES_VAR[k] }} />
              <span
                className={k === "total" ? "font-semibold" : ""}
                style={{ color: k === "total" ? "var(--sb-text)" : "var(--sb-muted)" }}
              >
                {seriesLabel(k)}
              </span>
              <span className="ml-auto pl-3 font-medium tabular-nums">{formatUsdWhole(v)}</span>
              <span className="w-12 text-right text-[10px] tabular-nums">
                <Delta value={change} />
              </span>
            </div>
          );
        })}
      </div>
      {range ? (
        <div
          className="mt-2.5 border-t pt-2 tabular-nums"
          style={{ borderColor: "var(--sb-border)", color: "var(--sb-muted)" }}
        >
          Likely range {formatUsdWhole(range[0])} – {formatUsdWhole(range[1])}
        </div>
      ) : null}
      {prev ? (
        <div className="mt-1.5 text-[10px]" style={{ color: "var(--sb-muted)" }}>
          % = change vs {formatReportMonth(prev.month)}
        </div>
      ) : null}
    </div>
  );
}

/* ───────────────────────────── Mix chart ───────────────────────────── */

type MixRow = {
  month: string;
  phase: RevenuePhase;
  raw: RevenueMonth;
} & Record<RevenueEntityKey, number>;

function MixChart({ months, labels, className }: { months: RevenueMonth[]; labels: EntityLabels; className?: string }) {
  const data = useMemo<MixRow[]>(
    () =>
      months.map((m) => ({
        month: m.month,
        phase: m.phase,
        raw: m,
        tg: m.total ? m.tg / m.total : 0,
        pl: m.total ? m.pl / m.total : 0,
        other: m.total ? m.other / m.total : 0,
      })),
    [months],
  );

  return (
    <section
      className={`rr-card rr-fade p-4 sm:p-6 ${className ?? ""}`}
      style={{ animationDelay: "260ms" }}
      aria-label="Share of revenue by entity"
    >
      <h2 className="font-display text-lg font-semibold tracking-tight" style={{ color: "var(--sb-text)" }}>
        Who earns it
      </h2>
      <p className="mt-0.5 text-xs" style={{ color: "var(--sb-muted)" }}>
        Each entity’s share of the month. Paler bars are estimates and forecasts.
      </p>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px]" style={{ color: "var(--sb-muted)" }}>
        {REVENUE_ENTITY_KEYS.map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: SERIES_VAR[k] }} />
            {labels[k].label}
          </span>
        ))}
      </div>
      <div className="mt-3 h-[240px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }} barCategoryGap={2}>
            <XAxis
              dataKey="month"
              tickFormatter={axisMonth}
              tick={{ fill: "var(--sb-chart-label)", fontSize: 10 }}
              tickLine={false}
              axisLine={false}
              interval="preserveStartEnd"
              minTickGap={10}
            />
            <YAxis
              tickFormatter={(v: number) => `${Math.round(v * 100)}%`}
              tick={{ fill: "var(--sb-chart-label)", fontSize: 10 }}
              tickLine={false}
              axisLine={false}
              width={36}
              ticks={[0, 0.25, 0.5, 0.75, 1]}
              domain={[0, 1]}
            />
            <Tooltip
              cursor={{ fill: "var(--sb-row-hover, rgba(127,127,127,.08))" }}
              isAnimationActive={false}
              wrapperStyle={{ outline: "none", zIndex: 20 }}
              content={(p) => {
                const d = p.active && p.payload?.[0] ? (p.payload[0].payload as MixRow) : null;
                if (!d) return null;
                return (
                  <div className="min-w-[220px] rounded-xl px-3.5 py-3 text-xs shadow-xl" style={tooltipBoxStyle}>
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-semibold">{formatReportMonth(d.month)}</span>
                      <PhaseBadge phase={d.phase} />
                    </div>
                    <div className="mt-2 space-y-1.5">
                      {REVENUE_ENTITY_KEYS.map((k) => (
                        <div key={k} className="flex items-center gap-2">
                          <span className="inline-block h-2 w-2 rounded-sm" style={{ background: SERIES_VAR[k] }} />
                          <span style={{ color: "var(--sb-muted)" }}>{labels[k].label}</span>
                          <span className="ml-auto pl-3 font-medium tabular-nums">{Math.round(d[k] * 100)}%</span>
                          <span className="w-14 text-right tabular-nums" style={{ color: "var(--sb-muted)" }}>
                            {formatUsdCompact(d.raw[k])}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              }}
            />
            {REVENUE_ENTITY_KEYS.map((k) => (
              <Bar
                key={k}
                dataKey={k}
                stackId="mix"
                fill={SERIES_VAR[k]}
                animationDuration={600}
                shape={(props: unknown) => <MixBarShape {...(props as MixBarShapeProps)} />}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

type MixBarShapeProps = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fill?: string;
  payload?: { phase?: RevenuePhase };
};

/** Stacked segment with a 1px surface gap; projected months are paler. */
function MixBarShape({ x = 0, y = 0, width = 0, height = 0, fill, payload }: MixBarShapeProps) {
  if (!(width > 0) || !(height > 0)) return null;
  const projected = payload?.phase != null && payload.phase !== "reported";
  return (
    <rect
      x={x}
      y={y}
      width={width}
      height={height}
      fill={fill}
      fillOpacity={projected ? 0.45 : 0.92}
      stroke="var(--sb-card)"
      strokeWidth={1}
      rx={1.5}
    />
  );
}

/* ───────────────────────────── Entity cards ───────────────────────────── */

function EntityCards({ months, labels, className }: { months: RevenueMonth[]; labels: EntityLabels; className?: string }) {
  const reported = months.filter((m) => m.phase === "reported");
  const base = reported.length ? reported : months;
  const peakOf = (k: RevenueEntityKey) => base.reduce((b, m) => (m[k] > b[k] ? m : b), base[0]);
  const lastReported = reported.length ? reported[reported.length - 1] : null;
  const last = months[months.length - 1];

  return (
    <section
      className={`rr-card rr-fade p-4 sm:p-6 ${className ?? ""}`}
      style={{ animationDelay: "300ms" }}
      aria-label="By entity"
    >
      <h2 className="font-display text-lg font-semibold tracking-tight" style={{ color: "var(--sb-text)" }}>
        By entity
      </h2>
      <p className="mt-0.5 text-xs" style={{ color: "var(--sb-muted)" }}>
        Best month, last reported month and the end of the outlook.
      </p>
      <ul className="mt-4 space-y-3">
        {REVENUE_ENTITY_KEYS.map((k) => {
          const peak = peakOf(k);
          const sparkData = months.map((m) => ({ month: m.month, v: m[k] }));
          return (
            <li
              key={k}
              className="rounded-xl p-3"
              style={{ background: "var(--sb-panel)", border: "1px solid var(--sb-border)" }}
            >
              <div className="flex items-center gap-2">
                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: SERIES_VAR[k] }} />
                <span className="text-sm font-semibold" style={{ color: "var(--sb-text)" }}>
                  {labels[k].label}
                </span>
                <span className="ml-auto text-xs tabular-nums">
                  <Delta value={peak[k] ? last[k] / peak[k] - 1 : null} />
                  <span style={{ color: "var(--sb-muted)" }}> vs best</span>
                </span>
              </div>
              <div className="mt-2 grid grid-cols-[1fr_auto] items-end gap-3">
                <dl className="grid grid-cols-3 gap-2 text-[11px]">
                  <Stat label="Best" sub={shortMonthYear(peak.month)} value={formatUsdCompact(peak[k])} />
                  {lastReported ? (
                    <Stat label="Last reported" sub={shortMonthYear(lastReported.month)} value={formatUsdCompact(lastReported[k])} />
                  ) : null}
                  <Stat label="Outlook" sub={shortMonthYear(last.month)} value={formatUsdCompact(last[k])} />
                </dl>
                <div className="h-9 w-24" aria-hidden="true">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={sparkData} margin={{ top: 2, right: 2, bottom: 2, left: 2 }}>
                      <YAxis hide domain={["dataMin", "dataMax"]} />
                      <Line
                        type="monotone"
                        dataKey="v"
                        stroke={SERIES_VAR[k]}
                        strokeWidth={1.75}
                        dot={false}
                        isAnimationActive={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Stat({ label, sub, value }: { label: string; sub: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="truncate" style={{ color: "var(--sb-muted)" }}>
        {label}
      </dt>
      <dd className="mt-0.5 text-sm font-semibold tabular-nums" style={{ color: "var(--sb-text)" }}>
        {value}
      </dd>
      <dd className="text-[10px] tabular-nums" style={{ color: "var(--sb-muted)" }}>
        {sub}
      </dd>
    </div>
  );
}

/* ───────────────────────────── Table ───────────────────────────── */

function MonthTable({ months, labels }: { months: RevenueMonth[]; labels: EntityLabels }) {
  const [open, setOpen] = useState(false);
  const ordered = [...months].reverse();
  const shown = open ? ordered : ordered.slice(0, 12);

  return (
    <section className="rr-card rr-fade overflow-hidden" style={{ animationDelay: "340ms" }} aria-label="Monthly figures">
      <div className="px-4 pt-4 sm:px-6 sm:pt-5">
        <h2 className="font-display text-lg font-semibold tracking-tight" style={{ color: "var(--sb-text)" }}>
          Monthly figures
        </h2>
        <p className="mt-0.5 text-xs" style={{ color: "var(--sb-muted)" }}>
          Newest first. Gross USD, rounded to the dollar.
        </p>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wider" style={{ color: "var(--sb-muted)" }}>
              <th className="px-4 py-2 font-medium sm:px-6">Month</th>
              <th className="px-3 py-2 font-medium">Status</th>
              {REVENUE_ENTITY_KEYS.map((k) => (
                <th key={k} className="px-3 py-2 text-right font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2 w-2 rounded-full" style={{ background: SERIES_VAR[k] }} />
                    {labels[k].short}
                  </span>
                </th>
              ))}
              <th className="px-3 py-2 text-right font-medium">Total</th>
              <th className="px-4 py-2 text-right font-medium sm:px-6">Likely range</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((m) => (
              <tr
                key={m.month}
                className="border-t transition-colors hover:bg-[var(--sb-row-hover)]"
                style={{ borderColor: "var(--sb-border)" }}
              >
                <td className="whitespace-nowrap px-4 py-2.5 font-medium sm:px-6" style={{ color: "var(--sb-text)" }}>
                  {formatReportMonth(m.month)}
                </td>
                <td className="px-3 py-2.5">
                  <PhaseBadge phase={m.phase} />
                </td>
                {REVENUE_ENTITY_KEYS.map((k) => (
                  <td key={k} className="px-3 py-2.5 text-right tabular-nums" style={{ color: "var(--sb-muted)" }}>
                    {formatUsdWhole(m[k])}
                  </td>
                ))}
                <td className="px-3 py-2.5 text-right font-semibold tabular-nums" style={{ color: "var(--sb-text)" }}>
                  {formatUsdWhole(m.total)}
                </td>
                <td
                  className="whitespace-nowrap px-4 py-2.5 text-right text-xs tabular-nums sm:px-6"
                  style={{ color: "var(--sb-muted)" }}
                >
                  {m.low != null && m.high != null ? `${formatUsdCompact(m.low)} – ${formatUsdCompact(m.high)}` : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {ordered.length > 12 ? (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex w-full items-center justify-center gap-1.5 border-t py-3 text-xs font-medium transition-colors hover:bg-[var(--sb-row-hover)]"
          style={{ borderColor: "var(--sb-border)", color: "var(--sb-muted)" }}
          aria-expanded={open}
        >
          {open ? "Show fewer months" : `Show all ${ordered.length} months`}
          <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
        </button>
      ) : (
        <div className="h-2" />
      )}
    </section>
  );
}

/* ───────────────────────────── Notes ───────────────────────────── */

function MethodNotes({ notes }: { notes: string[] }) {
  return (
    <details className="rr-card rr-fade group p-4 sm:px-6" style={{ animationDelay: "380ms" }}>
      <summary
        className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden"
        style={{ color: "var(--sb-text)" }}
      >
        <Info className="h-4 w-4" style={{ color: "var(--sb-muted)" }} />
        How these numbers are made
        <ChevronDown
          className="ml-auto h-4 w-4 transition-transform duration-200 group-open:rotate-180"
          style={{ color: "var(--sb-muted)" }}
        />
      </summary>
      <ul className="mt-3 space-y-2 pl-6 text-sm leading-relaxed" style={{ color: "var(--sb-muted)" }}>
        {notes.map((n, i) => (
          <li key={i} className="list-disc">
            {n}
          </li>
        ))}
      </ul>
    </details>
  );
}
