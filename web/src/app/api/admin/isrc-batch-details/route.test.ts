import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "admin" } } }) },
    rpc: async () => ({ data: true, error: null }),
  }),
}));
vi.mock("@/lib/supabase/service", () => ({
  supabaseService: () => ({ schema: () => ({ from: mocks.from, rpc: mocks.rpc }) }),
}));
vi.mock("@/lib/datasetContext.server", () => ({
  competitorPlaylistKeysForLabel: () => new Set(),
  getAdminUserDatasetContext: async () => ({ datasetMode: "competitor", competitorLabelKey: "label" }),
}));

import { POST } from "./route";

const latest = "2026-12-12";
const previous = "2026-12-11";
const request = () => new Request("http://localhost/api/admin/isrc-batch-details", {
  method: "POST",
  body: JSON.stringify({ isrcs: ["A", "B", "C"] }),
});

function mockCompetitorReads(streamResult: { data: unknown; error: unknown }) {
  const streamQuery = { select: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis() };
  streamQuery.in.mockReturnValueOnce(streamQuery).mockResolvedValueOnce(streamResult);
  mocks.from.mockImplementation((table: string) => {
    if (table === "track_daily_streams_effective_hot") return streamQuery;
    const empty = { data: [], error: null };
    if (table === "tracks") return { select: () => ({ in: async () => empty }) };
    if (table === "playlists") return { select: () => ({ eq: async () => empty }) };
    throw new Error(`Unexpected competitor read: ${table}`);
  });
  return streamQuery;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockImplementation(async (fn: string) => ({
    data: fn === "effective_latest_date" ? latest : previous, error: null,
  }));
});

describe("competitor Network track counters", () => {
  it("exports corrected deltas while preserving zero and missing baselines", async () => {
    const streamQuery = mockCompetitorReads({ data: [
      { isrc: "A", date: latest, streams_cumulative: 140 },
      { isrc: "A", date: previous, streams_cumulative: 120 },
      { isrc: "B", date: latest, streams_cumulative: 0 },
      { isrc: "B", date: previous, streams_cumulative: 0 },
      { isrc: "C", date: latest, streams_cumulative: 1 },
    ], error: null });
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { tracks: [
      { isrc: "A", totalStreams: 140, dailyStreams: 20 },
      { isrc: "B", totalStreams: 0, dailyStreams: 0 },
      { isrc: "C", totalStreams: 1, dailyStreams: null },
    ] } });
    expect(streamQuery.in).toHaveBeenCalledWith("date", [latest, previous]);
  });

  it("fails the export when corrected counters cannot be read", async () => {
    mockCompetitorReads({ data: null, error: { message: "timeout" } });
    expect((await POST(request())).status).toBe(500);
  });
});
