import { describe, expect, it } from "vitest";

import { rosterCounterAtDate, rosterCounterKey } from "./rosterCounter";

describe("competitor roster removal counters", () => {
  it("values a departure on the last date the track belonged to the roster", () => {
    const counters = new Map([
      [rosterCounterKey("2026-12-11", "USAAA2600001"), 700],
      [rosterCounterKey("2026-12-12", "USAAA2600001"), 720],
    ]);
    expect(rosterCounterAtDate(counters, "2026-12-11", "USAAA2600001")).toBe(700);
  });

  it("keeps a measured zero counter as zero for a genuine zero stream track", () => {
    const counters = new Map([[rosterCounterKey("2026-12-12", "USAAA2600002"), 0]]);
    expect(rosterCounterAtDate(counters, "2026-12-12", "USAAA2600002")).toBe(0);
  });
});
