import { describe, expect, it } from "vitest";
import { fetchCompetitorTrackDay } from "./catalogPageQueries";

describe("competitor per-day reads", () => {
  it("chunks 201 ISRCs and preserves null versus measured zero", async () => {
    const keys = Array.from({ length: 201 }, (_, i) => String(i));
    const calls: Array<{ keys: string[]; date?: string; limit?: number }> = [];
    const sb = { from: () => {
      const call = { keys: [] as string[], date: undefined as string | undefined, limit: undefined as number | undefined };
      calls.push(call);
      const query = {
        select: () => query,
        in: (_column: string, keys: string[]) => { call.keys = keys; return query; },
        eq: (_column: string, date: string) => { call.date = date; return query; },
        order: () => query,
        limit: (limit: number) => {
          call.limit = limit;
          return Promise.resolve({ data: call.keys.map((isrc) => ({ isrc, streams_cumulative: isrc === "0" ? null : 0 })), error: null });
        },
      };
      return query;
    } } as never;
    const result = await fetchCompetitorTrackDay(sb, keys, "2026-11-27");
    expect(result.data).toHaveLength(201);
    expect(calls.map((c) => c.keys.length)).toEqual([200, 1]);
    expect(calls.every((c) => c.date === "2026-11-27" && c.limit === 200)).toBe(true);
    expect(result.data[0].streams_cumulative).toBeNull();
    expect(result.data[1].streams_cumulative).toBe(0);
  });
  it("surfaces a failed chunk", async () => {
    const query = {
      select: () => query, in: () => query, eq: () => query, order: () => query,
      limit: () => Promise.resolve({ data: null, error: { message: "read failed" } }),
    };
    await expect(fetchCompetitorTrackDay({ from: () => query } as never, ["A"], "2026-11-27")).rejects.toThrow("read failed");
  });
});
