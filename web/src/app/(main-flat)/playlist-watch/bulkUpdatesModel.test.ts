import { describe, expect, it } from "vitest";
import { applyBulkUpdates } from "./bulkUpdatesModel";

describe("applyBulkUpdates", () => {
  it("keeps failed playlist IDs selected for retry after mixed results", async () => {
    const failed = await applyBulkUpdates(
      [{ spotifyPlaylistId: "a" }, { spotifyPlaylistId: "b" }],
      async (row) => row.spotifyPlaylistId === "b",
    );
    expect(failed).toEqual(["a"]);
  });
});
