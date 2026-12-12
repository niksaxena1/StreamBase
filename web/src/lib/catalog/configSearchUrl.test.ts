import { describe, expect, it } from "vitest";
import { readConfigSearch, writeConfigSearch } from "./configSearchUrl";

describe("independent config search URL fields", () => {
  it("retains the artist search when the track search changes and restores each from history", () => {
    const withArtists = writeConfigSearch("", "artist_q", "Alice");
    const withBoth = writeConfigSearch(withArtists, "track_q", "Night");
    expect(readConfigSearch(withBoth, "artist_q")).toBe("Alice");
    expect(readConfigSearch(withBoth, "track_q")).toBe("Night");
    expect(readConfigSearch(withArtists, "track_q")).toBe("");
  });
});
