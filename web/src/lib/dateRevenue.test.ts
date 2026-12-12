import { describe, expect, it } from "vitest";
import { estimateDateRevenue } from "./dateRevenue";

describe("Dates payout estimates", () => {
  it("uses the active per-stream payout and preserves a real zero", () => {
    expect(estimateDateRevenue(100, 0.003)).toBeCloseTo(0.3);
    expect(estimateDateRevenue(0, 0.003)).toBe(0);
  });

  it("keeps missing streams and an unavailable payout rate unavailable", () => {
    expect(estimateDateRevenue(null, 0.003)).toBeNull();
    expect(estimateDateRevenue(100, 0.003, false)).toBeNull();
  });
});
