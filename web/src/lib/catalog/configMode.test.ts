import { describe, expect, it } from "vitest";
import { catalogConfigAvailable } from "./configMode";

describe("catalog config dataset guard", () => {
  it("keeps own catalog configuration out of competitor mode while allowing own mode", () => {
    expect(catalogConfigAvailable("competitor")).toBe(false);
    expect(catalogConfigAvailable("own")).toBe(true);
  });
});
