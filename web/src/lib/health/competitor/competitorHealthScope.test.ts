import { describe, expect, it } from "vitest";
import { ALL_COMPETITORS_KEY } from "@/lib/competitorContext";
import { resolveCompetitorHealthLabel } from "./competitorHealthScope";

describe("competitor Health label cache scope", () => {
  it("keeps explicit All labels separate from the saved label", () => {
    expect(resolveCompetitorHealthLabel(ALL_COMPETITORS_KEY, "alpha")).toBe(ALL_COMPETITORS_KEY);
  });

  it("uses the current saved label when the URL omits one", () => {
    expect(resolveCompetitorHealthLabel(null, "beta")).toBe("beta");
    expect(resolveCompetitorHealthLabel(null, "alpha")).not.toBe(resolveCompetitorHealthLabel(null, "beta"));
  });

  it("defaults to All labels when no preference is saved", () => {
    expect(resolveCompetitorHealthLabel(null, null)).toBe(ALL_COMPETITORS_KEY);
  });
});
