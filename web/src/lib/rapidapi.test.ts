import { describe, expect, it } from "vitest";

import { streamLookupReservationCap } from "./rapidapi";

describe("stream lookup quota reservations", () => {
  it("reserves within the free cap unless Music Metrics overage was explicitly approved", () => {
    expect(streamLookupReservationCap("music_metrics", false)).toBe(20);
    expect(streamLookupReservationCap("music_metrics", true)).toBe(2_147_483_647);
    expect(streamLookupReservationCap("beat_analytics", true)).toBe(50);
  });
});
