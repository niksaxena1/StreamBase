import { describe, expect, it } from "vitest";

import { membershipRemovalCandidateStart } from "./workspaceInsights";

describe("membership exit candidate window", () => {
  it("loads the interval ending one day before the displayed exit window", () => {
    expect(membershipRemovalCandidateStart("2026-11-01")).toBe("2026-10-31");
  });
});
