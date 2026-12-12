import { describe, expect, it } from "vitest";
import { hasCompleteDateFieldInput } from "./dateFieldInput";

describe("typed date fields", () => {
  it("keeps partial day digits editable until both digits are entered", () => {
    expect(hasCompleteDateFieldInput("day", "2")).toBe(false);
    expect(hasCompleteDateFieldInput("day", "25")).toBe(true);
  });

  it("waits for all four year digits", () => {
    expect(hasCompleteDateFieldInput("year", "202")).toBe(false);
    expect(hasCompleteDateFieldInput("year", "2026")).toBe(true);
  });
});
