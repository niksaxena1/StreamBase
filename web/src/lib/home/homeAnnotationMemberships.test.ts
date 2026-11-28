import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadHomeAnnotationMemberships } from "./homeAnnotationMemberships";

const keys: string[] = [];
vi.mock("@/lib/supabase/cache", () => ({
  cachedQuery: async (query: () => Promise<unknown>, key: string) => {
    keys.push(key);
    try { return await query(); } catch (error) {
      return { data: null, error: { message: (error as Error).message } };
    }
  },
}));

function client(fail = false, saturated = false) {
  const requests: Array<{ isrcs: string[]; playlists: string[]; from: number; to: number; order: string[]; filters: string[] }> = [];
  const svc = { from: (table: string) => {
    expect(table).toBe("playlist_memberships");
    const request = { isrcs: [] as string[], playlists: [] as string[], from: 0, to: 0, order: [] as string[], filters: [] as string[] };
    const query = {
      select: () => query,
      in: (column: string, values: string[]) => { if (column === "isrc") request.isrcs = values; else request.playlists = values; return query; },
      lte: (column: string, value: string) => { request.filters.push(`${column}<=${value}`); return query; },
      or: (value: string) => { request.filters.push(value); return query; },
      order: (column: string) => { request.order.push(column); return query; },
      range: (from: number, to: number) => {
        request.from = from; request.to = to; requests.push(request);
        const total = saturated ? 60_000 : request.isrcs.length * 6;
        return Promise.resolve({
          data: Array.from({ length: Math.max(0, Math.min(to + 1, total) - from) }, (_, i) => ({ playlist_key: "releases", isrc: request.isrcs[0], valid_from: `row${from + i}`, valid_to: null })),
          error: fail ? { message: "read failed" } : null,
        });
      },
    };
    return query;
  } } as unknown as SupabaseClient;
  return { svc, requests };
}

const args = { playlistKey: "all_catalog", startRunDate: "2026-11-01", endRunDate: "2026-11-28" };

describe("annotation memberships", () => {
  it("chunks 200 ISRCs and pages all memberships in stable order", async () => {
    const { svc, requests } = client();
    const isrcs = Array.from({ length: 201 }, (_, i) => `ISRC${i.toString().padStart(3, "0")}`).reverse();
    const result = await loadHomeAnnotationMemberships({ ...args, svc, isrcs });
    expect(result.error).toBeNull();
    expect(result.data).toHaveLength(1206);
    expect(requests.map(r => [r.isrcs.length, r.from, r.to])).toEqual([[200, 0, 999], [200, 1000, 1999], [1, 0, 999]]);
    for (const request of requests) {
      expect(request.playlists).toEqual(["releases", "ext"]);
      expect(request.order).toEqual(["playlist_key", "isrc", "valid_from", "valid_to"]);
      expect(request.filters).toEqual(["valid_from<=2026-11-28", "valid_to.is.null,valid_to.gte.2026-11-01"]);
    }
  });
  it("keys the canonical ISRC set rather than its length", async () => {
    const { svc } = client();
    await loadHomeAnnotationMemberships({ ...args, svc, isrcs: ["B", "A", "A"] });
    const canonical = keys.at(-1);
    await loadHomeAnnotationMemberships({ ...args, svc, isrcs: ["A", "B"] });
    expect(keys.at(-1)).toBe(canonical);
    await loadHomeAnnotationMemberships({ ...args, svc, isrcs: ["C", "D"] });
    expect(keys.at(-1)).not.toBe(canonical);
  });
  it("surfaces request errors instead of accepting partial memberships", async () => {
    const { svc } = client(true);
    expect((await loadHomeAnnotationMemberships({ ...args, svc, isrcs: ["A"] })).error?.message).toBe("read failed");
  });
  it("surfaces the paging safety limit instead of claiming completeness", async () => {
    const { svc } = client(false, true);
    expect((await loadHomeAnnotationMemberships({ ...args, svc, isrcs: ["A"] })).error?.message).toContain("incomplete");
  });
});
