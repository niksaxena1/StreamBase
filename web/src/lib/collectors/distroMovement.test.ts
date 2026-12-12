import { describe, expect, test } from "vitest";

import { getDistroMovementValidToRange, getInitialImportTargets } from "./distroMovement";

describe("distro movement history boundaries", () => {
  test("keeps a new arrival on an established distributor out of initial imports", () => {
    const playlists = [
      { playlist_key: "established", display_name: "Distro" },
      { playlist_key: "new", display_name: "New Distro" },
    ];
    const memberships = [
      { isrc: "old", playlist_key: "established", valid_from: "2026-01-01", valid_to: null },
      { isrc: "arrival", playlist_key: "established", valid_from: "2026-11-04", valid_to: null },
      { isrc: "first", playlist_key: "new", valid_from: "2026-11-04", valid_to: null },
    ];
    expect(getInitialImportTargets(playlists, memberships, "2026-11-01")).toEqual(["New Distro"]);
  });

  test("includes the prior last-active day when searching takedowns", () => {
    expect(getDistroMovementValidToRange("2026-11-01", "2026-11-30")).toEqual({ start: "2026-10-31", end: "2026-11-29" });
  });
});
