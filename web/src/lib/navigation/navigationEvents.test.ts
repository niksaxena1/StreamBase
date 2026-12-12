import { describe, expect, it } from "vitest";
import { navigationStartDetail } from "./navigationEvents";

describe("programmatic route timing", () => {
  it("marks client-side route starts before the router changes pathname", () => {
    expect(navigationStartDetail("/catalog")).toEqual({ href: "/catalog" });
  });
});
