import { describe, expect, it } from "vitest";

import {
  buildRevenueChartRows,
  formatPctChange,
  formatReportMonth,
  formatUsdCompact,
  parseRevenueForecastReport,
  revenueHighlights,
} from "./revenueForecast";

const base = {
  version: 1,
  title: "Revenue",
  asOf: "2026-12-19",
  months: [
    { month: "2026-05-01", phase: "reported", tg: 50, pl: 40, other: 10 },
    { month: "2026-06-01", phase: "reported", tg: 60, pl: 30, other: 10 },
    { month: "2026-07-01", phase: "estimated", tg: 40, pl: 30, other: 5 },
    { month: "2026-08-01", phase: "forecast", tg: 30, pl: "28", other: 2, low: 50, high: 70 },
  ],
};

describe("parseRevenueForecastReport", () => {
  it("parses, totals and defaults entity labels", () => {
    const r = parseRevenueForecastReport(base)!;
    expect(r.months.map((m) => m.total)).toEqual([100, 100, 75, 60]);
    expect(r.months[3]).toMatchObject({ pl: 28, low: 50, high: 70 });
    expect(r.entities.map((e) => e.short)).toEqual(["TG", "P", "Other"]);
  });

  it("drops a range outside forecast months", () => {
    const r = parseRevenueForecastReport({
      ...base,
      months: [{ month: "2026-05-01", phase: "reported", tg: 1, pl: 1, other: 1, low: 0, high: 9 }],
    })!;
    expect(r.months[0].low).toBeNull();
  });

  it("rejects bad payloads", () => {
    expect(parseRevenueForecastReport(null)).toBeNull();
    expect(parseRevenueForecastReport({ ...base, version: 2 })).toBeNull();
    expect(parseRevenueForecastReport({ ...base, months: [] })).toBeNull();
    expect(parseRevenueForecastReport({ ...base, months: [{ ...base.months[0], month: "2026-05-02" }] })).toBeNull();
    expect(parseRevenueForecastReport({ ...base, months: [{ ...base.months[0], tg: "x" }] })).toBeNull();
    // A forecast month before a reported one is out of order.
    expect(
      parseRevenueForecastReport({ ...base, months: [base.months[3], { ...base.months[0], month: "2026-09-01" }] }),
    ).toBeNull();
    expect(parseRevenueForecastReport({ ...base, months: [base.months[0], base.months[0]] })).toBeNull();
  });
});

describe("buildRevenueChartRows", () => {
  it("bridges phases so the lines join", () => {
    const rows = buildRevenueChartRows(parseRevenueForecastReport(base)!.months);
    expect(rows[1]).toMatchObject({ total_reported: 100, total_estimated: 100 });
    expect(rows[1].total_forecast).toBeUndefined();
    expect(rows[2]).toMatchObject({ tg_estimated: 40, tg_forecast: 40, range: [75, 75] });
    expect(rows[3]).toMatchObject({ total_forecast: 60, range: [50, 70] });
    expect(rows[0].range).toBeNull();
  });
});

describe("revenueHighlights", () => {
  it("finds the peak, phase ends, changes and biggest entity drop", () => {
    const h = revenueHighlights(parseRevenueForecastReport(base)!.months);
    expect(h.peak.month).toBe("2026-05-01");
    expect(h.lastReported?.month).toBe("2026-06-01");
    expect(h.estimatedChange).toBeCloseTo(-0.25);
    expect(h.forecastChange).toBeCloseTo(-0.4);
    expect(h.biggestDrop).toMatchObject({ key: "tg", from: 60, to: 40 });
  });
});

describe("formatters", () => {
  it("formats months, money and change", () => {
    expect(formatReportMonth("2026-06-01")).toBe("Jun 2026");
    expect(formatReportMonth("2027-01-01", { short: true })).toBe("Jan");
    expect(formatUsdCompact(123456)).toBe("$123.5k");
    expect(formatUsdCompact(45600)).toBe("$45.6k");
    expect(formatUsdCompact(60000, { decimals: 0 })).toBe("$60k");
    expect(formatPctChange(-0.3627)).toBe("−36%");
    expect(formatPctChange(0.04)).toBe("+4%");
    expect(formatPctChange(null)).toBe("—");
  });
});
