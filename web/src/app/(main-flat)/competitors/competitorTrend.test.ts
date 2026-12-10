import { describe, expect, it } from "vitest";

import { flagAnomalousDays } from "./competitorMa7";
import { indexVisibleValues, nudgeEndLabelPositions, prepareCompetitorTrend } from "./competitorTrend";
import type { LabelDailyPoint } from "./competitorsTypes";
import { ALL_COMPETITORS_LABEL_KEY } from "./competitorWorkspaceAnalytics";

function day(dayOfMonth: number) {
  return `2026-11-${String(dayOfMonth).padStart(2, "0")}`;
}

function point(label_key: string, date: number, daily_streams_net: number): LabelDailyPoint {
  return { date: day(date), label_key, daily_streams_net, total_streams_cumulative: 0, track_count: 1 };
}

describe("indexVisibleValues", () => {
  it("indexes from the first visible count, preserving leading and internal gaps", () => {
    expect(indexVisibleValues([null, 20, null, 25, 0])).toEqual({
      baseline: 20, values: [null, 100, null, 125, 0],
    });
  });

  it("leaves zero and missing baselines undefined", () => {
    expect(indexVisibleValues([null, 0, 30])).toEqual({ baseline: 0, values: [null, null, null] });
    expect(indexVisibleValues([null, null])).toEqual({ baseline: null, values: [null, null] });
  });
});

describe("nudgeEndLabelPositions", () => {
  it("preserves uncongested endpoints and clamps the plot edges", () => {
    expect(nudgeEndLabelPositions([101, 30, -5], 10, 0, 100)).toEqual([100, 30, 0]);
    expect(nudgeEndLabelPositions([], 10, 0, 100)).toEqual([]);
  });

  it("keeps ties stable and nudges away from both edges", () => {
    expect(nudgeEndLabelPositions([100, 100, 99, 2, 2], 10, 0, 100)).toEqual([90, 100, 80, 2, 12]);
  });

  it("uses the available space when the requested gap cannot fit", () => {
    expect(nudgeEndLabelPositions([10, 10, 10], 16, 0, 20)).toEqual([0, 10, 20]);
  });
});

describe("flagAnomalousDays", () => {
  it("uses the median of four or more neighbours within seven calendar days on either side", () => {
    const rows = [
      point("a", 18, 100), point("a", 8, 10_000), point("a", 10, 60),
      point("a", 16, 100), point("a", 15, 18), point("a", 22, 100),
      point("b", 15, 1), point("b", 7, 1000), point("b", 23, 1000),
      point("b", 13, 1000), point("b", 14, 1000), point("b", 16, 1000),
    ];
    expect(flagAnomalousDays(rows)).toEqual(new Map([["a", new Set([day(15)])]]));
  });

  it("flags negatives without neighbours and treats exactly 25% as valid", () => {
    expect(flagAnomalousDays([
      point("a", 3, 100), point("a", 4, 100), point("a", 5, 25), point("a", 6, 100), point("a", 7, 100),
      point("b", 20, -1), point("c", 5, 0),
    ])).toEqual(new Map([["b", new Set([day(20)])]]));
  });
});

describe("prepareCompetitorTrend", () => {
  it("starts MA7 at the first full week, uses four valid days and keeps missing dates as gaps", () => {
    const input = [point("a", 1, 100), point("a", 2, 120), point("a", 3, -1), point("a", 5, 140),
      point("a", 6, 160), point("a", 7, 1), point("a", 9, 180), point("a", 10, 200)];
    const trend = prepareCompetitorTrend(input, ["a"], "ma7", "individual", day(1));
    expect(trend.rows.map((row) => row.values.get("a"))).toEqual([
      130, null, null, 170,
    ]);
    expect(trend.rows[0].date).toBe(day(7));
    // Only glitches on plotted dates are counted; day 3 sits before the first full week.
    expect(trend.glitchCount).toBe(1);
  });

  it("leaves a gap in MA7 when a week of depressed counts leaves too few valid days", () => {
    const input = Array.from({ length: 21 }, (_, i) => point("a", i + 1, i >= 7 && i < 14 ? 3 : 100));
    const trend = prepareCompetitorTrend(input, ["a"], "ma7", "indexed", day(7));
    expect(trend.rows.map((row) => row.values.get("a"))).toEqual([
      100, 100, 100, 100, null, null, null, null, null, null, null, 100, 100, 100, 100,
    ]);
    expect(trend.glitchCount).toBe(7);
  });

  it("combines complete raw observations, leaves glitch gaps, and indexes after clipping", () => {
    const input = [
      point("a", 1, 100), point("b", 1, 500), point("__own_catalog__", 1, 50_000),
      point("a", 2, 150), point("b", 2, 350), point("__own_catalog__", 2, 60_000),
      point("a", 3, -1), point("b", 3, 500), point("a", 4, 180),
      point("a", 5, 225), point("b", 5, 400),
    ];
    const trend = prepareCompetitorTrend(input, ["__own_catalog__", "a", "b", "a"], "daily", "indexed", day(2));
    expect(trend.rows.map((row) => row.date)).toEqual([day(2), day(3), day(4), day(5)]);
    expect(trend.rows.map((row) => row.values.get(ALL_COMPETITORS_LABEL_KEY))).toEqual([100, null, null, 125]);
    expect(trend.rows.map((row) => row.values.get("a"))).toEqual([100, null, 120, 150]);
    expect(trend.lines.map((line) => line.key)).toEqual(["a", "b", ALL_COMPETITORS_LABEL_KEY, "__own_catalog__"]);
    expect(trend.glitchCount).toBe(1);
  });

  it("excludes flagged counts without moving complete week edges or including partial weeks", () => {
    const input = Array.from({ length: 17 }, (_, i) => point("a", i + 1, i === 1 || i === 15 ? -1 : 10));
    const trend = prepareCompetitorTrend(input, ["a"], "weekly", "individual", day(1));
    expect(trend.rows.map((row) => [row.date, row.values.get("a")])).toEqual([[day(2), 60], [day(9), 70]]);
    expect(trend.glitchCount).toBe(1);
  });
});
