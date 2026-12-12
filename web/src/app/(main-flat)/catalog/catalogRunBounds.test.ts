import { describe, expect, it } from "vitest";
import { catalogRunBounds, exactDayValue } from "./catalogPageUtils";

describe("catalogRunBounds", () => {
  it("uses inclusive custom data dates and clips their end to available data", () => {
    expect(catalogRunBounds("2026-11-09", 30, "2026-10-01", "2026-10-07")).toEqual({
      startRunDate: "2026-10-03", endRunDate: "2026-10-09",
    });
    expect(catalogRunBounds("2026-11-09", 30, "2026-11-01", "2026-11-20")).toEqual({
      startRunDate: "2026-11-03", endRunDate: "2026-11-09",
    });
  });

  it("returns exactly 30 run dates for a 30 day preset", () => {
    const bounds = catalogRunBounds("2026-11-09", 30);
    expect(bounds.startRunDate).toBe("2026-10-11");
    expect(bounds.endRunDate).toBe("2026-11-09");
  });
});

it("keeps a true zero and leaves a stale day unknown", () => {
  const rows = [{ date: "2026-11-07", daily: 0 }];
  expect(exactDayValue(rows, "2026-11-07")).toBe(0);
  expect(exactDayValue(rows, "2026-11-08")).toBeNull();
});
