import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PlaylistMetricsClient } from "./PlaylistMetricsClient";
import { PlaylistHistory30dDetails } from "./PlaylistHistory30dDetails";
import { PlaylistTracksSectionClient } from "./PlaylistTracksSectionClient";
import { CompetitorCurrentTracksTable, type CompetitorCurrentTrackRow } from "./CompetitorCurrentTracksTable";

const display = vi.hoisted(() => ({ metric: "streams" }));
vi.mock("@/components/metrics/MetricContext", () => ({ useMetric: () => display }));
vi.mock("@/components/payout/PayoutRateContext", () => ({ usePayoutRate: () => ({ streamPayoutPerStreamUsd: 0.002 }) }));
vi.mock("@/components/currency/CurrencyDisplayContext", () => ({ useCurrencyDisplay: () => ({ currencyDisplay: "USD" }) }));
vi.mock("@/components/ui/ImagePreviewProvider", () => ({ useImagePreview: () => ({ openPreview: vi.fn() }) }));
vi.mock("@/components/shell/RouteLink", () => ({ default: (props: ComponentProps<"a">) => createElement("a", props) }));
vi.mock("@/components/charts/DailyStreamsChart", () => ({ DailyStreamsChart: () => null }));
vi.mock("@/components/charts/DailyStreamsWithMAChart", () => ({ DailyStreamsWithMAChart: () => null }));
vi.mock("@/components/charts/ChartCsvDownloadButton", () => ({ ChartCsvDownloadButton: () => null }));
vi.mock("@/components/charts/DailyRangeControls", () => ({ useDailyRange: () => ({ typical: false }), DailyRangeToggle: () => null }));

function stats(date: string, count: number | null, total: number | null = 1000) {
  return { date, track_count: count, total_streams_cumulative: total, daily_streams_net: null, est_revenue_total: null, est_revenue_daily_net: null };
}

function metrics(history: ReturnType<typeof stats>[], metric: "streams" | "tracks" | "revenue", datasetMode: "own" | "competitor" = "own") {
  return renderToStaticMarkup(createElement(PlaylistMetricsClient, {
    history, latest: history[0] ?? null, latestDate: history[0]?.date ?? null, rangeDays: 7,
    removedTracksCount: 0, playlistKey: "test", overrideAnnotations: [], metric, granularity: "daily", datasetMode,
  }));
}

describe("playlist KPI measurements", () => {
  it("shows the actual latest track change", () => {
    const html = metrics([stats("2026-11-28", 12), stats("2026-11-27", 10)], "tracks");
    expect(html).toMatch(/color:var\(--sb-positive\)[^>]*><span[^>]*>2<\/span>/);
  });

  it.each(["tracks", "streams", "revenue"] as const)("shows a missing baseline for %s as unavailable", (metric) => {
    expect(metrics([stats("2026-11-28", 12)], metric)).toMatch(/color:var\(--sb-muted\)[^>]*>—<\/div>/);
  });

  it("preserves unavailable competitor daily streams", () => {
    expect(metrics([stats("2026-11-28", 12)], "streams", "competitor")).toMatch(/color:var\(--sb-muted\)[^>]*>—<\/div>/);
  });

  it("preserves negative daily revenue corrections", () => {
    const html = metrics([stats("2026-11-28", 12, 500), stats("2026-11-27", 10, 1000)], "revenue");
    expect(html).toMatch(/color:var\(--sb-negative[^>]*><span[^>]*>-\$1\.00<\/span>/);
  });
});

describe("playlist history", () => {
  it("names each metric and leaves an unknown revenue total unavailable", () => {
    const html = renderToStaticMarkup(createElement(PlaylistHistory30dDetails, { rows: [stats("2026-11-28", null, null)] }));
    for (const label of ["Recent history (up to 30 snapshots)", "Track change", "Daily streams", "Est. revenue (total)", "Tracks missing streams"]) expect(html.toLowerCase()).toContain(label.toLowerCase());
    expect(html).not.toContain("$0.00");
    expect(html).toContain("sb-details-chevron");
  });
});

describe("own-catalog track subset", () => {
  it("labels the existing top-200 result and its artist aggregates honestly", () => {
    display.metric = "streams";
    const html = renderToStaticMarkup(createElement(PlaylistTracksSectionClient, {
      playlistKey: "test", membershipCount: 350, latestRunDate: "2026-11-28",
      currentRows: [{ isrc: "TEST123", name: "Title", artist_names: ["Artist"], artist_ids: null,
        album_image_url: null, valid_from: "2026-11-01", daily: -20, total: null }],
      addedLast7Days: [], removed: [], topErrMessage: null, addedErrMessage: null, removedErrMessage: null, debug: null,
    }));
    expect(html).toContain("Top 200 tracks");
    expect(html).toContain("1 of 350");
    expect(html).toContain("Among the top 200 tracks");
    expect(html).toContain('title="Artist – Title (TEST123)"');
    expect(html).toMatch(/color:var\(--sb-negative[^>]*>-20<\/td>/);
  });
});

describe("competitor track browsing", () => {
  it("preserves negative revenue and mutes non-finite daily measurements", () => {
    display.metric = "revenue";
    const html = renderToStaticMarkup(createElement(CompetitorCurrentTracksTable, { rows: [
      { isrc: "NEGATIVE", name: "Correction", artist_names: ["Artist"], album_image_url: null, total: null, daily: -500 },
      { isrc: "UNKNOWN", name: "Unavailable", artist_names: null, album_image_url: null, total: null, daily: Infinity },
    ] }));
    expect(html).toMatch(/color:var\(--sb-negative[^>]*>-\$1\.00<\/div>/);
    expect(html).toMatch(/color:var\(--sb-muted\)[^>]*>—<\/div>/);
    expect(html).not.toContain("$0.00");
    display.metric = "streams";
  });

  it("shows an explicit empty state and disables both paging controls", () => {
    const html = renderToStaticMarkup(createElement(CompetitorCurrentTracksTable, { rows: [] }));
    expect(html).toContain("No active tracks");
    expect(html).toContain("0 of 0");
    expect(html.match(/disabled=""/g)).toHaveLength(2);
  });

  it("renders only the first 100 sorted tracks with their visible range", () => {
    const rows: CompetitorCurrentTrackRow[] = Array.from({ length: 205 }, (_, index) => ({
      isrc: `TEST${index}`, name: `Title ${index}`, artist_names: ["Artist"], album_image_url: null, total: 205 - index, daily: 0,
    }));
    const html = renderToStaticMarkup(createElement(CompetitorCurrentTracksTable, { rows }));
    expect(html).toContain("1–100 of 205");
    expect(html).toContain('title="Artist – Title 99 (TEST99)"');
    expect(html).not.toContain("Title 100");
    expect(html.match(/disabled=""/g)).toHaveLength(1);
    expect(html).not.toContain("+0");
  });
});
