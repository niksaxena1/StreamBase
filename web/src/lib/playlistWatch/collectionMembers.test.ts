import { describe, expect, it } from "vitest";

import { loadCollectionMembers } from "./collectionMembers";

describe("loadCollectionMembers", () => {
  it("loads every collection link after the first REST page", async () => {
    const memberships = Array.from({ length: 1010 }, (_, index) => ({
      collection_id: `collection-${String(Math.floor(index / 101)).padStart(2, "0")}`,
      spotify_playlist_id: `playlist-${String(index).padStart(4, "0")}`,
    }));
    const rows = await loadCollectionMembers(async (from, to) => ({ data: memberships.slice(from, to + 1), error: null }));
    expect(rows).toHaveLength(1010);
    expect(rows.at(-1)).toEqual(memberships.at(-1));
  });
});
