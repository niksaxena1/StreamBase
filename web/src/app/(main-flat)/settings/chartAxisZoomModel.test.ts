import { describe, expect, it } from "vitest";
import { restoreChartAxisZoomAfterFailure } from "./chartAxisZoomModel";

describe("restoreChartAxisZoomAfterFailure", () => {
  it("restores both confirmed values after a failed toggle", () => {
    expect(restoreChartAxisZoomAfterFailure({ daily: true, collector: true })).toEqual({ daily: true, collector: true });
  });
});
