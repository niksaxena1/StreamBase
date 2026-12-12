import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ metric: "streams", chartDates: [] as string[] }));
vi.mock("@/components/metrics/MetricContext", () => ({ useMetric: () => ({ metric: state.metric }) }));
vi.mock("@/components/payout/PayoutRateContext", () => ({ usePayoutRate: () => ({ streamPayoutPerStreamUsd: 0.003 }) }));
vi.mock("@/components/charts/DailyStreamsChart", () => ({
  DailyStreamsChart: ({ data }: { data: Array<{ date: string }> }) => {
    state.chartDates = data.map((point) => point.date);
    return null;
  },
}));
vi.mock("@/components/charts/DailyStreamsWithMAChart", () => ({ DailyStreamsWithMAChart: () => null }));
vi.mock("@/components/charts/ChartCsvDownloadButton", () => ({ ChartCsvDownloadButton: () => null }));
vi.mock("@/components/charts/DailyRangeControls", () => ({ useDailyRange: () => ({}), DailyRangeToggle: () => null }));
vi.mock("@/components/charts/useChartViewport", () => ({ useChartViewport: () => ({ window: null }) }));
vi.mock("@/components/charts/ChartStartDateContext", () => ({ useChartStartDate: () => ({ chartStartDateIso: "2023-01-01" }) }));
vi.mock("@/components/charts/useThemeColors", () => ({
  useThemeColors: () => ({}), getChartColor: () => "var(--sb-accent)", getStreamSeriesColor: () => "var(--sb-accent)",
}));
vi.mock("@/components/ui/AnimatedCounter", () => ({
  AnimatedCounter: ({ value, format }: { value: number; format: string }) => `counter:${value}:${format}`,
}));
vi.mock("./useOlderArtistHistory", () => ({ useOlderArtistHistory: () => ({ rows: [] }) }));

import { CatalogMetricsClient } from "./CatalogMetricsClient";

const props = {
  latestCum: null, latestDate: "2026-11-07", rangeDays: 7,
  cumSeriesAsc: [], dailyArtistDesc: [], artist24h: null,
  artist7d: 0, artist28d: 0, artist30d: 0, trackCount: 42,
  overrideAnnotations: [], granularity: "daily" as const,
};

beforeEach(() => { state.metric = "streams"; });

it.each(["streams", "revenue"])("renders missing latest %s values as dashes", (metric) => {
  state.metric = metric;
  const html = renderToStaticMarkup(createElement(CatalogMetricsClient, props));
  expect(html.match(/—/g)).toHaveLength(2);
  expect(html).not.toContain("counter:");
});

it("keeps a measured zero total distinct from a missing total", () => {
  const html = renderToStaticMarkup(createElement(CatalogMetricsClient, { ...props, latestCum: 0 }));
  expect(html).toContain("counter:0:int");
});

it("converts measured totals and daily gains to revenue", () => {
  state.metric = "revenue";
  const html = renderToStaticMarkup(createElement(CatalogMetricsClient, { ...props, latestCum: 1000, artist24h: 100 }));
  expect(html).toContain("counter:3:usd");
  expect(html).toContain("counter:0.3:usd");
});

it("shows the latest weekly cumulative total and sums its daily header", () => {
  const days = ["2026-11-09", "2026-11-08", "2026-11-07", "2026-11-06", "2026-11-05", "2026-11-04"];
  const html = renderToStaticMarkup(createElement(CatalogMetricsClient, {
    ...props,
    granularity: "weekly",
    latestCum: 1500,
    cumSeriesAsc: days.map((date, index) => ({ date, value: 1450 + (5 - index) * 10 })).reverse(),
    dailyArtistDesc: days.map((date) => ({ date, daily: 10, ma7: 10 })),
    artist24h: 10,
  }));
  expect(html).toContain("counter:1500:int");
  expect(html).toContain("counter:60:int");
});

it.each(["streams", "revenue"])("gives the %s total chart its points newest first, the order it expects", (metric) => {
  state.metric = metric;
  renderToStaticMarkup(createElement(CatalogMetricsClient, {
    ...props,
    cumSeriesAsc: ["2026-11-05", "2026-11-06", "2026-11-07"].map((date, index) => ({ date, value: 100 + index })),
  }));
  expect(state.chartDates).toEqual(["2026-11-05", "2026-11-04", "2026-11-03"]);
});

it("labels metadata counts as current even when the selected snapshot is historical", () => {
  state.metric = "tracks";
  const html = renderToStaticMarkup(createElement(CatalogMetricsClient, props));
  expect(html).toContain("Current track count");
  expect(html).toContain("counter:42:int");
  expect(html).toContain("Historical track counts are unavailable.");
  expect(html).not.toContain("As of");
  expect(html).not.toContain("06 Nov 2026");
});
