import { formatCompactMoney, formatUsd2 } from "@/lib/format";

export function formatSearchStreamsStat(streams: number) {
  if (streams >= 1_000_000) return `${(streams / 1_000_000).toFixed(1)}M`;
  if (streams >= 1_000) return `${(streams / 1_000).toFixed(1)}K`;
  return String(streams);
}

export function formatSearchRevenueStat(revenueUsd: number) {
  return formatCompactMoney(revenueUsd, formatUsd2);
}

export function formatSearchHoverStat(
  metric: string,
  streams: number,
  streamPayoutPerStreamUsd: number,
) {
  return metric === "revenue"
    ? formatSearchRevenueStat(streams * streamPayoutPerStreamUsd)
    : formatSearchStreamsStat(streams);
}

export function searchResultSubtitle(type: "track" | "artist" | "playlist", trackCount: number | null | undefined, subtitle?: string) {
  if (type === "artist" || type === "playlist") {
    return trackCount == null ? subtitle ?? "" : `${trackCount} track${trackCount !== 1 ? "s" : ""}`;
  }
  return subtitle ?? "";
}

export function searchResultsMatchQuery(resultsQuery: string, query: string) {
  return resultsQuery === query.trim().toLowerCase();
}

export function searchUniverseKey(mode: "own" | "competitor", labelKey?: string | null) {
  return `${mode}:${mode === "competitor" ? labelKey ?? "none" : "own"}`;
}

export function applyPlaylistTrackCounts<T extends { type: string; id: string; trackCount?: number | null }>(
  results: T[], rows: Array<{ playlist_key: string; track_count: number | null }>,
): T[] {
  const counts = new Map(rows.map((row) => [row.playlist_key, row.track_count]));
  return results.map((result) => result.type === "playlist" && counts.has(result.id)
    ? { ...result, trackCount: counts.get(result.id) }
    : result);
}
