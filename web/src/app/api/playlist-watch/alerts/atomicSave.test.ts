import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("@/lib/supabase/server", () => ({ supabaseServer: vi.fn(async () => ({})) }));
vi.mock("@/lib/supabase/service", () => ({
  supabaseService: vi.fn(() => ({ schema: () => ({ rpc }) })),
}));
vi.mock("@/lib/playlistWatch/access", () => ({
  requirePlaylistWatchAccess: vi.fn(async () => ({ ok: true, user: { id: "user-1", email: "user@example.com" } })),
}));

import { POST } from "./route";
import { PATCH } from "./[ruleId]/route";

const body = {
  recipientEmail: "user@example.com",
  ruleName: "Spike",
  isActive: true,
  minAbsoluteJump: 100,
  minPercentJump: null,
  comparisonWindowDays: 7,
  playlistIds: ["37i9dQZF1DXcBWIGoYBM5M"],
};

describe("Playlist Watch alert saves", () => {
  beforeEach(() => rpc.mockReset());

  it("rolls back a create failure instead of leaving an unrestricted active rule", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "playlist scope rejected" } });
    const response = await POST(new Request("http://localhost/api/alerts", { method: "POST", body: JSON.stringify(body) }));
    expect(response.status).toBe(500);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe("save_alert_rule");
  });

  it("saves an edit and its replacement scope with one transaction call", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const response = await PATCH(
      new Request("http://localhost/api/alerts/12", { method: "PATCH", body: JSON.stringify(body) }),
      { params: Promise.resolve({ ruleId: "12" }) },
    );
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe("save_alert_rule");
    expect(rpc.mock.calls[0][1].p_playlist_ids).toEqual(body.playlistIds);
  });
});
