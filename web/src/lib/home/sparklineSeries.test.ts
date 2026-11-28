import { describe, expect, it } from "vitest";
import { continuousSparklineValues } from "./sparklineSeries";

describe("continuous sparkline observations", () => {
  it("orders daily observations chronologically", () => {
    expect(continuousSparklineValues([{ date: "2026-11-03", value: 3 }, { date: "2026-11-02", value: 0 }])).toEqual([0, 3]);
  });
  it.each([null, NaN, Infinity])("suppresses missing/nonfinite %s instead of drawing zero", value => {
    expect(continuousSparklineValues([{ date: "2026-11-03", value: 3 }, { date: "2026-11-02", value }])).toEqual([]);
  });
  it("suppresses date gaps instead of bridging them", () => {
    expect(continuousSparklineValues([{ date: "2026-11-03", value: 3 }, { date: "2026-11-01", value: 1 }])).toEqual([]);
  });
});
