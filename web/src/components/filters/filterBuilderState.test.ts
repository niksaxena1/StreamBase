import { describe, expect, it } from "vitest";
import { FilterRequestTracker, shouldRenderFilterResults } from "./filterBuilderState";

describe("filter builder request and result state", () => {
  it("keeps a slower earlier apply from becoming the current request", () => {
    const requests = new FilterRequestTracker();
    const earlier = requests.begin();
    const later = requests.begin();
    expect(requests.isCurrent(later)).toBe(true);
    expect(requests.isCurrent(earlier)).toBe(false);
    requests.invalidate();
    expect(requests.isCurrent(later)).toBe(false);
  });

  it("shows the error after a saved filter fails on its first apply", () => {
    expect(shouldRenderFilterResults(false, false, "Membership lookup failed")).toBe(true);
    expect(shouldRenderFilterResults(false, true, null)).toBe(true);
    expect(shouldRenderFilterResults(false, false, null)).toBe(false);
  });
});
