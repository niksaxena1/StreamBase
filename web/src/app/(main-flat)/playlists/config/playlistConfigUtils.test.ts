import { describe, expect, it } from "vitest";
import { comparePlaylistSort, parseSpotifyPlaylistInput, shouldSaveSpotifyPlaylistInput } from "./playlistConfigUtils";

describe("playlist config input and sorting", () => {
  it("keeps partial Spotify links invalid while allowing an intentional empty value", () => {
    expect(parseSpotifyPlaylistInput("https://open.spotify.com/playlist/123")).toEqual({ kind: "invalid" });
    expect(parseSpotifyPlaylistInput("spotify:playlist:1234567890123456789012")).toEqual({ kind: "valid", id: "1234567890123456789012" });
    expect(parseSpotifyPlaylistInput("https://open.spotify.com/playlist/1234567890123456789012?si=share_token")).toEqual({ kind: "valid", id: "1234567890123456789012" });
    expect(parseSpotifyPlaylistInput("https://open.spotify.com/playlist/1234567890123456789012/extra")).toEqual({ kind: "invalid" });
    for (const link of [
      "https://open.spotify.com/intl-de/playlist/1234567890123456789012?si=abc&pi=def",
      "open.spotify.com/playlist/1234567890123456789012/",
    ]) expect(parseSpotifyPlaylistInput(link)).toEqual({ kind: "valid", id: "1234567890123456789012" });
    expect(parseSpotifyPlaylistInput("  ")).toEqual({ kind: "empty" });
    expect(shouldSaveSpotifyPlaylistInput("https://open.spotify.com/playlist/123", "old-id", true)).toBe(false);
    expect(shouldSaveSpotifyPlaylistInput("", "old-id")).toBe(false);
    expect(shouldSaveSpotifyPlaylistInput("", "old-id", true)).toBe(true);
    expect(shouldSaveSpotifyPlaylistInput("", "")).toBe(false);
  });

  it("sorts explicit descending names even when manual display order is configured", () => {
    const alpha = { display_name: "Alpha", display_order: 0 };
    const beta = { display_name: "Beta", display_order: 10 };
    expect([alpha, beta].sort((a, b) => comparePlaylistSort(a, b, "name", false)).map((p) => p.display_name)).toEqual(["Beta", "Alpha"]);
    expect([beta, alpha].sort((a, b) => comparePlaylistSort(a, b, "manual", true)).map((p) => p.display_name)).toEqual(["Alpha", "Beta"]);
  });
});
