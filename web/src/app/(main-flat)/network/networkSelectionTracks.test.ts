import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchApiJson } from "@/lib/api";
import { DEFAULT_NETWORK_SCOPE, networkSupportsArtistAnalytics, type NetworkAnalyticsRequest } from "./networkScope";
import { loadNetworkSelectionTracks } from "./networkSelectionTracks";

vi.mock("@/lib/api", () => ({ fetchApiJson: vi.fn() }));
const fetchApi = vi.mocked(fetchApiJson);
const signal = new AbortController().signal;
const scope: NetworkAnalyticsRequest = {
  datasetMode: "competitor", competitorLabelKey: "alpha", hideNonPrimary: false,
  scope: { ...DEFAULT_NETWORK_SCOPE, mode: "custom", customPlaylistKeys: ["a", "b"], customPlaylistMode: "none" },
};

describe("Network selection tracks", () => {
  beforeEach(() => { fetchApi.mockReset(); });

  it("loads export details after the preview page", async () => {
    const first = Array.from({ length: 8000 }, (_, i) => String(i));
    fetchApi.mockImplementation(async (path, options) => {
      const body = JSON.parse(String(options?.body));
      expect(body).toMatchObject(scope);
      if (path.endsWith("scoped-isrcs")) {
        return body.offset === 0 ? { isrcs: first, nextOffset: 8000 } : { isrcs: ["8000"], nextOffset: null };
      }
      return { tracks: body.isrcs.map((isrc: string) => ({ isrc, artistsOnTrack: "Artist" })) };
    });
    const result = await loadNetworkSelectionTracks(["artist"], scope, signal);
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.previewCount).toBe(8000);
    expect(result.isrcs).toHaveLength(8001);
    expect(result.detailByIsrc.get("8000")?.artistsOnTrack).toBe("Artist");
  });

  it("distinguishes a failed list from a genuinely empty playlist and allows retry", async () => {
    fetchApi.mockRejectedValueOnce(new Error("Request failed"));
    fetchApi.mockResolvedValueOnce({ isrcs: [], nextOffset: null });
    await expect(loadNetworkSelectionTracks(["artist"], scope, signal))
      .resolves.toEqual({ status: "error", message: "Request failed" });
    await expect(loadNetworkSelectionTracks(["artist"], scope, signal))
      .resolves.toMatchObject({ status: "ready", isrcs: [] });
    expect(fetchApi).toHaveBeenCalledTimes(2);
  });

  it("withholds the export if a detail batch fails", async () => {
    fetchApi.mockResolvedValueOnce({ isrcs: ["one"], nextOffset: null });
    fetchApi.mockRejectedValueOnce(new Error("Details failed"));
    await expect(loadNetworkSelectionTracks(["artist"], scope, signal))
      .resolves.toEqual({ status: "error", message: "Details failed" });
  });

  it("offers artist analytics only on artist graphs", () => {
    expect(networkSupportsArtistAnalytics("cross-label")).toBe(false);
    expect(networkSupportsArtistAnalytics("artists")).toBe(true);
  });
});
