import { describe, expect, it } from "vitest";
import { homeHistoryCsvDate } from "./HomeHistorySection";

describe("Home history export dates", () => {
  it("exports the same data date shown in the history table", () => {
    expect(homeHistoryCsvDate("2026-12-12")).toBe("2026-12-10");
  });
});
