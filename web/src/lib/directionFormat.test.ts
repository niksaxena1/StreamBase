import { describe, expect, it } from "vitest";
import { directionColor, formatDirection, nullableMetricValue } from "./directionFormat";

describe("direction formatting", () => {
  it.each([null, undefined, 0, -0, NaN, Infinity, -Infinity])("mutes missing/zero/nonfinite %s", (value) => {
    expect(formatDirection(value)).toBe("—");
    expect(directionColor(value)).toBe("var(--sb-muted)");
  });
  it("keeps corrections negative and prefixes only positive changes", () => {
    expect(formatDirection(-123)).toBe("-123");
    expect(formatDirection(123)).toBe("+123");
    expect(directionColor(-0.1)).toBe("var(--sb-negative, var(--sb-error))");
    expect(directionColor(0.1)).toBe("var(--sb-positive)");
    expect(formatDirection(-2, n => `$${n}`)).toBe("$-2");
  });
  it("preserves missing observations before payout multiplication", () => {
    expect(nullableMetricValue(null, 0.003)).toBeNull();
    expect(nullableMetricValue(NaN, 0.003)).toBeNull();
    expect(nullableMetricValue(-100, 0.003)).toBe(-0.3);
    expect(nullableMetricValue(0, 0.003)).toBe(0);
  });
});
