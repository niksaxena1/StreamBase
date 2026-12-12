import { describe, expect, it } from "vitest";

import { buildAlertRuleSaveValues, parseAlertPlaylistIds } from "./alertRulePayload";

describe("buildAlertRuleSaveValues", () => {
  it("preserves null thresholds and every playlist when editing a multi-playlist rule", () => {
    expect(buildAlertRuleSaveValues({
      editingRuleId: 4,
      playlistId: "A",
      playlistIds: ["A", "B"],
      scope: "playlist",
      minAbsoluteJump: "100",
      minPercentJump: "",
    })).toEqual({ playlistIds: ["A", "B"], minAbsoluteJump: 100, minPercentJump: null });
  });

  it("keeps an empty all-playlists scope as an explicit supported choice", () => {
    expect(buildAlertRuleSaveValues({
      editingRuleId: 4,
      playlistId: "A",
      playlistIds: ["A", "B"],
      scope: "all",
      minAbsoluteJump: "",
      minPercentJump: "25",
    })).toEqual({ playlistIds: [], minAbsoluteJump: null, minPercentJump: 25 });
  });

  it("rejects malformed scoped IDs instead of converting a failed scope into all playlists", () => {
    expect(parseAlertPlaylistIds(["not-a-playlist"])).toBeNull();
    expect(parseAlertPlaylistIds([])).toEqual([]);
    expect(parseAlertPlaylistIds(undefined)).toEqual([]);
  });
});
