import { describe, expect, it } from "vitest";
import { resolveScatterSelection } from "./scatterSelection";

describe("Home scatter rollback", () => {
  it("uses the latest competitor track run on or before rollback", () => {
    expect(resolveScatterSelection({
      datasetMode: "competitor",
      requestedDataDate: null,
      latestDataDate: "2026-12-10",
      latestRunDate: "2026-12-12",
      latestTrackRunDate: "2026-12-12",
      rollbackRunDate: "2026-11-12",
    })).toEqual({ selectedDataDate: "2026-11-10", selectedRunDate: "2026-11-12" });
  });
});
