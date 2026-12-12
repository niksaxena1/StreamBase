import { describe, expect, it } from "vitest";
import { searchQueryDigest } from "./searchCacheKey";

describe("search cache query identity", () => {
  it("keeps distinct normalized queries in distinct cache entries", () => {
    expect(searchQueryDigest("a1")).not.toBe(searchQueryDigest("gw"));
    expect(searchQueryDigest("  ALPHA ")).toBe(searchQueryDigest("alpha"));
  });
});
