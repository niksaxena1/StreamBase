import { describe, expect, it } from "vitest";

import { firstIntelReadError } from "./intelReadError";

describe("competitor intel read failures", () => {
  it("preserves query errors while allowing successful empty results", () => {
    expect(firstIntelReadError([{ error: null }])).toBeNull();
    expect(firstIntelReadError([{ error: null }, { error: { message: "statement timeout" } }])).toEqual({
      message: "statement timeout",
    });
  });
});
