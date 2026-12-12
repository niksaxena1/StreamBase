import { describe, expect, it } from "vitest";
import { fetchAllSettingsStreamOverrides, type SettingsStreamOverrideRow } from "./streamOverridesPaging";

const row = (id: number): SettingsStreamOverrideRow => ({
  id,
  date: "2026-12-12",
  isrc: `USABC${String(id).padStart(7, "0")}`,
  streams_cumulative_override: id,
  note: null,
  created_by: null,
  created_at: null,
});

describe("fetchAllSettingsStreamOverrides", () => {
  it("loads every page for the complete CSV dataset", async () => {
    const rows = await fetchAllSettingsStreamOverrides(async (from, to) => ({
      data: Array.from({ length: Math.max(0, Math.min(to + 1, 71906) - from) }, (_, index) => row(from + index)),
      error: null,
    }));
    expect(rows).toHaveLength(71906);
    expect(rows[71905]?.id).toBe(71905);
  });

  it("rejects a failed page instead of returning and caching the loaded prefix", async () => {
    await expect(fetchAllSettingsStreamOverrides(async (from) => from === 0
      ? { data: Array.from({ length: 1000 }, (_, id) => row(id)), error: null }
      : { data: null, error: { message: "page timed out" } },
    )).rejects.toThrow("page timed out");
  });

  it("preserves a genuinely empty overrides table", async () => {
    await expect(fetchAllSettingsStreamOverrides(async () => ({ data: [], error: null }))).resolves.toEqual([]);
  });
});
