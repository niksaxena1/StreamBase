import { describe, expect, it } from "vitest";
import { catalogDirection, catalogTrackLabel } from "./catalogDirection";

describe("catalogDirection", () => {
  it("preserves stream corrections and revenue signs", () => {
    expect(catalogDirection(-123).text).toBe("-123");
    expect(catalogDirection(-1.25, "revenue").text).toBe("-$1.25");
    expect(catalogDirection(-123).color).toBe("var(--sb-negative,var(--sb-error))");
    expect(catalogDirection(123).text).toBe("+123");
    expect(catalogDirection(123).color).toBe("var(--sb-positive)");
  });
  it.each([0, -0, null, undefined, NaN, Infinity, -Infinity])("mutes absent or zero value %s", (value) => {
    expect(catalogDirection(value)).toEqual({ value: null, text: "—", color: "var(--sb-muted)" });
  });
});

describe("catalogTrackLabel", () => {
  it("includes artist, title and ISRC with an identity fallback", () => {
    expect(catalogTrackLabel({ isrc: "ABC", name: "Title", artistNames: ["Artist"] })).toBe("Artist – Title (ABC)");
    expect(catalogTrackLabel({ isrc: "ABC", name: null })).toBe("ABC");
  });
});
