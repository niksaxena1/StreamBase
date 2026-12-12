import { describe, expect, it } from "vitest";
import { filterActionableIsrcs, hasUnverifiedWarningMembers, healthRepairCacheTags, healthRepairEntryMode, isTodayUtc, parseProviderCount, repairSavedMessage, unresolvedWarningTracks } from "./repairRules";

describe("Health repair safeguards", () => {
  it("only allows provider repairs for today's UTC snapshot", () => {
    expect(isTodayUtc("2026-12-12", new Date("2026-12-12T23:59:00Z"))).toBe(true);
    expect(isTodayUtc("2026-12-11", new Date("2026-12-12T00:01:00Z"))).toBe(false);
  });

  it("routes historical warning repairs to manual entry and limits provider lookup to today", () => {
    const now = new Date("2026-12-12T12:00:00Z");
    expect(healthRepairEntryMode("2026-12-11", now)).toBe("manual");
    expect(healthRepairEntryMode("2026-12-12", now)).toBe("provider");
    expect(healthRepairEntryMode(null, now)).toBe("read_only");
  });

  it("intersects saved selections with the current warning tracks", () => {
    expect(filterActionableIsrcs([{ isrc: "USAAA2600002" }], ["USAAA2600001", "usaaa2600002"])).toEqual(["USAAA2600002"]);
  });

  it("keeps a warning open when its stored sample is partial", () => {
    expect(hasUnverifiedWarningMembers({ missing_stream_snapshots_count: 201 }, Array(200).fill("track"), "missing_stream_snapshots_count")).toBe(true);
    expect(hasUnverifiedWarningMembers({ missing_stream_snapshots_count: 200 }, Array(200).fill("track"), "missing_stream_snapshots_count")).toBe(false);
  });

  it("rejects null provider counts but accepts a real zero", () => {
    expect(parseProviderCount(null)).toBeNull();
    expect(parseProviderCount(" ")).toBeNull();
    expect(parseProviderCount(0)).toBe(0);
  });

  it("keeps corrected warning tracks out of the actionable list before paging", () => {
    const tracks = Array.from({ length: 201 }, (_, i) => ({ isrc: `USAAA26${String(i).padStart(6, "0")}` }));
    const remaining = unresolvedWarningTracks(tracks, new Set(tracks.slice(0, 200).map((track) => track.isrc)));
    expect(remaining).toHaveLength(1);
    expect(remaining[0].isrc).toBe(tracks[200].isrc);
  });

  it("reports kept manual corrections after a batch repair", () => {
    expect(repairSavedMessage(null, 1)).toBe("Saved; 1 existing correction was kept");
    expect(repairSavedMessage(null, 0)).toBe("Saved");
  });

  it("reports partial completion when totals recomputation fails", () => {
    expect(repairSavedMessage("timeout", 0)).toBe("Saved, but totals were not updated");
  });

  it("invalidates the active snapshot and the displayed warning page for a repaired date", () => {
    expect(healthRepairCacheTags("2026-12-12")).toEqual(["health", "health-warnings-2026-12-12"]);
  });
});
