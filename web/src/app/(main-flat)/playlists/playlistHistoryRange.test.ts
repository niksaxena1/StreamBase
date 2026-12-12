import { describe, expect, it } from "vitest";
import { resolvePlaylistHistoryRange } from "./playlistHistoryRange";

describe("playlist custom history date bounds", () => {
  it("maps inclusive data dates to run dates and caps the end at rollback", () => {
    expect(resolvePlaylistHistoryRange("2026-11-01", "2026-11-03", "2026-11-04")).toEqual({
      startRunDate: "2026-11-03",
      endRunDate: "2026-11-04",
    });
  });

  it("returns an empty range when the selected dates fall after rollback", () => {
    expect(resolvePlaylistHistoryRange("2026-12-10", "2026-12-12", "2026-12-07")).toEqual({
      startRunDate: "2026-12-12",
      endRunDate: "2026-12-07",
    });
  });
});
