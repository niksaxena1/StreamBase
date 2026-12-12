import { describe, expect, it } from "vitest";
import { suggestionOverrideFields } from "./manualOverrideModel";

describe("suggestionOverrideFields", () => {
  it("replaces prior values and clears streams when the suggestion has no estimate", () => {
    expect(suggestionOverrideFields({ isrc: "usabc2600002", code: "missing", suggestedStreams: null }, "2026-12-12"))
      .toEqual({
        isrc: "USABC2600002",
        streams: "",
        note: "Manual override from Settings: missing (run_date=2026-12-12, isrc=USABC2600002).",
      });
  });
});
