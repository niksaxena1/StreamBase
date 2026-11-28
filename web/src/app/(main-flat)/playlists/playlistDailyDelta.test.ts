import { describe, expect, it } from "vitest";
import { playlistDailyDelta } from "./playlistDailyDelta";

describe("playlist daily snapshot delta", () => {
  it("uses the latest measured counts, including removals and zero counts", () => {
    expect(playlistDailyDelta({ date: "2026-11-28", value: 12 }, { date: "2026-11-27", value: 10 })).toBe(2);
    expect(playlistDailyDelta({ date: "2026-11-28", value: 0 }, { date: "2026-11-27", value: 10 })).toBe(-10);
    expect(playlistDailyDelta({ date: "2026-11-28", value: 10 }, { date: "2026-11-27", value: 10 })).toBe(0);
  });

  it("requires a finite current measurement and baseline", () => {
    expect(playlistDailyDelta({ date: "2026-11-28", value: 12 })).toBeNull();
    expect(playlistDailyDelta({ date: "2026-11-28", value: 12 }, { date: "2026-11-27", value: null })).toBeNull();
    expect(playlistDailyDelta({ date: "2026-11-28", value: null }, { date: "2026-11-27", value: 10 })).toBeNull();
    expect(playlistDailyDelta({ date: "2026-11-28", value: Infinity }, { date: "2026-11-27", value: 10 })).toBeNull();
  });

  it.each(["2026-11-26", "2026-11-28", "2026-11-29", "invalid", "2026-02-30"])("rejects a non-daily comparison (%s)", (date) => {
    expect(playlistDailyDelta({ date: "2026-11-28", value: 12 }, { date, value: 10 })).toBeNull();
  });

  it("handles month boundaries in UTC", () => {
    expect(playlistDailyDelta({ date: "2026-03-01", value: 12 }, { date: "2026-02-28", value: 10 })).toBe(2);
  });
});
