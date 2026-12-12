import { describe, expect, it } from "vitest";
import { competitorSelectionRollback } from "./competitorAccentEvents";

describe("failed competitor label selection", () => {
  it("restores the confirmed label and accent after a rejected request", () => {
    expect(competitorSelectionRollback("label-a", "#123456")).toEqual({ labelKey: "label-a", accentHex: "#123456" });
  });
});
