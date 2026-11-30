import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  cache: new Map<string, unknown>(),
  totals: [900, 1000, null] as Array<number | null>,
}));
vi.mock("@/lib/supabase/cache", () => ({
  cachedQuery: async (fn: () => Promise<unknown>, key: string) => {
    if (!state.cache.has(key)) state.cache.set(key, await fn());
    return state.cache.get(key);
  },
}));
vi.mock("@/lib/rollback", () => ({ getRollbackDate: async () => null }));
vi.mock("./CatalogPageClient", () => ({ CatalogPageClient: () => null }));
vi.mock("./catalogPageQueries", () => ({
  fetchCompetitorArtistSeries: async () => ({
    data: state.totals.map((streams_cumulative, i) => ({ date: `2026-11-0${i + 5}`, streams_cumulative })),
    error: null,
  }),
  fetchCompetitorTrackDay: async () => ({ data: [], error: null }),
}));

import { renderCompetitorCatalogContent } from "./competitorCatalogContent";

function client() {
  return {
    schema: () => ({
      rpc: async () => ({ data: "0" }),
      from: (table: string) => {
        let floor = "";
        let previous = false;
        const query = {
          select: () => query,
          eq: () => query,
          in: () => query,
          lte: () => query,
          or: () => query,
          not: () => query,
          order: () => query,
          limit: () => query,
          gte: (_column: string, date: string) => { floor = date; return query; },
          lt: () => { previous = true; return query; },
          maybeSingle: async () => ({
            data: previous ? (floor <= "2026-10-28" ? { date: "2026-10-28" } : null) : { date: "2026-11-07" },
            error: null,
          }),
          range: async () => {
            const data = table === "playlists" ? [{ playlist_key: "playlist" }]
              : table === "playlist_memberships" ? [{ isrc: "ISRC", playlist_key: "playlist", valid_from: "2026-10-28" }]
              : [];
            return { data, count: data.length, error: null };
          },
          then: (resolve: (value: unknown) => unknown) => Promise.resolve({
            data: [{ isrc: "ISRC", name: "Track", spotify_artist_ids: ["artist"], spotify_artist_names: ["Artist"] }],
            error: null,
          }).then(resolve),
        };
        return query;
      },
    }),
  };
}

async function render(rangeDays = 7) {
  const element = await renderCompetitorCatalogContent({
    sp: {}, rangeDays, svc: client() as never,
    datasetSettings: { competitor_label_key: "label" } as never,
  });
  return (element as ReactElement<{ children: ReactElement<{
    latestCum: number | null; artist24h: number | null; hasOnlyOneSnapshot: boolean;
  }> }>).props.children.props;
}

beforeEach(() => {
  state.cache.clear();
  state.totals = [900, 1000, null];
});

describe("competitor catalog latest snapshot", () => {
  it("does not present an older total or daily gain as the latest snapshot", async () => {
    const props = await render();
    expect(props.latestCum).toBeNull();
    expect(props.artist24h).toBeNull();
  });
  it("preserves a measured zero total and zero daily gain", async () => {
    state.totals = [0, 0, 0];
    const props = await render();
    expect(props.latestCum).toBe(0);
    expect(props.artist24h).toBe(0);
  });
  it("preserves the latest measured total and signed daily correction", async () => {
    state.totals = [900, 1000, 950];
    const props = await render();
    expect(props.latestCum).toBe(950);
    expect(props.artist24h).toBe(-50);
  });
  it("does not substitute the previous daily gain when the latest date is absent", async () => {
    state.totals = [900, 1000];
    const props = await render();
    expect(props.latestCum).toBeNull();
    expect(props.artist24h).toBeNull();
  });
});

it("recomputes the one-snapshot warning when switching from 7 to 30 days", async () => {
  expect((await render(7)).hasOnlyOneSnapshot).toBe(true);
  expect((await render(30)).hasOnlyOneSnapshot).toBe(false);
});
