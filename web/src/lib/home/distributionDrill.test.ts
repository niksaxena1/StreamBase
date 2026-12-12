import { describe, expect, it } from "vitest";
import { distributionDrillRange } from "./distributionDrill";

describe("Home daily distribution drill", () => {
  it("uses the cumulative bar predicate for every drilled track", () => {
    expect(distributionDrillRange("cumulative", 100, 500, "100-500")).toEqual({ min: 100, max: null, label: "100-500" });
    expect(distributionDrillRange("exclusive", 100, 500, "100-500")).toEqual({ min: 100, max: 500, label: "100-500" });
  });
});
