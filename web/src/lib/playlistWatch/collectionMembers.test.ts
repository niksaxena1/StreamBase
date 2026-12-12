import { describe, expect, it } from "vitest";

import { loadCollectionMembers } from "./collectionMembers";

describe("loadCollectionMembers", () => {
  it("loads every collection link after the first REST page", async () => {
    const memberships = Array.from({ length: 1010 }, (_, index) => ({
      collection_id: `collection-${String(Math.floor(index / 101)).padStart(2, "0")}`,
      spotify_playlist_id: `playlist-${String(index).padStart(4, "0")}`,
    }));
    const { data } = await loadCollectionMembers(async (from, to) => ({ data: memberships.slice(from, to + 1), error: null }));
    expect(data).toHaveLength(1010);
    expect(data?.at(-1)).toEqual(memberships.at(-1));
  });

  it("returns a failed read as an error instead of an empty list", async () => {
    expect(await loadCollectionMembers(async () => ({ data: null, error: { message: "down" } })))
      .toEqual({ data: null, error: { message: "down" } });
  });
});
