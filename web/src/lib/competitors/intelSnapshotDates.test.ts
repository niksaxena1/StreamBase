import { describe, expect, it } from "vitest";

import { intelSnapshotRunDates } from "./intelSnapshotDates";

describe("competitor churn snapshot dates", () => {
  it("loads current and prior snapshots for track count changes", () => {
    expect(intelSnapshotRunDates("2026-12-12", "2026-12-05")).toEqual([
      "2026-12-12", "2026-12-05",
    ]);
  });
});
