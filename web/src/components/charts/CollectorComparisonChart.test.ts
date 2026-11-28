import { describe, expect, test } from "vitest";
import { buildPartialBucketSeries, getCollectorColor } from "./CollectorComparisonChart";

const point = (date: string, days: number, value: number) => ({ date, A: value, _days_A: days, _bucketDays_A: 30 });

describe("partial bucket chart segments", () => {
  test("dashes both partial edges, keeps the full interior solid and preserves values", () => {
    const points = [point("2026-08", 12, 120), point("2026-09", 30, 300), point("2026-10", 30, 400), point("2026-11", 2, 20)];
    const result = buildPartialBucketSeries(points, ["A"], "monthly");
    expect(result.map((p) => p._solid_A)).toEqual([null, 300, 400, null]);
    expect(result.map((p) => p._start_A)).toEqual([120, 300, null, null]);
    expect(result.map((p) => p._end_A)).toEqual([null, null, 400, 20]);
    expect(result.map((p) => p._hollow_A)).toEqual([1, 0, 0, 1]);
    expect(result.map((p) => p.A)).toEqual([120, 300, 400, 20]);
    expect(points[0]).not.toHaveProperty("_solid_A");
  });

  test("handles a single partial bucket and avoids overlapping two-point edge segments", () => {
    expect(buildPartialBucketSeries([point("2026-11", 2, 20)], ["A"], "monthly")[0]).toMatchObject({ _start_A: 20, _solid_A: null, _hollow_A: 1 });
    const two = buildPartialBucketSeries([point("2026-10", 1, 10), point("2026-11", 2, 20)], ["A"], "weekly");
    expect(two.map((p) => p._start_A)).toEqual([10, 20]);
    expect(two.map((p) => p._end_A)).toEqual([null, null]);
  });

  test("leaves complete buckets solid and daily data untouched", () => {
    const points = [point("2026-09", 30, 300), point("2026-10", 30, 400)];
    expect(buildPartialBucketSeries(points, ["A"], "monthly").map((p) => p._solid_A)).toEqual([300, 400]);
    expect(buildPartialBucketSeries(points, ["A"], "daily")).toBe(points);
    expect(buildPartialBucketSeries([], ["A"], "monthly")).toEqual([]);
  });
});

test("collector colours use theme variables, keep selection accented and cover new values", () => {
  expect(getCollectorColor("A", "A")).toBe("var(--sb-accent)");
  expect(getCollectorColor("NEW")).toMatch(/^var\(--sb-/);
  expect(getCollectorColor("NEW")).toBe(getCollectorColor("NEW"));
});
