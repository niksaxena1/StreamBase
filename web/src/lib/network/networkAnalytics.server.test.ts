import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as artistStats } from "@/app/api/admin/network-export-artist-stream-stats/route";
import { POST as selectionTotals } from "@/app/api/admin/network-selection-stream-totals/route";
import { POST as selectionTracks } from "@/app/api/admin/network-selection-scoped-isrcs/route";

const db = vi.hoisted(() => ({
  schema: vi.fn(),
  rpc: vi.fn(),
  settings: vi.fn(),
  label: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "admin" } } }) },
    rpc: async () => ({ data: true, error: null }),
  }),
}));
vi.mock("@/lib/supabase/service", () => ({
  supabaseService: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: db.settings }) }) }),
    schema: db.schema,
    rpc: db.rpc,
  }),
}));

function request(body: object) {
  return new Request("http://localhost/network", { method: "POST", body: JSON.stringify(body) });
}

const competitor = {
  datasetMode: "competitor", competitorLabelKey: "alpha", artistIds: ["artist"],
  hideNonPrimary: true,
  scope: { mode: "custom", customPlaylistKeys: ["one", "two"], customPlaylistMode: "none" },
};

describe("Network analytics routes", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.settings.mockResolvedValue({ data: { dataset_mode: "competitor", competitor_label_key: "alpha" }, error: null });
    db.label.mockResolvedValue({ data: { label_key: "alpha" }, error: null });
    const labelQuery = { eq: () => labelQuery, maybeSingle: db.label };
    db.schema.mockImplementation((schema: string) => ({
      from: () => ({ select: () => labelQuery }),
      rpc: (name: string, args: object) => db.rpc(name, args, schema),
    }));
  });

  it("uses the selected competitor schema for artist table, filter and export figures", async () => {
    db.rpc.mockResolvedValue({ data: [{ artist_id: "artist", total_streams_in_scope: 0, daily_streams_in_scope: 0 }], error: null });
    const response = await artistStats(request(competitor));
    expect(response.status).toBe(200);
    expect((await response.json()).data.rows[0].daily_streams_in_scope).toBe(0);
    expect(db.rpc).toHaveBeenCalledWith("network_export_artist_stream_stats",
      expect.objectContaining({ p_label_key: "alpha", p_scope_playlist_mode: "none", p_scope_playlists: ["one", "two"] }), "competitor");
  });

  it.each(["any", "all", "none"] as const)("sends the same label and %s rule to selection totals and track lists", async (mode) => {
    const body = { ...competitor, scope: { ...competitor.scope, customPlaylistMode: mode } };
    const expected = { p_label_key: "alpha", p_playlist_key: null, p_scope_playlists: ["one", "two"],
      p_scope_playlist_mode: mode, p_hide_non_primary: true };
    db.rpc.mockResolvedValueOnce({ data: [{ track_count: 0, total_streams: 0, daily_streams: 0 }], error: null });
    db.rpc.mockResolvedValueOnce({ data: [], error: null });
    const totals = await selectionTotals(request(body));
    const tracks = await selectionTracks(request(body));
    expect((await totals.json()).data).toEqual({ trackCount: 0, totalStreams: 0, dailyStreams: 0 });
    expect((await tracks.json()).data.isrcs).toEqual([]);
    expect(db.rpc).toHaveBeenNthCalledWith(1, "network_selection_scoped_track_totals", expect.objectContaining(expected), "competitor");
    expect(db.rpc).toHaveBeenNthCalledWith(2, "network_selection_scoped_isrcs", expect.objectContaining(expected), "competitor");
  });

  it("does not send stale scopes or label node IDs to artist RPCs", async () => {
    expect((await artistStats(request({ ...competitor, competitorLabelKey: "beta" }))).status).toBe(409);
    db.settings.mockResolvedValue({ data: { dataset_mode: "competitor", competitor_label_key: "__all__" }, error: null });
    const response = await selectionTotals(request({ ...competitor, competitorLabelKey: "__all__" }));
    expect(response.status).toBe(409);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("chunks all artist stats and explicitly rejects oversized selections", async () => {
    db.settings.mockResolvedValue({ data: null, error: null }); // first run uses own catalog
    const artistIds = Array.from({ length: 12001 }, (_, index) => String(index));
    const body = { ...competitor, datasetMode: "own", competitorLabelKey: null, artistIds };
    db.rpc.mockImplementation(async (_, args) => ({
      data: args.p_artist_ids.map((artist_id: string) => ({ artist_id, daily_streams_in_scope: 1 })), error: null,
    }));
    const stats = await artistStats(request(body));
    expect((await stats.json()).data.rows).toHaveLength(12001);
    expect(db.rpc.mock.lastCall?.[1]).toMatchObject({ p_artist_ids: ["12000"], p_scope_playlists: ["one", "two"] });
    expect(db.rpc.mock.lastCall?.[2]).toBe("public");
    db.rpc.mockClear();
    expect((await selectionTotals(request(body))).status).toBe(400);
    expect((await selectionTracks(request(body))).status).toBe(400);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("does not fall back to the own catalog after a settings read fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      db.settings.mockResolvedValue({ data: null, error: { message: "Timed out" } });
      expect((await artistStats(request(competitor))).status).toBe(500);
      expect(db.rpc).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});
