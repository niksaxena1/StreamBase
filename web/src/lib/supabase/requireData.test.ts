import { describe, expect, it } from "vitest";
import { requireData } from "./requireData";

describe("database reads used by global search", () => {
  it("throws on a failed settings read while preserving a real empty result", () => {
    expect(() => requireData({ data: null, error: { message: "temporary failure" } }, "dataset settings")).toThrow("dataset settings");
    expect(requireData({ data: [], error: null }, "search rows")).toEqual([]);
  });
});
