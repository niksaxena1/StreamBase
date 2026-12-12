import { describe, expect, it, vi } from "vitest";
import { sumCompetitorStreamsForIsrcs, COMPETITOR_EFFECTIVE_STREAMS_VIEW } from "./competitorLabelScope.server";

describe("competitor artist stream totals", () => {
  it("uses corrected effective snapshots for stream totals", () => {
    expect(COMPETITOR_EFFECTIVE_STREAMS_VIEW).toBe("track_daily_streams_effective_public");
  });

  it("rejects a partial total when any ISRC batch fails", async () => {
    let calls = 0;
    const client = {
      from: vi.fn(() => {
        const query: any = {
          select: () => query,
          eq: () => query,
          in: () => query,
          then: (resolve: (value: unknown) => void) => {
            calls += 1;
            resolve(calls === 1
              ? { data: [{ streams_cumulative: 1 }], error: null }
              : { data: null, error: { message: "temporary failure" } });
          },
        };
        return query;
      }),
    } as any;
    const isrcs = Array.from({ length: 501 }, (_, i) => String(i));
    await expect(sumCompetitorStreamsForIsrcs(client, { isrcs, latestRunDate: "2026-11-06" })).rejects.toThrow("temporary failure");
  });

  it("returns a real zero for an empty artist membership", async () => {
    const client = { from: vi.fn() } as any;
    await expect(sumCompetitorStreamsForIsrcs(client, { isrcs: [], latestRunDate: "2026-11-06" })).resolves.toBe(0);
  });
});
