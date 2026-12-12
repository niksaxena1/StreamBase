import { describe, expect, it } from "vitest";
import { showConcentrationDivider } from "./catalogUtils";

describe("concentration divider placement", () => {
  it("only shows the 50 percent line while sorted by descending concentration metric", () => {
    expect(showConcentrationDivider(null, "total")).toBe(true);
    expect(showConcentrationDivider({ key: "name", asc: true }, "total")).toBe(false);
    expect(showConcentrationDivider({ key: "total", asc: true }, "total")).toBe(false);
    expect(showConcentrationDivider({ key: "daily", asc: false }, "daily")).toBe(true);
  });
});
