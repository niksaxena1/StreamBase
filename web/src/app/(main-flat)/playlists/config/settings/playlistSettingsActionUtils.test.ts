import { describe, expect, it } from "vitest";
import { throwOnPlaylistReorderError } from "./playlistSettingsActionUtils";

describe("playlist reorder persistence", () => {
  it("rejects a resolved database error instead of accepting a partial reorder", () => {
    expect(() => throwOnPlaylistReorderError({ message: "write failed" })).toThrow("write failed");
    expect(() => throwOnPlaylistReorderError(null)).not.toThrow();
  });
});
