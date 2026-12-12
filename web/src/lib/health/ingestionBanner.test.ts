import { describe, expect, it } from "vitest";
import { healthHrefForRunDate } from "./ingestionBanner";

describe("Health banner destination", () => {
  it("opens the data date for an in-progress ingestion run", () => {
    expect(healthHrefForRunDate("2026-12-12")).toBe("/health?date=2026-12-10");
  });

  it("opens the latest Health page when the run date is unavailable", () => {
    expect(healthHrefForRunDate(null)).toBe("/health");
  });
});
