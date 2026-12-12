import { describe, expect, it } from "vitest";
import { isMarketChecked } from "./SpotifyMarketsMap";

describe("market map coverage", () => {
  it("does not mark countries absent from the scan set as available", () => {
    expect(isMarketChecked("US", null)).toBe(false);
    expect(isMarketChecked("US", new Set(["CA"]))).toBe(false);
    expect(isMarketChecked("CA", new Set(["CA"]))).toBe(true);
  });
});
