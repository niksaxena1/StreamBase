import { describe, expect, it } from "vitest";
import { warningSectionErrorMessage } from "./warningSectionState";

describe("Health warning section read state", () => {
  it("shows an unavailable state when the warning query fails", () => {
    expect(warningSectionErrorMessage("Warning query timed out", false)).toBe("Warning query timed out");
  });

  it("keeps a successful empty warning result as a real all-clear", () => {
    expect(warningSectionErrorMessage(null, true)).toBeNull();
  });
});
