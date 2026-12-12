import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  labels: vi.fn(),
  ownRun: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/requestAppContext.server", () => ({ getRequestAppContext: mocks.context }));
vi.mock("@/lib/competitorContext.server", () => ({ loadCompetitorLabelsWithImages: mocks.labels }));
vi.mock("@/lib/logger", () => ({ logError: vi.fn() }));

import { GET } from "./route";

const runDate = "2026-12-12";
const query = () => new NextRequest(`http://localhost/api/home/release-weeks/competitors?run_date=${runDate}`);

beforeEach(() => {
  vi.resetAllMocks();
  const ownQuery = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: mocks.ownRun };
  mocks.context.mockResolvedValue({
    svc: { from: vi.fn().mockReturnValue(ownQuery), schema: vi.fn().mockReturnValue({ rpc: mocks.rpc }) },
    user: { id: "admin" },
    isAdmin: true,
  });
  mocks.ownRun.mockResolvedValue({ data: { finished_at: "2026-12-12T14:00:00Z" }, error: null });
  mocks.labels.mockResolvedValue([]);
});

describe("release-week comparison availability", () => {
  it("returns pending for an unfinished competitor run and loads the same date once it finishes", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({
      data: [{ label_key: "peer", prev_streams: 700, cur_streams: 700 }],
      error: null,
    });
    expect(await (await GET(query())).json()).toMatchObject({ data: { runDate, rows: null } });
    expect(mocks.labels).not.toHaveBeenCalled();
    expect(await (await GET(query())).json()).toMatchObject({ data: { runDate, rows: [{ prev_streams: 700, cur_streams: 700 }] } });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, "release_week_summary_json", { p_run_date: runDate });
  });

  it("distinguishes an empty completed catalog from a read failure", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [], error: null }).mockResolvedValueOnce({
      data: null, error: { message: "read failed" },
    });
    expect(await (await GET(query())).json()).toMatchObject({ data: { runDate, rows: [] } });
    expect((await GET(query())).status).toBe(500);
  });

  it("waits for the selected own-catalog run before looking up competitors", async () => {
    mocks.ownRun.mockResolvedValue({ data: null, error: null });
    expect(await (await GET(query())).json()).toMatchObject({ data: { runDate, rows: null } });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
