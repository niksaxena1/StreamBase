import { describe, expect, it } from "vitest";

import { rosterFlowHeight } from "./RosterFlowDiagram";

describe("roster flow diagram height", () => {
  it("expands the normal layout to contain ten destination rows", () => {
    expect(rosterFlowHeight(10, false)).toBeGreaterThanOrEqual(24 + 9 * 42 + 38);
  });
});
