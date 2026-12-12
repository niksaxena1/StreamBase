import { describe, expect, it } from "vitest";
import { countActiveDetectedWarnings, healthHistoryStartDate, selectRunForDate } from "./historyResolution";
import type { WarningRow } from "./types";

describe("Health history resolution", () => {
  it("keeps the oldest day in a 30 day inclusive history window and resolves its run", () => {
    expect(healthHistoryStartDate("2026-12-13")).toBe("2026-11-14");
    const oldRun = { run_date: "2026-11-14", id: 1 };
    expect(selectRunForDate([{ run_date: "2026-12-13", id: 30 }], "2026-11-14", oldRun)).toBe(oldRun);
  });

  it("does not let an unrelated active warning erase a resolved detection", () => {
    const active: WarningRow[] = [
      { severity: "warn", code: "negative_daily_streams", playlist_key: null, message: "Negative", run_date: "2026-12-12", details_json: null },
    ];
    expect(countActiveDetectedWarnings(
      { individual_tracks_stale: 1 },
      active,
      new Set(["individual_tracks_stale", "high_zero_stream_rate"]),
    )).toBe(0);
  });

  it("counts active warnings by the same detected warning code", () => {
    const active: WarningRow[] = [
      { severity: "critical", code: "individual_tracks_stale", playlist_key: null, message: "Stale", run_date: "2026-12-12", details_json: null },
      { severity: "warn", code: "negative_daily_streams", playlist_key: null, message: "Negative", run_date: "2026-12-12", details_json: null },
    ];
    expect(countActiveDetectedWarnings(
      { individual_tracks_stale: 1 },
      active,
      new Set(["individual_tracks_stale"]),
    )).toBe(1);
  });
});
