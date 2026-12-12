import { describe, expect, it } from "vitest";

import { nullableTooltipNumber } from "./DailySeriesTooltip";

describe("nullable tooltip values", () => {
  it("keeps missing comparisons unavailable while preserving a measured zero", () => {
    expect(nullableTooltipNumber(null)).toBeNull();
    expect(nullableTooltipNumber(undefined)).toBeNull();
    expect(nullableTooltipNumber(0)).toBe(0);
  });
});
