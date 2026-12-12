import { describe, expect, it } from "vitest";
import { playlistStatusForArchiveView } from "./archiveFilter";

describe("playlistStatusForArchiveView", () => {
  it("queries archived playlists independently of active playlist volume", () => {
    expect(playlistStatusForArchiveView(true)).toBe("archived");
    expect(playlistStatusForArchiveView(false)).toBe("active");
  });
});
