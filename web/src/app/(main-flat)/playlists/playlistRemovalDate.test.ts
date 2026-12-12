import { describe, expect, it } from "vitest";
import { isPlaylistRemovalByDate } from "./playlistRemovalDate";

describe("playlist removals at the selected run date", () => {
  it("hides future removals and treats membership through the selected date as active", () => {
    expect(isPlaylistRemovalByDate({ valid_from: "2026-11-01", valid_to: "2026-12-09" }, "2026-12-05")).toBe(false);
    expect(isPlaylistRemovalByDate({ valid_from: "2026-11-01", valid_to: "2026-12-05" }, "2026-12-05")).toBe(false);
    expect(isPlaylistRemovalByDate({ valid_from: "2026-11-01", valid_to: "2026-12-04" }, "2026-12-05")).toBe(true);
  });
});
