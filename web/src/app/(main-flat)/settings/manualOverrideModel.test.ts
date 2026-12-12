import { describe, expect, it } from "vitest";
import { nextPendingTotals, suggestionOverrideFields } from "./manualOverrideModel";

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

describe("nextPendingTotals", () => {
  const failed = { date: "2026-12-05", message: "timeout" };

  it("keeps the earliest date that still needs a rebuild", () => {
    expect(nextPendingTotals(null, "2026-12-05", true, "timeout")).toEqual(failed);
    expect(nextPendingTotals(failed, "2026-12-08", true, "busy")).toEqual({ date: "2026-12-05", message: "busy" });
    expect(nextPendingTotals(failed, "2026-12-02", true, "busy")).toEqual({ date: "2026-12-02", message: "busy" });
  });

  it("clears only when a successful rebuild covered that date", () => {
    expect(nextPendingTotals(failed, "2026-12-08", true, null)).toEqual(failed);
    expect(nextPendingTotals(failed, "2026-12-05", false, null)).toEqual(failed);
    expect(nextPendingTotals(failed, "2026-12-05", true, null)).toBeNull();
    expect(nextPendingTotals(failed, "2026-12-01", true, null)).toBeNull();
  });
});
