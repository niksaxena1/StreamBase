import { describe, expect, it } from "vitest";
import { filterCompetitorSpikeHistory } from "./competitorSpikeHistory";

describe("competitor spike history label scope", () => {
  it("keeps only observations within the selected label membership dates", () => {
    const rows = ["2026-11-01", "2026-11-02", "2026-11-03"].map((date) => ({ date, streams_cumulative: 100 }));
    expect(filterCompetitorSpikeHistory(rows, [{ valid_from: "2026-11-02", valid_to: "2026-11-03" }]).map((row) => row.date))
      .toEqual(["2026-11-02", "2026-11-03"]);
  });
});
