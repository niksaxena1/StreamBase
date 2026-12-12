import { describe, expect, it } from "vitest";

import { unsupportedCompetitorToolMessage } from "./tools";

describe("SAI dataset tool availability", () => {
  it("blocks own-catalog tools for a selected competitor label", () => {
    expect(unsupportedCompetitorToolMessage({ mode: "competitor", labelKey: "label-a" })).toContain("label-a");
    expect(unsupportedCompetitorToolMessage({ mode: "competitor", labelKey: "label-a" })).toContain("No own-catalog data was queried");
  });

  it("keeps own-catalog tools available in own mode", () => {
    expect(unsupportedCompetitorToolMessage({ mode: "own", labelKey: null })).toBeNull();
    expect(unsupportedCompetitorToolMessage(undefined)).toBeNull();
  });
});
