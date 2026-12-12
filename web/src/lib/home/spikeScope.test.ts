import { describe, expect, it } from "vitest";
import { isCurrentSpikeRequest, spikeHistoryKey, spikeRpcDataset, spikeRpcLabelKey, spikeRunDateRange } from "./spikeScope";

describe("Home spike dataset scope", () => {
  it("keeps competitor run dates and offsets own data dates once", () => {
    expect(spikeRunDateRange("competitor", "2026-11-13", "2026-12-12")).toEqual({ start: "2026-11-13", end: "2026-12-12" });
    expect(spikeRunDateRange("own", "2026-11-13", "2026-12-12")).toEqual({ start: "2026-11-15", end: "2026-12-14" });
  });

  it("separates cached history by dataset and competitor label", () => {
    expect(spikeHistoryKey("competitor", "label-a", "usaaa2600001")).not.toBe(spikeHistoryKey("own", null, "usaaa2600001"));
    expect(spikeHistoryKey("competitor", "label-a", "USAAA2600001")).not.toBe(spikeHistoryKey("competitor", "label-b", "USAAA2600001"));
  });

  it("keeps spike calls in the selected schema and rejects a late response", () => {
    expect(spikeRpcDataset("competitor")).toBe("competitor");
    expect(spikeRpcDataset("own")).toBe("public");
    expect(spikeRpcLabelKey("__all__")).toBeNull();
    expect(isCurrentSpikeRequest(1, 2)).toBe(false);
    expect(isCurrentSpikeRequest(2, 2)).toBe(true);
  });
});
