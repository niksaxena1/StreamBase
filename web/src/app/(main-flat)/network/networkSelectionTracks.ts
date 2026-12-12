import { fetchApiJson } from "@/lib/api";
import type { IsrcDetailPayload } from "./networkIsrcDetail";
import type { NetworkAnalyticsRequest } from "./networkScope";

type ScopedTrackPage = { isrcs: string[]; nextOffset: number | null };

export type SelectionTracksResult =
  | { status: "ready"; isrcs: string[]; previewCount: number; detailByIsrc: Map<string, IsrcDetailPayload> }
  | { status: "error"; message: string };

export async function loadNetworkSelectionTracks(
  artistIds: string[], scope: NetworkAnalyticsRequest, signal: AbortSignal,
): Promise<SelectionTracksResult> {
  const post = <T>(path: string, body: object) => fetchApiJson<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...scope, ...body }),
    signal,
  });

  try {
    const isrcSet = new Set<string>();
    let previewCount = 0;
    let offset: number | null = 0;
    while (offset !== null) {
      const page: ScopedTrackPage = await post("/api/admin/network-selection-scoped-isrcs", { artistIds, offset });
      for (const isrc of page.isrcs) isrcSet.add(isrc);
      if (offset === 0) previewCount = isrcSet.size;
      if (page.nextOffset !== null && (!Number.isSafeInteger(page.nextOffset) || page.nextOffset <= offset)) {
        throw new Error("Could not load the next track page.");
      }
      offset = page.nextOffset;
    }

    const isrcs = [...isrcSet];
    const detailByIsrc = new Map<string, IsrcDetailPayload>();
    const batchSize = 400;
    const concurrentBatches = 3;
    for (let start = 0; start < isrcs.length; start += batchSize * concurrentBatches) {
      const requests = [];
      for (let i = start; i < Math.min(isrcs.length, start + batchSize * concurrentBatches); i += batchSize) {
        requests.push(post<{ tracks: IsrcDetailPayload[] }>("/api/admin/isrc-batch-details", {
          isrcs: isrcs.slice(i, i + batchSize),
        }));
      }
      for (const { tracks } of await Promise.all(requests)) {
        for (const track of tracks) detailByIsrc.set(track.isrc, track);
      }
    }
    if (isrcs.some((isrc) => !detailByIsrc.has(isrc))) throw new Error("Could not load all track details.");
    return { status: "ready", isrcs, previewCount, detailByIsrc };
  } catch (error) {
    return { status: "error", message: error instanceof Error ? error.message : "Could not load selection tracks." };
  }
}
