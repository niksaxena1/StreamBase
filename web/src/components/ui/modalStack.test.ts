import { describe, expect, it } from "vitest";
import { isTopmostDialog } from "./modalStack";

describe("modal keyboard ownership", () => {
  it("gives Escape to only the topmost open dialog", () => {
    const release = {};
    const search = {};
    expect(isTopmostDialog([release, search], search)).toBe(true);
    expect(isTopmostDialog([release, search], release)).toBe(false);
  });
});
