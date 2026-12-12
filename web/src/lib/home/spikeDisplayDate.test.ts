import { expect, test } from "vitest";
import { spikeDisplayDate } from "./spikeDisplayDate";

test("own spike labels and exports use the stream date", () => {
  expect(spikeDisplayDate("2026-12-07", "own")).toBe("2026-12-05");
  expect(spikeDisplayDate("2026-12-06", "competitor")).toBe("2026-12-06");
});
