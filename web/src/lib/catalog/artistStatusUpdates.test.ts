import { describe, expect, it } from "vitest";
import { restoreArtistStatusIfCurrent } from "./artistStatusUpdates";

describe("concurrent artist status edits", () => {
  it("does not roll back another artist's successful save when an older request fails", () => {
    const rows = [{ id: "A", inHouse: false }, { id: "B", inHouse: true }];
    expect(restoreArtistStatusIfCurrent(rows, "A", false, true)).toEqual(rows);
    expect(restoreArtistStatusIfCurrent(rows, "B", false, true)[1].inHouse).toBe(false);
  });
});
